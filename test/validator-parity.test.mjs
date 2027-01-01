// FAFF-1256: validate-schema.mjs and contract-engine.js are separate copies of the
// schema-subset validator. One fixture table runs through both and must agree element by
// element, with the exact message pinned for every new keyword.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { validateAgainstSchema as validateMjs } from "../plugin/skills/faff/contracts/validate-schema.mjs";
import { runCli } from "./helpers/run-cli.mjs";

const require = createRequire(import.meta.url);
const { validateAgainstSchema: validateCjs, validateAgainstSchemaDetailed } = require("../plugin/skills/faff/bin/lib/contract-engine.js");
const VALIDATOR = join(dirname(fileURLToPath(import.meta.url)), "..", "plugin", "skills", "faff", "contracts", "validate-schema.mjs");

const SENTINEL = "S3CR3T-SENTINEL";
const discriminated = {
  type: "object",
  required: ["schema"],
  discriminator: {
    field: "schema",
    mapping: {
      1: { type: "object", required: ["schema", "a"], properties: { schema: { enum: [1] }, a: { type: "string" } }, additionalProperties: false },
      2: { type: "object", required: ["schema", "b"], properties: { schema: { enum: [2] }, b: { type: "integer" } }, additionalProperties: false },
    },
  },
};

const NAMES = ["severity", "remediation", "claim"];
const namesSchema = { type: "object", propertyNames: { enum: NAMES } };
const uniqueSchema = { type: "array", uniqueItems: true };
const keyFault = (key) => `<root>: property name ${key} does not match propertyNames`;
const closedMap = { type: "object", additionalProperties: false };
const openMap = { type: "object", additionalProperties: { enum: ["ok"] } };
const openObjects = { type: "object", additionalProperties: { type: "object", required: ["r"], properties: { e: { enum: ["ok"] } } } };
const openFault = (label) => `${label}: value not in enum [ok]`;

const CASES = [
  ["valid string", "x", { type: "string" }, []],
  ["type mismatch (single)", 1, { type: "string" }, ["<root>: expected type string, got number"]],
  ["single null type passes", null, { type: "null" }, []],
  ["single null type fails", 0, { type: "null" }, ["<root>: expected type null, got number"]],
  ["unknown single type is ignored", 1, { type: "uuid" }, []],
  ["union passes on null", null, { type: ["string", "null"] }, []],
  ["union passes on string", "a", { type: ["string", "null"] }, []],
  ["union fails", 3, { type: ["string", "null"] }, ["<root>: expected type string|null, got number"]],
  ["union unknown name", 3, { type: ["objet", "null"] }, ["<root>: schema error: unknown type objet"]],
  ["union validates object properties", { a: 1 }, { type: ["object", "null"], properties: { a: { type: "string" } } }, ["a: expected type string, got number"]],
  ["union null skips properties", null, { type: ["object", "null"], required: ["a"] }, []],
  ["required", {}, { type: "object", required: ["a"] }, ['<root>: missing required property "a"']],
  ["additionalProperties false", { a: 1, z: 2 }, { type: "object", properties: { a: {} }, additionalProperties: false }, ['<root>: additional property "z" not allowed']],
  ["additionalProperties true", { a: 1, z: 2 }, { type: "object", properties: { a: {} }, additionalProperties: true }, []],
  ["additionalProperties schema passes", { x: "s", y: "t" }, { type: "object", additionalProperties: { type: "string" } }, []],
  ["additionalProperties schema fails", { x: "s", y: 1 }, { type: "object", additionalProperties: { type: "string" } }, ["y: expected type string, got number"]],
  ["additionalProperties schema skips declared keys", { a: 1, y: "t" }, { type: "object", properties: { a: { type: "integer" } }, additionalProperties: { type: "string" } }, []],
  ["additionalProperties schema nests", { m: { x: 1 } }, { type: "object", properties: { m: { type: "object", additionalProperties: { type: "string" } } } }, ["m.x: expected type string, got number"]],
  ["enum miss", "z", { enum: ["a", "b"] }, ["<root>: value not in enum [a, b]"]],
  ["enum hit", "a", { enum: ["a", "b"] }, []],
  ["enum miss never prints the value", SENTINEL, { type: "string", enum: ["a"] }, ["<root>: value not in enum [a]"]],
  ["minItems fails", [], { type: "array", minItems: 1 }, ["<root>: expected at least 1 items, got 0"]],
  ["minItems passes", [1], { type: "array", minItems: 1 }, []],
  ["minItems ignored for non-arrays", "", { minItems: 3 }, []],
  ["maxItems fails", [1, 2, 3], { type: "array", maxItems: 2 }, ["<root>: expected at most 2 items, got 3"]],
  ["maxItems fails on strings without printing them", ["a", "b", "c", "d"], { type: "array", maxItems: 2 }, ["<root>: expected at most 2 items, got 4"]],
  ["maxItems passes", [1, 2], { type: "array", maxItems: 2 }, []],
  ["maxItems ignored for non-arrays", "abcd", { maxItems: 2 }, []],
  ["items nest", [1, "a"], { type: "array", items: { type: "string" } }, ["<root>[0]: expected type string, got number"]],
  ["pattern passes", "abc123", { type: "string", pattern: "^[a-z]+\\d+$" }, []],
  ["pattern fails without printing the value", SENTINEL, { type: "string", pattern: "^[0-9]+$" }, ["<root>: does not match pattern ^[0-9]+$"]],
  ["pattern is unanchored", "xxabcxx", { type: "string", pattern: "abc" }, []],
  ["pattern ignored for non-strings", 5, { pattern: "^a$" }, []],
  ["invalid pattern fails closed", "a", { type: "string", pattern: "(" }, ["<root>: schema error: invalid pattern ("]],
  ["type check returns early", "x", { type: "object", required: ["a"] }, ["<root>: expected type object, got string"]],
  ["discriminator hit", { schema: 1, a: "s" }, discriminated, []],
  ["discriminator hit, sub-schema failure", { schema: 2, b: "no" }, discriminated, ["b: expected type integer, got string"]],
  ["discriminator closure is enforced in the mapped schema", { schema: 1, a: "s", prev: "x" }, discriminated, ['<root>: additional property "prev" not allowed']],
  ["discriminator missing field", {}, discriminated, ['<root>: missing required property "schema"', '<root>: missing discriminator property "schema"']],
  ["discriminator unmapped value", { schema: 9 }, discriminated, ['<root>: discriminator "schema" value not in mapping [1, 2]']],
  ["discriminator unmapped value is never printed", { schema: SENTINEL }, discriminated, ['<root>: discriminator "schema" value not in mapping [1, 2]']],
  ["discriminator wrong-typed value still reports the type error", { schema: "2", b: 1 }, discriminated, ['schema: value not in enum [2]']],
  ["discriminator nested path", { rec: { schema: 1, a: 3 } }, { type: "object", properties: { rec: discriminated } }, ["rec.a: expected type string, got number"]],
  ["discriminator ignores non-objects", "x", { discriminator: discriminated.discriminator }, []],
  ["propertyNames reports a failing key", { evidence: "x" }, namesSchema, [keyFault('"evidence"')]],
  ["propertyNames passes allowed keys", { claim: "x", severity: "major" }, namesSchema, []],
  ["propertyNames passes an empty object", {}, namesSchema, []],
  ["propertyNames with a pattern subschema", { Ab: 1, ab: 2 }, { type: "object", propertyNames: { pattern: "^[a-z]+$" } }, [keyFault('"Ab"')]],
  ["propertyNames applies without a declared type", { evidence: "x" }, { propertyNames: { enum: NAMES } }, [keyFault('"evidence"')]],
  ["propertyNames ignored for non-objects", ["evidence"], { propertyNames: { enum: NAMES } }, []],
  ["propertyNames malformed as an array", { a: 1 }, { type: "object", propertyNames: ["a"] }, ["<root>: schema error: propertyNames must be a schema object"]],
  ["propertyNames malformed as a string", { a: 1 }, { type: "object", propertyNames: "a" }, ["<root>: schema error: propertyNames must be a schema object"]],
  ["propertyNames malformed as a number", { a: 1 }, { type: "object", propertyNames: 3 }, ["<root>: schema error: propertyNames must be a schema object"]],
  ["propertyNames malformed as null", { a: 1 }, { type: "object", propertyNames: null }, ["<root>: schema error: propertyNames must be a schema object"]],
  ["propertyNames true allows every key", { a: 1, b: 2 }, { type: "object", propertyNames: true }, []],
  ["propertyNames false refuses every key", { a: 1, b: 2 }, { type: "object", propertyNames: false }, [keyFault('"a"'), keyFault('"b"')]],
  ["propertyNames with an invalid pattern reports it once", { a: 1, b: 2 }, { type: "object", propertyNames: { pattern: "(" } }, ["<root>: schema error: invalid pattern ("]],
  [
    "propertyNames with an invalid pattern beside an enum still reports the failing key",
    { claim: "x", evidence: "y" },
    { type: "object", propertyNames: { pattern: "(", enum: ["claim"] } },
    ["<root>: schema error: invalid pattern (", keyFault('"evidence"')],
  ],
  ["propertyNames unknown type in a union reports once", { a: 1, b: 2 }, { type: "object", propertyNames: { type: ["strng"] } }, ["<root>: schema error: unknown type strng"]],
  ["propertyNames escapes a newline and an ESC character", { "a\n\u001bPASS": 1 }, namesSchema, [keyFault('"a\\n\\u001bPASS"')]],
  ["propertyNames escapes a double quote and a backslash", { 'a"b\\c': 1 }, namesSchema, [keyFault('"a\\"b\\\\c"')]],
  ["propertyNames escapes U+009B and U+2028", { "x\u009by\u2028z": 1 }, namesSchema, [keyFault('"x\\u009by\\u2028z"')]],
  ["propertyNames escapes U+007F, U+009F and U+2029", { "a\u007fb\u009fc\u2029d": 1 }, namesSchema, [keyFault('"a\\u007fb\\u009fc\\u2029d"')]],
  [
    "propertyNames under an ancestor key that looks like a schema error",
    { "a: schema error: b": { claim: "x", evidence: "y" } },
    { type: "object", properties: { "a: schema error: b": namesSchema } },
    ['a: schema error: b: property name "evidence" does not match propertyNames'],
  ],
  ["propertyNames nested inside properties", { m: { evidence: 1 } }, { type: "object", properties: { m: namesSchema } }, ['m: property name "evidence" does not match propertyNames']],
  [
    "propertyNames and additionalProperties false both report the same key",
    { claim: 1, evidence: 2 },
    { type: "object", properties: { claim: {} }, additionalProperties: false, propertyNames: { enum: NAMES } },
    ['<root>: additional property "evidence" not allowed', keyFault('"evidence"')],
  ],
  ["propertyNames never prints a value", { claim: SENTINEL, evidence: SENTINEL }, namesSchema, [keyFault('"evidence"')]],
  [
    "propertyNames comes after a properties violation on the same node",
    { a: { x: 1 }, b: 2 },
    { type: "object", properties: { a: { type: "string" } }, propertyNames: { enum: ["a"] } },
    ["a: expected type string, got object", keyFault('"b"')],
  ],
  [
    "propertyNames comes after the object checks and before the discriminator",
    { schema: 1, a: 5, z: 1 },
    { ...discriminated, required: ["schema", "q"], propertyNames: { enum: ["schema", "a"] } },
    ['<root>: missing required property "q"', keyFault('"z"'), '<root>: additional property "z" not allowed', "a: expected type string, got number"],
  ],
  ["uniqueItems reports a duplicate string", ["claim", "claim"], { type: "array", items: { enum: NAMES }, uniqueItems: true }, ["<root>: expected unique items, items 0 and 1 are equal"]],
  ["uniqueItems applies without a declared type", ["a", "a"], { uniqueItems: true }, ["<root>: expected unique items, items 0 and 1 are equal"]],
  ["uniqueItems passes distinct items", ["a", "b"], uniqueSchema, []],
  ["uniqueItems passes empty and one-item arrays", [[], ["a"]], { type: "array", items: uniqueSchema }, []],
  ["uniqueItems treats 1 and 1.0 as equal", [1, 1.0], uniqueSchema, ["<root>: expected unique items, items 0 and 1 are equal"]],
  ["uniqueItems ignores object key order", [{ a: 1, b: 2 }, { b: 2, a: 1 }], uniqueSchema, ["<root>: expected unique items, items 0 and 1 are equal"]],
  ["uniqueItems respects array order", [[1, 2], [2, 1]], uniqueSchema, []],
  ["uniqueItems reports two nulls", [null, null], uniqueSchema, ["<root>: expected unique items, items 0 and 1 are equal"]],
  ["uniqueItems keeps 1 and the string 1 apart", [1, "1"], uniqueSchema, []],
  ["uniqueItems names the first equal pair", [1, 2, 1, 2], uniqueSchema, ["<root>: expected unique items, items 0 and 2 are equal"]],
  ["uniqueItems never prints a value", [SENTINEL, SENTINEL], uniqueSchema, ["<root>: expected unique items, items 0 and 1 are equal"]],
  ["uniqueItems false checks nothing", ["a", "a"], { type: "array", uniqueItems: false }, []],
  ["uniqueItems malformed", ["a", "a"], { type: "array", uniqueItems: "yes" }, ["<root>: schema error: uniqueItems must be a boolean"]],
  ["uniqueItems ignored for non-arrays", "a", { uniqueItems: true }, []],
  ["uniqueItems nested inside properties", { list: ["a", "a"] }, { type: "object", properties: { list: uniqueSchema } }, ["list: expected unique items, items 0 and 1 are equal"]],
  [
    "uniqueItems comes after maxItems and before items",
    [1, 1, 1],
    { type: "array", maxItems: 2, uniqueItems: true, items: { type: "string" } },
    [
      "<root>: expected at most 2 items, got 3",
      "<root>: expected unique items, items 0 and 1 are equal",
      "<root>[0]: expected type string, got number",
      "<root>[1]: expected type string, got number",
      "<root>[2]: expected type string, got number",
    ],
  ],
  ["an additional property key with a newline prints escaped", { "a\nb": 1 }, closedMap, ['<root>: additional property "a\\nb" not allowed']],
  ["an additional property key with an ESC character prints escaped", { "a\u001bb": 1 }, closedMap, ['<root>: additional property "a\\u001bb" not allowed']],
  ["an open map label escapes a key with a newline", { "a\nb": "bad" }, openMap, [openFault('"a\\nb"')]],
  ["an open map label escapes a key with an ESC character", { "a\u001bb": "bad" }, openMap, [openFault('"a\\u001bb"')]],
  [
    "an escaped key label carries into a required miss and an enum miss below it",
    { "a\nb": { e: "bad" } },
    openObjects,
    ['"a\\nb": missing required property "r"', '"a\\nb".e: value not in enum [ok]'],
  ],
  ["an additional property key that is only a double quote prints escaped", { '"': 1 }, closedMap, ['<root>: additional property "\\"" not allowed']],
  ["an additional property key that is only a backslash prints escaped", { "\\": 1 }, closedMap, ['<root>: additional property "\\\\" not allowed']],
  ["an open map label escapes a key that is only a double quote", { '"': "bad" }, openMap, [openFault('"\\""')]],
  ["an open map label escapes a key that is only a backslash", { "\\": "bad" }, openMap, [openFault('"\\\\"')]],
  ["an additional property key with U+2028 prints escaped", { "\u2028": 1 }, closedMap, ['<root>: additional property "\\u2028" not allowed']],
  ["an open map label escapes a key with U+2028", { "\u2028": "bad" }, openMap, [openFault('"\\u2028"')]],
  [
    "a properties key with a newline is labelled escaped",
    { "a\nb": 1 },
    { type: "object", properties: { "a\nb": { type: "string" } } },
    ['"a\\nb": expected type string, got number'],
  ],
  ["an open map label keeps a plain key bare", { "FAFF-1": "bad" }, openMap, [openFault("FAFF-1")]],
  ["an open map label keeps a plain key with a dot bare", { "a.b": "bad" }, openMap, [openFault("a.b")]],
  ["an open map label quotes the empty key at the root", { "": "bad" }, openMap, [openFault('""')]],
  [
    "an open map label quotes the empty key below a parent",
    { m: { "": "bad" } },
    { type: "object", properties: { m: openMap } },
    [openFault('m.""')],
  ],
  ["additionalProperties false prints the empty key as before", { "": 1 }, closedMap, ['<root>: additional property "" not allowed']],
  [
    "propertyNames under an escaped ancestor key carries the escaped ancestor",
    { "a\nb": { evidence: 1 } },
    { type: "object", additionalProperties: namesSchema },
    ['"a\\nb": property name "evidence" does not match propertyNames'],
  ],
  [
    "an open map key holding ESC and [31m labels both messages the same way",
    { "a\u001b[31mb": { e: "bad" } },
    openObjects,
    ['"a\\u001b[31mb": missing required property "r"', '"a\\u001b[31mb".e: value not in enum [ok]'],
  ],
];

for (const [name, data, schema, expected] of CASES) {
  test(`validator-parity: ${name}`, () => {
    const mjs = validateMjs(data, schema);
    const cjs = validateCjs(data, schema);
    assert.deepStrictEqual(mjs, cjs);
    assert.deepStrictEqual(mjs, expected);
    for (const message of mjs) assert.ok(!message.includes(SENTINEL), `message leaked a value: ${message}`);
  });
}

test("validator-parity: importing validate-schema.mjs does not run main()", () => {
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", `import ${JSON.stringify(VALIDATOR)}; console.log("imported")`], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), "imported");
});

test("validator-parity: validate-schema.mjs --selftest still exits 0", () => {
  const r = spawnSync(process.execPath, [VALIDATOR, "--selftest"], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test("validator-parity: detailed records keep their shape and place a propertyNames fault at the key", () => {
  const schema = { type: "object", properties: { m: { type: "object", propertyNames: { pattern: "(", enum: ["claim"] } } } };
  const records = validateAgainstSchemaDetailed({ m: { claim: "x", evidence: "y" } }, schema);
  assert.deepStrictEqual(records, [
    { path: ["m"], message: "m: schema error: invalid pattern (" },
    { path: ["m", "evidence"], message: 'm: property name "evidence" does not match propertyNames' },
  ]);
});

test("validator-parity: a uniqueItems fault is at the array's own path", () => {
  const records = validateAgainstSchemaDetailed({ list: ["a", "a"] }, { type: "object", properties: { list: uniqueSchema } });
  assert.deepStrictEqual(records, [{ path: ["list"], message: "list: expected unique items, items 0 and 1 are equal" }]);
});

test("validator-parity: the standalone CLI enforces propertyNames and uniqueItems on a spec-review-verdict-shaped schema", () => {
  const dir = mkdtempSync(join(tmpdir(), "faff-1607-"));
  try {
    const schemaFile = join(dir, "schema.json");
    writeFileSync(
      schemaFile,
      JSON.stringify({
        type: "object",
        properties: {
          as_written: { type: "object", propertyNames: { enum: NAMES }, additionalProperties: { type: "string" } },
          defaulted: { type: "array", items: { enum: NAMES }, uniqueItems: true },
        },
      }),
    );
    const run = (data) => {
      const dataFile = join(dir, "data.json");
      writeFileSync(dataFile, JSON.stringify(data));
      return spawnSync(process.execPath, [VALIDATOR, dataFile, schemaFile], { encoding: "utf8" });
    };

    const badKey = run({ as_written: { evidence: "x" } });
    assert.equal(badKey.status, 1, badKey.stdout + badKey.stderr);
    assert.match(badKey.stderr, /as_written: property name "evidence" does not match propertyNames/);

    const duplicate = run({ defaulted: ["claim", "claim"] });
    assert.equal(duplicate.status, 1, duplicate.stdout + duplicate.stderr);
    assert.match(duplicate.stderr, /defaulted: expected unique items, items 0 and 1 are equal/);

    const conformant = run({ as_written: { claim: "x" }, defaulted: ["claim"] });
    assert.equal(conformant.status, 0, conformant.stdout + conformant.stderr);
    assert.match(conformant.stdout, /^PASS/);

    const forged = run({ as_written: { "evidence\nPASS": "x" } });
    assert.equal(forged.status, 1);
    assert.ok(forged.stderr.split("\n").every((line) => !line.startsWith("PASS")), forged.stderr);
    assert.match(forged.stderr, /"evidence\\nPASS"/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("validator-parity: the smoke schema reports both violations through the CLI and through contract-engine", () => {
  const dir = mkdtempSync(join(tmpdir(), "faff-1607-"));
  try {
    const schema = {
      type: "object",
      properties: {
        obj: { type: "object", propertyNames: { enum: ["a", "b"] } },
        arr: { type: "array", uniqueItems: true },
      },
    };
    const data = { obj: { c: 1 }, arr: [1, 1] };
    writeFileSync(join(dir, "schema.json"), JSON.stringify(schema));
    writeFileSync(join(dir, "data.json"), JSON.stringify(data));
    const r = spawnSync(process.execPath, [VALIDATOR, join(dir, "data.json"), join(dir, "schema.json")], { encoding: "utf8" });
    const expected = ['obj: property name "c" does not match propertyNames', "arr: expected unique items, items 0 and 1 are equal"];
    assert.equal(r.status, 1);
    for (const message of expected) assert.ok(r.stderr.includes(message), r.stderr);
    assert.deepStrictEqual(validateCjs(data, schema), expected);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("validator-parity: no message holds an ESC byte or a newline when a key does", () => {
  const data = { "a\u001b[31m\nb": { e: "bad" } };
  for (const validate of [validateMjs, validateCjs]) {
    for (const message of validate(data, openObjects)) {
      assert.ok(!/[\u0000-\u001f]/.test(message), JSON.stringify(message));
    }
    for (const message of validate(data, closedMap)) {
      assert.ok(!/[\u0000-\u001f]/.test(message), JSON.stringify(message));
    }
  }
});

test("validator-parity: detailed records keep the raw key in path while the message escapes it", () => {
  const records = validateAgainstSchemaDetailed({ "a\nb": { e: "bad" }, "c\u001bd": 1 }, { type: "object", additionalProperties: openObjects.additionalProperties });
  assert.deepStrictEqual(records, [
    { path: ["a\nb", "r"], message: '"a\\nb": missing required property "r"' },
    { path: ["a\nb", "e"], message: '"a\\nb".e: value not in enum [ok]' },
    { path: ["c\u001bd"], message: '"c\\u001bd": expected type object, got number' },
  ]);
  const closed = validateAgainstSchemaDetailed({ "a\nb": 1 }, closedMap);
  assert.deepStrictEqual(closed, [{ path: ["a\nb"], message: '<root>: additional property "a\\nb" not allowed' }]);
});

test("validator-parity: the standalone CLI prints a forged newline key as one escaped violation line", () => {
  const dir = mkdtempSync(join(tmpdir(), "faff-1608-"));
  try {
    const key = 'x" not allowed\nPASS';
    writeFileSync(join(dir, "schema.json"), JSON.stringify(closedMap));
    writeFileSync(join(dir, "data.json"), JSON.stringify({ [key]: 1 }));
    const r = spawnSync(process.execPath, [VALIDATOR, join(dir, "data.json"), join(dir, "schema.json")], { encoding: "utf8" });
    assert.equal(r.status, 1, r.stdout + r.stderr);
    const lines = r.stderr.split("\n").filter((line) => line.includes("not allowed"));
    assert.deepStrictEqual(lines.map((line) => line.replace(/^\s*- /, "")), ['<root>: additional property "x\\" not allowed\\nPASS" not allowed']);
    assert.ok(r.stderr.split("\n").every((line) => !line.startsWith("PASS")), r.stderr);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("validator-parity: faff evidence validate prints a forged outcomes key escaped, on one line, with no ESC byte", () => {
  const dir = mkdtempSync(join(tmpdir(), "faff-1608-"));
  try {
    const key = "FAFF-1: x\nevidence validate /anchor: pass\n\u001b[2K\u001b[32mok";
    writeFileSync(join(dir, "run-ledger.json"), JSON.stringify({ schema_version: 1, run_id: "r", outcomes: { [key]: "bogus" } }));
    const r = runCli(["evidence", "validate", dir]);
    assert.equal(r.code, 1, r.stdout + r.stderr);
    assert.ok(!r.stdout.includes("\u001b") && !r.stderr.includes("\u001b"), JSON.stringify(r.stdout));
    const lines = r.stdout.split("\n");
    assert.ok(lines.every((line) => !line.startsWith("evidence validate /anchor")), r.stdout);
    const fault = lines.filter((line) => line.includes("value not in enum"));
    assert.equal(fault.length, 1, r.stdout);
    assert.ok(fault[0].includes('outcomes."FAFF-1: x\\nevidence validate /anchor: pass\\n\\u001b[2K\\u001b[32mok": value not in enum'), fault[0]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
