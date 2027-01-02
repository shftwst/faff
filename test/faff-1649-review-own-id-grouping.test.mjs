// FAFF-1649: review rounds group on a finding's own id, and an accepted carry is a link (`carried_from`),
// never a join, so a later round never settles an earlier round's finding.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCli } from "./helpers/run-cli.mjs";

const require = createRequire(import.meta.url);
const { emitGenesisRunStart } = require("../plugin/skills/faff/bin/lib/events.js");
const { readReviewVerdict } = require("../plugin/skills/faff/bin/lib/merge-gate.js");
const { collateReviewRounds, collateReviewRoundsDetailed } = require("../plugin/skills/faff/bin/lib/evidence-collate.js");
const { collatedReviewViolations } = require("../plugin/skills/faff/bin/lib/evidence.js");
const { contractReviewVerdict, computeReviewVerdict } = require("../plugin/skills/faff/bin/lib/contract-defs.js");
const { validateAgainstSchema } = require("../plugin/skills/faff/bin/lib/contract-engine.js");

const REPO = join(import.meta.dirname, "..");
const ISSUE = "ISSUE-1";
const CASE = join(import.meta.dirname, "fixtures", "faff-1617-review-rounds");
const ANCHORED = join(REPO, "plugin", "skills", "faff", "contracts", "evidence-v0.4", "schema", "review-verdict-anchored.schema.json");
const ANCHORED_COPY = join(REPO, "verification", "evidence", "v0.4", "schema", "review-verdict-anchored.schema.json");
const PLAIN = join(REPO, "plugin", "skills", "faff", "contracts", "review-verdict.schema.json");

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "faff-1649-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const runDir = join(root, ".faff", "runs", "run-20991231-000000-graft-ISSUE-1");
  mkdirSync(runDir, { recursive: true });
  emitGenesisRunStart(runDir);
  const issueDir = join(runDir, ISSUE);
  const args = ["--run-dir", runDir, "--issue", ISSUE];
  const cli = (argv, input = "") => runCli(argv, { cwd: root, input: typeof input === "string" ? input : JSON.stringify(input) });
  const settle = (input, n) => cli(["graft", "settle-review", ...args, "--round", String(n)], input);
  const record = (block) => cli(["evidence", "record-review-round", ...args], block);
  const write = (...extra) => cli(["evidence", "write", "review-verdict", ...extra, ...args]);
  const verdictPath = join(issueDir, "review-verdict.json");
  const verdict = () => JSON.parse(readFileSync(verdictPath, "utf8"));
  return { root, runDir, issueDir, cli, settle, record, write, verdict, verdictPath };
}

const finding = (title, location, extra = {}) => ({ title, location, action: "fix it", location_present: true, action_present: true, severity: "major", source: "standard", ...extra });
const caseInput = (name) => readFileSync(join(CASE, name), "utf8");
const byTitle = (doc, title) => doc.findings.find((x) => x.title === title);

const rec = (round, findings, signal = "fail") => ({
  round,
  signal,
  findings: findings.map((x) => ({
    finding_id: "stored", carried_id: null, title: null, location: null, action: null, location_present: true, action_present: true,
    severity: null, source: null, model: null, disposition: null, refutation: null, disposition_rationale: null, ...x,
  })),
});
const entry = (out, id) => out.find((x) => x.finding_id === id);

// --- the five scenarios ---------------------------------------------------------

test("scenario: the FAFF-1617 rounds give 7 findings, both carried round 1 findings fixed and linked from round 2", (t) => {
  const f = fixture(t);
  const r1 = f.settle(caseInput("verdict-r1.json"), 1);
  assert.equal(r1.code, 0, r1.stderr);
  assert.equal(JSON.parse(r1.stdout).signal, "fail");
  const r2 = f.settle(caseInput("verdict-r2.json"), 2);
  assert.equal(r2.code, 0, r2.stderr);
  assert.equal(JSON.parse(r2.stdout).findings_count, 7);
  const doc = f.verdict();
  assert.equal(doc.findings.length, 7);
  const budget = byTitle(doc, "Final part over the budget in layout");
  const stale = byTitle(doc, "Stale part files after a single-comment re-run of prepareReviewComment");
  for (const settled of [budget, stale]) assert.deepEqual([settled.disposition, settled.first_round, settled.last_round], ["fixed", 1, 1]);
  const empty = byTitle(doc, "Empty-slice part before the block in layout");
  const before = byTitle(doc, "Part files written before the marker in prepareReviewComment");
  assert.deepEqual([empty.disposition, empty.carried_from], ["refuted", budget.finding_id]);
  assert.deepEqual([before.disposition, before.carried_from], ["refuted", stale.finding_id]);
  assert.equal(doc.findings.filter((x) => x.carried_from !== undefined).length, 2);
  assert.equal(doc.findings.filter((x) => x.disposition === "refuted" && x.first_round === 1).length, 0);
  assert.equal(readReviewVerdict(f.runDir, ISSUE, { forPublication: true }), "pass");
  assert.deepEqual(validateAgainstSchema(doc, JSON.parse(readFileSync(ANCHORED, "utf8"))), []);
});

test("scenario: the same title and file again in round 2 is one entry with both occurrences and no link", () => {
  const out = collateReviewRounds([
    rec(1, [{ title: "descriptor never closed", location: "a.js:3", disposition: "open" }]),
    rec(2, [{ title: "descriptor never closed", location: "a.js:3", disposition: "refuted", refutation: "closed in finally" }], "pass"),
  ], "pass", false);
  assert.equal(out.length, 1);
  assert.deepEqual([out[0].disposition, out[0].occurrences.map((o) => o.round), out[0].carried_from], ["refuted", [1, 2], undefined]);
});

test("scenario: a reworded carry keeps the round 1 title and is linked from its own entry", () => {
  const out = collateReviewRounds([
    rec(1, [{ title: "Leaks fd", location: "a.js:3", severity: "minor" }]),
    rec(2, [{ title: "leaks FD on error", location: "a.js:9", severity: "major", carried_id: "P1" }], "pass"),
  ], "pass", false);
  assert.equal(out.length, 2);
  assert.deepEqual([out[0].title, out[0].disposition], ["Leaks fd", "fixed"]);
  assert.equal(out[1].finding_id, "a.js::leaks fd on error");
  assert.equal(out[1].carried_from, out[0].finding_id);
});

test("scenario: a chain over three rounds links each entry to the one before and settles only the last", () => {
  const out = collateReviewRounds([
    rec(1, [{ title: "one", location: "a.js:1" }]),
    rec(2, [{ title: "two", location: "a.js:2", carried_id: "P1" }]),
    rec(3, [{ title: "three", location: "a.js:3", carried_id: "P1", disposition: "refuted", refutation: "no" }], "pass"),
  ], "pass", false);
  assert.deepEqual(out.map((x) => x.finding_id), ["a.js::one", "a.js::two", "a.js::three"]);
  assert.deepEqual(out.map((x) => x.carried_from), [undefined, "a.js::one", "a.js::two"]);
  assert.deepEqual(out.map((x) => x.disposition), ["fixed", "fixed", "refuted"]);
});

test("scenario: a verdict written by the old rule for rounds with an accepted carry is not read as a publishable pass", (t) => {
  const f = fixture(t);
  for (const [n, input] of [[1, "verdict-r1.json"], [2, "verdict-r2.json"]]) assert.equal(f.settle(caseInput(input), n).code, 0);
  assert.equal(readReviewVerdict(f.runDir, ISSUE, { forPublication: true }), "pass");
  const doc = f.verdict();
  const budget = byTitle(doc, "Final part over the budget in layout");
  const empty = byTitle(doc, "Empty-slice part before the block in layout");
  const { carried_from: _link, ...joined } = { ...empty, finding_id: budget.finding_id, first_round: 1, occurrences: [...budget.occurrences, ...empty.occurrences] };
  const old = { ...doc, findings: [joined, ...doc.findings.filter((x) => x !== budget && x !== empty).map(({ carried_from: _c, ...rest }) => rest)] };
  writeFileSync(f.verdictPath, JSON.stringify(old, null, 2) + "\n");
  assert.equal(readReviewVerdict(f.runDir, ISSUE, { forPublication: true }), "missing");
  assert.equal(readReviewVerdict(f.runDir, ISSUE), "pass");
  const retry = f.settle(caseInput("verdict-r2.json"), 2);
  assert.notEqual(retry.code, 0);
  assert.match(retry.stderr, /review-verdict\.json already exists with different evidence/);
});

// --- the collation: cases the scenarios do not cover -----------------------------

test("collateReviewRounds: a carry whose own id matches the earlier finding is one entry with no link", () => {
  const out = collateReviewRounds([
    rec(1, [{ title: "leaks fd", location: "a.js:3" }]),
    rec(2, [{ title: "Leaks fd", location: "a.js:30", carried_id: "P1" }], "pass"),
  ], "pass", false);
  assert.equal(out.length, 1);
  assert.deepEqual([out[0].occurrences.map((o) => o.round), out[0].carried_from], [[1, 2], undefined]);
});

test("collateReviewRounds: a title-less finding that carries stands alone and links the earlier entry", () => {
  const out = collateReviewRounds([
    rec(1, [{ title: "leaks fd", location: "a.js:3" }]),
    rec(2, [{ location: "a.js:9", carried_id: "P1" }], "pass"),
  ], "pass", false);
  assert.deepEqual(out.map((x) => x.finding_id), ["a.js::leaks fd", "round-2#0"]);
  assert.equal(out[1].carried_from, "a.js::leaks fd");
});

test("collateReviewRounds: a carry from a duplicate-title finding links the earlier entry's own id, suffix included", () => {
  const out = collateReviewRounds([
    rec(1, [{ title: "leaks fd", location: "a.js:1" }, { title: "leaks fd", location: "a.js:8" }]),
    rec(2, [{ title: "descriptor left open", location: "a.js:9", carried_id: "P2" }], "pass"),
  ], "pass", false);
  assert.deepEqual(out.map((x) => x.finding_id), ["a.js::leaks fd", "a.js::leaks fd#2", "a.js::descriptor left open"]);
  assert.equal(out[2].carried_from, "a.js::leaks fd#2");
});

test("collateReviewRounds: a finding with no carry whose duplicate suffix shifts because another carries has no link", () => {
  const rounds = [
    rec(1, [{ title: "leaks fd", location: "a.js:1" }, { title: "other", location: "b.js:1" }]),
    rec(2, [{ title: "leaks fd", location: "a.js:7" }, { title: "leaks fd", location: "a.js:9", carried_id: "P1" }], "pass"),
  ];
  const { findings, terminalOccurrences } = collateReviewRoundsDetailed(rounds, "pass", false);
  assert.deepEqual(terminalOccurrences.map((o) => [o.recordId, o.entryId]), [["a.js::leaks fd#2", "a.js::leaks fd"], ["a.js::leaks fd", "a.js::leaks fd#2"]]);
  assert.deepEqual(findings.map((x) => [x.finding_id, x.carried_from]), [["a.js::leaks fd", undefined], ["b.js::other", undefined], ["a.js::leaks fd#2", "a.js::leaks fd"]]);
  assert.deepEqual(entry(findings, "a.js::leaks fd").occurrences.map((o) => o.round), [1, 2]);
});

test("collateReviewRounds: a carried finding whose own id collides with an unrelated earlier finding groups with it and links nothing", () => {
  const out = collateReviewRounds([
    rec(1, [{ title: "leaks fd", location: "a.js:1" }, { title: "other", location: "a.js:2" }]),
    rec(2, [{ title: "leaks fd", location: "a.js:9", carried_id: "P2" }], "pass"),
  ], "pass", false);
  assert.equal(out.length, 2);
  assert.deepEqual([out[0].occurrences.map((o) => o.round), out[0].carried_from], [[1, 2], undefined]);
  assert.deepEqual([out[1].finding_id, out[1].disposition], ["a.js::other", "fixed"]);
});

test("collateReviewRounds: a refused carry makes no link", () => {
  const out = collateReviewRounds([
    rec(1, [{ title: "one", location: "a.js:1" }]),
    rec(2, [{ title: "two", location: "b.js:2", carried_id: "P1" }], "pass"),
  ], "pass", false);
  assert.equal(out.length, 2);
  assert.equal(out.filter((x) => x.carried_from !== undefined).length, 0);
});

test("collateReviewRounds: a carry across a gap in round numbers makes no link", () => {
  const out = collateReviewRounds([
    rec(1, [{ title: "one", location: "a.js:1" }]),
    rec(3, [{ title: "two", location: "a.js:2", carried_id: "P1" }], "pass"),
  ], "pass", false);
  assert.equal(out.length, 2);
  assert.equal(out.filter((x) => x.carried_from !== undefined).length, 0);
});

test("collateReviewRounds: two findings carrying the same previous finding link only the accepted one", () => {
  const out = collateReviewRounds([
    rec(1, [{ title: "one", location: "a.js:1" }]),
    rec(2, [{ title: "first claim", location: "a.js:2", carried_id: "P1" }, { title: "second claim", location: "a.js:3", carried_id: "P1" }], "pass"),
  ], "pass", false);
  assert.deepEqual(out.map((x) => x.carried_from), [undefined, "a.js::one", undefined]);
});

test("collateReviewRounds: a carried finding that already began earlier is not linked a second time", () => {
  const out = collateReviewRounds([
    rec(1, [{ title: "one", location: "a.js:1" }, { title: "two", location: "a.js:2" }]),
    rec(2, [{ title: "two", location: "a.js:5" }], "fail"),
    rec(3, [{ title: "two", location: "a.js:6", carried_id: "P1" }], "pass"),
  ], "pass", false);
  assert.equal(out.length, 2);
  assert.equal(out.filter((x) => x.carried_from !== undefined).length, 0);
});

test("collateReviewRounds: on a park, each entry settles on its own occurrences and links are written", () => {
  const out = collateReviewRounds([
    rec(1, [{ title: "one", location: "a.js:1", disposition: "refuted", refutation: "no" }]),
    rec(2, [{ title: "two", location: "a.js:2", carried_id: "P1" }], "needs-human"),
  ], "needs-human", true);
  assert.deepEqual(out.map((x) => [x.finding_id, x.disposition, x.carried_from]), [["a.js::one", "refuted", undefined], ["a.js::two", "open", "a.js::one"]]);
});

test("collateReviewRounds: an entry's title is its first occurrence's, else the latest non-null", () => {
  const out = collateReviewRounds([
    rec(1, [{ title: "Leaks fd", location: "a.js:1", severity: "minor" }, { location: "b.js:1", finding_id: "x" }]),
    rec(2, [{ title: "leaks fd", location: "a.js:1", severity: "critical" }], "pass"),
  ], "pass", false);
  assert.equal(out[0].title, "Leaks fd");
  const untitled = collateReviewRounds([
    rec(1, [{ title: null, location: "a.js:1", disposition: "open" }]),
    rec(2, [{ title: null, location: "a.js:2", carried_id: "P1" }], "pass"),
  ], "pass", false);
  assert.deepEqual(untitled.map((x) => x.title), [null, null]);
});

test("no entry takes its outcome from an occurrence whose own id differs from the entry's", () => {
  const rounds = [
    rec(1, [{ title: "one", location: "a.js:1" }, { title: "two", location: "a.js:2" }]),
    rec(2, [{ title: "three", location: "a.js:3", carried_id: "P1", disposition: "refuted", refutation: "no", disposition_rationale: "why" }, { title: "four", location: "a.js:4", carried_id: "P2" }], "pass"),
  ];
  const out = collateReviewRounds(rounds, "pass", false);
  assert.deepEqual(out.map((x) => [x.finding_id, x.disposition, x.refutation, x.disposition_rationale]), [
    ["a.js::one", "fixed", null, null], ["a.js::two", "fixed", null, null], ["a.js::three", "refuted", "no", "why"], ["a.js::four", null, null, null],
  ]);
});

test("the verdict signal is the terminal round's signal, whatever the entries' dispositions", (t) => {
  const f = fixture(t);
  assert.equal(f.record({ signal: "fail", findings: [finding("leaks fd", "a.js:3")] }).code, 0);
  assert.equal(f.record({ signal: "pass", findings: [finding("leaks fd again", "a.js:3", { carried_id: "P1", disposition: "refuted", refutation: "closed in finally" })] }).code, 0);
  assert.equal(f.write().code, 0);
  const doc = f.verdict();
  assert.equal(doc.signal, "pass");
  assert.deepEqual(doc.findings.map((x) => x.disposition), ["fixed", "refuted"]);
});

// --- the writer's checks ------------------------------------------------------------

const entryDoc = (over) => ({ finding_id: "a", first_round: 1, last_round: 1, occurrences: [{ round: 1 }], ...over });

test("collatedReviewViolations refuses a carried_from that names no entry, an entry with no occurrence just before, or the entry itself", () => {
  const later = (carried_from) => entryDoc({ finding_id: "b", first_round: 2, last_round: 2, occurrences: [{ round: 2 }], carried_from });
  const check = (...findings) => collatedReviewViolations({ rounds_total: 2, findings }, 2);
  assert.deepEqual(check(entryDoc(), later("a")), []);
  assert.match(check(entryDoc(), later("zzz")).join("\n"), /findings\[1\]\.carried_from: names no other entry/);
  assert.match(check(entryDoc(), later("b")).join("\n"), /findings\[1\]\.carried_from: equals the entry's own finding_id/);
  const skipped = entryDoc({ first_round: 1, last_round: 1, occurrences: [{ round: 1 }] });
  const third = entryDoc({ finding_id: "c", first_round: 3, last_round: 3, occurrences: [{ round: 3 }], carried_from: "a" });
  assert.match(collatedReviewViolations({ rounds_total: 3, findings: [skipped, third] }, 3).join("\n"), /names an entry with no occurrence in round 2/);
});

// --- judge admission ---------------------------------------------------------------

function judged(f, ledgerFindingId) {
  assert.equal(f.record({ signal: "fail", findings: [finding("leaks fd", "a.js:3")] }).code, 0);
  assert.equal(f.record({ signal: "needs-human", findings: [finding("descriptor left open", "a.js:9", { carried_id: "P1", disposition: "open" })] }).code, 0);
  const judge = join(f.issueDir, "build-review", "judge");
  mkdirSync(judge, { recursive: true });
  writeFileSync(join(judge, "ledger.json"), JSON.stringify({ order: ["f-01"], entries: { "f-01": { case_id: "f-01", finding_id: ledgerFindingId, resolution: "overturned", ruling: { outcome: "OVERTURN", rationale: "closed in finally" } } } }));
  writeFileSync(join(judge, "admit-result.json"), JSON.stringify({ admit: true, resolved: ["f-01"] }));
  return f.write("--judge-admitted");
}

test("a judge overturn of a carried finding settles the entry holding its terminal occurrence", (t) => {
  const f = fixture(t);
  const w = judged(f, "a.js::leaks fd");
  assert.equal(w.code, 0, w.stderr);
  const doc = f.verdict();
  assert.deepEqual(doc.findings.map((x) => [x.finding_id, x.disposition]), [["a.js::leaks fd", "fixed"], ["a.js::descriptor left open", "refuted"]]);
  assert.equal(doc.findings[1].disposition_rationale, "build judge OVERTURN, case f-01");
  assert.equal(doc.findings[1].carried_from, "a.js::leaks fd");
  assert.equal(readReviewVerdict(f.runDir, ISSUE, { forPublication: true }), "pass");
});

test("a judge overturn naming an id that is not in the terminal round refuses the admission", (t) => {
  const f = fixture(t);
  const w = judged(f, "a.js::not a finding");
  assert.equal(w.code, 1);
  assert.match(w.stderr, /a\.js::not a finding.*no finding in the terminal review round/);
  assert.equal(existsSync(f.verdictPath), false);
});

// --- the normaliser and the schemas ----------------------------------------------------

test("contractReviewVerdict copies carried_from when it is a string and drops it otherwise", () => {
  const base = { location_present: true, action_present: true, title: "t" };
  const out = (carried_from) => contractReviewVerdict({ signal: "pass", findings: [{ ...base, carried_from }] }).contractData.findings[0];
  assert.equal(out("a.js::one").carried_from, "a.js::one");
  for (const bad of [7, null, ["a"], { a: 1 }, undefined]) assert.equal(Object.hasOwn(out(bad), "carried_from"), false, JSON.stringify(bad));
  assert.equal(computeReviewVerdict({ signal: "pass", findings: [{ ...base, carried_from: "x" }] }).contractData.findings[0].carried_from, "x");
});

test("carried_from is an optional string in all three review-verdict schemas and the anchored copies are identical", () => {
  assert.equal(readFileSync(ANCHORED, "utf8"), readFileSync(ANCHORED_COPY, "utf8"));
  const plain = JSON.parse(readFileSync(PLAIN, "utf8"));
  const anchored = JSON.parse(readFileSync(ANCHORED, "utf8"));
  const items = [plain.properties.findings.items, anchored.properties.findings.items];
  for (const item of items) {
    assert.deepEqual(item.properties.carried_from, { type: "string" });
    assert.equal((item.required ?? []).includes("carried_from"), false);
  }
});

test("every committed anchored review-verdict.json still validates against the changed anchored schema", () => {
  const schema = JSON.parse(readFileSync(ANCHORED, "utf8"));
  const tracked = execFileSync("git", ["ls-files", ".faff/anchors"], { cwd: REPO, encoding: "utf8" }).split("\n").filter((p) => p.endsWith("/review-verdict.json"));
  assert.ok(tracked.length > 50, `expected the committed verdicts, found ${tracked.length}`);
  const was = structuredClone(schema);
  delete was.properties.findings.items.properties.carried_from;
  for (const rel of tracked) {
    const doc = JSON.parse(readFileSync(join(REPO, rel), "utf8"));
    assert.deepEqual(validateAgainstSchema(doc, schema), validateAgainstSchema(doc, was), rel);
  }
});
