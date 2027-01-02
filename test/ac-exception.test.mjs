// FAFF-1622: the rules for an acceptance criterion recorded unmet by exception, in one module that the
// recorder, the checklist writer and the pull request renderer share.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCli } from "./helpers/run-cli.mjs";

const require = createRequire(import.meta.url);
const { criterionTextSha256, exceptionViolations, renderExceptions } = require("../plugin/skills/faff/bin/lib/ac-exception.js");
const { renderAcChecklistDocument } = require("../plugin/skills/faff/bin/lib/evidence.js");

const ISSUE = "FAFF-1622";
const digest = (text) => createHash("sha256").update(text, "utf8").digest("hex");
const FAFF_VERSION = require("../plugin/skills/faff/bin/lib/faff-version.js").resolveFaffVersion().version;

const excepted = (over = {}) => {
  const ac = over.ac ?? "the report lists every row";
  return {
    ac, verified: "Unverified: cannot be met", passed: false, ac_id: "faff-1622#ac-2", human_only: false, verifications: null,
    text_sha256: criterionTextSha256(ac),
    exception: { justification: "the source has no rows", built_instead: "an empty report", recorded_at: "2027-01-01T10:00:00.000Z", ...over.exception },
    ...over.row,
  };
};
const passed = { ac: "the report opens", verified: "test passes", passed: true, ac_id: "faff-1622#ac-1", human_only: false, verifications: [{ kind: "test", locator: "t.mjs::opens" }] };

test("criterionTextSha256 trims, collapses every whitespace run to one space and hashes the UTF-8 bytes", () => {
  assert.equal(criterionTextSha256("a b"), digest("a b"));
  assert.equal(criterionTextSha256("  a \t\u00a0 b  "), digest("a b"));
  assert.equal(criterionTextSha256("A b"), digest("A b"));
  assert.notEqual(criterionTextSha256("A b"), criterionTextSha256("a b"));
  assert.equal(criterionTextSha256("caf\u00e9"), digest("caf\u00e9"));
});

test("exceptionViolations: a well-formed excepted row and a row with neither field have no violations", () => {
  assert.deepEqual(exceptionViolations(excepted(), 0), []);
  assert.deepEqual(exceptionViolations(passed, 0), []);
  assert.deepEqual(exceptionViolations({ ...passed, text_sha256: criterionTextSha256(passed.ac) }, 0), []);
});

test("exceptionViolations: each condition is refused with its message, naming the row index", () => {
  const cases = [
    [excepted({ row: { passed: true } }), "criteria[3]: an excepted criterion stays unmet"],
    [excepted({ row: { ac_id: null } }), "criteria[3]: an excepted criterion needs its ac_id"],
    [excepted({ exception: { recorded_at: "2027-01-01 10:00:00" } }), "criteria[3]: exception recorded_at is malformed"],
    [excepted({ exception: { recorded_at: "2027-01-01T10:00:00+01:00" } }), "criteria[3]: exception recorded_at is malformed"],
    [excepted({ exception: { recorded_at: "2027-13-45T10:00:00Z" } }), "criteria[3]: exception recorded_at is malformed"],
    [excepted({ row: { text_sha256: undefined } }), "criteria[3]: an excepted criterion needs text_sha256"],
    [excepted({ row: { text_sha256: "0".repeat(64) } }), "criteria[3]: text_sha256 does not match the criterion text"],
    [{ ...passed, text_sha256: "0".repeat(64) }, "criteria[3]: text_sha256 does not match the criterion text"],
    [excepted({ exception: { justification: "bad \u001b[31m" } }), "criteria[3]: exception text holds a control or bidirectional character"],
    [excepted({ exception: { built_instead: "line\rbreak" } }), "criteria[3]: exception text holds a control or bidirectional character"],
    [excepted({ exception: { justification: "flip \u202e text" } }), "criteria[3]: exception text holds a control or bidirectional character"],
    [excepted({ exception: { justification: "isolate \u2066 text" } }), "criteria[3]: exception text holds a control or bidirectional character"],
  ];
  for (const [row, message] of cases) assert.deepEqual(exceptionViolations(row, 3), [message], message);
});

test("exceptionViolations: line feed and tab are allowed in exception text, and messages hold no criterion text", () => {
  assert.deepEqual(exceptionViolations(excepted({ exception: { justification: "one\n\ttwo" } }), 0), []);
  const messages = exceptionViolations(excepted({ ac: "secret criterion wording", row: { text_sha256: "0".repeat(64) } }), 0).join("\n");
  assert.ok(!messages.includes("secret criterion wording"));
  assert.ok(!messages.includes("0".repeat(64)));
});

test("renderExceptions: nothing for a checklist without an exception", () => {
  assert.equal(renderExceptions([passed]), "");
  assert.equal(renderExceptions(undefined), "");
});

test("renderExceptions: one excepted row uses the singular sentence and the layout of the pull request section", () => {
  const out = renderExceptions([passed, excepted()]);
  assert.equal(out, [
    "## Exceptions", "",
    "1 acceptance criterion is unmet by exception. Merging stays refused until a person ratifies it.", "",
    "### `faff-1622#ac-2`", "",
    "Criterion: `the report lists every row`",
    `Text digest: \`${criterionTextSha256("the report lists every row")}\``,
    "Recorded: 2027-01-01T10:00:00.000Z",
    "Ratification: none", "",
    "Justification:", "", "```text", "the source has no rows", "```", "",
    "Built instead:", "", "```text", "an empty report", "```", "",
  ].join("\n"));
});

test("renderExceptions: two excepted rows use the plural sentence and follow checklist order", () => {
  const out = renderExceptions([excepted({ row: { ac_id: "faff-1622#ac-1" } }), passed, excepted()]);
  assert.match(out, /\n2 acceptance criteria are unmet by exception\. Merging stays refused until a person ratifies each one\.\n/);
  assert.ok(out.indexOf("### `faff-1622#ac-1`") < out.indexOf("### `faff-1622#ac-2`"));
});

test("renderExceptions: a justification fence outruns any backtick run and holds heading lines inertly", () => {
  const justification = "## Acceptance Criteria\n````\n## Exceptions\n`code`";
  const out = renderExceptions([excepted({ exception: { justification } })]);
  assert.ok(out.includes("`````text\n" + justification + "\n`````\n"), out);
  const outside = out.replace(/`````text\n[\s\S]*?\n`````\n/, "");
  assert.ok(!/^## Acceptance Criteria/m.test(outside));
  assert.equal(outside.match(/^## Exceptions/gm).length, 1);
});

test("renderExceptions: criterion text with a backtick stays a literal code span", () => {
  const out = renderExceptions([excepted({ ac: "uses `git` and ## not a heading" })]);
  assert.ok(out.includes("Criterion: ``uses `git` and ## not a heading``\n"), out);
});

// --- through faff evidence ---------------------------------------------------------------------

function withRun(fn) {
  const root = mkdtempSync(join(tmpdir(), "faff-ac-exception-"));
  try {
    const runDir = join(root, ".faff", "runs", "run-20991231-000000-graft-FAFF-1622");
    mkdirSync(join(runDir, ISSUE), { recursive: true });
    const put = (criteria) => writeFileSync(join(runDir, ISSUE, "ac-checklist.json"), JSON.stringify({ schema_version: 1, all_verified: criteria.every((c) => c.passed), criteria }));
    const render = () => runCli(["evidence", "render", "ac-checklist", "--run-dir", runDir, "--issue", ISSUE], { cwd: root });
    return fn({ root, runDir, put, render });
  } finally { rmSync(root, { recursive: true, force: true }); }
}

test("faff evidence render ac-checklist: an excepted row is unchecked with its Exception line, and one Exceptions section follows", () => withRun(({ put, render }) => {
  put([passed, excepted({ exception: { justification: "## Acceptance Criteria\n````\nmore" } })]);
  const r = render();
  assert.equal(r.code, 0, r.stderr);
  const out = r.stdout;
  assert.match(out, /- \[x\] `faff-1622#ac-1` the report opens\n/);
  assert.match(out, /- \[ \] `faff-1622#ac-2` the report lists every row\n  Verified: Unverified: cannot be met\n  Exception: unmet by exception, recorded 2027-01-01T10:00:00\.000Z; see Exceptions\n/);
  assert.equal(out.match(/^## Exceptions$/gm).length, 1);
  assert.ok(out.includes(`Text digest: \`${criterionTextSha256("the report lists every row")}\``));
  assert.ok(out.includes("`````text\n## Acceptance Criteria\n````\nmore\n`````"));
  assert.equal(out.match(/^## Acceptance Criteria$/gm).length, 2, "the generated heading and the line inside the fence");
  assert.ok(out.indexOf("## Exceptions") > out.indexOf("Exception: unmet"));
}));

test("faff evidence render ac-checklist: a checklist with neither field renders as before", () => withRun(({ put, render }) => {
  put([passed]);
  const r = render();
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.stdout, "## Acceptance Criteria\n- [x] `faff-1622#ac-1` the report opens\n  Verified: test passes\n  Method: test `t.mjs::opens`\n");
}));

test("faff evidence render ac-checklist: a digest that does not match refuses, naming the row and the field, not the value", () => withRun(({ put, render }) => {
  const wrong = "f".repeat(64);
  put([excepted({ row: { text_sha256: wrong } })]);
  const r = render();
  assert.notEqual(r.code, 0);
  assert.equal(r.stdout, "");
  assert.match(r.stderr, /criteria\[0\]: text_sha256 does not match the criterion text/);
  assert.ok(!r.stderr.includes(wrong));
}));

test("faff evidence render ac-checklist: an ac_id with a newline or a malformed recorded_at refuses and prints nothing", () => withRun(({ put, render }) => {
  for (const [row, pattern] of [
    [{ row: { ac_id: "faff-1622#ac-2\n## Forged" } }, /ac_id/],
    [{ exception: { recorded_at: "2027-01-01T10:00:00+01:00" } }, /recorded_at is malformed/],
  ]) {
    put([excepted(row)]);
    const r = render();
    assert.notEqual(r.code, 0);
    assert.equal(r.stdout, "");
    assert.match(r.stderr, pattern);
  }
}));

test("renderAcChecklistDocument: the Exceptions section is part of the block, so any Deferred section appended later follows it", () => {
  const doc = { schema_version: 1, faff_version: FAFF_VERSION, all_verified: false, criteria: [excepted()] };
  const { block } = renderAcChecklistDocument(doc, ISSUE);
  assert.ok(block.endsWith("\n```\n"));
  assert.ok(block.indexOf("## Exceptions") > 0 && !block.includes("## Deferred"));
});

test("faff evidence write ac-checklist: keeps text_sha256 and exception and refuses a mismatched digest", () => withRun(({ root, runDir }) => {
  const write = (row) => runCli(["evidence", "write", "ac-checklist", "--run-dir", runDir, "--issue", ISSUE], { cwd: root, input: JSON.stringify({ all_verified: false, criteria: [row] }) });
  const row = excepted();
  const ok = write(row);
  assert.equal(ok.code, 0, ok.stderr);
  const stored = JSON.parse(readFileSync(join(runDir, ISSUE, "ac-checklist.json"), "utf8"));
  assert.equal(stored.criteria[0].text_sha256, row.text_sha256);
  assert.deepEqual(stored.criteria[0].exception, row.exception);
  const bad = write({ ...row, text_sha256: "0".repeat(64) });
  assert.equal(bad.code, 1);
  assert.match(bad.stderr, /criteria\[0\]: text_sha256 does not match the criterion text/);
}));
