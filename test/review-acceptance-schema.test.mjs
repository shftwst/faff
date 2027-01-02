// FAFF-1510: the v0.4 review acceptance record (review-acceptance.json), the review-acceptance-stamp
// event type, and the composer that keeps the v0.4 event schema in step with its per-type sources.
// FAFF-1540: the record's decided_by, reason and decision_ref patterns accept the strings they always
// did and match in linear time.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
const TREES = [["verification/evidence/v0.4", SRC], ["plugin/skills/faff/contracts/evidence-v0.4", BUNDLE]];
const lib = (name) => require(`../plugin/skills/faff/bin/lib/${name}.js`);
const { DELIVERY_PROFILE } = lib("governance-profile");
const { validateAgainstSchema: validateCjs } = lib("contract-engine");
const { appendEventRecord, eventViolations } = lib("events");
const { classifySchemaChange, validateEvidenceDocument } = lib("evidence");
const { redactKnownSecrets, resolveKnownSecretValues } = lib("redact");

const readJson = (p) => JSON.parse(readFileSync(p, "utf8"));
const clone = (v) => JSON.parse(JSON.stringify(v));
const jsonLines = (p) => readFileSync(p, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
const example = (rel) => readJson(join(SRC, "schema", "examples", rel));
const schemaIn = (root, rel) => readJson(join(root, "schema", rel));

const schema = schemaIn(SRC, "review-acceptance.schema.json");
const runEvent = schemaIn(SRC, "run-event.schema.json");
const byType = runEvent.discriminator.mapping["2"].discriminator.mapping;
const RECORD = example("review-acceptance.example.json");
const INVALID_RECORD = example("review-acceptance.invalid.example.json");
const STAMP = example("events/review-acceptance-stamp.example.json");
const INVALID_STAMP = example("events/review-acceptance-stamp.invalid.example.json");
const SCHEMA_2_ONLY = ["evidence-terminal-only", "human-only-acs-stamp", "review-acceptance-stamp", "ac-exception-ratification-stamp"];
const REQUIRED = ["schema_version", "issue", "decision", "subject", "accepted", "threshold", "decided_by", "role", "authentication", "reason", "decision_ref", "recorded_at"];

// The two validator copies must agree on every document; returns their shared violation list.
function violations(doc, s) {
  const [fromMjs, fromCjs] = [validateMjs(doc, s), validateCjs(doc, s)];
  assert.deepEqual(fromMjs, fromCjs, "the two validator copies disagree");
  return fromMjs;
}

function withScratch(fn) {
  const root = mkdtempSync(join(tmpdir(), "faff-review-acceptance-"));
  try { return fn(root); } finally { rmSync(root, { recursive: true, force: true }); }
}

// The changelog entry that starts with this heading, as one line of text; fails unless exactly one does.
function changelogEntry(readme, heading) {
  const entries = readme.slice(readme.indexOf("## Changelog")).split(/\n(?=- \*\*)/).filter((entry) => entry.startsWith(heading));
  assert.equal(entries.length, 1, `one changelog entry starts with ${heading}`);
  return entries[0].replace(/\s+/g, " ");
}

// --- manifest ---------------------------------------------------------------------------

test("review-acceptance: both v0.4 manifests list review-acceptance.json directly after delivery-scope.json", () => {
  for (const [label, root] of TREES) {
    const manifest = readJson(join(root, "anchor-manifest.json"));
    const names = Object.keys(manifest.files);
    assert.equal(names.indexOf("review-acceptance.json"), names.indexOf("delivery-scope.json") + 1, label);
    assert.deepEqual(manifest.files["review-acceptance.json"], { schema: "schema/review-acceptance.schema.json", format: "json", versioned_by: "field" }, label);
    assert.deepEqual(violations(manifest, schemaIn(root, "anchor-manifest.schema.json")), [], label);
    for (const entry of Object.values(manifest.files)) assert.ok(existsSync(join(root, entry.schema)), `${label}: ${entry.schema}`);
  }
});

test("review-acceptance: the manifest example equals the manifest and its invalid twin differs only in the format of events.jsonl", () => {
  for (const [label, root] of TREES) {
    const manifestText = readFileSync(join(root, "anchor-manifest.json"), "utf8");
    assert.equal(readFileSync(join(root, "schema", "examples", "anchor-manifest.example.json"), "utf8"), manifestText, label);
    const invalid = schemaIn(root, "examples/anchor-manifest.invalid.example.json");
    assert.equal(invalid.files["events.jsonl"].format, "csv", label);
    invalid.files["events.jsonl"].format = "jsonl";
    assert.deepEqual(invalid, JSON.parse(manifestText), label);
    assert.ok(violations(schemaIn(root, "examples/anchor-manifest.invalid.example.json"), schemaIn(root, "anchor-manifest.schema.json")).length > 0, label);
  }
});

test("review-acceptance: the v0.4 manifest page names every entry and states the manifest's count, 17 of them copied by the mint", () => {
  const page = readFileSync(join(SRC, "anchor-manifest.md"), "utf8");
  const manifest = readJson(join(SRC, "anchor-manifest.json"));
  const rows = page.split("\n").filter((line) => /^\| `[^`]+` \| `schema\//.test(line));
  assert.deepEqual(rows.map((line) => line.split("|")[1].trim().replace(/`/g, "")).sort(), Object.keys(manifest.files).sort());
  const text = page.replace(/\s+/g, " ");
  assert.ok(text.includes(`The manifest names ${Object.keys(manifest.files).length} files, and the per-PR mint can place 17 of them`));
  assert.match(text, /It copies `review-acceptance\.json` when the issue directory holds one/);
});

test("review-acceptance: the v0.4 pages and the evidence README describe the record, the stamp and the generator", () => {
  const documents = readFileSync(join(SRC, "evidence-documents.md"), "utf8");
  assert.match(documents, /^\| `review-acceptance\.json` \| `review-acceptance` \| `faff review-acceptance record` \| FAFF-1500 \|$/m);
  const section = documents.slice(documents.indexOf("## `review-acceptance.json`"), documents.indexOf("## AI tool verification"));
  assert.ok(section.length > 0, "the section sits before the AI tool verification section");
  for (const field of ["issue", "decision", "subject.sha256", "accepted", "threshold", "decided_by", "role", "authentication", "reason", "decision_ref", "recorded_at", "faff_version"]) {
    assert.ok(section.includes(`\`${field}\``), field);
  }
  const text = section.replace(/\s+/g, " ");
  assert.match(text, /enforced by the writer, not the schema/);
  assert.match(text, /`review-acceptance-stamp` event/);
  assert.match(text, /SHA-256 of the exact bytes written/);
  assert.match(text, /latest stamp for an issue is the one that counts/);
  assert.match(text, /self-declared/);
  assert.match(text, /authenticates nobody/);
  assert.match(text, /FAFF-1499/);

  const logs = readFileSync(join(SRC, "logs.md"), "utf8");
  assert.match(logs, /^\| `review-acceptance-stamp` \| required \| `issue`\*, `sha256`\* \| none \|$/m);
  assert.ok(logs.includes("`scripts/evidence-v0.3-compose.mjs`"));
  assert.ok(!logs.includes("evidence-v0.4-compose"));

  const readme = readFileSync(join(REPO, "verification", "evidence", "README.md"), "utf8");
  const entry = changelogEntry(readme, "- **v0.4, 2026-12-28 (FAFF-1510).**");
  for (const fact of ["optional `review-acceptance.json`", "17th manifest entry", "29 event types", "Schema-first: no writer emits the file or the event yet", "FAFF-1500", "every committed anchor that validated still gives the same result", "v0.3 is unchanged"]) {
    assert.ok(entry.includes(fact), fact);
  }
  assert.match(readme, /^4\. For v0\.3 and v0\.4, run `node scripts\/evidence-v0\.3-compose\.mjs --check`/m);
});

test("review-acceptance: v0.3 has neither the record nor the stamp", () => {
  assert.ok(!("review-acceptance.json" in readJson(join(V03, "anchor-manifest.json")).files));
  assert.ok(!existsSync(join(V03, "schema", "review-acceptance.schema.json")));
  assert.ok(!existsSync(join(V03, "schema", "events", "review-acceptance-stamp.schema.json")));
  assert.ok(violations(STAMP, schemaIn(V03, "run-event.schema.json")).length > 0);
});

// --- the record schema -------------------------------------------------------------------

test("review-acceptance: the schema carries its id, title and twelve required keys, with faff_version optional", () => {
  assert.equal(schema.$id, "faff/evidence/v0.4/review-acceptance");
  assert.equal(schema.title, "<anchor-dir>/review-acceptance.json");
  assert.deepEqual([...schema.required].sort(), [...REQUIRED].sort());
  assert.ok("faff_version" in schema.properties && !schema.required.includes("faff_version"));
  assert.deepEqual(schema.properties.schema_version.enum, [1]);
  assert.equal(schema.properties.schema_version.description, "evidence document version; stamped by the writer");
  assert.deepEqual(schema.properties.decision.enum, ["accept-risk"]);
  assert.deepEqual(schema.properties.role.enum, ["operator"]);
  assert.deepEqual(schema.properties.authentication.enum, ["self-declared"]);
  assert.deepEqual(schema.properties.subject.properties.kind.enum, ["review-verdict"]);
  assert.deepEqual(schema.properties.threshold.items.enum, ["critical", "major", "minor", "observation"]);
  assert.equal(schema.properties.accepted.minItems, 1);
  assert.equal(schema.properties.threshold.minItems, 1);
});

test("review-acceptance: the threshold enum is the review severity vocabulary", () => {
  const { REVIEW_SEVERITIES } = lib("review-vocab");
  assert.deepEqual(schema.properties.threshold.items.enum, REVIEW_SEVERITIES);
});

test("review-acceptance: every object in the schema is closed", () => {
  const found = [];
  const visit = (node, at) => {
    if ([].concat(node.type ?? []).includes("object")) found.push([at, node.additionalProperties]);
    for (const [key, sub] of Object.entries(node.properties ?? {})) visit(sub, `${at}.${key}`);
    if (node.items) visit(node.items, `${at}[]`);
  };
  visit(schema, "root");
  assert.deepEqual(found, [["root", false], ["root.subject", false], ["root.accepted[]", false]]);
});

test("review-acceptance: the schema description names the writer and the rules only the writer enforces", () => {
  const text = schema.description;
  assert.match(text, /`faff review-acceptance record` \(FAFF-1500\)/);
  assert.match(text, /`review-acceptance-stamp` event/);
  assert.match(text, /latest stamp for an issue is the one that counts/);
  assert.match(text, /self-declared/);
  assert.match(text, /The writer, not this schema, enforces that/);
  for (const rule of [
    "`issue` names the run directory's issue",
    "each `finding_id` appears once and names a finding of the subject verdict settled `accepted-risk` at or above the threshold",
    "`threshold` lists each severity once",
    "`subject.sha256` is the digest of the verdict the writer read",
    "`reason` and `decision_ref` hold no known secret value and a URL `decision_ref` has no query string",
  ]) assert.ok(text.includes(rule), rule);
});

test("review-acceptance: the valid example passes and the invalid example fails under both validators", () => {
  assert.deepEqual(violations(RECORD, schema), []);
  const errors = violations(INVALID_RECORD, schema);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /^authentication: /);
  assert.deepEqual({ ...INVALID_RECORD, authentication: RECORD.authentication }, RECORD);
  assert.equal(INVALID_RECORD.authentication, "signed");
});

test("review-acceptance: each required key is required, and faff_version is not", () => {
  for (const key of REQUIRED) {
    const doc = clone(RECORD);
    delete doc[key];
    assert.deepEqual(violations(doc, schema), [`<root>: missing required property "${key}"`], key);
  }
  const doc = clone(RECORD);
  delete doc.faff_version;
  assert.deepEqual(violations(doc, schema), []);
});

test("review-acceptance: an unknown key is refused at the root, in subject and in an accepted entry", () => {
  for (const add of [(d) => { d.extra = 1; }, (d) => { d.subject.extra = 1; }, (d) => { d.accepted[0].extra = 1; }]) {
    const doc = clone(RECORD);
    add(doc);
    const errors = violations(doc, schema);
    assert.equal(errors.length, 1);
    assert.match(errors[0], /additional property "extra" not allowed/);
  }
});

test("review-acceptance: every key of subject and of an accepted entry is required", () => {
  const removals = [
    ["subject.kind", (d) => { delete d.subject.kind; }],
    ["subject.sha256", (d) => { delete d.subject.sha256; }],
    ["accepted[].finding_id", (d) => { delete d.accepted[0].finding_id; }],
    ["accepted[].severity", (d) => { delete d.accepted[0].severity; }],
    ["accepted[].title", (d) => { delete d.accepted[0].title; }],
  ];
  for (const [label, remove] of removals) {
    const doc = clone(RECORD);
    remove(doc);
    assert.equal(violations(doc, schema).length, 1, label);
  }
});

// One row per field: the value is put in a copy of the valid example, then the schema accepts or refuses it.
const TABLE = [
  ["schema_version", (d, v) => { d.schema_version = v; }, [1], [2, 0, "1"]],
  ["issue", (d, v) => { d.issue = v; }, ["FAFF-1", "gk-20261228-abc123"], ["", "FAFF-1/../x", "a..b"]],
  ["decision", (d, v) => { d.decision = v; }, ["accept-risk"], ["reject-risk", ""]],
  ["subject.kind", (d, v) => { d.subject.kind = v; }, ["review-verdict"], ["spec-review-verdict", ""]],
  ["subject.sha256", (d, v) => { d.subject.sha256 = v; }, ["a".repeat(64), "0123456789abcdef".repeat(4)], ["a".repeat(63), "A".repeat(64)]],
  ["accepted", (d, v) => { d.accepted = v; }, [RECORD.accepted, [...RECORD.accepted, { finding_id: "b", severity: "minor", title: "B" }]], [[]]],
  ["accepted[].finding_id", (d, v) => { d.accepted[0].finding_id = v; }, ["src/x.js::Unbounded retry loop"], [""]],
  ["accepted[].severity", (d, v) => { d.accepted[0].severity = v; }, ["major", null, "high"], [3]],
  ["accepted[].title", (d, v) => { d.accepted[0].title = v; }, ["Unbounded retry loop", null], [3]],
  ["threshold", (d, v) => { d.threshold = v; }, [["critical", "major"], ["observation"]], [[], ["critical", "high"]]],
  ["decided_by", (d, v) => { d.decided_by = v; }, ["Ada Lovelace <ada@example.com>", "Lovelace, Ada <ada@example.com>"],
    ["Ada Lovelace", "<ada@example.com>", "Ada <>", "Ada\nLovelace <ada@example.com>", "Ada Lovelace <ada@example.com>\n", "Ada\rLovelace <ada@example.com>"]],
  ["role", (d, v) => { d.role = v; }, ["operator"], ["reviewer", "builder"]],
  ["authentication", (d, v) => { d.authentication = v; }, ["self-declared"], ["signed", "verified"]],
  ["reason", (d, v) => { d.reason = v; }, ["one line with a visible character"], ["", "   ", "line one\nline two", "line one\rline two"]],
  ["decision_ref", (d, v) => { d.decision_ref = v; }, [null, "https://linear.app/shftwst/issue/FAFF-1#comment-1"], ["", "   ", "https://example.com/a\nb", "a\rb"]],
  ["recorded_at", (d, v) => { d.recorded_at = v; }, ["2026-12-28T02:16:00.000Z", "2026-12-28T02:16:00Z", "2026-12-28T02:16:00+01:00"], ["2026-12-28", "28 December 2026"]],
  ["faff_version", (d, v) => { d.faff_version = v; }, ["0.48.1", "unknown"], [48]],
];

for (const [field, put, accepts, rejects] of TABLE) {
  test(`review-acceptance: ${field} accepts and rejects the documented values`, () => {
    for (const value of accepts) {
      const doc = clone(RECORD);
      put(doc, value);
      assert.deepEqual(violations(doc, schema), [], `${field} accepts ${JSON.stringify(value)}`);
    }
    for (const value of rejects) {
      const doc = clone(RECORD);
      put(doc, value);
      assert.ok(violations(doc, schema).length > 0, `${field} rejects ${JSON.stringify(value)}`);
    }
  });
}

// --- the three text patterns: the same strings as before, matched in linear time (FAFF-1540) ----

const TEXT_FIELDS = ["decided_by", "reason", "decision_ref"];
// The patterns FAFF-1510 shipped. The rewritten ones must give the same result on every string.
const OLD_PATTERNS = {
  decided_by: "^[^\\r\\n<>]*[^\\s<>][^\\r\\n<>]* <[^\\s<>]+>$",
  reason: "^[^\\r\\n]*\\S[^\\r\\n]*$",
  decision_ref: "^[^\\r\\n]*\\S[^\\r\\n]*$",
};
const LINE_ALPHABET = ["a", " ", "\t", "\r", "\n", "\u2028", "\u2029", "\u00a0"];
const SHORT_ALPHABETS = { decided_by: ["a", " ", "<", ">", "\r", "\n", "\t", "\u2028"], reason: LINE_ALPHABET, decision_ref: LINE_ALPHABET };
const WIDE_ALPHABET = [
  "a", "b", "Z", "0", "@", ".", ",", "-", "_", "'", " ", "\t", "\r", "\n", "\v", "\f",
  "\u2028", "\u2029", "\u00a0", "\u1680", "\u2000", "\u200a", "\u202f", "\u205f", "\u3000", "\ufeff",
  "\u0085", "\u0000", "\u00e9", "\u{1f600}", "\ud800", "<", ">",
];
const RANDOM_STRINGS_PER_FIELD = 20000;
// Each value with the result both the old and the new pattern give.
const LINE_EDGE_CASES = [
  ["", false], [" ", false], [" \t\u00a0", false], ["\r", false], ["\n", false],
  ["line one\nline two", false], ["line one\rline two", false], ["text\n", false], ["text\r\n", false],
  ["\u2028", false], ["\u2029", false],
  ["a\u2028b", true], ["a\u2029b", true], ["one line with a visible character", true],
];
const EDGE_CASES = {
  decided_by: [
    ["Ada Lovelace <ada@example.com>", true], ["Lovelace, Ada <ada@example.com>", true], ["Ada\u2028Lovelace <ada@example.com>", true],
    ["", false], ["   ", false], ["Ada Lovelace", false], ["<ada@example.com>", false], ["Ada <>", false],
    ["Ada<ada@example.com>", false], ["  <ada@example.com>", false], ["Ada <ada @example.com>", false],
    ["Ada > Lovelace <ada@example.com>", false], ["Ada <a@b> <c@d>", false], ["Ada <ada@example.com> x", false],
    ["Ada\rLovelace <ada@example.com>", false], ["Ada\nLovelace <ada@example.com>", false],
    ["Ada Lovelace <ada@example.com>\n", false], ["\u2028 <ada@example.com>", false], ["Ada <ada\u2029@example.com>", false],
  ],
  reason: LINE_EDGE_CASES,
  decision_ref: LINE_EDGE_CASES,
};

const textSchema = (pattern) => ({ type: "string", pattern });

function* everyString(alphabet, maxLength) {
  let level = [""];
  yield "";
  for (let length = 1; length <= maxLength; length++) {
    level = level.flatMap((prefix) => alphabet.map((ch) => prefix + ch));
    yield* level;
  }
}

function seededRandom(seed) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomText(random, maxLength) {
  let text = "";
  for (let left = Math.floor(random() * (maxLength + 1)); left > 0; left--) text += WIDE_ALPHABET[Math.floor(random() * WIDE_ALPHABET.length)];
  return text;
}

// Half of the decided_by values take the shape of a valid one: name, " <", address, ">", then an optional short tail.
function randomValue(field, random) {
  if (field !== "decided_by" || random() < 0.5) return randomText(random, 30);
  const tail = random() < 0.5 ? "" : randomText(random, 3);
  return `${randomText(random, 12)} <${randomText(random, 8)}>${tail}`;
}

// Whether the value is accepted. Fails when the old and the new pattern, through either validator copy, do not all agree.
function acceptedByAll(field, value, before, after) {
  const results = [validateMjs(value, before), validateCjs(value, before), validateMjs(value, after), validateCjs(value, after)]
    .map((errors) => errors.length === 0);
  if (results.some((accepted) => accepted !== results[0])) {
    assert.fail(`${field} ${JSON.stringify(value)}: accepted by old and new pattern through validate-schema.mjs and contract-engine.js = ${results}`);
  }
  return results[0];
}

test("review-acceptance: the decided_by, reason and decision_ref patterns accept and refuse the same strings as the patterns they replaced", () => {
  for (const field of TEXT_FIELDS) {
    const before = textSchema(OLD_PATTERNS[field]);
    const after = textSchema(schema.properties[field].pattern);
    const tally = (values) => {
      const counts = { accepted: 0, refused: 0 };
      for (const value of values) counts[acceptedByAll(field, value, before, after) ? "accepted" : "refused"]++;
      return counts;
    };

    const short = tally(everyString(SHORT_ALPHABETS[field], 6));
    assert.ok(short.accepted > 0 && short.refused > 0, `${field}: the strings of up to 6 characters give both results`);

    const random = seededRandom(1540 + TEXT_FIELDS.indexOf(field));
    const wide = tally(Array.from({ length: RANDOM_STRINGS_PER_FIELD }, () => randomValue(field, random)));
    assert.ok(wide.accepted >= 100 && wide.refused >= 100, `${field}: the random strings give both results, got ${JSON.stringify(wide)}`);

    for (const [value, expected] of EDGE_CASES[field]) {
      assert.equal(acceptedByAll(field, value, before, after), expected, `${field} ${JSON.stringify(value)}`);
    }
  }
});

test("review-acceptance: both validator copies refuse a 64,000-character value ending in a line feed in under 5 ms, in each text field", () => {
  const value = `${"a".repeat(64000)}\n`;
  for (const field of TEXT_FIELDS) {
    const doc = clone(RECORD);
    doc[field] = value;
    for (const [copy, validate] of [["validate-schema.mjs", validateMjs], ["contract-engine.js", validateCjs]]) {
      const timings = [1, 2, 3].map(() => {
        const start = performance.now();
        const errors = validate(doc, schema);
        const took = performance.now() - start;
        assert.equal(errors.length, 1, `${field} through ${copy} is refused once`);
        assert.match(errors[0], new RegExp(`^${field}: does not match pattern `));
        return took;
      });
      assert.ok(Math.min(...timings) < 5, `${field} through ${copy}: the fastest of three took ${Math.min(...timings).toFixed(3)} ms`);
    }
  }
});

test("review-acceptance: the evidence README records the pattern rewrite in a dated FAFF-1540 changelog entry", () => {
  const readme = readFileSync(join(REPO, "verification", "evidence", "README.md"), "utf8");
  const entry = changelogEntry(readme, "- **v0.4, 2026-12-28 (FAFF-1540).**");
  for (const fact of [
    "The `decided_by`, `reason` and `decision_ref` patterns of `review-acceptance.schema.json` are rewritten",
    "matching time grows in proportion to the length of the value",
    "The accepted strings are unchanged",
    "compares the old and new patterns on generated strings",
    "`classifySchemaChange` calls a changed `pattern` non-additive",
    "lands in place in v0.4, not in a new minor version",
    "no writer emits the record yet",
    "no committed anchor holds one",
    "no release carries the schema",
    "an older copy of v0.4 and a newer one accept and refuse the same strings",
    "v0.3 is unchanged",
  ]) assert.ok(entry.includes(fact), fact);
});

test("review-acceptance: the schema leaves a repeated finding_id and a null or out-of-set severity or title to the writer", () => {
  const [finding] = RECORD.accepted;
  for (const accepted of [[finding, finding], [{ ...finding, severity: null }], [{ ...finding, title: null }], [{ ...finding, severity: "high" }]]) {
    const doc = clone(RECORD);
    doc.accepted = accepted;
    assert.deepEqual(violations(doc, schema), []);
  }
});

test("review-acceptance: validateEvidenceDocument finds the bundled manifest entry and checks the record", () => {
  assert.deepEqual(validateEvidenceDocument("review-acceptance.json", RECORD), { ok: true, violations: [] });
  const refused = validateEvidenceDocument("review-acceptance.json", INVALID_RECORD);
  assert.equal(refused.ok, false);
  assert.deepEqual(refused.violations.map((v) => v.path), [["authentication"]]);
});

test("review-acceptance: the classifier calls the record schema an additive optional property of a closed object", () => {
  const base = { type: "object", additionalProperties: false, properties: {} };
  const head = { ...base, properties: { "review-acceptance": schema } };
  assert.deepEqual(classifySchemaChange(base, head), { additive: true, reasons: [] });
});

// --- the stamp event ---------------------------------------------------------------------

test("review-acceptance-stamp: the delivery profile lists it directly after human-only-acs-stamp, as an issue-scoped type", () => {
  for (const list of [DELIVERY_PROFILE.event_types, DELIVERY_PROFILE.issue_scoped_types]) {
    assert.equal(list[list.indexOf("human-only-acs-stamp") + 1], "review-acceptance-stamp");
  }
  assert.equal(DELIVERY_PROFILE.event_types.length, 30);
});

test("review-acceptance-stamp: the composed v0.4 schema maps 30 schema-2 types in profile order and keeps the same 26 schema-1 types", () => {
  assert.deepEqual(Object.keys(byType), DELIVERY_PROFILE.event_types);
  assert.equal(Object.keys(byType).length, 30);
  assert.equal(Object.keys(byType).at(-2), "review-acceptance-stamp");
  const schema1Types = runEvent.discriminator.mapping["1"].properties.type.enum;
  assert.equal(schema1Types.length, 26);
  assert.deepEqual(schema1Types, DELIVERY_PROFILE.event_types.filter((t) => !SCHEMA_2_ONLY.includes(t)));
  assert.deepEqual(schema1Types, schemaIn(V03, "run-event.schema.json").discriminator.mapping["1"].properties.type.enum);
});

test("review-acceptance-stamp: the composed mapping is the per-type source with its envelope, issue-scoped, over a closed data", () => {
  const { $schema, $id, ...source } = schemaIn(SRC, "events/review-acceptance-stamp.schema.json");
  assert.equal($schema, "https://json-schema.org/draft/2020-12/schema");
  assert.equal($id, "faff/evidence/v0.4/events/review-acceptance-stamp");
  const mapped = byType["review-acceptance-stamp"];
  assert.deepEqual(mapped, source);
  assert.deepEqual(mapped.properties.schema.enum, [2]);
  assert.deepEqual(mapped.properties.type.enum, ["review-acceptance-stamp"]);
  assert.ok(mapped.required.includes("issue") && mapped.required.includes("data"));
  assert.equal(mapped.additionalProperties, false);
  assert.equal(mapped.properties.data.additionalProperties, false);
  assert.deepEqual(mapped.properties.data.required, ["issue", "sha256"]);
  assert.equal(mapped.properties.data.properties.issue.pattern, ".");
  assert.equal(mapped.properties.data.properties.sha256.pattern, "^[0-9a-f]{64}$");
  assert.match(mapped.description, /`faff review-acceptance record` \(FAFF-1500\): appended after review-acceptance\.json lands/);
  assert.match(mapped.description, /data repeats the issue and carries the SHA-256 of the exact bytes written/);
  assert.match(mapped.description, /latest stamp for an issue is the one that counts/);
});

test("review-acceptance-stamp: the composed schema accepts the example and refuses a broken line", () => {
  assert.deepEqual(violations(STAMP, runEvent), []);
  assert.ok(violations(INVALID_STAMP, runEvent).length > 0, "the invalid example");
  assert.deepEqual({ ...INVALID_STAMP, data: { ...INVALID_STAMP.data, sha256: STAMP.data.sha256 } }, STAMP);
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
    ["a schema-1 line that keeps its prev", (d) => { d.schema = 1; }],
  ];
  for (const [label, edit] of broken) {
    const doc = clone(STAMP);
    edit(doc);
    assert.ok(violations(doc, runEvent).length > 0, label);
  }
});

test("review-acceptance-stamp: the line validator accepts a stamp line and requires its issue", () => {
  assert.deepEqual(eventViolations({ ...STAMP, seq: 0 }, true), []);
  const { issue: _issue, ...withoutIssue } = { ...STAMP, seq: 0 };
  assert.deepEqual(eventViolations(withoutIssue, true), ["type 'review-acceptance-stamp' is issue-scoped but missing required field 'issue'"]);
});

// --- the examples ------------------------------------------------------------------------

test("review-acceptance: the four new examples are synthetic in both v0.4 trees", () => {
  const secrets = resolveKnownSecretValues();
  for (const [label, root] of TREES) {
    for (const rel of ["review-acceptance.example.json", "review-acceptance.invalid.example.json", "events/review-acceptance-stamp.example.json", "events/review-acceptance-stamp.invalid.example.json"]) {
      const text = readFileSync(join(root, "schema", "examples", rel), "utf8");
      const where = `${label}/${rel}`;
      assert.deepEqual(redactKnownSecrets(JSON.parse(text), secrets), JSON.parse(text), where);
      assert.ok(!/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/.test(text), `${where}: a UUID`);
      assert.ok(!/\.local|\.lan|\/Users\/|\/home\//.test(text), `${where}: a host name or home path`);
      const runIds = new Set(text.match(/run-\d{8}-\d{6}-[\w-]+/g) ?? []);
      assert.deepEqual([...runIds].filter((id) => id !== "run-20260101-000000-example"), [], `${where}: a run id`);
    }
  }
});

// --- the commands, as section 5 of the spec runs them -------------------------------------

test("review-acceptance: evidence validate passes a directory that holds only the valid record", () => withScratch((dir) => {
  copyFileSync(join(SRC, "schema", "examples", "review-acceptance.example.json"), join(dir, "review-acceptance.json"));
  const r = runCli(["evidence", "validate", dir, "--json"]);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  const report = JSON.parse(r.stdout);
  assert.equal(report.status, "pass");
  assert.deepEqual(report.files.map((f) => [f.path, f.status]), [["review-acceptance.json", "ok"]]);
}));

test("review-acceptance: evidence validate fails a directory that holds only the invalid record", () => withScratch((dir) => {
  copyFileSync(join(SRC, "schema", "examples", "review-acceptance.invalid.example.json"), join(dir, "review-acceptance.json"));
  const r = runCli(["evidence", "validate", dir, "--json"]);
  assert.equal(r.code, 1, r.stdout + r.stderr);
  const report = JSON.parse(r.stdout);
  assert.equal(report.status, "fail");
  assert.deepEqual(report.files.map((f) => [f.path, f.status]), [["review-acceptance.json", "fail"]]);
}));

test("review-acceptance-stamp: events validate accepts the example line with its seq set to 0", () => withScratch((dir) => {
  writeFileSync(join(dir, "events.jsonl"), JSON.stringify({ ...STAMP, seq: 0 }) + "\n");
  const r = runCli(["events", "validate", "--file", join(dir, "events.jsonl")]);
  assert.equal(r.code, 0, r.stdout + r.stderr);
}));

test("review-acceptance-stamp: events validate refuses the example line without its top-level issue", () => withScratch((dir) => {
  const { issue: _issue, ...withoutIssue } = { ...STAMP, seq: 0 };
  writeFileSync(join(dir, "events.jsonl"), JSON.stringify(withoutIssue) + "\n");
  const r = runCli(["events", "validate", "--file", join(dir, "events.jsonl")]);
  assert.equal(r.code, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /type 'review-acceptance-stamp' is issue-scoped but missing required field 'issue'/);
}));

test("review-acceptance-stamp: faff events append takes a well-formed stamp payload and refuses one without an issue", () => withScratch((root) => {
  const { runDir, runName } = mkScopeRun(root, { admitted: ["FAFF-1"] });
  const payload = { phase: "build", type: "review-acceptance-stamp", issue: "FAFF-1", data: { issue: "FAFF-1", sha256: "b".repeat(64) } };
  const appended = runCli(["events", "append", "--run", runName], { cwd: root, input: JSON.stringify(payload) });
  assert.equal(appended.code, 0, appended.stdout + appended.stderr);
  const last = jsonLines(join(runDir, "events.jsonl")).at(-1);
  assert.deepEqual([last.schema, last.type, last.issue, last.data], [2, "review-acceptance-stamp", "FAFF-1", payload.data]);
  const { issue: _issue, ...withoutIssue } = payload;
  const refused = runCli(["events", "append", "--run", runName], { cwd: root, input: JSON.stringify(withoutIssue) });
  assert.equal(refused.code, 1, refused.stdout + refused.stderr);
  assert.match(refused.stderr, /issue-scoped but missing required field 'issue'/);
  assert.equal(jsonLines(join(runDir, "events.jsonl")).at(-1).seq, last.seq);
}));

// --- the whole path: stamp appended, anchor minted, record validated ------------------------

test("review-acceptance: a run appends a stamp, mints an anchor holding it, and the anchor validates with the record", () => withScratch((root) => {
  const issue = "FAFF-1";
  const { runDir, runName } = mkScopeRun(root, { admitted: [issue] });
  const validRecord = join(SRC, "schema", "examples", "review-acceptance.example.json");
  const sha256 = createHash("sha256").update(readFileSync(validRecord)).digest("hex");

  const stamp = appendEventRecord(runDir, runName, { phase: "build", type: "review-acceptance-stamp", issue, data: { issue, sha256 } });
  assert.equal(stamp.type, "review-acceptance-stamp");

  const dest = join(root, "anchors", runName, issue);
  const minted = runCli(["events", "anchor", "--run-dir", runDir, "--issue", issue, "--dest", dest], { cwd: root });
  assert.equal(minted.code, 0, minted.stdout + minted.stderr);
  const stamps = jsonLines(join(dest, "events.jsonl")).filter((e) => e.type === "review-acceptance-stamp");
  assert.deepEqual(stamps.map((e) => [e.issue, e.data]), [[issue, { issue, sha256 }]]);
  assert.ok(!existsSync(join(dest, "review-acceptance.json")), "the mint copies the record only once its writer exists");

  copyFileSync(validRecord, join(dest, "review-acceptance.json"));
  const passed = runCli(["evidence", "validate", dest, "--json"], { cwd: root });
  assert.equal(passed.code, 0, passed.stdout + passed.stderr);
  const report = JSON.parse(passed.stdout);
  assert.equal(report.status, "pass");
  assert.equal(report.files.find((f) => f.path === "review-acceptance.json").status, "ok");

  copyFileSync(join(SRC, "schema", "examples", "review-acceptance.invalid.example.json"), join(dest, "review-acceptance.json"));
  const failed = runCli(["evidence", "validate", dest, "--json"], { cwd: root });
  assert.equal(failed.code, 1, failed.stdout + failed.stderr);
  assert.equal(JSON.parse(failed.stdout).files.find((f) => f.path === "review-acceptance.json").status, "fail");
}));
