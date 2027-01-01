// ===========================================================================
// === region:governance — contract validation engine ===
//
// The generic machinery the per-contract definitions dispatch through: the
// dependency-free JSON-Schema-subset validator, the on-disk schema check, and
// the uniform fail-direction exit policy. The 14 contract definitions + the
// CONTRACTS fixtures map stay factory (they encode faff-the-factory's domain);
// this engine is the extractable governance idea — a unit's contract data is
// validated here regardless of which factory defined it. Schemas load from
// contracts/*.schema.json relative to the binary — unchanged.
// ===========================================================================

// Minimal dependency-free JSON Schema (Draft 2020-12 SUBSET) validator — a CommonJS
// port of skills/faff/contracts/validate-schema.mjs (FAFF-76). Keep the two in step;
// test/validator-parity.test.mjs is the guard. Subset keywords: type (string or array
// of names, including "null"), required, properties, enum, additionalProperties (false
// or a schema), items, minItems, maxItems, pattern, discriminator, propertyNames and
// uniqueItems.

const fs = require("node:fs");
const path = require("node:path");
const { HERE } = require("./shared-infra");

const TYPE_CHECK = {
  object: (v) => v !== null && typeof v === "object" && !Array.isArray(v),
  array: (v) => Array.isArray(v),
  string: (v) => typeof v === "string",
  boolean: (v) => typeof v === "boolean",
  number: (v) => typeof v === "number",
  integer: (v) => Number.isInteger(v),
  null: (v) => v === null,
};

function typeNames(schema) {
  if (Array.isArray(schema.type)) return schema.type;
  return schema.type ? [schema.type] : [];
}

function describeKind(data) {
  return Array.isArray(data) ? "array" : data === null ? "null" : typeof data;
}

function jsonEqual(a, b) {
  if (a === b) return true;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((item, i) => jsonEqual(item, b[i]));
  if (a && b && typeof a === "object" && typeof b === "object" && !Array.isArray(b)) {
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every((key) => Object.hasOwn(b, key) && jsonEqual(a[key], b[key]));
  }
  return false;
}

// JSON.stringify leaves U+007F to U+009F, U+2028 and U+2029 raw, so those are escaped too.
function escapeKey(key) {
  return JSON.stringify(key).replace(/[\u007f-\u009f\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
}

// A plain key prints bare in a path label; any other key prints through escapeKey.
function labelKey(key) {
  const escaped = escapeKey(key);
  return key !== "" && escaped === `"${key}"` ? key : escaped;
}

// Returns Violation records { path: (string|number)[], message } (empty = valid). The path is the
// segment list from the document root; a `required` violation reports the missing property's own
// path, an `additionalProperties` violation the extra property's own path and a `propertyNames`
// violation the failing key's own path, every other keyword the node's path. No message contains
// a data value: enum, pattern and discriminator misses name the schema text only. Document keys
// appear only escaped: through escapeKey in the additional property and propertyNames messages
// and through labelKey in path labels.
function validateAgainstSchemaDetailed(data, schema, path = "", segs = []) {
  return walkSchema(data, schema, path, segs).map(({ path: at, message }) => ({ path: at, message }));
}

// The internal walk: the same records plus `schemaError`, true only where the schema itself is broken.
function walkSchema(data, schema, path, segs) {
  const where = path || "<root>";
  const errs = [];
  const add = (at, message, schemaError = false) => errs.push({ path: at, message, schemaError });
  const types = typeNames(schema);
  const isUnion = Array.isArray(schema.type);

  function checkPropertyNames(obj, rule) {
    if (rule === true) return;
    const keys = Object.keys(obj);
    const mismatch = (key) => add([...segs, key], `${where}: property name ${escapeKey(key)} does not match propertyNames`);
    if (rule === false) {
      keys.forEach(mismatch);
    } else if (rule === null || typeof rule !== "object" || Array.isArray(rule)) {
      add(segs, `${where}: schema error: propertyNames must be a schema object`, true);
    } else {
      const reported = new Set();
      for (const key of keys) {
        const found = walkSchema(key, rule, path, segs);
        for (const rec of found.filter((r) => r.schemaError)) {
          if (reported.has(rec.message)) continue;
          reported.add(rec.message);
          errs.push(rec);
        }
        if (found.some((r) => !r.schemaError)) mismatch(key);
      }
    }
  }

  function checkUniqueItems(items, rule) {
    if (rule === true) {
      for (let j = 1; j < items.length; j++) {
        const i = items.slice(0, j).findIndex((earlier) => jsonEqual(earlier, items[j]));
        if (i !== -1) return add(segs, `${where}: expected unique items, items ${i} and ${j} are equal`);
      }
    } else if (rule !== false) {
      add(segs, `${where}: schema error: uniqueItems must be a boolean`, true);
    }
  }

  if (isUnion) {
    for (const name of types) {
      if (!TYPE_CHECK[name]) {
        add(segs, `${where}: schema error: unknown type ${name}`, true);
        return errs;
      }
    }
  }
  const checked = types.filter((name) => TYPE_CHECK[name]);
  if (checked.length > 0 && !checked.some((name) => TYPE_CHECK[name](data))) {
    add(segs, `${where}: expected type ${types.join("|")}, got ${describeKind(data)}`);
    return errs; // type is wrong, so don't cascade into properties/items
  }

  if (schema.enum && !schema.enum.includes(data)) {
    add(segs, `${where}: value not in enum [${schema.enum.join(", ")}]`);
  }

  if (TYPE_CHECK.object(data)) {
    if (types.includes("object")) {
      for (const key of schema.required || []) {
        if (!(key in data)) add([...segs, key], `${where}: missing required property "${key}"`);
      }
      const props = schema.properties || {};
      const extra = schema.additionalProperties;
      for (const key of Object.keys(data)) {
        if (key in props) continue;
        if (extra === false) add([...segs, key], `${where}: additional property ${escapeKey(key)} not allowed`);
        else if (extra && typeof extra === "object") {
          errs.push(...walkSchema(data[key], extra, path ? `${path}.${labelKey(key)}` : labelKey(key), [...segs, key]));
        }
      }
      for (const [key, sub] of Object.entries(props)) {
        if (key in data) errs.push(...walkSchema(data[key], sub, path ? `${path}.${labelKey(key)}` : labelKey(key), [...segs, key]));
      }
    }
    if (Object.hasOwn(schema, "propertyNames")) checkPropertyNames(data, schema.propertyNames);
    const disc = schema.discriminator;
    if (disc) {
      if (!(disc.field in data)) {
        add(segs, `${where}: missing discriminator property "${disc.field}"`);
      } else {
        const key = String(data[disc.field]);
        if (!Object.hasOwn(disc.mapping, key)) {
          add(segs, `${where}: discriminator "${disc.field}" value not in mapping [${Object.keys(disc.mapping).join(", ")}]`);
        } else {
          errs.push(...walkSchema(data, disc.mapping[key], path, segs));
        }
      }
    }
  }

  if (Array.isArray(data)) {
    const isArrayType = types.includes("array");
    if (isArrayType && typeof schema.minItems === "number" && data.length < schema.minItems) {
      add(segs, `${where}: expected at least ${schema.minItems} items, got ${data.length}`);
    }
    if (isArrayType && typeof schema.maxItems === "number" && data.length > schema.maxItems) {
      add(segs, `${where}: expected at most ${schema.maxItems} items, got ${data.length}`);
    }
    if (Object.hasOwn(schema, "uniqueItems")) checkUniqueItems(data, schema.uniqueItems);
    if (isArrayType && schema.items) {
      data.forEach((item, i) => errs.push(...walkSchema(item, schema.items, `${where}[${i}]`, [...segs, i])));
    }
  }

  if (typeof data === "string" && typeof schema.pattern === "string") {
    let re = null;
    try {
      re = new RegExp(schema.pattern);
    } catch {
      add(segs, `${where}: schema error: invalid pattern ${schema.pattern}`, true);
    }
    if (re && !re.test(data)) add(segs, `${where}: does not match pattern ${schema.pattern}`);
  }

  return errs;
}

// Returns an array of human-readable violation strings (empty = valid).
function validateAgainstSchema(data, schema, path = "") {
  return validateAgainstSchemaDetailed(data, schema, path).map((v) => v.message);
}

// Shared: validate emitted contract data against its on-disk schema (belt-and-braces).
// Returns a fail-loud reason string, or null when the data conforms.
function schemaCheck(contractData, contractName) {
  const schemaPath = path.resolve(HERE, "..", "contracts", `${contractName}.schema.json`);
  try {
    const schema = JSON.parse(fs.readFileSync(schemaPath, "utf8"));
    const errs = validateAgainstSchema(contractData, schema);
    if (errs.length) return `internal: emitted contract data non-conformant: ${errs.join("; ")}`;
  } catch (e) {
    return `cannot load ${contractName} schema: ${e.message}`;
  }
  return null;
}

// Uniform exit: fail-loud → 2; any violation → 1; else 0. (Every contract data carries `violations`.)
function exitFor(result) {
  if (result.failLoud) return 2;
  return (result.contractData.violations || []).length === 0 ? 0 : 1;
}


module.exports = { exitFor, schemaCheck, validateAgainstSchema, validateAgainstSchemaDetailed };
