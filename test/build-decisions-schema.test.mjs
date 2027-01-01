// FAFF-1627: the v0.4 build decisions record (build-decisions.json): a build's answers to the open
// questions of its committed spec and its decisions outside the acceptance criteria. Schema first;
// FAFF-1621 adds the writer.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { validateAgainstSchema as validateMjs } from "../plugin/skills/faff/contracts/validate-schema.mjs";
import { runCli } from "./helpers/run-cli.mjs";

const require = createRequire(import.meta.url);
const REPO = join(dirname(fileURLToPath(import.meta.url)), "..");
const SRC = join(REPO, "verification", "evidence", "v0.4");
const BUNDLE = join(REPO, "plugin", "skills", "faff", "contracts", "evidence-v0.4");
const V03 = join(REPO, "verification", "evidence", "v0.3");
const TREES = [["verification/evidence/v0.4", SRC], ["plugin/skills/faff/contracts/evidence-v0.4", BUNDLE]];
const { validateAgainstSchema: validateCjs } = require("../plugin/skills/faff/bin/lib/contract-engine.js");

const readJson = (p) => JSON.parse(readFileSync(p, "utf8"));
const clone = (v) => JSON.parse(JSON.stringify(v));
const example = (rel) => readJson(join(SRC, "schema", "examples", rel));
const schemaIn = (root, rel) => readJson(join(root, "schema", rel));

const schema = schemaIn(SRC, "build-decisions.schema.json");
const RECORD = example("build-decisions.example.json");
const INVALID_RECORD = example("build-decisions.invalid.example.json");
const ROOT_KEYS = ["schema_version", "issue", "spec_sha256", "punts", "decisions"];
const PUNT_KEYS = ["topic", "answer", "reason", "evidence", "answered_by", "mode", "recorded_at"];
const DECISION_KEYS = ["decision", "reason", "within_bounds", "made_by", "mode", "recorded_at"];

// The two validator copies must agree on every document; returns their shared violation list.
function violations(doc, s = schema) {
  const [fromMjs, fromCjs] = [validateMjs(doc, s), validateCjs(doc, s)];
  assert.deepEqual(fromMjs, fromCjs, "the two validator copies disagree");
  return fromMjs;
}

function withScratch(fn) {
  const root = mkdtempSync(join(tmpdir(), "faff-build-decisions-"));
  try { return fn(root); } finally { rmSync(root, { recursive: true, force: true }); }
}

// A copy of the valid record changed by `edit`.
const changed = (edit) => { const doc = clone(RECORD); edit(doc); return doc; };

// --- manifest and bundled copy ------------------------------------------------------------

test("build-decisions: both v0.4 manifests hold the entry and the schema file exists in both trees", () => {
  for (const [label, root] of TREES) {
    const manifest = readJson(join(root, "anchor-manifest.json"));
    assert.deepEqual(manifest.files["build-decisions.json"], { schema: "schema/build-decisions.schema.json", format: "json", versioned_by: "field" }, label);
    assert.deepEqual(violations(manifest, schemaIn(root, "anchor-manifest.schema.json")), [], label);
    assert.ok(existsSync(join(root, "schema", "build-decisions.schema.json")), label);
  }
});

test("build-decisions: the manifest examples follow the manifest", () => {
  for (const [label, root] of TREES) {
    const manifestText = readFileSync(join(root, "anchor-manifest.json"), "utf8");
    assert.equal(readFileSync(join(root, "schema", "examples", "anchor-manifest.example.json"), "utf8"), manifestText, label);
    const invalid = schemaIn(root, "examples/anchor-manifest.invalid.example.json");
    invalid.files["events.jsonl"].format = "jsonl";
    assert.deepEqual(invalid, JSON.parse(manifestText), label);
  }
});

test("build-decisions: the v0.4 manifest page and the documents page describe the record in both trees", () => {
  for (const [label, root] of TREES) {
    const manifestPage = readFileSync(join(root, "anchor-manifest.md"), "utf8");
    assert.match(manifestPage, /^\| `build-decisions\.json` \| `schema\/build-decisions\.schema\.json` \| json \| field \|$/m, label);
    assert.match(manifestPage.replace(/\s+/g, " "), /or `build-decisions\.json` until FAFF-1621 adds its writer/, label);

    const documents = readFileSync(join(root, "evidence-documents.md"), "utf8");
    assert.match(documents, /^\| `build-decisions\.json` \| `build-decisions` \| none yet; FAFF-1621 \| FAFF-1621 \|$/m, label);
    const start = documents.indexOf("## `build-decisions.json`");
    assert.ok(start >= 0, label);
    const next = documents.indexOf("\n## ", start + 1);
    const section = documents.slice(start, next === -1 ? undefined : next);
    for (const field of [...ROOT_KEYS, ...PUNT_KEYS, ...DECISION_KEYS, "faff_version"]) assert.ok(section.includes(`\`${field}\``), `${label}: ${field}`);
    const text = section.replace(/\s+/g, " ");
    assert.match(text, /Route to an answer/, label);
    assert.match(text, /enforced by the writer, not the schema/, label);
    assert.match(text, /self-declared/, label);
    assert.match(text, /FAFF-1499/, label);
    assert.match(text, /never a verdict/, label);
  }
});

test("build-decisions: the evidence README has a dated changelog entry", () => {
  const readme = readFileSync(join(REPO, "verification", "evidence", "README.md"), "utf8");
  const entries = readme.slice(readme.indexOf("## Changelog")).split(/\n(?=- \*\*)/).filter((entry) => entry.startsWith("- **v0.4, 2027-01-01 (FAFF-1627).**"));
  assert.equal(entries.length, 1);
  const entry = entries[0].replace(/\s+/g, " ");
  for (const fact of ["optional `build-decisions.json`", "Schema-first: no writer emits the file yet", "FAFF-1621", "additive in place", "adds no event type", "v0.3 is unchanged"]) {
    assert.ok(entry.includes(fact), fact);
  }
});

test("build-decisions: v0.3 does not have the record", () => {
  assert.ok(!("build-decisions.json" in readJson(join(V03, "anchor-manifest.json")).files));
  assert.ok(!existsSync(join(V03, "schema", "build-decisions.schema.json")));
});

// --- the schema ---------------------------------------------------------------------------

test("build-decisions: the schema carries its id and title, and closes every object", () => {
  assert.equal(schema.$id, "faff/evidence/v0.4/build-decisions");
  assert.equal(schema.title, "<anchor-dir>/build-decisions.json");
  assert.deepEqual([...schema.required].sort(), [...ROOT_KEYS].sort());
  assert.ok("faff_version" in schema.properties && !schema.required.includes("faff_version"));
  assert.deepEqual(schema.properties.schema_version.enum, [1]);
  const punt = schema.properties.punts.items;
  const decision = schema.properties.decisions.items;
  assert.deepEqual([...punt.required].sort(), [...PUNT_KEYS].sort());
  assert.deepEqual([...decision.required].sort(), [...DECISION_KEYS].sort());
  for (const node of [schema, punt, decision]) assert.equal(node.additionalProperties, false);
  assert.deepEqual(punt.properties.answered_by.enum, ["build", "operator", "decisions-register"]);
  assert.deepEqual(decision.properties.made_by.enum, ["build", "operator"]);
  assert.deepEqual(punt.properties.mode.enum, ["interactive", "automated"]);
  assert.deepEqual(decision.properties.mode.enum, ["interactive", "automated"]);
});

test("build-decisions: the schema description names the writer, the writer's rules, the limit and what the record never does", () => {
  const text = schema.description.replace(/\s+/g, " ");
  for (const fact of ["FAFF-1621", "never a verdict", "docs/decisions.md", "self-declared", "FAFF-1499", "`issue` names the run directory's issue", "`spec_sha256` equals `committed_sha256`", "`mode` matches the build", "appears at most once", "`answered_by: decisions-register`", "no known secret value"]) {
    assert.ok(text.includes(fact), fact);
  }
});

test("build-decisions: the schema uses only the keywords both validator copies enforce", () => {
  const allowed = new Set(["$schema", "$id", "title", "description", "type", "required", "properties", "enum", "additionalProperties", "items", "pattern"]);
  const used = new Set();
  const walk = (node) => {
    for (const key of Object.keys(node)) used.add(key);
    for (const child of Object.values(node.properties ?? {})) walk(child);
    if (node.items) walk(node.items);
  };
  walk(schema);
  assert.deepEqual([...used].filter((key) => !allowed.has(key)), []);
});

// --- the examples -------------------------------------------------------------------------

test("build-decisions: the valid example passes and the invalid example fails on answered_by, in both trees", () => {
  for (const [label, root] of TREES) {
    const s = schemaIn(root, "build-decisions.schema.json");
    assert.deepEqual(violations(readJson(join(root, "schema", "examples", "build-decisions.example.json")), s), [], label);
    const found = violations(readJson(join(root, "schema", "examples", "build-decisions.invalid.example.json")), s);
    assert.ok(found.length > 0 && found.some((v) => JSON.stringify(v).includes("answered_by")), label);
  }
  assert.equal(INVALID_RECORD.punts[0].answered_by, "person");
  const repaired = clone(INVALID_RECORD);
  repaired.punts[0].answered_by = RECORD.punts[0].answered_by;
  assert.deepEqual(repaired, RECORD);
});

test("build-decisions: the valid example holds one punt entry for each route, a decision entry and a multi-line answer", () => {
  const routes = RECORD.punts.map((p) => `${p.answered_by}/${p.mode}`).sort();
  assert.deepEqual(routes, ["build/automated", "build/interactive", "decisions-register/automated", "operator/interactive"]);
  assert.ok(RECORD.decisions.length >= 1);
  assert.ok(RECORD.punts.some((p) => p.answer.includes("\n")));
  const register = RECORD.punts.find((p) => p.answered_by === "decisions-register");
  assert.ok(register.evidence.length >= 1);
});

test("build-decisions: the examples are synthetic and the bundled copies equal the sources", () => {
  for (const name of ["build-decisions.example.json", "build-decisions.invalid.example.json"]) {
    const text = readFileSync(join(SRC, "schema", "examples", name), "utf8");
    assert.equal(readFileSync(join(BUNDLE, "schema", "examples", name), "utf8"), text, name);
    assert.ok(!/@|\/Users\/|\/home\/|\.local|\.lan/.test(text), `${name}: a real-looking name, email or path`);
    assert.ok(!/run-\d{8}-\d{6}/.test(text), `${name}: a run id`);
  }
  assert.equal(readFileSync(join(BUNDLE, "schema", "build-decisions.schema.json"), "utf8"), readFileSync(join(SRC, "schema", "build-decisions.schema.json"), "utf8"));
  assert.equal(RECORD.issue, "EX-1");
});

// --- valid variations ---------------------------------------------------------------------

test("build-decisions: empty punts, decisions and evidence lists pass", () => {
  assert.deepEqual(violations(changed((d) => { d.punts = []; d.decisions = []; })), []);
  assert.deepEqual(violations(changed((d) => { d.punts[0].evidence = []; })), []);
});

test("build-decisions: a multi-line answer, reason and within_bounds pass", () => {
  const doc = changed((d) => {
    d.punts[0].answer = "First line.\nSecond line.";
    d.punts[0].reason = "One.\nTwo.";
    d.decisions[0].reason = "One.\nTwo.";
    d.decisions[0].within_bounds = "One.\nTwo.";
  });
  assert.deepEqual(violations(doc), []);
});

test("build-decisions: faff_version is optional, and either recorded_at form passes", () => {
  assert.deepEqual(violations(changed((d) => { delete d.faff_version; })), []);
  assert.deepEqual(violations(changed((d) => { d.punts[0].recorded_at = "2026-01-01T00:00:00+05:30"; })), []);
});

test("build-decisions: made_by operator and answered_by operator both pass", () => {
  assert.deepEqual(violations(changed((d) => { d.decisions[0].made_by = "operator"; d.decisions[0].mode = "interactive"; })), []);
});

// --- invalid variations -------------------------------------------------------------------

test("build-decisions: each required key removed at the root, in a punt entry and in a decision entry fails", () => {
  for (const key of ROOT_KEYS) assert.ok(violations(changed((d) => { delete d[key]; })).length > 0, `root ${key}`);
  for (const key of PUNT_KEYS) assert.ok(violations(changed((d) => { delete d.punts[0][key]; })).length > 0, `punt ${key}`);
  for (const key of DECISION_KEYS) assert.ok(violations(changed((d) => { delete d.decisions[0][key]; })).length > 0, `decision ${key}`);
});

test("build-decisions: an unknown key at the root, in a punt entry and in a decision entry fails", () => {
  assert.ok(violations(changed((d) => { d.extra = 1; })).length > 0);
  assert.ok(violations(changed((d) => { d.punts[0].extra = 1; })).length > 0);
  assert.ok(violations(changed((d) => { d.decisions[0].extra = 1; })).length > 0);
});

test("build-decisions: a value outside a closed list fails, and the register is not a made_by value", () => {
  assert.ok(violations(changed((d) => { d.punts[0].answered_by = "person"; })).length > 0);
  assert.ok(violations(changed((d) => { d.decisions[0].made_by = "person"; })).length > 0);
  assert.ok(violations(changed((d) => { d.decisions[0].made_by = "decisions-register"; })).length > 0);
  assert.ok(violations(changed((d) => { d.punts[0].mode = "lights-out"; })).length > 0);
  assert.ok(violations(changed((d) => { d.decisions[0].mode = "lights-out"; })).length > 0);
  assert.ok(violations(changed((d) => { d.schema_version = 2; })).length > 0);
});

test("build-decisions: a multi-line topic or decision fails", () => {
  assert.ok(violations(changed((d) => { d.punts[0].topic = "one\ntwo"; })).length > 0);
  assert.ok(violations(changed((d) => { d.decisions[0].decision = "one\ntwo"; })).length > 0);
});

test("build-decisions: text without a visible character fails", () => {
  assert.ok(violations(changed((d) => { d.punts[0].answer = "  \n "; })).length > 0);
  assert.ok(violations(changed((d) => { d.punts[0].reason = ""; })).length > 0);
  assert.ok(violations(changed((d) => { d.decisions[0].within_bounds = " "; })).length > 0);
  assert.ok(violations(changed((d) => { d.punts[0].topic = "   "; })).length > 0);
  assert.ok(violations(changed((d) => { d.punts[0].evidence = ["  "]; })).length > 0);
});

test("build-decisions: a 63-character or uppercase spec_sha256 fails", () => {
  assert.ok(violations(changed((d) => { d.spec_sha256 = d.spec_sha256.slice(1); })).length > 0);
  assert.ok(violations(changed((d) => { d.spec_sha256 = d.spec_sha256.toUpperCase(); })).length > 0);
});

test("build-decisions: a null evidence item, a bad issue and a bad recorded_at fail", () => {
  assert.ok(violations(changed((d) => { d.punts[0].evidence = [null]; })).length > 0);
  assert.ok(violations(changed((d) => { d.issue = "EX..1"; })).length > 0);
  assert.ok(violations(changed((d) => { d.punts[0].recorded_at = "yesterday"; })).length > 0);
});

// --- the commands, as section 5 of the spec runs them -------------------------------------

test("build-decisions: evidence validate passes a directory that holds only the valid record", () => withScratch((dir) => {
  copyFileSync(join(SRC, "schema", "examples", "build-decisions.example.json"), join(dir, "build-decisions.json"));
  const r = runCli(["evidence", "validate", dir, "--json"]);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  const report = JSON.parse(r.stdout);
  assert.equal(report.status, "pass");
  assert.deepEqual(report.files.map((f) => [f.path, f.status]), [["build-decisions.json", "ok"]]);
}));

test("build-decisions: evidence validate fails a record whose punt entry names answered_by person and names the field", () => withScratch((dir) => {
  copyFileSync(join(SRC, "schema", "examples", "build-decisions.invalid.example.json"), join(dir, "build-decisions.json"));
  const r = runCli(["evidence", "validate", dir, "--json"]);
  assert.equal(r.code, 1, r.stdout + r.stderr);
  assert.equal(JSON.parse(r.stdout).status, "fail");
  assert.ok(r.stdout.includes("answered_by"), r.stdout);
}));

test("build-decisions: evidence validate passes a record with empty punts and decisions lists", () => withScratch((dir) => {
  writeFileSync(join(dir, "build-decisions.json"), JSON.stringify(changed((d) => { d.punts = []; d.decisions = []; })));
  const r = runCli(["evidence", "validate", dir, "--json"]);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.equal(JSON.parse(r.stdout).status, "pass");
}));
