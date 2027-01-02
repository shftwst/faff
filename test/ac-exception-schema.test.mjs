// FAFF-1620: the v0.4 vocabulary for an acceptance criterion left unmet by exception: the optional
// `text_sha256` and `exception` keys of an ac-checklist.json criterion row, the ac-exception-ratification.json
// record, and the ac-exception-ratification-stamp event type. Schema first: no writer emits any of them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { validateAgainstSchema as validateMjs } from "../plugin/skills/faff/contracts/validate-schema.mjs";
import { mkScopeRun } from "./helpers/evidence-anchor-fixtures.mjs";
import { runCli } from "./helpers/run-cli.mjs";

const require = createRequire(import.meta.url);
const REPO = join(dirname(fileURLToPath(import.meta.url)), "..");
const SRC = join(REPO, "verification", "evidence", "v0.4");
const BUNDLE = join(REPO, "plugin", "skills", "faff", "contracts", "evidence-v0.4");
const V03 = join(REPO, "verification", "evidence", "v0.3");
const V03_BUNDLE = join(REPO, "plugin", "skills", "faff", "contracts", "evidence-v0.3");
const TREES = [["verification/evidence/v0.4", SRC], ["plugin/skills/faff/contracts/evidence-v0.4", BUNDLE]];
const lib = (name) => require(`../plugin/skills/faff/bin/lib/${name}.js`);
const { DELIVERY_PROFILE } = lib("governance-profile");
const { validateAgainstSchema: validateCjs } = lib("contract-engine");
const { eventViolations } = lib("events");
const { classifySchemaChange, validateEvidenceDocument } = lib("evidence");
const { redactKnownSecrets, resolveKnownSecretValues } = lib("redact");

const readJson = (p) => JSON.parse(readFileSync(p, "utf8"));
const clone = (v) => JSON.parse(JSON.stringify(v));
const jsonLines = (p) => readFileSync(p, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
const example = (rel, root = SRC) => readJson(join(root, "schema", "examples", rel));
const schemaIn = (root, rel) => readJson(join(root, "schema", rel));

const STAMP_TYPE = "ac-exception-ratification-stamp";
const checklistSchema = schemaIn(SRC, "ac-checklist.schema.json");
const rowProps = checklistSchema.properties.criteria.items.properties;
const ratificationSchema = schemaIn(SRC, "ac-exception-ratification.schema.json");
const runEvent = schemaIn(SRC, "run-event.schema.json");
const byType = runEvent.discriminator.mapping["2"].discriminator.mapping;
const CHECKLIST = example("ac-checklist.example.json");
const RATIFICATION = example("ac-exception-ratification.example.json");
const INVALID_RATIFICATION = example("ac-exception-ratification.invalid.example.json");
const STAMP = example(`events/${STAMP_TYPE}.example.json`);
const INVALID_STAMP = example(`events/${STAMP_TYPE}.invalid.example.json`);
const EXCEPTED_ROW = CHECKLIST.criteria.find((row) => row.exception);
const ENTRY = RATIFICATION.ratifications[0];
const ENTRY_KEYS = ["ac_id", "text_sha256", "outcome", "subject", "decided_by", "role", "authentication", "reason", "decision_ref", "recorded_at"];
const ROOT_KEYS = ["schema_version", "issue", "ratifications"];

// The text digest as the spec words it: trimmed, each run of JavaScript whitespace as one space, UTF-8, SHA-256.
const textDigest = (text) => createHash("sha256").update(text.replace(/^\s+|\s+$/g, "").replace(/\s+/g, " "), "utf8").digest("hex");

// The two validator copies must agree on every document; returns their shared violation list.
function violations(doc, s) {
  const [fromMjs, fromCjs] = [validateMjs(doc, s), validateCjs(doc, s)];
  assert.deepEqual(fromMjs, fromCjs, "the two validator copies disagree");
  return fromMjs;
}

function withScratch(fn) {
  const root = mkdtempSync(join(tmpdir(), "faff-ac-exception-"));
  try { return fn(root); } finally { rmSync(root, { recursive: true, force: true }); }
}

// The changelog entry that starts with this heading, as one line of text; fails unless exactly one does.
function changelogEntry(readme, heading) {
  const entries = readme.slice(readme.indexOf("## Changelog")).split(/\n(?=- \*\*)/).filter((entry) => entry.startsWith(heading));
  assert.equal(entries.length, 1, `one changelog entry starts with ${heading}`);
  return entries[0].replace(/\s+/g, " ");
}

// A checklist whose only row is a copy of the excepted example row, changed by `edit`.
function checklistWith(edit) {
  const doc = { schema_version: 1, all_verified: false, criteria: [clone(EXCEPTED_ROW)] };
  edit(doc.criteria[0]);
  return doc;
}

// --- both trees -------------------------------------------------------------------------------

test("ac-exception: the two v0.4 trees hold the same new and changed files", () => {
  for (const rel of [
    "anchor-manifest.json",
    "schema/ac-checklist.schema.json",
    "schema/ac-exception-ratification.schema.json",
    `schema/events/${STAMP_TYPE}.schema.json`,
    "schema/run-event.schema.json",
    "schema/examples/ac-checklist.example.json",
    "schema/examples/ac-exception-ratification.example.json",
    "schema/examples/ac-exception-ratification.invalid.example.json",
    `schema/examples/events/${STAMP_TYPE}.example.json`,
    `schema/examples/events/${STAMP_TYPE}.invalid.example.json`,
    "schema/examples/anchor-manifest.example.json",
    "schema/examples/anchor-manifest.invalid.example.json",
    "anchor-manifest.md",
    "evidence-documents.md",
    "logs.md",
  ]) assert.equal(readFileSync(join(BUNDLE, rel), "utf8"), readFileSync(join(SRC, rel), "utf8"), rel);
});

test("ac-exception: v0.3 has neither the ratification file, the stamp, nor the new criterion row keys", () => {
  for (const root of [V03, V03_BUNDLE]) {
    assert.ok(!("ac-exception-ratification.json" in readJson(join(root, "anchor-manifest.json")).files));
    assert.ok(!existsSync(join(root, "schema", "ac-exception-ratification.schema.json")));
    assert.ok(!existsSync(join(root, "schema", "events", `${STAMP_TYPE}.schema.json`)));
    assert.ok(!("exception" in schemaIn(root, "ac-checklist.schema.json").properties.criteria.items.properties));
    assert.ok(!("text_sha256" in schemaIn(root, "ac-checklist.schema.json").properties.criteria.items.properties));
  }
  assert.ok(violations(STAMP, schemaIn(V03, "run-event.schema.json")).length > 0);
});

// --- the criterion row additions ----------------------------------------------------------------

test("ac-exception: the row example carries a text digest equal to the SHA-256 of its normalised text, and an exception", () => {
  assert.equal(EXCEPTED_ROW.passed, false);
  assert.match(EXCEPTED_ROW.ac_id, new RegExp(rowProps.ac_id.pattern));
  assert.equal(EXCEPTED_ROW.text_sha256, textDigest(EXCEPTED_ROW.ac));
  assert.equal(CHECKLIST.all_verified, false);
  assert.deepEqual(Object.keys(EXCEPTED_ROW.exception), ["justification", "built_instead", "recorded_at"]);
  assert.match(EXCEPTED_ROW.exception.justification, /\n/, "the example justification spans two lines");
});

test("ac-exception: the ratification example's text digest equals the digest of the excepted row in the checklist example", () => {
  assert.equal(ENTRY.text_sha256, textDigest(EXCEPTED_ROW.ac));
  assert.equal(ENTRY.ac_id, EXCEPTED_ROW.ac_id);
});

test("ac-exception: the text digest normalisation trims and collapses every run of whitespace, and nothing else", () => {
  assert.equal(textDigest("  a \t b\n\nc  "), textDigest("a b c"));
  assert.equal(textDigest("a\u00a0b"), textDigest("a b"));
  assert.notEqual(textDigest("A b"), textDigest("a b"));
  assert.notEqual(textDigest("e\u0301"), textDigest("\u00e9"));
});

test("ac-exception: both checklist schema copies accept the row example through both validators", () => {
  for (const [label, root] of TREES) {
    assert.deepEqual(violations(example("ac-checklist.example.json", root), schemaIn(root, "ac-checklist.schema.json")), [], label);
  }
});

test("ac-exception: text_sha256 accepts 64 lowercase hex characters and refuses 63, uppercase, null and a non-string", () => {
  for (const [label, root] of TREES) {
    const s = schemaIn(root, "ac-checklist.schema.json");
    for (const good of ["a".repeat(64), "0123456789abcdef".repeat(4)]) {
      assert.deepEqual(violations(checklistWith((row) => { row.text_sha256 = good; }), s), [], `${label} ${good}`);
    }
    for (const bad of ["a".repeat(63), "A".repeat(64), "a".repeat(65), null, 7]) {
      assert.ok(violations(checklistWith((row) => { row.text_sha256 = bad; }), s).length > 0, `${label} ${JSON.stringify(bad)}`);
    }
  }
});

test("ac-exception: a row without text_sha256 or exception still validates", () => {
  for (const [label, root] of TREES) {
    const s = schemaIn(root, "ac-checklist.schema.json");
    assert.deepEqual(violations(checklistWith((row) => { delete row.text_sha256; delete row.exception; }), s), [], label);
    assert.deepEqual(violations(checklistWith((row) => { delete row.exception; }), s), [], label);
  }
});

test("ac-exception: an exception needs justification, built_instead and recorded_at, and takes no other key", () => {
  for (const [label, root] of TREES) {
    const s = schemaIn(root, "ac-checklist.schema.json");
    for (const key of ["justification", "built_instead", "recorded_at"]) {
      const errors = violations(checklistWith((row) => { delete row.exception[key]; }), s);
      assert.deepEqual(errors, [`criteria[0].exception: missing required property "${key}"`], `${label} ${key}`);
    }
    const extra = violations(checklistWith((row) => { row.exception.approved = true; }), s);
    assert.equal(extra.length, 1, label);
    assert.match(extra[0], /additional property "approved" not allowed/);
    assert.ok(violations(checklistWith((row) => { row.exception = null; }), s).length > 0, `${label} a null exception`);
  }
});

test("ac-exception: justification and built_instead refuse whitespace only and accept several lines", () => {
  for (const key of ["justification", "built_instead"]) {
    for (const [label, root] of TREES) {
      const s = schemaIn(root, "ac-checklist.schema.json");
      for (const bad of ["", "   ", "\n\t \n", "\u00a0"]) {
        assert.ok(violations(checklistWith((row) => { row.exception[key] = bad; }), s).length > 0, `${label} ${key} ${JSON.stringify(bad)}`);
      }
      for (const good of ["one line", "line one\nline two\n", "\n\nstarts blank, then text"]) {
        assert.deepEqual(violations(checklistWith((row) => { row.exception[key] = good; }), s), [], `${label} ${key} ${JSON.stringify(good)}`);
      }
    }
  }
});

test("ac-exception: recorded_at on an exception takes an ISO 8601 date-time with Z or a numeric offset", () => {
  const s = checklistSchema;
  for (const good of ["2026-12-28T02:16:00.000Z", "2026-12-28T02:16:00Z", "2026-12-28T02:16:00+01:00"]) {
    assert.deepEqual(violations(checklistWith((row) => { row.exception.recorded_at = good; }), s), [], good);
  }
  for (const bad of ["2026-12-28", "28 December 2026", "2026-12-28T02:16:00", 5]) {
    assert.ok(violations(checklistWith((row) => { row.exception.recorded_at = bad; }), s).length > 0, JSON.stringify(bad));
  }
});

test("ac-exception: the schema leaves a row with an exception and passed true to the writer", () => {
  assert.deepEqual(violations(checklistWith((row) => { row.passed = true; }), checklistSchema), []);
  assert.deepEqual(violations(checklistWith((row) => { row.ac_id = null; }), checklistSchema), []);
});

test("ac-exception: the text patterns are unanchored and match a long value in under 5 ms", () => {
  assert.equal(rowProps.exception.properties.justification.pattern, "\\S");
  assert.equal(rowProps.exception.properties.built_instead.pattern, "\\S");
  const long = `${" ".repeat(64000)}\n`;
  for (const key of ["justification", "built_instead"]) {
    for (const [copy, validate] of [["validate-schema.mjs", validateMjs], ["contract-engine.js", validateCjs]]) {
      const doc = checklistWith((row) => { row.exception[key] = long; });
      const timings = [1, 2, 3].map(() => {
        const start = performance.now();
        assert.equal(validate(doc, checklistSchema).length, 1, `${key} through ${copy}`);
        return performance.now() - start;
      });
      assert.ok(Math.min(...timings) < 5, `${key} through ${copy}: ${Math.min(...timings).toFixed(3)} ms`);
    }
  }
});

test("ac-exception: the checklist description names FAFF-1622 as the writer and states what the writer requires", () => {
  const text = checklistSchema.description;
  assert.match(text, /\(FAFF-1622\)/);
  assert.match(text, /The writer \(FAFF-1622\), not this schema, enforces that/);
  assert.match(text, /`passed: false`, a non-null `ac_id`, and a `text_sha256` equal to the digest of its `ac` text/);
  assert.match(text, /an exception never turns a row into a pass/);
});

test("ac-exception: adding the two row keys is an additive schema change, and the new exception object is closed", () => {
  const base = clone(checklistSchema);
  delete base.properties.criteria.items.properties.text_sha256;
  delete base.properties.criteria.items.properties.exception;
  assert.deepEqual(classifySchemaChange(base, checklistSchema), { additive: true, reasons: [] });
  assert.deepEqual(classifySchemaChange(base, schemaIn(BUNDLE, "ac-checklist.schema.json")), { additive: true, reasons: [] });
  assert.equal(rowProps.exception.additionalProperties, false);
  assert.deepEqual(rowProps.exception.required, ["justification", "built_instead", "recorded_at"]);
  assert.equal(rowProps.text_sha256.type, "string");
  assert.ok(!checklistSchema.properties.criteria.items.required.includes("text_sha256"));
  assert.ok(!checklistSchema.properties.criteria.items.required.includes("exception"));
});

test("ac-exception: the checklist schema uses only keywords both validators enforce and the classifier reads", () => {
  const allowed = new Set(["type", "required", "properties", "enum", "additionalProperties", "items", "minItems", "maxItems", "pattern", "discriminator"]);
  const found = new Set();
  const visit = (node, at) => {
    for (const [key, value] of Object.entries(node)) {
      if (["$schema", "$id", "title", "description"].includes(key)) continue;
      found.add(key);
      if (key === "properties") for (const [name, sub] of Object.entries(value)) visit(sub, `${at}.${name}`);
      else if (key === "items") visit(value, `${at}[]`);
    }
  };
  visit(rowProps.exception, "exception");
  visit(rowProps.text_sha256, "text_sha256");
  assert.deepEqual([...found].filter((key) => !allowed.has(key)), []);
});

test("ac-exception: faff evidence write ac-checklist keeps text_sha256 and exception on a row", () => withScratch((root) => {
  const issue = "FAFF-1620";
  const runDir = join(root, ".faff", "runs", "run-20991231-000000-graft-FAFF-1620");
  mkdirSync(runDir, { recursive: true });
  const row = { ...clone(EXCEPTED_ROW), ac_id: "faff-1620#ac-1", verifications: [{ kind: "test", locator: "test/a.test.mjs::does A" }] };
  const written = runCli(["evidence", "write", "ac-checklist", "--run-dir", runDir, "--issue", issue], { input: JSON.stringify({ all_verified: false, criteria: [row] }), cwd: root });
  assert.equal(written.code, 0, written.stdout + written.stderr);
  const stored = readJson(join(runDir, issue, "ac-checklist.json"));
  assert.equal(stored.criteria.length, 1);
  assert.equal(stored.criteria[0].text_sha256, EXCEPTED_ROW.text_sha256, "text_sha256 is kept");
  assert.deepEqual(stored.criteria[0].exception, EXCEPTED_ROW.exception, "exception is kept");
  assert.equal(stored.criteria[0].ac_id, "faff-1620#ac-1");
}));

// --- the ratification file ---------------------------------------------------------------------

test("ac-exception-ratification: the schema carries its id, title, required keys and closed objects, with faff_version optional", () => {
  assert.equal(ratificationSchema.$id, "faff/evidence/v0.4/ac-exception-ratification");
  assert.equal(ratificationSchema.title, "<anchor-dir>/ac-exception-ratification.json");
  assert.deepEqual([...ratificationSchema.required].sort(), [...ROOT_KEYS].sort());
  assert.ok("faff_version" in ratificationSchema.properties && !ratificationSchema.required.includes("faff_version"));
  assert.deepEqual(ratificationSchema.properties.schema_version.enum, [1]);
  const entry = ratificationSchema.properties.ratifications.items;
  assert.deepEqual([...entry.required].sort(), [...ENTRY_KEYS].sort());
  assert.deepEqual(entry.properties.outcome.enum, ["ratified", "rejected"]);
  assert.deepEqual(entry.properties.role.enum, ["operator"]);
  assert.deepEqual(entry.properties.authentication.enum, ["self-declared"]);
  assert.deepEqual(entry.properties.subject.properties.kind.enum, ["ac-checklist"]);
  assert.equal(entry.properties.ac_id.pattern, rowProps.ac_id.pattern);
  assert.equal(ratificationSchema.properties.ratifications.minItems, 1);
  const reviewAcceptance = schemaIn(SRC, "review-acceptance.schema.json");
  for (const key of ["decided_by", "reason", "decision_ref", "recorded_at"]) assert.deepEqual(entry.properties[key], reviewAcceptance.properties[key], key);
  assert.equal(ratificationSchema.properties.issue.pattern, reviewAcceptance.properties.issue.pattern);
  const found = [];
  const visit = (node, at) => {
    if ([].concat(node.type ?? []).includes("object")) found.push([at, node.additionalProperties]);
    for (const [key, sub] of Object.entries(node.properties ?? {})) visit(sub, `${at}.${key}`);
    if (node.items) visit(node.items, `${at}[]`);
  };
  visit(ratificationSchema, "root");
  assert.deepEqual(found, [["root", false], ["root.ratifications[]", false], ["root.ratifications[].subject", false]]);
});

test("ac-exception-ratification: the valid example passes and the invalid example fails on its outcome, in both trees", () => {
  for (const [label, root] of TREES) {
    const s = schemaIn(root, "ac-exception-ratification.schema.json");
    assert.deepEqual(violations(example("ac-exception-ratification.example.json", root), s), [], label);
    const errors = violations(example("ac-exception-ratification.invalid.example.json", root), s);
    assert.equal(errors.length, 1, label);
    assert.match(errors[0], /^ratifications\[0\]\.outcome: /);
  }
  assert.equal(INVALID_RATIFICATION.ratifications[0].outcome, "waived");
  const restored = clone(INVALID_RATIFICATION);
  restored.ratifications[0].outcome = ENTRY.outcome;
  assert.deepEqual(restored, RATIFICATION);
});

test("ac-exception-ratification: each required key is required, and faff_version is not", () => {
  for (const key of ROOT_KEYS) {
    const doc = clone(RATIFICATION);
    delete doc[key];
    assert.deepEqual(violations(doc, ratificationSchema), [`<root>: missing required property "${key}"`], key);
  }
  for (const key of ENTRY_KEYS) {
    const doc = clone(RATIFICATION);
    delete doc.ratifications[0][key];
    assert.deepEqual(violations(doc, ratificationSchema), [`ratifications[0]: missing required property "${key}"`], key);
  }
  for (const key of ["kind", "sha256"]) {
    const doc = clone(RATIFICATION);
    delete doc.ratifications[0].subject[key];
    assert.deepEqual(violations(doc, ratificationSchema), [`ratifications[0].subject: missing required property "${key}"`], key);
  }
  const doc = clone(RATIFICATION);
  delete doc.faff_version;
  assert.deepEqual(violations(doc, ratificationSchema), []);
});

test("ac-exception-ratification: an unknown key is refused at the root, in an entry and in subject", () => {
  for (const add of [(d) => { d.extra = 1; }, (d) => { d.ratifications[0].extra = 1; }, (d) => { d.ratifications[0].subject.extra = 1; }]) {
    const doc = clone(RATIFICATION);
    add(doc);
    const errors = violations(doc, ratificationSchema);
    assert.equal(errors.length, 1);
    assert.match(errors[0], /additional property "extra" not allowed/);
  }
});

// One row per field: the value is put in a copy of the valid example, then the schema accepts or refuses it.
const TABLE = [
  ["schema_version", (d, v) => { d.schema_version = v; }, [1], [2, 0, "1"]],
  ["issue", (d, v) => { d.issue = v; }, ["FAFF-1", "gk-20261228-abc123"], ["", "FAFF-1/../x", "a..b"]],
  ["ratifications", (d, v) => { d.ratifications = v; }, [[ENTRY], [ENTRY, { ...ENTRY, outcome: "rejected" }]], [[]]],
  ["ac_id", (d, v) => { d.ratifications[0].ac_id = v; }, ["faff-1#ac-1", "faff-1620#done:2"], ["FAFF-1#ac-1", "faff-1#ac-0", "faff-1", "faff-1#ac-1 ", null]],
  ["text_sha256", (d, v) => { d.ratifications[0].text_sha256 = v; }, ["a".repeat(64)], ["a".repeat(63), "A".repeat(64), null]],
  ["outcome", (d, v) => { d.ratifications[0].outcome = v; }, ["ratified", "rejected"], ["waived", "restart", "", null]],
  ["subject.kind", (d, v) => { d.ratifications[0].subject.kind = v; }, ["ac-checklist"], ["review-verdict", ""]],
  ["subject.sha256", (d, v) => { d.ratifications[0].subject.sha256 = v; }, ["a".repeat(64)], ["a".repeat(63), "A".repeat(64), null]],
  ["decided_by", (d, v) => { d.ratifications[0].decided_by = v; }, ["Ada Lovelace <ada@example.com>"], ["Ada Lovelace", "<ada@example.com>", "Ada\nLovelace <ada@example.com>"]],
  ["role", (d, v) => { d.ratifications[0].role = v; }, ["operator"], ["builder", "reviewer"]],
  ["authentication", (d, v) => { d.ratifications[0].authentication = v; }, ["self-declared"], ["signed", "verified"]],
  ["reason", (d, v) => { d.ratifications[0].reason = v; }, ["one line with a visible character"], ["", "   ", "line one\nline two"]],
  ["decision_ref", (d, v) => { d.ratifications[0].decision_ref = v; }, [null, "https://linear.app/shftwst/issue/FAFF-1#comment-1"], ["", "   ", "a\nb"]],
  ["recorded_at", (d, v) => { d.ratifications[0].recorded_at = v; }, ["2026-12-28T02:16:00.000Z", "2026-12-28T02:16:00+01:00"], ["2026-12-28", "28 December 2026"]],
  ["faff_version", (d, v) => { d.faff_version = v; }, ["0.49.0", "unknown"], [49]],
];

for (const [field, put, accepts, rejects] of TABLE) {
  test(`ac-exception-ratification: ${field} accepts and rejects the documented values`, () => {
    for (const value of accepts) {
      const doc = clone(RATIFICATION);
      put(doc, value);
      assert.deepEqual(violations(doc, ratificationSchema), [], `${field} accepts ${JSON.stringify(value)}`);
    }
    for (const value of rejects) {
      const doc = clone(RATIFICATION);
      put(doc, value);
      assert.ok(violations(doc, ratificationSchema).length > 0, `${field} rejects ${JSON.stringify(value)}`);
    }
  });
}

test("ac-exception-ratification: the schema leaves a repeated ac_id to the writer", () => {
  const doc = clone(RATIFICATION);
  doc.ratifications = [ENTRY, { ...ENTRY, outcome: "rejected" }, ENTRY];
  assert.deepEqual(violations(doc, ratificationSchema), []);
});

test("ac-exception-ratification: the schema description names the writer, the limit and the rules only the writer enforces", () => {
  const text = ratificationSchema.description;
  assert.match(text, /the ratification writer \(FAFF-1624\), a command run at a terminal/);
  assert.match(text, /`ac-exception-ratification-stamp` event/);
  assert.match(text, /latest stamp for an issue is the one that counts/);
  assert.match(text, /The record is self-declared/);
  assert.match(text, /nothing stops a builder writing both an exception and its ratification/);
  assert.match(text, /No merge path reads this file until FAFF-1624/);
  assert.match(text, /FAFF-1499/);
  assert.match(text, /for each `ac_id` the last entry in `ratifications` is the one that counts/);
  assert.match(text, /The writer, not this schema, enforces that/);
  for (const rule of [
    "`issue` names the run directory's issue",
    "each entry names a row that carries an exception",
    "`text_sha256` and `subject.sha256` are the digests the writer read",
    "entries are appended and never edited or removed",
    "`reason` and `decision_ref` hold no known secret value and a URL `decision_ref` has no query string",
  ]) assert.ok(text.includes(rule), rule);
});

test("ac-exception-ratification: validateEvidenceDocument finds the bundled manifest entry and checks the record", () => {
  assert.deepEqual(validateEvidenceDocument("ac-exception-ratification.json", RATIFICATION), { ok: true, violations: [] });
  const refused = validateEvidenceDocument("ac-exception-ratification.json", INVALID_RATIFICATION);
  assert.equal(refused.ok, false);
  assert.deepEqual(refused.violations.map((v) => v.path), [["ratifications", 0, "outcome"]]);
});

// --- the manifest ------------------------------------------------------------------------------

test("ac-exception-ratification: both v0.4 manifests list the file directly after review-acceptance.json", () => {
  for (const [label, root] of TREES) {
    const manifest = readJson(join(root, "anchor-manifest.json"));
    const names = Object.keys(manifest.files);
    assert.equal(names.indexOf("ac-exception-ratification.json"), names.indexOf("review-acceptance.json") + 1, label);
    assert.deepEqual(manifest.files["ac-exception-ratification.json"], { schema: "schema/ac-exception-ratification.schema.json", format: "json", versioned_by: "field" }, label);
    assert.deepEqual(violations(manifest, schemaIn(root, "anchor-manifest.schema.json")), [], label);
    for (const entry of Object.values(manifest.files)) assert.ok(existsSync(join(root, entry.schema)), `${label}: ${entry.schema}`);
  }
});

test("ac-exception-ratification: the manifest example equals the manifest and its invalid twin differs only in the format of events.jsonl", () => {
  for (const [label, root] of TREES) {
    const manifestText = readFileSync(join(root, "anchor-manifest.json"), "utf8");
    assert.equal(readFileSync(join(root, "schema", "examples", "anchor-manifest.example.json"), "utf8"), manifestText, label);
    const invalid = schemaIn(root, "examples/anchor-manifest.invalid.example.json");
    assert.equal(invalid.files["events.jsonl"].format, "csv", label);
    invalid.files["events.jsonl"].format = "jsonl";
    assert.deepEqual(invalid, JSON.parse(manifestText), label);
  }
});

test("ac-exception-ratification: the manifest page names every entry and states the manifest's count, 16 of them copied by the mint", () => {
  for (const [label, root] of TREES) {
    const page = readFileSync(join(root, "anchor-manifest.md"), "utf8");
    const manifest = readJson(join(root, "anchor-manifest.json"));
    const rows = page.split("\n").filter((line) => /^\| `[^`]+` \| `schema\//.test(line));
    assert.deepEqual(rows.map((line) => line.split("|")[1].trim().replace(/`/g, "")).sort(), Object.keys(manifest.files).sort(), label);
    const text = page.replace(/\s+/g, " ");
    assert.ok(text.includes(`The manifest names ${Object.keys(manifest.files).length} files, and the per-PR mint can place 16 of them`), label);
    assert.match(text, /`ac-exception-ratification\.json` until FAFF-1624 adds its writer/, label);
  }
});

// --- the stamp event ---------------------------------------------------------------------------

test("ac-exception-ratification-stamp: the delivery profile lists it directly after review-acceptance-stamp, as an issue-scoped type", () => {
  for (const list of [DELIVERY_PROFILE.event_types, DELIVERY_PROFILE.issue_scoped_types]) {
    assert.equal(list[list.indexOf("review-acceptance-stamp") + 1], STAMP_TYPE);
  }
  assert.equal(DELIVERY_PROFILE.event_types.length, 30);
});

test("ac-exception-ratification-stamp: the composed v0.4 schema maps 30 schema-2 types, and the composed v0.3 schema does not contain it", () => {
  assert.deepEqual(Object.keys(byType), DELIVERY_PROFILE.event_types);
  assert.equal(Object.keys(byType).length, 30);
  assert.equal(Object.keys(byType).at(-1), STAMP_TYPE);
  const v03Types = schemaIn(V03, "run-event.schema.json").discriminator.mapping["2"].discriminator.mapping;
  assert.ok(!(STAMP_TYPE in v03Types));
  assert.ok(!JSON.stringify(schemaIn(V03, "run-event.schema.json")).includes(STAMP_TYPE));
  assert.ok(!JSON.stringify(schemaIn(V03_BUNDLE, "run-event.schema.json")).includes(STAMP_TYPE));
  const schema1Types = runEvent.discriminator.mapping["1"].properties.type.enum;
  assert.ok(!schema1Types.includes(STAMP_TYPE));
});

test("ac-exception-ratification-stamp: the source schema equals the review acceptance stamp schema apart from its id, title, description and type name", () => {
  const stamp = schemaIn(SRC, `events/${STAMP_TYPE}.schema.json`);
  const reviewStamp = schemaIn(SRC, "events/review-acceptance-stamp.schema.json");
  assert.equal(stamp.$id, `faff/evidence/v0.4/events/${STAMP_TYPE}`);
  assert.equal(stamp.title, `events.jsonl schema-2 record, type ${STAMP_TYPE}`);
  assert.match(stamp.description, /The ratification writer \(FAFF-1624\): appended after ac-exception-ratification\.json lands/);
  assert.deepEqual(stamp.properties.type.enum, [STAMP_TYPE]);
  const normalise = (s) => {
    const copy = clone(s);
    for (const key of ["$id", "title", "description"]) delete copy[key];
    copy.properties.type.enum = ["<type>"];
    return copy;
  };
  assert.deepEqual(normalise(stamp), normalise(reviewStamp));
  const mapped = byType[STAMP_TYPE];
  assert.ok(mapped.required.includes("issue") && mapped.required.includes("data"));
  assert.equal(mapped.additionalProperties, false);
  assert.equal(mapped.properties.data.additionalProperties, false);
  assert.deepEqual(mapped.properties.data.required, ["issue", "sha256"]);
  assert.equal(mapped.properties.data.properties.sha256.pattern, "^[0-9a-f]{64}$");
});

test("ac-exception-ratification-stamp: the composed schema accepts the example and refuses a broken line", () => {
  assert.deepEqual(violations(STAMP, runEvent), []);
  assert.ok(violations(INVALID_STAMP, runEvent).length > 0, "the invalid example");
  assert.equal(INVALID_STAMP.data.sha256, "NOT-A-DIGEST");
  const broken = [
    ["an empty data.issue", (d) => { d.data.issue = ""; }],
    ["a 63-character digest", (d) => { d.data.sha256 = "b".repeat(63); }],
    ["an uppercase digest", (d) => { d.data.sha256 = "B".repeat(64); }],
    ["an extra data key", (d) => { d.data.extra = 1; }],
    ["a missing top-level issue", (d) => { delete d.issue; }],
    ["a missing data", (d) => { delete d.data; }],
    ["a missing prev", (d) => { delete d.prev; }],
    ["a schema-1 line", (d) => { d.schema = 1; delete d.prev; }],
  ];
  for (const [label, edit] of broken) {
    const doc = clone(STAMP);
    edit(doc);
    assert.ok(violations(doc, runEvent).length > 0, label);
  }
});

test("ac-exception-ratification-stamp: the line validator accepts a stamp line and requires its issue", () => {
  assert.deepEqual(eventViolations({ ...STAMP, seq: 0 }, true), []);
  const { issue: _issue, ...withoutIssue } = { ...STAMP, seq: 0 };
  assert.deepEqual(eventViolations(withoutIssue, true), [`type '${STAMP_TYPE}' is issue-scoped but missing required field 'issue'`]);
});

test("ac-exception-ratification-stamp: the log page lists it with a required issue and data keys issue and sha256", () => {
  for (const [label, root] of TREES) {
    assert.match(readFileSync(join(root, "logs.md"), "utf8"), /^\| `ac-exception-ratification-stamp` \| required \| `issue`\*, `sha256`\* \| none \|$/m, label);
  }
});

// --- the documentation -------------------------------------------------------------------------

test("ac-exception: evidence-documents.md describes the row additions, the file, the binding rule and the waive mapping, in both trees", () => {
  for (const [label, root] of TREES) {
    const documents = readFileSync(join(root, "evidence-documents.md"), "utf8");
    assert.match(documents, /^\| `ac-exception-ratification\.json` \| `ac-exception-ratification` \| .*FAFF-1624 \| FAFF-1620 \|$/m, label);

    const rows = documents.slice(documents.indexOf("### Unmet criteria and their text digest"), documents.indexOf("New AC checklists carry"));
    assert.ok(rows.length > 0, `${label}: the row additions sit before the completion flags`);
    const rowText = rows.replace(/\s+/g, " ");
    for (const fact of ["`text_sha256`", "`exception`", "`justification`", "`built_instead`", "`recorded_at`", "lowercase hex SHA-256", "replacing every run of whitespace", "no Unicode normalisation and no case folding", "never `null`", "An exception never turns a row into a pass", "`all_verified` stays false", "FAFF-1622"]) {
      assert.ok(rowText.includes(fact), `${label}: ${fact}`);
    }

    const section = documents.slice(documents.indexOf("## `ac-exception-ratification.json`"), documents.indexOf("## AI tool verification"));
    assert.ok(section.length > 0, `${label}: the file section sits before the AI tool verification section`);
    const text = section.replace(/\s+/g, " ");
    for (const field of ["issue", "ratifications", "ratifications[].ac_id", "ratifications[].text_sha256", "ratifications[].outcome", "ratifications[].subject.kind", "ratifications[].decided_by", "ratifications[].role", "ratifications[].reason", "ratifications[].decision_ref", "ratifications[].recorded_at", "faff_version"]) {
      assert.ok(section.includes(`\`${field}`), `${label}: ${field}`);
    }
    for (const fact of [
      "enforced by the writer, not the schema", "SHA-256 of the exact bytes written", "latest stamp for an issue is the one that counts",
      "never to the branch head", "Checklist digest", "Text digest",
      "its `ac_id` equals the row's `ac_id`, its `text_sha256` equals the row's `text_sha256`, and its `subject.sha256` equals the digest of the `ac-checklist.json` in the same anchor",
      "the last entry in `ratifications` is the one that counts", "A rejected or non-matching entry accepts nothing",
      "Mapping onto the Commissaire `waive` decision", "`waiver.scope`", "`waiver.expires_at`", "`decider.authority`", "`independence`", "`authentication.proof`",
      "self-declared", "Nothing stops a builder writing both an exception and its ratification", "No merge path reads the file until FAFF-1624", "FAFF-1499",
      "does not call additive",
    ]) assert.ok(text.includes(fact), `${label}: ${fact}`);
  }
});

test("ac-exception: the evidence README has a dated v0.4 changelog entry for FAFF-1620", () => {
  const readme = readFileSync(join(REPO, "verification", "evidence", "README.md"), "utf8");
  const entry = changelogEntry(readme, "- **v0.4, 2027-01-01 (FAFF-1620).**");
  for (const fact of [
    "optional `text_sha256` and `exception` keys", "optional `ac-exception-ratification.json`", "18th manifest entry", "`ac-exception-ratification-stamp` event type (30 event types)",
    "Schema first: no writer emits the keys, the file or the event yet", "FAFF-1622", "FAFF-1623", "FAFF-1624",
    "additive under `classifySchemaChange` and land in place", "schema first, writer second, line validator updated with the schema",
    "every committed anchor that validated still gives the same result", "v0.3 is unchanged",
  ]) assert.ok(entry.toLowerCase().includes(fact.toLowerCase()), fact);
});

// --- the examples ------------------------------------------------------------------------------

test("ac-exception: the new examples are synthetic in both v0.4 trees", () => {
  const secrets = resolveKnownSecretValues();
  for (const [label, root] of TREES) {
    for (const rel of ["ac-checklist.example.json", "ac-exception-ratification.example.json", "ac-exception-ratification.invalid.example.json", `events/${STAMP_TYPE}.example.json`, `events/${STAMP_TYPE}.invalid.example.json`]) {
      const text = readFileSync(join(root, "schema", "examples", rel), "utf8");
      const where = `${label}/${rel}`;
      assert.deepEqual(redactKnownSecrets(JSON.parse(text), secrets), JSON.parse(text), where);
      assert.ok(!/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/.test(text), `${where}: a UUID`);
      assert.ok(!/\.local|\.lan|\/Users\/|\/home\//.test(text), `${where}: a host name or home path`);
      const runIds = new Set(text.match(/run-\d{8}-\d{6}-[\w-]+/g) ?? []);
      assert.deepEqual([...runIds].filter((id) => id !== "run-20260101-000000-example"), [], `${where}: a run id`);
      for (const email of text.match(/[\w.+-]+@[\w.-]+/g) ?? []) assert.ok(email.endsWith("@example.com"), `${where}: ${email}`);
    }
  }
});

// --- the commands, as section 5 of the spec runs them ---------------------------------------------

test("ac-exception: evidence validate passes a directory holding only the valid ratification file", () => withScratch((dir) => {
  copyFileSync(join(SRC, "schema", "examples", "ac-exception-ratification.example.json"), join(dir, "ac-exception-ratification.json"));
  const r = runCli(["evidence", "validate", dir, "--json"]);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  const report = JSON.parse(r.stdout);
  assert.equal(report.status, "pass");
  assert.deepEqual(report.files.map((f) => [f.path, f.status]), [["ac-exception-ratification.json", "ok"]]);
}));

test("ac-exception: evidence validate fails a ratification file whose outcome is waived and names the outcome field", () => withScratch((dir) => {
  copyFileSync(join(SRC, "schema", "examples", "ac-exception-ratification.invalid.example.json"), join(dir, "ac-exception-ratification.json"));
  const r = runCli(["evidence", "validate", dir, "--json"]);
  assert.equal(r.code, 1, r.stdout + r.stderr);
  const report = JSON.parse(r.stdout);
  assert.equal(report.status, "fail");
  assert.deepEqual(report.files.map((f) => [f.path, f.status]), [["ac-exception-ratification.json", "fail"]]);
  assert.match(r.stdout, /outcome/);
  const text = runCli(["evidence", "validate", dir]);
  assert.equal(text.code, 1, text.stdout + text.stderr);
  assert.match(text.stdout + text.stderr, /outcome/);
}));

test("ac-exception: evidence validate passes a checklist whose row carries passed false, an ac_id, a text_sha256 and an exception", () => withScratch((dir) => {
  writeFileSync(join(dir, "ac-checklist.json"), JSON.stringify({ schema_version: 1, all_verified: false, criteria: [EXCEPTED_ROW] }));
  const r = runCli(["evidence", "validate", dir, "--json"]);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.deepEqual(JSON.parse(r.stdout).files.map((f) => [f.path, f.status]), [["ac-checklist.json", "ok"]]);
}));

test("ac-exception: evidence validate fails a checklist whose exception has an extra key", () => withScratch((dir) => {
  const row = clone(EXCEPTED_ROW);
  row.exception.approved = true;
  writeFileSync(join(dir, "ac-checklist.json"), JSON.stringify({ schema_version: 1, all_verified: false, criteria: [row] }));
  const r = runCli(["evidence", "validate", dir, "--json"]);
  assert.equal(r.code, 1, r.stdout + r.stderr);
  assert.deepEqual(JSON.parse(r.stdout).files.map((f) => [f.path, f.status]), [["ac-checklist.json", "fail"]]);
}));

test("ac-exception: evidence validate passes a directory holding the checklist and the ratification file together", () => withScratch((dir) => {
  writeFileSync(join(dir, "ac-checklist.json"), JSON.stringify(CHECKLIST));
  copyFileSync(join(SRC, "schema", "examples", "ac-exception-ratification.example.json"), join(dir, "ac-exception-ratification.json"));
  const r = runCli(["evidence", "validate", dir, "--json"]);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.equal(JSON.parse(r.stdout).status, "pass");
}));

// --- the integration smoke test ---------------------------------------------------------------

test("ac-exception-ratification-stamp: events append takes a well-formed stamp payload and refuses one without an issue, and validate passes the log", () => withScratch((root) => {
  const { runDir, runName } = mkScopeRun(root, { admitted: ["FAFF-1"] });
  const payload = { phase: "build", type: STAMP_TYPE, issue: "FAFF-1", data: { issue: "FAFF-1", sha256: "b".repeat(64) } };
  const appended = runCli(["events", "append", "--run", runName], { cwd: root, input: JSON.stringify(payload) });
  assert.equal(appended.code, 0, appended.stdout + appended.stderr);
  const last = jsonLines(join(runDir, "events.jsonl")).at(-1);
  assert.deepEqual([last.schema, last.type, last.issue, last.data], [2, STAMP_TYPE, "FAFF-1", payload.data]);
  const { issue: _issue, ...withoutIssue } = payload;
  const refused = runCli(["events", "append", "--run", runName], { cwd: root, input: JSON.stringify(withoutIssue) });
  assert.equal(refused.code, 1, refused.stdout + refused.stderr);
  assert.match(refused.stderr, /issue-scoped but missing required field 'issue'/);
  assert.equal(jsonLines(join(runDir, "events.jsonl")).at(-1).seq, last.seq);

  const dir = join(root, "anchor");
  mkdirSync(dir);
  writeFileSync(join(dir, "ac-checklist.json"), JSON.stringify(CHECKLIST));
  copyFileSync(join(SRC, "schema", "examples", "ac-exception-ratification.example.json"), join(dir, "ac-exception-ratification.json"));
  const documents = runCli(["evidence", "validate", dir], { cwd: root });
  assert.equal(documents.code, 0, documents.stdout + documents.stderr);
  const log = runCli(["events", "validate", "--file", join(runDir, "events.jsonl")], { cwd: root });
  assert.equal(log.code, 0, log.stdout + log.stderr);
}));

test("ac-exception-ratification-stamp: events validate accepts the example line with its seq set to 0 and refuses it without its issue", () => withScratch((dir) => {
  const file = join(dir, "events.jsonl");
  writeFileSync(file, JSON.stringify({ ...STAMP, seq: 0 }) + "\n");
  const accepted = runCli(["events", "validate", "--file", file]);
  assert.equal(accepted.code, 0, accepted.stdout + accepted.stderr);
  const { issue: _issue, ...withoutIssue } = { ...STAMP, seq: 0 };
  writeFileSync(file, JSON.stringify(withoutIssue) + "\n");
  const refused = runCli(["events", "validate", "--file", file]);
  assert.equal(refused.code, 1, refused.stdout + refused.stderr);
  assert.match(refused.stderr, new RegExp(`type '${STAMP_TYPE}' is issue-scoped but missing required field 'issue'`));
}));
