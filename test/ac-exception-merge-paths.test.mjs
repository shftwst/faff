// FAFF-1624: every merge path accepts an excepted criterion whose latest ratification still matches its evidence, on an
// attended run only, judged from the committed anchor: `faff governance-check` on an anchor directory, `faff
// merge-gate --local`, the merge gate's already-merged reconcile, and `faff merge-gate` on a pull request (stub forge).
// The run-directory leg of `governance-check` never accepts one.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { runCli } from "./helpers/run-cli.mjs";
import { mintScopeAnchor, mkScopeRun } from "./helpers/evidence-anchor-fixtures.mjs";
import { AC1, AC2, AC3, ISSUE, STAMP_TYPE, checklist, entryFor, exceptedRow, passedRow, ratificationBytes, sha256, stampLine } from "./helpers/ac-exception-fixtures.mjs";

const require = createRequire(import.meta.url);
const { appendEventRecord } = require("../plugin/skills/faff/bin/lib/events.js");
const gov = require("../plugin/skills/faff/bin/lib/governance-check.js");
const floor = require("../plugin/skills/faff/bin/lib/merge-gate-floor.js");

const tmpDirs = [];
const mkTmp = (prefix) => { const d = mkdtempSync(join(tmpdir(), prefix)); tmpDirs.push(d); return d; };
process.on("exit", () => { for (const d of tmpDirs) { try { rmSync(d, { recursive: true, force: true }); } catch { /* best effort */ } } });
const git = (cwd, ...args) => spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8" });

const ROWS = () => [passedRow(AC1), exceptedRow(AC2)];
const bytesOf = (rows) => Buffer.from(JSON.stringify(checklist(rows), null, 2) + "\n");
const NOT_TRUSTED = `${AC2}: the ratification file is not trusted (malformed, or not the file its latest stamp hashes)`;
const STALE = `${AC2}: ratification no longer matches the checklist or the criterion text`;
const ATTENDED = `${AC2}: a self-declared ratification counts only on an attended run (L1 or L2)`;
const REJECTED = `${AC2}: exception rejected`;
const UNRATIFIED = `${AC2}: unmet by exception, not ratified`;

// The ratification file a person's `ratify` writes for the rows: one entry per row named, and the stamp that hashes it.
function decision(rows, buf, { outcome = "ratified", ids = [AC2], tamper = false, over = {} } = {}) {
  const file = ratificationBytes(ids.map((id) => entryFor(rows.find((r) => r.ac_id === id), buf, { outcome, ...over })));
  return { file: tamper ? Buffer.concat([file, Buffer.from(" ")]) : file, stampSha: sha256(file) };
}

// --- governance-check on an anchor directory -----------------------------------------------------------------------

function anchorFixture({ level = "L2", rows = ROWS(), ratification = decision(rows, bytesOf(rows)), anchoredChecklist = bytesOf(rows) } = {}) {
  const root = mkTmp("faff-1624-gov-");
  const { runDir, runName } = mkScopeRun(root, { admitted: [ISSUE], bindLedger: false });
  writeFileSync(join(runDir, "run-ledger.json"), JSON.stringify({ ...JSON.parse(readFileSync(join(runDir, "run-ledger.json"), "utf8")), level }));
  writeFileSync(join(runDir, ISSUE, "ac-checklist.json"), anchoredChecklist);
  if (ratification !== null) {
    writeFileSync(join(runDir, ISSUE, "ac-exception-ratification.json"), ratification.file);
    appendEventRecord(runDir, runName, { phase: "build", type: STAMP_TYPE, issue: ISSUE, data: { issue: ISSUE, sha256: ratification.stampSha } });
  }
  const dest = mintScopeAnchor(runDir, runName, ISSUE, join(root, "anchors"));
  return { root, runDir, dest, rows, floorOf: () => gov.evaluateAnchorDir(dest, "pass", "L2").legs.merge_floor };
}

test("governance-check anchor leg: an L2 anchor with a matching ratification passes, names the row and keeps it unmet in the anchor", () => {
  for (const level of ["L1", "L2"]) {
    const a = anchorFixture({ level });
    assert.ok(existsSync(join(a.dest, "ac-exception-ratification.json")), "the mint carries the file");
    const leg = a.floorOf();
    assert.equal(leg.pass, true, JSON.stringify(leg));
    assert.deepEqual(leg.issues[0].ac_exceptions_ratified.map((r) => [r.ac_id, r.name]), [[AC2, "Ada Lovelace"]]);
    const stored = JSON.parse(readFileSync(join(a.dest, "ac-checklist.json"), "utf8"));
    assert.equal(stored.all_verified, false);
    assert.equal(stored.criteria[1].passed, false);
    const text = runCli(["governance-check", "--anchor-dir", a.dest], { cwd: a.root });
    assert.match(text.stdout, new RegExp(`merge_floor:  pass .*\\(exceptions ratified: ${AC2} by Ada Lovelace at 2027-01-02T09:00:00\\.000Z\\)`));
    assert.ok(!text.stdout.includes("ada@example.com"), "the name part only");
    const md = runCli(["governance-check", "--anchor-dir", a.dest, "--summary-md", join(a.root, "summary.md")], { cwd: a.root });
    assert.ok(readFileSync(join(a.root, "summary.md"), "utf8").includes(`(exceptions ratified: ${AC2} by Ada Lovelace at 2027-01-02T09:00:00.000Z)`), md.stderr);
    const json = JSON.parse(runCli(["governance-check", "--anchor-dir", a.dest, "--json"], { cwd: a.root }).stdout);
    assert.deepEqual(json.runs[0].legs.merge_floor.issues[0].ac_exceptions_ratified.map((r) => r.ac_id), [AC2]);
  }
});

test("governance-check anchor leg: an L3 or L4 anchor with the same evidence fails with the attended-run line", () => {
  for (const level of ["L3", "L4"]) {
    const leg = anchorFixture({ level }).floorOf();
    assert.equal(leg.pass, false, level);
    assert.ok(leg.issues[0].reasons.includes(ATTENDED), JSON.stringify(leg.issues[0].reasons));
  }
});

test("governance-check anchor leg: a regrade of the passed row changes the checklist bytes and the ratification no longer matches", () => {
  const rows = ROWS();
  const ratification = decision(rows, bytesOf(rows));
  const regraded = bytesOf([{ ...rows[0], verified: "test passes again" }, rows[1]]);
  const leg = anchorFixture({ rows, ratification, anchoredChecklist: regraded }).floorOf();
  assert.equal(leg.pass, false);
  assert.ok(leg.issues[0].reasons.includes(STALE), JSON.stringify(leg.issues[0].reasons));
  const reworded = [rows[0], { ...rows[1], ac: "a reworded criterion" }];
  const textLeg = anchorFixture({ rows: reworded, ratification: decision(reworded, bytesOf(reworded), { over: { text_sha256: rows[1].text_sha256 } }) }).floorOf();
  assert.equal(textLeg.pass, false, "a reworded criterion voids the ratification");
});

test("governance-check anchor leg: a rejected latest entry fails with the rejected line, and a later ratified entry passes", () => {
  const rows = ROWS();
  const buf = bytesOf(rows);
  assert.ok(anchorFixture({ rows, ratification: decision(rows, buf, { outcome: "rejected" }) }).floorOf().issues[0].reasons.includes(REJECTED));
  const both = ratificationBytes([entryFor(rows[1], buf, { outcome: "rejected" }), entryFor(rows[1], buf, { outcome: "ratified", reason: "changed my mind" })]);
  assert.equal(anchorFixture({ rows, ratification: { file: both, stampSha: sha256(both) } }).floorOf().pass, true);
});

test("governance-check anchor leg: no file is not ratified, a changed byte is not trusted, and an entry with outcome waived is stale", () => {
  const rows = ROWS();
  const buf = bytesOf(rows);
  assert.ok(anchorFixture({ rows, ratification: null }).floorOf().issues[0].reasons.includes(UNRATIFIED));
  const tampered = anchorFixture({ rows, ratification: decision(rows, buf, { tamper: true }) }).floorOf();
  assert.equal(tampered.pass, false);
  assert.ok(tampered.issues[0].reasons.includes(NOT_TRUSTED), JSON.stringify(tampered.issues[0].reasons));
  const waived = ratificationBytes([entryFor(rows[1], buf, { outcome: "waived" })]);
  assert.ok(anchorFixture({ rows, ratification: { file: waived, stampSha: sha256(waived) } }).floorOf().issues[0].reasons.includes(STALE));
});

test("governance-check anchor leg: with two excepted rows, one ratified, the leg fails and names only the other", () => {
  const rows = [passedRow(AC1), exceptedRow(AC2), exceptedRow(AC3)];
  const leg = anchorFixture({ rows, ratification: decision(rows, bytesOf(rows)) }).floorOf();
  assert.equal(leg.pass, false);
  assert.ok(leg.issues[0].reasons.includes(`${AC3}: unmet by exception, not ratified`));
  assert.ok(!leg.issues[0].reasons.some((r) => r.includes(`${AC2}:`)));
});

test("governance-check run-directory leg never accepts a ratification and reports the row as not ratified", () => {
  const a = anchorFixture();
  const leg = gov.evaluateMergeFloorLeg(a.runDir, ISSUE, "L2");
  assert.equal(leg.pass, false);
  assert.ok(leg.reasons.includes(`${AC2}: not ratified, no trusted anchored level`), JSON.stringify(leg.reasons));
  assert.equal(leg.ac_exceptions_ratified, undefined);
});

test("rewriting the live run-ledger.json level changes no path's result", () => {
  const l3 = anchorFixture({ level: "L3" });
  writeFileSync(join(l3.runDir, "run-ledger.json"), JSON.stringify({ run_id: "x", level: "L2" }));
  assert.equal(l3.floorOf().pass, false, "the anchor still says L3");
  const l2 = anchorFixture({ level: "L2" });
  writeFileSync(join(l2.runDir, "run-ledger.json"), JSON.stringify({ run_id: "x", level: "L4" }));
  assert.equal(l2.floorOf().pass, true, "the anchor still says L2");
});

// --- the merge gates over a committed anchor -----------------------------------------------------------------------

function scaffoldRepo() {
  const dir = mkTmp("faff-1624-repo-");
  git(dir, "init", "-q", "-b", "main");
  git(dir, "config", "user.email", "t@t.t");
  git(dir, "config", "user.name", "t");
  writeFileSync(join(dir, "package.json"), JSON.stringify({ scripts: { test: "true" } }));
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "base");
  git(dir, "checkout", "-qb", "feature");
  writeFileSync(join(dir, "feature.txt"), "x");
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "feature work");
  return dir;
}

// A run directory with the checklist and a passing review, and a repository whose feature branch commits the anchor.
function gateFixture({ level = "L2", rows = ROWS(), runRows = rows, ratification = decision(rows, bytesOf(rows)), anchorChecklist = bytesOf(rows), runDirFile = false } = {}) {
  const repo = scaffoldRepo();
  const runDir = mkTmp("faff-1624-run-");
  mkdirSync(join(runDir, ISSUE), { recursive: true });
  writeFileSync(join(runDir, ISSUE, "ac-checklist.json"), bytesOf(runRows));
  writeFileSync(join(runDir, ISSUE, "review-verdict.json"), JSON.stringify({ signal: "pass", findings: [] }));
  const dir = join(repo, ".faff", "anchors", basename(runDir), ISSUE);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "run-ledger.json"), JSON.stringify({ run_id: basename(runDir), level }));
  if (anchorChecklist !== null) writeFileSync(join(dir, "ac-checklist.json"), anchorChecklist);
  if (ratification !== null) {
    if (!runDirFile) writeFileSync(join(dir, "ac-exception-ratification.json"), ratification.file);
    else writeFileSync(join(runDir, ISSUE, "ac-exception-ratification.json"), ratification.file);
    writeFileSync(join(dir, "events.jsonl"), stampLine(ratification.stampSha));
  } else writeFileSync(join(dir, "events.jsonl"), "");
  git(repo, "add", "-A");
  git(repo, "commit", "-qm", "commit anchor");
  return { repo, runDir, head: git(repo, "rev-parse", "feature").stdout.trim(), dir };
}

const localArgs = (s, level, extra) => ["merge-gate", "--local", "--issue", ISSUE, "--run-dir", s.runDir, "--level", level, "--json", ...extra];
const merge = (s, level = "L2", extra = ["--check-only"]) => runCli(localArgs(s, level, extra), { cwd: s.repo });
const blockers = (r) => JSON.parse(r.stdout).blockers;

test("merge-gate --local: an L2 anchor with a matching ratification passes the AC floor, lists the row and writes it to the merge record", () => {
  const s = gateFixture();
  const r = merge(s, "L2", ["--execute"]);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.verdict, "merge-ok");
  assert.deepEqual(out.ac_exceptions_ratified, [AC2]);
  assert.equal(git(s.repo, "rev-parse", "main").stdout.trim(), s.head);
  const record = JSON.parse(readFileSync(join(s.runDir, ISSUE, "merge-record.json"), "utf8"));
  assert.deepEqual(record.ac_exceptions_ratified.map((r) => [r.ac_id, r.decided_by, r.recorded_at, r.text_sha256]),
    [[AC2, "Ada Lovelace <ada@example.com>", "2027-01-02T09:00:00.000Z", ROWS()[1].text_sha256]]);
  const stored = JSON.parse(readFileSync(join(s.runDir, ISSUE, "ac-checklist.json"), "utf8"));
  assert.equal(stored.all_verified, false);
  assert.equal(stored.criteria[1].passed, false);
});

test("merge-gate --local: a merge with no ratified exception writes no ac_exceptions_ratified key", () => {
  const rows = [passedRow(AC1)];
  const s = gateFixture({ rows, ratification: null });
  const r = merge(s, "L2", ["--execute"]);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.ok(!("ac_exceptions_ratified" in JSON.parse(r.stdout)));
  assert.ok(!("ac_exceptions_ratified" in JSON.parse(readFileSync(join(s.runDir, ISSUE, "merge-record.json"), "utf8"))));
});

test("merge-gate --local: the same evidence anchored at L3 or L4 is refused with the attended-run line", () => {
  for (const level of ["L3", "L4"]) {
    const s = gateFixture({ level });
    const r = merge(s, level);
    assert.equal(r.code, 1, level);
    assert.ok(blockers(r).includes(ATTENDED), JSON.stringify(blockers(r)));
    assert.ok(blockers(r).some((b) => /ACs not all verified/.test(b)));
    assert.ok(!existsSync(join(s.runDir, ISSUE, "merge-record.json")));
  }
});

test("merge-gate --local: no ratification file is refused as after the exception, and a rejected or tampered one names its line", () => {
  const rows = ROWS();
  const buf = bytesOf(rows);
  assert.ok(blockers(merge(gateFixture({ ratification: null }))).includes(UNRATIFIED));
  assert.ok(blockers(merge(gateFixture({ ratification: decision(rows, buf, { outcome: "rejected" }) }))).includes(REJECTED));
  assert.ok(blockers(merge(gateFixture({ ratification: decision(rows, buf, { tamper: true }) }))).includes(NOT_TRUSTED));
  const waived = ratificationBytes([entryFor(rows[1], buf, { outcome: "waived" })]);
  assert.ok(blockers(merge(gateFixture({ ratification: { file: waived, stampSha: sha256(waived) } }))).includes(STALE));
});

test("merge-gate --local: a ratification present only in the run directory leaves the floor refused", () => {
  const s = gateFixture({ runDirFile: true });
  const r = merge(s);
  assert.equal(r.code, 1);
  assert.ok(blockers(r).includes(UNRATIFIED), JSON.stringify(blockers(r)));
  assert.ok(blockers(r).some((b) => /ACs not all verified/.test(b)));
});

test("merge-gate --local: a run-directory checklist that differs by one byte from the anchored one leaves the excepted row refused", () => {
  const rows = ROWS();
  const anchored = bytesOf(rows);
  const s = gateFixture({ rows, runRows: rows, anchorChecklist: Buffer.concat([anchored, Buffer.from(" ")]), ratification: decision(rows, Buffer.concat([anchored, Buffer.from(" ")])) });
  writeFileSync(join(s.runDir, ISSUE, "ac-checklist.json"), anchored);
  const r = merge(s);
  assert.equal(r.code, 1);
  assert.ok(blockers(r).includes(STALE), JSON.stringify(blockers(r)));
});

test("merge-gate --local: an anchor with no ac-checklist.json leaves the excepted row refused", () => {
  const s = gateFixture({ anchorChecklist: null });
  const r = merge(s);
  assert.equal(r.code, 1);
  assert.ok(blockers(r).includes(STALE), JSON.stringify(blockers(r)));
});

test("merge-gate --local: rewriting the live run-ledger.json level does not let an L3 anchor through", () => {
  const s = gateFixture({ level: "L3" });
  writeFileSync(join(s.runDir, "run-ledger.json"), JSON.stringify({ run_id: basename(s.runDir), level: "L2" }));
  const r = merge(s, "L3");
  assert.equal(r.code, 1);
  assert.ok(blockers(r).includes(ATTENDED));
});

test("merge-gate --local: an already merged branch at L2 records ac_exceptions_ratified through the reconcile, and at L3 writes nothing", () => {
  const s = gateFixture();
  assert.equal(merge(s, "L2", ["--execute"]).code, 0);
  rmSync(join(s.runDir, ISSUE, "merge-record.json"));
  const again = merge(s, "L2", ["--execute"]);
  assert.equal(again.code, 0, again.stdout + again.stderr);
  assert.match(JSON.parse(again.stdout).note, /already merged/);
  assert.deepEqual(JSON.parse(again.stdout).ac_exceptions_ratified, [AC2]);
  assert.deepEqual(JSON.parse(readFileSync(join(s.runDir, ISSUE, "merge-record.json"), "utf8")).ac_exceptions_ratified.map((r) => r.ac_id), [AC2]);

  const l3 = gateFixture({ level: "L3" });
  git(l3.repo, "update-ref", "refs/heads/main", l3.head);
  const refused = merge(l3, "L3", ["--execute"]);
  assert.equal(refused.code, 1, refused.stdout + refused.stderr);
  assert.ok(blockers(refused).includes(ATTENDED));
  assert.ok(!existsSync(join(l3.runDir, ISSUE, "merge-record.json")));
});

// --- merge-gate on a pull request (stub forge, real git) -------------------------------------------------------------

const STUB_GH = `#!/usr/bin/env bash
case "$1" in
  repo) [ "$2" = "view" ] && { printf '{"nameWithOwner":"owner/repo"}'; exit 0; } ;;
  pr)
    case "$2" in
      view)   printf '{"headRefOid":"%s","headRefName":"feature","state":"%s","url":"https://example.test/owner/repo/pull/1","baseRefName":"main","number":1,"body":""}' "$STUB_SHA" "\${STUB_STATE:-OPEN}"; exit 0 ;;
      checks) printf '[]'; exit 0 ;;
      merge)  printf '%s' "$*" > "$STUB_MERGE_SENTINEL"; exit 0 ;;
    esac ;;
  api)
    case "$*" in
      *graphql*"query FaffInheritedBase("*) printf '{"data":{"repository":{"pullRequest":{"number":1,"baseRefName":"main","baseRef":{"name":"main","target":{"__typename":"Commit","oid":"5555555555555555555555555555555555555555"}}}}}}'; exit 0 ;;
      *graphql*"query FaffInheritedAnchor("*) printf '{"data":{"repository":{"mergeBase":{"__typename":"Commit"},"anchor":null}}}'; exit 0 ;;
      */compare/*) printf '{"base":"5555555555555555555555555555555555555555","merge_base":"6666666666666666666666666666666666666666"}'; exit 0 ;;
    esac
    case "$*" in
      */git/ref/heads/*) printf '{"ref":"refs/heads/main","object":{"type":"commit","sha":"1111111111111111111111111111111111111111"}}'; exit 0 ;;
      */git/trees/*)     printf '{"sha":"2222222222222222222222222222222222222222","tree":[],"truncated":false}'; exit 0 ;;
      *check-runs*) printf '[{"status":"completed","conclusion":"success"}]'; exit 0 ;;
      *status*)     printf '{"state":"success","count":1}'; exit 0 ;;
    esac ;;
esac
printf 'stub gh: unhandled: %s\\n' "$*" >&2
exit 3
`;

function prRun(s, { level, state = "OPEN", extra = ["--check-only"] } = {}) {
  const stubDir = mkTmp("faff-1624-gh-");
  writeFileSync(join(stubDir, "gh"), STUB_GH);
  chmodSync(join(stubDir, "gh"), 0o755);
  const sentinel = join(stubDir, "merged");
  const env = { PATH: `${stubDir}:${process.env.PATH}`, STUB_SHA: s.head, STUB_STATE: state, STUB_MERGE_SENTINEL: sentinel };
  const r = runCli(["merge-gate", "--pr", "1", "--issue", ISSUE, "--run-dir", s.runDir, "--level", level, "--json", ...extra], { cwd: s.repo, env });
  return { ...r, sentinel };
}

test("merge-gate on a pull request: an L2 anchor with a matching ratification merges and records the row; L3 is refused with the attended-run line", () => {
  const s = gateFixture();
  const r = prRun(s, { level: "L2", extra: ["--execute", "--merge-args", "--squash"] });
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.deepEqual(JSON.parse(r.stdout).ac_exceptions_ratified, [AC2]);
  assert.ok(existsSync(r.sentinel), "the merge command ran");
  assert.deepEqual(JSON.parse(readFileSync(join(s.runDir, ISSUE, "merge-record.json"), "utf8")).ac_exceptions_ratified.map((x) => x.ac_id), [AC2]);

  const l3 = gateFixture({ level: "L3" });
  const refused = prRun(l3, { level: "L3" });
  assert.equal(refused.code, 1, refused.stdout + refused.stderr);
  assert.ok(blockers(refused).includes(ATTENDED), JSON.stringify(blockers(refused)));
});

test("merge-gate on a pull request: no ratification, a run-directory-only file and a one-byte checklist difference all leave the row refused", () => {
  assert.ok(blockers(prRun(gateFixture({ ratification: null }), { level: "L2" })).includes(UNRATIFIED));
  const only = prRun(gateFixture({ runDirFile: true }), { level: "L2" });
  assert.equal(only.code, 1);
  assert.ok(blockers(only).some((b) => /ACs not all verified/.test(b)));
  const rows = ROWS();
  const s = gateFixture();
  writeFileSync(join(s.runDir, ISSUE, "ac-checklist.json"), Buffer.concat([bytesOf(rows), Buffer.from(" ")]));
  assert.ok(blockers(prRun(s, { level: "L2" })).includes(STALE));
});

test("merge-gate on an already merged pull request: the anchor at the merged head at L2 writes ac_exceptions_ratified into merge-record.json", () => {
  const s = gateFixture();
  const r = prRun(s, { level: "L2", state: "MERGED" });
  assert.equal(r.code, 0, r.stdout + r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.note, "already merged");
  assert.deepEqual(out.ac_exceptions_ratified, [AC2]);
  const [recorded] = JSON.parse(readFileSync(join(s.runDir, ISSUE, "merge-record.json"), "utf8")).ac_exceptions_ratified;
  assert.equal(recorded.ac_id, AC2);
  assert.equal(recorded.decided_by, "Ada Lovelace <ada@example.com>");
  assert.equal(recorded.recorded_at, "2027-01-02T09:00:00.000Z");
  assert.ok(!existsSync(r.sentinel), "an already merged pull request is never merged again");

  const l3 = gateFixture({ level: "L3" });
  const refused = prRun(l3, { level: "L3", state: "MERGED" });
  assert.equal(refused.code, 1, refused.stdout + refused.stderr);
  assert.ok(blockers(refused).includes(ATTENDED));
  assert.ok(!existsSync(join(l3.runDir, ISSUE, "merge-record.json")));
});

test("readAcFloor with the sources a gate builds reads the anchored level only: no level means no source", () => {
  const s = gateFixture();
  assert.deepEqual(floor.anchoredAcSources(s.repo, null, s.runDir, ISSUE, s.head, null), []);
  const [source] = floor.anchoredAcSources(s.repo, null, s.runDir, ISSUE, s.head, "L2");
  assert.equal(source.kind, "person-ratification");
  const result = floor.readAcFloor(s.runDir, ISSUE, null, undefined, undefined, [source]);
  assert.equal(result.complete, true);
});

// --- the reconcile and pull-request paths with no file, a tampered file, and no ratified exception -------------------

test("merge-gate --local already merged: no ratification file is refused and writes no merge record", () => {
  const s = gateFixture({ ratification: null });
  git(s.repo, "update-ref", "refs/heads/main", s.head);
  const r = merge(s, "L2", ["--execute"]);
  assert.equal(r.code, 1, r.stdout + r.stderr);
  assert.ok(blockers(r).includes(UNRATIFIED), JSON.stringify(blockers(r)));
  assert.ok(!existsSync(join(s.runDir, ISSUE, "merge-record.json")));
});

test("merge-gate on an already merged pull request: no ratification file is refused and writes no merge record", () => {
  const s = gateFixture({ ratification: null });
  const r = prRun(s, { level: "L2", state: "MERGED" });
  assert.equal(r.code, 1, r.stdout + r.stderr);
  assert.ok(blockers(r).includes(UNRATIFIED), JSON.stringify(blockers(r)));
  assert.ok(!existsSync(join(s.runDir, ISSUE, "merge-record.json")));
});

test("merge-gate on a pull request: a ratification file that does not match its stamp gives the not-trusted line", () => {
  const rows = ROWS();
  const s = gateFixture({ ratification: decision(rows, bytesOf(rows), { tamper: true }) });
  const r = prRun(s, { level: "L2" });
  assert.equal(r.code, 1, r.stdout + r.stderr);
  assert.ok(blockers(r).includes(NOT_TRUSTED), JSON.stringify(blockers(r)));
  assert.ok(!existsSync(r.sentinel), "nothing was merged");
});

test("already merged reconciles with a tampered ratification file give the not-trusted line and write no merge record", () => {
  const rows = ROWS();
  const local = gateFixture({ ratification: decision(rows, bytesOf(rows), { tamper: true }) });
  git(local.repo, "update-ref", "refs/heads/main", local.head);
  const a = merge(local, "L2", ["--execute"]);
  assert.equal(a.code, 1, a.stdout + a.stderr);
  assert.ok(blockers(a).includes(NOT_TRUSTED), JSON.stringify(blockers(a)));
  assert.ok(!existsSync(join(local.runDir, ISSUE, "merge-record.json")));
  const pr = gateFixture({ ratification: decision(rows, bytesOf(rows), { tamper: true }) });
  const b = prRun(pr, { level: "L2", state: "MERGED" });
  assert.equal(b.code, 1, b.stdout + b.stderr);
  assert.ok(blockers(b).includes(NOT_TRUSTED), JSON.stringify(blockers(b)));
  assert.ok(!existsSync(join(pr.runDir, ISSUE, "merge-record.json")));
});

test("merge-gate on a pull request: an all-passed checklist merges and the record has no ac_exceptions_ratified key", () => {
  const s = gateFixture({ rows: [passedRow(AC1)], ratification: null });
  const r = prRun(s, { level: "L2", extra: ["--execute", "--merge-args", "--squash"] });
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.ok(existsSync(r.sentinel), "the merge command ran");
  assert.ok(!("ac_exceptions_ratified" in JSON.parse(r.stdout)));
  assert.ok(!("ac_exceptions_ratified" in JSON.parse(readFileSync(join(s.runDir, ISSUE, "merge-record.json"), "utf8"))));
});

test("governance-check: a crafted ac_id with a workflow command does not pass, and in or out of GitHub Actions no output carries it or any workflow command but the check's own annotation", () => {
  const bad = `${AC2}\n::error title=x::spoofed`;
  const rows = [passedRow(AC1), { ...exceptedRow(AC2), ac_id: bad }];
  const buf = bytesOf(rows);
  const file = ratificationBytes([entryFor({ ...rows[1], ac_id: bad }, buf)]);
  const root = mkTmp("faff-1624-craft-");
  const { runDir, runName } = mkScopeRun(root, { admitted: [ISSUE], bindLedger: false });
  writeFileSync(join(runDir, "run-ledger.json"), JSON.stringify({ ...JSON.parse(readFileSync(join(runDir, "run-ledger.json"), "utf8")), level: "L2" }));
  writeFileSync(join(runDir, ISSUE, "ac-checklist.json"), buf);
  writeFileSync(join(runDir, ISSUE, "ac-exception-ratification.json"), file);
  appendEventRecord(runDir, runName, { phase: "build", type: STAMP_TYPE, issue: ISSUE, data: { issue: ISSUE, sha256: sha256(file) } });
  let dest;
  try { dest = mintScopeAnchor(runDir, runName, ISSUE, join(root, "anchors")); } catch { dest = null; }
  assert.notEqual(dest, null, "the anchor minted");
  assert.equal(gov.evaluateAnchorDir(dest, "pass", "L2").legs.merge_floor.pass, false);
  const OWN = "::error::faff governance-check: ";
  for (const actions of [false, true]) {
    const env = { ...process.env };
    delete env.GITHUB_ACTIONS;
    if (actions) env.GITHUB_ACTIONS = "true";
    const summary = join(root, `s-${actions}.md`);
    const text = runCli(["governance-check", "--anchor-dir", dest], { cwd: root, env });
    const md = runCli(["governance-check", "--anchor-dir", dest, "--summary-md", summary], { cwd: root, env });
    const outputs = [text.stdout, text.stderr, md.stdout, md.stderr, readFileSync(summary, "utf8")];
    for (const out of outputs) {
      assert.ok(!out.includes("spoofed") && !out.includes("title=x"), out);
      for (const line of out.split("\n").filter((l) => l.startsWith("::"))) {
        assert.ok(line.startsWith(OWN) && !line.slice(OWN.length).includes("::"), line);
      }
    }
    const annotations = text.stdout.split("\n").filter((l) => l.startsWith(OWN));
    assert.equal(annotations.length > 0, actions, `annotations only in GitHub Actions: ${text.stdout}`);
  }
});
