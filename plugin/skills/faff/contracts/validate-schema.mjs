#!/usr/bin/env node
// Minimal, dependency-free JSON Schema (Draft 2020-12 SUBSET) validator.
//
// SPIKE PROOF for FAFF-76 — proves the chosen schema language (Decision 1) works
// with zero installed dependencies, using only `JSON.parse` + Node builtins, mirroring
// the existing hand-rolled `parseYamlSubset()` in skills/faff/bin/faff.
//
// Supported keywords: type (string or array of names, including "null"), required,
// properties, enum, additionalProperties (false or a schema), items, minItems, maxItems,
// pattern, discriminator, propertyNames and uniqueItems. Unknown keywords ($schema, $id, title, description, ...) are
// ignored. Keep in step with bin/lib/contract-engine.js; test/validator-parity.test.mjs
// is the guard.
//
// SCOPE: this is the spike's proof harness, NOT the production validator. Porting
// `validateAgainstSchema` into the faff CLI (`faff validate-contract` / the wiring
// of the spec contract script) is FAFF-77. See records/adr/0001-contract-as-code-foundations.md.
//
// Usage:
//   node validate-schema.mjs <data.json> <schema.json>   # exit 0 = valid, 1 = violations
//   node validate-schema.mjs --selftest                  # good example passes, bad fails

import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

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

// Returns an array of human-readable violation strings (empty = valid). No message
// contains a data value: enum, pattern and discriminator misses name the schema text only.
// Document keys appear only escaped: through escapeKey in the additional property and
// propertyNames messages and through labelKey in path labels.
export function validateAgainstSchema(data, schema, path = "") {
  return walkSchema(data, schema, path).map((v) => v.message);
}

// The internal walk: violation records { message, schemaError }, where schemaError is true only
// where the schema itself is broken.
function walkSchema(data, schema, path) {
  const where = path || "<root>";
  const errs = [];
  const add = (message, schemaError = false) => errs.push({ message, schemaError });
  const types = typeNames(schema);
  const isUnion = Array.isArray(schema.type);

  function checkPropertyNames(obj, rule) {
    if (rule === true) return;
    const keys = Object.keys(obj);
    const mismatch = (key) => add(`${where}: property name ${escapeKey(key)} does not match propertyNames`);
    if (rule === false) {
      keys.forEach(mismatch);
    } else if (rule === null || typeof rule !== "object" || Array.isArray(rule)) {
      add(`${where}: schema error: propertyNames must be a schema object`, true);
    } else {
      const reported = new Set();
      for (const key of keys) {
        const found = walkSchema(key, rule, path);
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
        if (i !== -1) return add(`${where}: expected unique items, items ${i} and ${j} are equal`);
      }
    } else if (rule !== false) {
      add(`${where}: schema error: uniqueItems must be a boolean`, true);
    }
  }

  if (isUnion) {
    for (const name of types) {
      if (!TYPE_CHECK[name]) {
        add(`${where}: schema error: unknown type ${name}`, true);
        return errs;
      }
    }
  }
  const checked = types.filter((name) => TYPE_CHECK[name]);
  if (checked.length > 0 && !checked.some((name) => TYPE_CHECK[name](data))) {
    add(`${where}: expected type ${types.join("|")}, got ${describeKind(data)}`);
    return errs; // type is wrong, so don't cascade into properties/items
  }

  if (schema.enum && !schema.enum.includes(data)) {
    add(`${where}: value not in enum [${schema.enum.join(", ")}]`);
  }

  if (TYPE_CHECK.object(data)) {
    if (types.includes("object")) {
      for (const key of schema.required || []) {
        if (!(key in data)) add(`${where}: missing required property "${key}"`);
      }
      const props = schema.properties || {};
      const extra = schema.additionalProperties;
      for (const key of Object.keys(data)) {
        if (key in props) continue;
        if (extra === false) add(`${where}: additional property ${escapeKey(key)} not allowed`);
        else if (extra && typeof extra === "object") {
          errs.push(...walkSchema(data[key], extra, path ? `${path}.${labelKey(key)}` : labelKey(key)));
        }
      }
      for (const [key, sub] of Object.entries(props)) {
        if (key in data) errs.push(...walkSchema(data[key], sub, path ? `${path}.${labelKey(key)}` : labelKey(key)));
      }
    }
    if (Object.hasOwn(schema, "propertyNames")) checkPropertyNames(data, schema.propertyNames);
    const disc = schema.discriminator;
    if (disc) {
      if (!(disc.field in data)) {
        add(`${where}: missing discriminator property "${disc.field}"`);
      } else {
        const key = String(data[disc.field]);
        if (!Object.hasOwn(disc.mapping, key)) {
          add(`${where}: discriminator "${disc.field}" value not in mapping [${Object.keys(disc.mapping).join(", ")}]`);
        } else {
          errs.push(...walkSchema(data, disc.mapping[key], path));
        }
      }
    }
  }

  if (Array.isArray(data)) {
    const isArrayType = types.includes("array");
    if (isArrayType && typeof schema.minItems === "number" && data.length < schema.minItems) {
      add(`${where}: expected at least ${schema.minItems} items, got ${data.length}`);
    }
    if (isArrayType && typeof schema.maxItems === "number" && data.length > schema.maxItems) {
      add(`${where}: expected at most ${schema.maxItems} items, got ${data.length}`);
    }
    if (Object.hasOwn(schema, "uniqueItems")) checkUniqueItems(data, schema.uniqueItems);
    if (isArrayType && schema.items) {
      data.forEach((item, i) => errs.push(...walkSchema(item, schema.items, `${where}[${i}]`)));
    }
  }

  if (typeof data === "string" && typeof schema.pattern === "string") {
    let re = null;
    try {
      re = new RegExp(schema.pattern);
    } catch {
      add(`${where}: schema error: invalid pattern ${schema.pattern}`, true);
    }
    if (re && !re.test(data)) add(`${where}: does not match pattern ${schema.pattern}`);
  }

  return errs;
}

function validateFiles(dataFile, schemaFile) {
  const data = JSON.parse(readFileSync(dataFile, "utf8"));
  const schema = JSON.parse(readFileSync(schemaFile, "utf8"));
  return validateAgainstSchema(data, schema);
}

function main() {
  const args = process.argv.slice(2);

  if (args[0] === "--selftest") {
    const here = dirname(fileURLToPath(import.meta.url));
    const schema = join(here, "spec-readiness.schema.json");
    const good = validateFiles(join(here, "examples/spec-readiness.good.json"), schema);
    const bad = validateFiles(join(here, "examples/spec-readiness.bad.json"), schema);

    const goodOk = good.length === 0;
    const badOk = bad.length > 0 && bad.some((v) => v.includes("confidence"));

    console.log(`selftest: good example -> ${goodOk ? "PASS (no violations)" : "UNEXPECTED FAIL"}`);
    console.log(`selftest: bad example  -> ${badOk ? "FAIL as expected (" + bad[0] + ")" : "UNEXPECTED PASS"}`);

    if (goodOk && badOk) {
      console.log("selftest: OK");
      return 0;
    }
    console.error("selftest: BROKEN");
    return 1;
  }

  const [dataFile, schemaFile] = args;
  if (!dataFile || !schemaFile) {
    console.error("usage: node validate-schema.mjs <data.json> <schema.json> | --selftest");
    return 2;
  }

  const violations = validateFiles(dataFile, schemaFile);
  if (violations.length === 0) {
    console.log("PASS — valid against schema");
    return 0;
  }
  console.error("FAIL — violations:");
  for (const v of violations) console.error("  - " + v);
  return 1;
}

function isEntrypoint() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1]);
  } catch {
    return false;
  }
}

if (isEntrypoint()) process.exitCode = main();
