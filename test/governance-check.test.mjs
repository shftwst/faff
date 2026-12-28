// FAFF-363: governance-check, the harness-independent CI enforcement binding (bin/lib/governance-check.js).
// The cases moved here from the module's in-file self-test (FAFF-1419) call the leg functions, the anchor
// discovery functions and cmdGovernanceCheck in process, on temporary folders where a case needs files.
// cmdGovernanceCheck runs with console and stream output captured. The last test runs the command through
// the CLI.

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  cmdGovernanceCheck,
  deriveAnchorDirs,
  deriveAnchorDirsFromTree,
  evaluateAnchorDir,
  evaluateBudgetLeg,
  evaluateIntegrityLeg,
  evaluateLivenessLeg,
  evaluateMergeFloorLeg,
  evaluateRunDir,
  matchIssueFromBranchName,
  resolveTargetIssues,
} from "../plugin/skills/faff/bin/lib/governance-check.js";
import { computeChainHead, sha256Hex } from "../plugin/skills/faff/bin/lib/events.js";
import { runCli } from "./helpers/run-cli.mjs";

function mkTmpRunDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeLedger(runDir, ledger) {
  fs.writeFileSync(path.join(runDir, "run-ledger.json"), JSON.stringify(ledger, null, 2) + "\n");
}

function writeFloorArtifacts(runDir, issue, { acComplete = true, reviewVerdict = "pass" } = {}) {
  const dir = path.join(runDir, issue);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "ac-checklist.json"), JSON.stringify({ all_verified: acComplete }));
  fs.writeFileSync(path.join(dir, "review-verdict.json"), JSON.stringify({ signal: reviewVerdict, findings: [] }));
}

// Run `fn` with console.log/process.stdout.write/process.stderr.write swallowed;
// returns { result, stdout, stderr }.
function captureOutput(fn) {
  const origLog = console.log, origOut = process.stdout.write, origErr = process.stderr.write;
  let stdout = "", stderr = "";
  console.log = (...a) => { stdout += a.join(" ") + "\n"; };
  process.stdout.write = (chunk) => { stdout += chunk; return true; };
  process.stderr.write = (chunk) => { stderr += chunk; return true; };
  let result;
  try { result = fn(); }
  finally { console.log = origLog; process.stdout.write = origOut; process.stderr.write = origErr; }
  return { result, stdout, stderr };
}

// Removes the folders a test made when it ends, pass or fail.
function removeAfter(t, ...dirs) {
  t.after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
}

// Makes `dir` the working directory until the test ends.
function chdirFor(t, dir) {
  const cwd = process.cwd();
  t.after(() => process.chdir(cwd));
  process.chdir(dir);
}

const buildChainFixture = (dir, runId, payloads) => {
  let prevBytes = null;
  const lines = [];
  payloads.forEach((p, i) => {
    const prev = prevBytes === null ? sha256Hex(Buffer.from(runId, "utf8")) : sha256Hex(prevBytes);
    const line = JSON.stringify({ schema: 2, run_id: runId, seq: i, ts: "t", prev, ...p });
    lines.push(line);
    prevBytes = Buffer.from(line, "utf8");
  });
  fs.writeFileSync(path.join(dir, "events.jsonl"), lines.join("\n") + "\n");
  return lines;
};
// An anchor fixture carries its CLI-shape witness (anchors require one).
const writeWitness = (dir, runId, issue) => fs.writeFileSync(path.join(dir, "chain-head.json"),
  JSON.stringify(computeChainHead(fs.readFileSync(path.join(dir, "events.jsonl")), runId, issue), null, 2) + "\n");

const NOW = Date.parse("2026-07-13T18:00:00Z");

// --- evaluateBudgetLeg ---
test("budget: no events substrate + no escalate stop_reason → pass", () => {
  assert.equal(evaluateBudgetLeg({}, null).pass, true);
});

test("budget: no events substrate + budget-escalated(tokens) stop_reason → fail", () => {
  assert.equal(evaluateBudgetLeg({ stop_reason: "budget-escalated(tokens)" }, null).pass, false);
});

test("budget: events present, zero checkpoints → pass", () => {
  assert.equal(evaluateBudgetLeg({}, []).pass, true);
});

test("budget: last checkpoint breached at outcome escalate → fail", () => {
  assert.equal(evaluateBudgetLeg({}, [{ seq: 0, data: { breached: ["tokens"], outcome: "escalate" } }]).pass, false);
});

test("budget: last checkpoint breached at outcome stop (non-gating) → pass", () => {
  assert.equal(evaluateBudgetLeg({}, [{ seq: 0, data: { breached: ["tokens"], outcome: "stop" } }]).pass, true);
});

test("budget: last checkpoint clean → pass", () => {
  assert.equal(evaluateBudgetLeg({}, [{ seq: 0, data: { breached: [], outcome: "none" } }]).pass, true);
});

test("budget: LAST checkpoint wins (earlier escalate, later clean) → pass", () => {
  assert.equal(evaluateBudgetLeg({}, [
    { seq: 0, data: { breached: ["tokens"], outcome: "escalate" } },
    { seq: 1, data: { breached: [], outcome: "none" } },
  ]).pass, true);
});

test("budget: LAST checkpoint wins (earlier clean, later escalate) → fail", () => {
  assert.equal(evaluateBudgetLeg({}, [
    { seq: 0, data: { breached: [], outcome: "none" } },
    { seq: 1, data: { breached: ["tokens"], outcome: "escalate" } },
  ]).pass, false);
});

// --- evaluateLivenessLeg ---
test("liveness: no owner block (legacy) → pass", () => {
  assert.equal(evaluateLivenessLeg({}, NOW).pass, true);
});

test("liveness: well-formed running owner → pass", () => {
  assert.equal(evaluateLivenessLeg({ owner: { status: "running", last_heartbeat: "2026-07-13T17:59:00Z" } }, NOW).pass, true);
});

test("liveness: well-formed done owner, no heartbeat → pass, age null", () => {
  const r = evaluateLivenessLeg({ owner: { status: "done" } }, NOW);
  assert.equal(r.pass, true);
  assert.equal(r.heartbeat_age_secs, null);
});

test("liveness: owner present but missing status → fail", () => {
  assert.equal(evaluateLivenessLeg({ owner: {} }, NOW).pass, false);
});

test("liveness: owner status outside the closed set → fail", () => {
  assert.equal(evaluateLivenessLeg({ owner: { status: "weird" } }, NOW).pass, false);
});

test("liveness: owner is an array → fail", () => {
  assert.equal(evaluateLivenessLeg({ owner: [] }, NOW).pass, false);
});

test("liveness: owner is null → fail", () => {
  assert.equal(evaluateLivenessLeg({ owner: null }, NOW).pass, false);
});

// --- resolveTargetIssues ---
test("issues: explicit --issue wins", () => {
  assert.equal(resolveTargetIssues("FAFF-9", "FAFF-1", { outcomes: {} }).join(","), "FAFF-9");
});

test("issues: branch-derived when no explicit", () => {
  assert.equal(resolveTargetIssues(null, "FAFF-2", { outcomes: {} }).join(","), "FAFF-2");
});

test("issues: falls back to every terminal-outcome admitted issue", () => {
  assert.equal(resolveTargetIssues(null, null, { outcomes: { A: "shipped", B: "parked", C: "routed-out" } }).sort().join(","), "A,B,C");
});

test("issues: empty outcomes → empty set (vacuous, never a crash)", () => {
  assert.equal(resolveTargetIssues(null, null, { outcomes: {} }).length, 0);
});

// --- matchIssueFromBranchName (pure regex, no git spawn) ---
test("branch: faff-363-governance-check-... → FAFF-363", () => {
  assert.equal(matchIssueFromBranchName("faff-363-governance-check-github-action"), "FAFF-363");
});

test("branch: feature/FAFF-42-foo → FAFF-42", () => {
  assert.equal(matchIssueFromBranchName("feature/FAFF-42-foo"), "FAFF-42");
});

test("branch: main → null (no issue-shaped token)", () => {
  assert.equal(matchIssueFromBranchName("main"), null);
});

test("branch: non-string → null", () => {
  assert.equal(matchIssueFromBranchName(undefined), null);
});

// --- evaluateMergeFloorLeg (real fs fixtures) ---
test("floor: ac-complete + review pass → pass", (t) => {
  const tmp = mkTmpRunDir("faff-govcheck-floor-");
  removeAfter(t, tmp);
  writeFloorArtifacts(tmp, "FAFF-1", { acComplete: true, reviewVerdict: "pass" });
  assert.equal(evaluateMergeFloorLeg(tmp, "FAFF-1", "L3").pass, true);
});

test("floor: ac incomplete → fail", (t) => {
  const tmp = mkTmpRunDir("faff-govcheck-floor-");
  removeAfter(t, tmp);
  writeFloorArtifacts(tmp, "FAFF-2", { acComplete: false, reviewVerdict: "pass" });
  assert.equal(evaluateMergeFloorLeg(tmp, "FAFF-2", "L3").pass, false);
});

test("floor: review-verdict fail → fail", (t) => {
  const tmp = mkTmpRunDir("faff-govcheck-floor-");
  removeAfter(t, tmp);
  writeFloorArtifacts(tmp, "FAFF-3", { acComplete: true, reviewVerdict: "fail" });
  assert.equal(evaluateMergeFloorLeg(tmp, "FAFF-3", "L3").pass, false);
});

test("floor: missing artifacts entirely → fail (fail-closed)", (t) => {
  const tmp = mkTmpRunDir("faff-govcheck-floor-");
  removeAfter(t, tmp);
  assert.equal(evaluateMergeFloorLeg(tmp, "FAFF-404", "L3").pass, false);
});

// FAFF-1040: no holdout artifact is a genuinely-absent capability, so the holdout guarantee steps
// aside and the leg passes, not a `missing` refuse, at any level. This mirrors the live floor; the
// leg no longer forks on `level === "L4"`.
test("floor: no holdout artifact → pass-through, leg passes (any level, mirrors live floor)", (t) => {
  const tmp = mkTmpRunDir("faff-govcheck-floor-");
  removeAfter(t, tmp);
  writeFloorArtifacts(tmp, "FAFF-4", { acComplete: true, reviewVerdict: "pass" });
  assert.equal(evaluateMergeFloorLeg(tmp, "FAFF-4", "L4").pass, true);
});

test("floor: no holdout artifact → pass-through at L3 too", (t) => {
  const tmp = mkTmpRunDir("faff-govcheck-floor-");
  removeAfter(t, tmp);
  writeFloorArtifacts(tmp, "FAFF-4", { acComplete: true, reviewVerdict: "pass" });
  assert.equal(evaluateMergeFloorLeg(tmp, "FAFF-4", "L3").pass, true);
});

// FAFF-1147: the schema-2 per-criterion cross-check lives in the shared readAcComplete, which readAcFloor
// (the reader this leg calls) uses, so evaluateMergeFloorLeg sees the same semantics as the live floor.
const writeAc = (tmp, issue, obj) => {
  fs.mkdirSync(path.join(tmp, issue), { recursive: true });
  fs.writeFileSync(path.join(tmp, issue, "ac-checklist.json"), JSON.stringify(obj));
  fs.writeFileSync(path.join(tmp, issue, "review-verdict.json"), JSON.stringify({ signal: "pass", findings: [] }));
};

test("gov floor: schema-2 all-passed criteria + review pass → pass (cross-check via shared reader)", (t) => {
  const tmp = mkTmpRunDir("faff-govcheck-ac-schema2-");
  removeAfter(t, tmp);
  writeAc(tmp, "S2OK", { all_verified: true, criteria: [{ ac: "A", verified: "test x", passed: true }] });
  assert.equal(evaluateMergeFloorLeg(tmp, "S2OK", "L3").pass, true);
});

test("gov floor: schema-2 aggregate-true but a criterion passed:false → fail (auditable, fail-closed)", (t) => {
  const tmp = mkTmpRunDir("faff-govcheck-ac-schema2-");
  removeAfter(t, tmp);
  writeAc(tmp, "S2BAD", { all_verified: true, criteria: [{ ac: "A", verified: "Needs human verification: x", passed: false }] });
  const r = evaluateMergeFloorLeg(tmp, "S2BAD", "L3");
  assert.equal(r.pass, false);
  assert.equal(r.ac_complete, false);
});

test("gov floor: schema-1 back-compat still passes through the consumer", (t) => {
  const tmp = mkTmpRunDir("faff-govcheck-ac-schema2-");
  removeAfter(t, tmp);
  writeAc(tmp, "S1", { all_verified: true });
  assert.equal(evaluateMergeFloorLeg(tmp, "S1", "L3").pass, true);
});

// FAFF-1040: a fresh, caged, non-meets-spec holdout verdict is enforced (strict), so the leg blocks,
// exactly as the live floor does, at any level.
test("floor: fresh caged non-meets-spec holdout → strict → leg fails (any level)", (t) => {
  const tmp = mkTmpRunDir("faff-govcheck-holdout-strict-");
  removeAfter(t, tmp);
  writeFloorArtifacts(tmp, "FAFF-6", { acComplete: true, reviewVerdict: "pass" });
  fs.writeFileSync(path.join(tmp, "lane-boundary.json"), JSON.stringify({ version: 1, lane: "evaluator", container: "own", host: "local", accesses: { repo: "absent", host_socket: "absent" }, integrity_signal: false }));
  fs.writeFileSync(path.join(tmp, "FAFF-6", "build-progress.json"), JSON.stringify({ updated_at: new Date(1000).toISOString() }));
  fs.writeFileSync(path.join(tmp, "FAFF-6", "holdout.json"), JSON.stringify({ aggregate: "blocked", criteria: [] })); // fresh (written now > checkpoint epoch); non-meets-spec under the cage ratchet
  const r = evaluateMergeFloorLeg(tmp, "FAFF-6", "L3");
  assert.equal(r.pass, false);
  assert.ok(r.reasons.some((x) => /holdout/.test(x)));
});

// FAFF-1116: evaluateMergeFloorLeg inherits the resolveCanRun redirect with no separate edit. The
// captured sut_env_stood fact drives the same posture the live floor computes.
const cageBoundary = JSON.stringify({ version: 1, lane: "evaluator", container: "own", host: "local", accesses: { repo: "absent", host_socket: "absent" }, integrity_signal: false });
// Named apart from writeLedger above, which takes (runDir, ledger).
const writeStandableLedger = (dir, issue, standable) => {
  const led = { run_id: "r", level: "L3", admitted: [issue], outcomes: {} };
  if (standable !== undefined) led.capabilities = { [issue]: { sut_env_stood: standable } };
  fs.writeFileSync(path.join(dir, "run-ledger.json"), JSON.stringify(led));
};

// captured false + no holdout + cage → pass-through, leg passes (a stand-failed run is not newly blocked)
test("FAFF-1116: captured false + no holdout → pass-through, leg passes (no new block, mirrors live)", (t) => {
  const tmp = mkTmpRunDir("faff-govcheck-1116-false-");
  removeAfter(t, tmp);
  writeFloorArtifacts(tmp, "FAFF-7", { acComplete: true, reviewVerdict: "pass" });
  fs.writeFileSync(path.join(tmp, "lane-boundary.json"), cageBoundary);
  writeStandableLedger(tmp, "FAFF-7", false);
  assert.equal(evaluateMergeFloorLeg(tmp, "FAFF-7", "L4").pass, true);
});

// captured true + fresh non-meets-spec holdout + cage → strict → leg fails (matches the live floor)
test("FAFF-1116: captured true + fresh non-meets-spec → strict → leg fails (matches live)", (t) => {
  const tmp = mkTmpRunDir("faff-govcheck-1116-true-");
  removeAfter(t, tmp);
  writeFloorArtifacts(tmp, "FAFF-8", { acComplete: true, reviewVerdict: "pass" });
  fs.writeFileSync(path.join(tmp, "lane-boundary.json"), cageBoundary);
  fs.writeFileSync(path.join(tmp, "FAFF-8", "build-progress.json"), JSON.stringify({ updated_at: new Date(1000).toISOString() }));
  fs.writeFileSync(path.join(tmp, "FAFF-8", "holdout.json"), JSON.stringify({ aggregate: "blocked", criteria: [] }));
  writeStandableLedger(tmp, "FAFF-8", true);
  const r8 = evaluateMergeFloorLeg(tmp, "FAFF-8", "L3");
  assert.equal(r8.pass, false);
  assert.ok(r8.reasons.some((x) => /holdout/.test(x)));
});

// contradiction: captured false + fresh verdict + cage → faulted → strict → leg fails (fail-safe backstop)
test("FAFF-1116: contradiction (captured false + fresh verdict) → faulted → strict → leg fails", (t) => {
  const tmp = mkTmpRunDir("faff-govcheck-1116-contra-");
  removeAfter(t, tmp);
  writeFloorArtifacts(tmp, "FAFF-9", { acComplete: true, reviewVerdict: "pass" });
  fs.writeFileSync(path.join(tmp, "lane-boundary.json"), cageBoundary);
  fs.writeFileSync(path.join(tmp, "FAFF-9", "build-progress.json"), JSON.stringify({ updated_at: new Date(1000).toISOString() }));
  fs.writeFileSync(path.join(tmp, "FAFF-9", "holdout.json"), JSON.stringify({ aggregate: "meets-spec", criteria: [] }));
  writeStandableLedger(tmp, "FAFF-9", false);
  assert.equal(evaluateMergeFloorLeg(tmp, "FAFF-9", "L3").pass, false);
});

// --- evaluateRunDir + cmdGovernanceCheck: the full table over real fixtures ---
function passingRunDir(t) {
  const tmp = mkTmpRunDir("faff-govcheck-pass-");
  removeAfter(t, tmp);
  writeLedger(tmp, { run_id: "R1", admitted: ["FAFF-1"], outcomes: { "FAFF-1": "shipped" } });
  writeFloorArtifacts(tmp, "FAFF-1", { acComplete: true, reviewVerdict: "pass" });
  return tmp;
}

test("cmd: clean ledger + valid floor → exit 0", (t) => {
  const tmp = passingRunDir(t);
  const { result } = captureOutput(() => cmdGovernanceCheck(["--run-dir", tmp, "--issue", "FAFF-1", "--json"]));
  assert.equal(result, 0);
});

test("cmd: --json emits a parseable verdict", (t) => {
  const tmp = passingRunDir(t);
  const { stdout } = captureOutput(() => cmdGovernanceCheck(["--run-dir", tmp, "--issue", "FAFF-1", "--json"]));
  assert.equal(JSON.parse(stdout).pass, true);
});

test("cmd: undispatched admitted issue → exit 1 (completeness fail)", (t) => {
  const tmp = mkTmpRunDir("faff-govcheck-completeness-");
  removeAfter(t, tmp);
  writeLedger(tmp, { run_id: "R2", admitted: ["FAFF-1", "FAFF-2"], outcomes: { "FAFF-1": "shipped" } });
  const { result } = captureOutput(() => cmdGovernanceCheck(["--run-dir", tmp, "--issue", "FAFF-1"]));
  assert.equal(result, 1);
});

test("cmd: recorded budget escalate → exit 1 (budget fail)", (t) => {
  const tmp = mkTmpRunDir("faff-govcheck-budget-");
  removeAfter(t, tmp);
  writeLedger(tmp, { run_id: "R3", admitted: ["FAFF-1"], outcomes: { "FAFF-1": "shipped" } });
  writeFloorArtifacts(tmp, "FAFF-1", { acComplete: true, reviewVerdict: "pass" });
  fs.appendFileSync(path.join(tmp, "events.jsonl"),
    JSON.stringify({ schema: 1, run_id: "R3", seq: 0, ts: "t", phase: "run", type: "budget-checkpoint", data: { breached: ["tokens"], outcome: "escalate" } }) + "\n");
  const { result } = captureOutput(() => cmdGovernanceCheck(["--run-dir", tmp, "--issue", "FAFF-1"]));
  assert.equal(result, 1);
});

test("cmd: tampered/non-pass review-verdict → exit 1 (merge_floor fail)", (t) => {
  const tmp = mkTmpRunDir("faff-govcheck-floorfail-");
  removeAfter(t, tmp);
  writeLedger(tmp, { run_id: "R4", admitted: ["FAFF-1"], outcomes: { "FAFF-1": "shipped" } });
  writeFloorArtifacts(tmp, "FAFF-1", { acComplete: true, reviewVerdict: "needs-human" });
  const { result } = captureOutput(() => cmdGovernanceCheck(["--run-dir", tmp, "--issue", "FAFF-1"]));
  assert.equal(result, 1);
});

test("cmd: malformed run-ledger.json → exit 2 (fail-loud, not a leg failure)", (t) => {
  const tmp = mkTmpRunDir("faff-govcheck-malformed-");
  removeAfter(t, tmp);
  fs.writeFileSync(path.join(tmp, "run-ledger.json"), "{ not valid json");
  const { result } = captureOutput(() => cmdGovernanceCheck(["--run-dir", tmp]));
  assert.equal(result, 2);
});

// Multiple run dirs AND: one clean, one with an undispatched issue → overall fail.
test("cmd: multiple run dirs, one clean + one incomplete → exit 1 (AND over runs)", (t) => {
  const tmpA = mkTmpRunDir("faff-govcheck-and-a-");
  const tmpB = mkTmpRunDir("faff-govcheck-and-b-");
  removeAfter(t, tmpA, tmpB);
  writeLedger(tmpA, { run_id: "RA", admitted: ["FAFF-1"], outcomes: { "FAFF-1": "shipped" } });
  writeFloorArtifacts(tmpA, "FAFF-1", { acComplete: true, reviewVerdict: "pass" });
  writeLedger(tmpB, { run_id: "RB", admitted: ["FAFF-9"], outcomes: {} });
  const { result } = captureOutput(() => cmdGovernanceCheck(["--run-dir", tmpA, "--run-dir", tmpB, "--issue", "FAFF-1"]));
  assert.equal(result, 1);
});

test("cmd: sanity; the clean dir alone passes", (t) => {
  const tmpA = mkTmpRunDir("faff-govcheck-and-a-");
  removeAfter(t, tmpA);
  writeLedger(tmpA, { run_id: "RA", admitted: ["FAFF-1"], outcomes: { "FAFF-1": "shipped" } });
  writeFloorArtifacts(tmpA, "FAFF-1", { acComplete: true, reviewVerdict: "pass" });
  const { result: bothClean } = captureOutput(() => cmdGovernanceCheck(["--run-dir", tmpA, "--issue", "FAFF-1"]));
  assert.equal(bothClean, 0);
});

// Coherence never gates: an events↔ledger mismatch is a finding, not a failure.
function coherenceRun(t) {
  const tmp = mkTmpRunDir("faff-govcheck-coherence-");
  removeAfter(t, tmp);
  writeLedger(tmp, { run_id: "R5", admitted: ["FAFF-1"], outcomes: { "FAFF-1": "parked" } });
  writeFloorArtifacts(tmp, "FAFF-1", { acComplete: true, reviewVerdict: "pass" });
  fs.appendFileSync(path.join(tmp, "events.jsonl"),
    JSON.stringify({ schema: 1, run_id: "R5", seq: 0, ts: "t", phase: "build", type: "issue-outcome", issue: "FAFF-1", data: { outcome: "shipped" } }) + "\n");
  return evaluateRunDir(tmp, { issue: "FAFF-1", level: "L3", nowMs: Date.now(), root: tmp });
}

test("coherence: mismatch present in the finding", (t) => {
  const r = coherenceRun(t);
  assert.equal(r.legs.coherence.clean, false);
});

test("coherence: run STILL passes (report-only, never gates)", (t) => {
  const r = coherenceRun(t);
  assert.equal(r.pass, true);
});

// --- integrity leg + anchor routing (FAFF-568) ---
function cleanChainDir(t) {
  const tmp = mkTmpRunDir("faff-govcheck-integrity-");
  removeAfter(t, tmp);
  buildChainFixture(tmp, "run-i", [
    { phase: "run", type: "run-start" },
    { phase: "build", type: "build-start", issue: "FAFF-1" },
  ]);
  return tmp;
}

test("integrity: clean chain → leg pass", (t) => {
  const tmp = cleanChainDir(t);
  assert.equal(evaluateIntegrityLeg(tmp, "pass").pass, true);
});

test("integrity: broken chain → leg fail", (t) => {
  const tmp = cleanChainDir(t);
  const p = path.join(tmp, "events.jsonl");
  const ls = fs.readFileSync(p, "utf8").split("\n");
  ls[0] = ls[0].replace('"run-start"', '"run-abort"'); // equal-length byte edit of line 1
  fs.writeFileSync(p, ls.join("\n"));
  const broken = evaluateIntegrityLeg(tmp, "pass");
  assert.equal(broken.pass, false);
  assert.equal(broken.status, "broken");
});

test("integrity: absent events.jsonl → leg pass (no chain to break)", () => {
  assert.equal(evaluateIntegrityLeg(path.join(os.tmpdir(), "faff-govcheck-noexist-" + Date.now()), "pass").pass, true);
});

function legacyAnchorDir(t) {
  const tmp = mkTmpRunDir("faff-govcheck-legacy-anchor-");
  removeAfter(t, tmp);
  fs.writeFileSync(path.join(tmp, "events.jsonl"),
    JSON.stringify({ schema: 1, run_id: "run-l", seq: 0, ts: "t", phase: "run", type: "run-start" }) + "\n");
  return tmp;
}

test("integrity: legacy schema-1 anchor under pass → leg pass", (t) => {
  const tmp = legacyAnchorDir(t);
  assert.equal(evaluateIntegrityLeg(tmp, "pass").pass, true);
});

test("integrity: legacy schema-1 anchor under fail → leg fail", (t) => {
  const tmp = legacyAnchorDir(t);
  assert.equal(evaluateIntegrityLeg(tmp, "fail").pass, false);
});

// Anchor routing: a clean anchor passes; a broken anchor gates the aggregate and names integrity.
// An anchor with an events.jsonl but no witness fails (witness-absent).
function cleanAnchorDir(t) {
  const clean = mkTmpRunDir("faff-govcheck-anchor-clean-");
  removeAfter(t, clean);
  buildChainFixture(clean, "run-c", [
    { phase: "run", type: "run-start" },
    { phase: "build", type: "build-start", issue: "FAFF-1" },
  ]);
  return clean;
}

test("anchor: events.jsonl with NO chain-head.json → exit 1 (witness-absent, fail-closed)", (t) => {
  const clean = cleanAnchorDir(t);
  const { result: noWitnessRc } = captureOutput(() => cmdGovernanceCheck(["--anchor-dir", clean, "--json"]));
  assert.equal(noWitnessRc, 1);
});

test("anchor: witness-absent names the condition in the reason", (t) => {
  const clean = cleanAnchorDir(t);
  const { stdout: noWitnessOut } = captureOutput(() => cmdGovernanceCheck(["--anchor-dir", clean, "--json"]));
  assert.ok(JSON.parse(noWitnessOut).reasons.some((x) => /witness-absent/.test(x)));
});

// With no merge-floor evidence in the anchor, merge_floor fails even though integrity is clean.
test("anchor: clean chain but NO merge-floor evidence → exit 1 (merge_floor fail, integrity still clean)", (t) => {
  const clean = cleanAnchorDir(t);
  writeWitness(clean, "run-c", "FAFF-1");
  const { result: noFloorRc } = captureOutput(() => cmdGovernanceCheck(["--anchor-dir", clean]));
  assert.equal(noFloorRc, 1);
});

// FAFF-623: ac-checklist.json/review-verdict.json copied straight into the anchor dir (mirroring
// `faff events anchor`'s own copy target) → merge_floor passes too.
test("anchor: clean chain + clean merge-floor evidence → exit 0 (integrity + merge_floor, no full run-dir sweep)", (t) => {
  const clean = cleanAnchorDir(t);
  writeWitness(clean, "run-c", "FAFF-1");
  fs.writeFileSync(path.join(clean, "ac-checklist.json"), JSON.stringify({ all_verified: true }));
  fs.writeFileSync(path.join(clean, "review-verdict.json"), JSON.stringify({ signal: "pass", findings: [] }));
  const { result: cleanRc } = captureOutput(() => cmdGovernanceCheck(["--anchor-dir", clean]));
  assert.equal(cleanRc, 0);
});

function brokenAnchorRun(t) {
  const broken = mkTmpRunDir("faff-govcheck-anchor-broken-");
  removeAfter(t, broken);
  buildChainFixture(broken, "run-b", [
    { phase: "run", type: "run-start" },
    { phase: "build", type: "build-start", issue: "FAFF-1" },
    { phase: "build", type: "issue-outcome", issue: "FAFF-1", data: { outcome: "shipped" } },
  ]);
  writeWitness(broken, "run-b", "FAFF-1"); // pre-tamper witness: the head line stays intact, so `broken` keeps its own forensics
  const bp = path.join(broken, "events.jsonl");
  const bls = fs.readFileSync(bp, "utf8").split("\n");
  bls[1] = bls[1].replace('"build-start"', '"build-abort"'); // equal-length byte edit of line 2
  fs.writeFileSync(bp, bls.join("\n"));
  return captureOutput(() => cmdGovernanceCheck(["--anchor-dir", broken, "--json"]));
}

test("anchor: broken chain → exit 1 (integrity gates)", (t) => {
  const { result: brokenRc } = brokenAnchorRun(t);
  assert.equal(brokenRc, 1);
});

test("anchor: broken chain → reason names integrity", (t) => {
  const { stdout } = brokenAnchorRun(t);
  assert.ok(JSON.parse(stdout).reasons.some((x) => /integrity/.test(x)));
});

// Witness cross-check: a spoofed legacy downgrade is a FAIL under any legacy-policy, and a mixed log
// gates per legacy-policy with a warn note.
function witnessFixture(t) {
  const tmp = mkTmpRunDir("faff-govcheck-witness-");
  removeAfter(t, tmp);
  const lines = buildChainFixture(tmp, "run-w", [
    { phase: "run", type: "run-start" },
    { phase: "build", type: "build-start", issue: "FAFF-1" },
  ]);
  fs.writeFileSync(path.join(tmp, "chain-head.json"),
    JSON.stringify(computeChainHead(fs.readFileSync(path.join(tmp, "events.jsonl")), "run-w", "FAFF-1"), null, 2) + "\n");
  return { tmp, lines };
}

// Strip prev + downgrade schema: reads as legacy without the witness.
function spoofLegacyDowngrade(tmp, lines) {
  fs.writeFileSync(path.join(tmp, "events.jsonl"),
    lines.map((l) => { const { prev, ...rest } = JSON.parse(l); return JSON.stringify({ ...rest, schema: 1 }); }).join("\n") + "\n");
}

test("witness: honest anchored chain → leg pass, witness match", (t) => {
  const { tmp } = witnessFixture(t);
  const r = evaluateIntegrityLeg(tmp, "pass");
  assert.equal(r.pass, true);
  assert.equal(r.witness, "match");
});

test("witness: legacy-downgrade spoof → witness-mismatch FAIL even under legacy-policy pass", (t) => {
  const { tmp, lines } = witnessFixture(t);
  spoofLegacyDowngrade(tmp, lines);
  const spoofed = evaluateIntegrityLeg(tmp, "pass");
  assert.equal(spoofed.pass, false);
  assert.equal(spoofed.status, "witness-mismatch");
});

// Deleting the witness does not restore the spoof: as an anchor the dir fails witness-absent; as a
// bare run dir (no witness required) the same log keeps today's legacy-under-policy behaviour.
test("witness: spoof-minus-witness (deleted chain-head.json) → witness-absent FAIL as an anchor", (t) => {
  const { tmp, lines } = witnessFixture(t);
  spoofLegacyDowngrade(tmp, lines);
  fs.rmSync(path.join(tmp, "chain-head.json"));
  const minusWitness = evaluateIntegrityLeg(tmp, "pass", { requireWitness: true });
  assert.equal(minusWitness.pass, false);
  assert.equal(minusWitness.status, "witness-absent");
});

test("witness: the same dir as a bare RUN dir (no witness required) keeps legacy-under-pass", (t) => {
  const { tmp, lines } = witnessFixture(t);
  spoofLegacyDowngrade(tmp, lines);
  fs.rmSync(path.join(tmp, "chain-head.json"));
  assert.equal(evaluateIntegrityLeg(tmp, "pass").pass, true);
});

function mixedAnchorDir(t) {
  const tmp = mkTmpRunDir("faff-govcheck-mixed-");
  removeAfter(t, tmp);
  const legacy = JSON.stringify({ schema: 1, run_id: "run-m", seq: 0, ts: "t", phase: "run", type: "run-start" });
  const chained = JSON.stringify({ schema: 2, run_id: "run-m", seq: 1, ts: "t", prev: sha256Hex(Buffer.from(legacy, "utf8")), phase: "build", type: "build-start", issue: "FAFF-1" });
  fs.writeFileSync(path.join(tmp, "events.jsonl"), legacy + "\n" + chained + "\n");
  writeWitness(tmp, "run-m", "FAFF-1"); // anchors require a witness
  return tmp;
}

test("mixed: status mixed, passes under legacy-policy pass", (t) => {
  const tmp = mixedAnchorDir(t);
  const r = evaluateIntegrityLeg(tmp, "pass");
  assert.equal(r.pass, true);
  assert.equal(r.status, "mixed");
  assert.equal(r.note, null);
});

test("mixed: fails under legacy-policy fail", (t) => {
  const tmp = mixedAnchorDir(t);
  assert.equal(evaluateIntegrityLeg(tmp, "fail").pass, false);
});

test("mixed: warn → pass WITH a note (never silently identical to pass)", (t) => {
  const tmp = mixedAnchorDir(t);
  const r = evaluateIntegrityLeg(tmp, "warn");
  assert.equal(r.pass, true);
  assert.equal(typeof r.note, "string");
  assert.match(r.note, /warn/);
});

test("mixed: cmd under warn emits the stderr note", (t) => {
  const tmp = mixedAnchorDir(t);
  const { stderr } = captureOutput(() => cmdGovernanceCheck(["--anchor-dir", tmp, "--legacy-policy", "warn"]));
  assert.match(stderr, /integrity —/);
});

// Anchor discovery derivation: prefix-strip at any depth, traversal rejection, deletion skip. The
// anchors-path is relative, so each of these tests works from inside a folder that holds three anchors roots.
function deriveFixtureDir(t) {
  const tmp = mkTmpRunDir("faff-govcheck-derive-");
  removeAfter(t, tmp);
  for (const p of ["anchors", ".faff/anchors", ".faff/sub/anchors"]) {
    fs.mkdirSync(path.join(tmp, p, "run-1", "FAFF-1"), { recursive: true });
  }
  chdirFor(t, tmp);
  return tmp;
}

test("derive: 1-segment anchors-path", (t) => {
  deriveFixtureDir(t);
  assert.equal(deriveAnchorDirs(["anchors/run-1/FAFF-1/events.jsonl"], "anchors").dirs.join(","), "anchors/run-1/FAFF-1");
});

test("derive: 2-segment anchors-path", (t) => {
  deriveFixtureDir(t);
  assert.equal(deriveAnchorDirs([".faff/anchors/run-1/FAFF-1/chain-head.json"], ".faff/anchors").dirs.join(","), ".faff/anchors/run-1/FAFF-1");
});

test("derive: 3-segment anchors-path", (t) => {
  deriveFixtureDir(t);
  assert.equal(deriveAnchorDirs([".faff/sub/anchors/run-1/FAFF-1/events.jsonl"], ".faff/sub/anchors").dirs.join(","), ".faff/sub/anchors/run-1/FAFF-1");
});

test("derive: '..' segment rejected + reported", (t) => {
  deriveFixtureDir(t);
  const trav = deriveAnchorDirs([".faff/anchors/../../evil/x/events.jsonl"], ".faff/anchors");
  assert.equal(trav.dirs.length, 0);
  assert.equal(trav.dropped.length, 1);
});

test("derive: too-shallow path dropped, not misparsed", (t) => {
  deriveFixtureDir(t);
  assert.equal(deriveAnchorDirs([".faff/anchors/loose-file.json"], ".faff/anchors").dirs.length, 0);
});

test("derive: deleted anchor dir skipped (not carried anymore)", (t) => {
  deriveFixtureDir(t);
  assert.equal(deriveAnchorDirs([".faff/anchors/run-gone/FAFF-9/events.jsonl"], ".faff/anchors").dirs.length, 0);
});

// --anchors-root containment on an explicit --anchor-dir.
// FAFF-623: these tests assert containment, not full evaluation. With no events.jsonl at all, integrity
// trivially passes (nothing to verify), but merge_floor also runs against the same dir and fails closed
// on a missing ac-checklist.json/review-verdict.json, so clean floor evidence is written to keep the
// assertion about containment.
function anchorsRootFixture(t) {
  const tmp = mkTmpRunDir("faff-govcheck-root-");
  removeAfter(t, tmp);
  fs.mkdirSync(path.join(tmp, "anchors", "run-1", "FAFF-1"), { recursive: true });
  fs.mkdirSync(path.join(tmp, "outside"), { recursive: true });
  fs.writeFileSync(path.join(tmp, "anchors", "run-1", "FAFF-1", "ac-checklist.json"), JSON.stringify({ all_verified: true }));
  fs.writeFileSync(path.join(tmp, "anchors", "run-1", "FAFF-1", "review-verdict.json"), JSON.stringify({ signal: "pass", findings: [] }));
  return tmp;
}

test("anchors-root: contained --anchor-dir accepted", (t) => {
  const tmp = anchorsRootFixture(t);
  const { result: contained } = captureOutput(() =>
    cmdGovernanceCheck(["--anchor-dir", path.join(tmp, "anchors", "run-1", "FAFF-1"), "--anchors-root", path.join(tmp, "anchors")]));
  assert.equal(contained, 0);
});

test("anchors-root: escaping --anchor-dir → exit 2 (fail-loud, never verified)", (t) => {
  const tmp = anchorsRootFixture(t);
  const { result: escaped } = captureOutput(() =>
    cmdGovernanceCheck(["--anchor-dir", path.join(tmp, "outside"), "--anchors-root", path.join(tmp, "anchors")]));
  assert.equal(escaped, 2);
});

// FAFF-623: an L4 holdout on an anchor needs both holdout.json and its build-progress.json checkpoint.
// readHoldout's freshness check has nothing to compare against without the latter, and reports
// "blocked" even for a genuinely valid holdout.
function l4AnchorDir(t) {
  const l4 = mkTmpRunDir("faff-govcheck-anchor-l4-");
  removeAfter(t, l4);
  buildChainFixture(l4, "run-l4", [
    { phase: "run", type: "run-start" },
    { phase: "build", type: "build-start", issue: "FAFF-9" },
  ]);
  const writeWitnessL4 = (dir, runId, issue) => fs.writeFileSync(path.join(dir, "chain-head.json"),
    JSON.stringify(computeChainHead(fs.readFileSync(path.join(dir, "events.jsonl")), runId, issue), null, 2) + "\n");
  writeWitnessL4(l4, "run-l4", "FAFF-9");
  fs.writeFileSync(path.join(l4, "ac-checklist.json"), JSON.stringify({ all_verified: true }));
  fs.writeFileSync(path.join(l4, "review-verdict.json"), JSON.stringify({ signal: "pass", findings: [] }));
  const buildCompleteAt = new Date(Date.now() - 60000).toISOString();
  fs.writeFileSync(path.join(l4, "holdout.json"), JSON.stringify({
    aggregate: "meets-spec", code_blind: true,
    criteria: [{ class: "scenario", verdict: "met", evidence_present: true }],
  }));
  return { l4, buildCompleteAt };
}

test("anchor L4: holdout.json present but NO build-progress.json → exit 1 (freshness unprovable, blocked)", (t) => {
  const { l4 } = l4AnchorDir(t);
  const { result: noProgressRc } = captureOutput(() => cmdGovernanceCheck(["--anchor-dir", l4, "--level", "L4"]));
  assert.equal(noProgressRc, 1);
});

test("anchor L4: holdout.json + its build-progress.json → exit 0 (meets-spec, not blocked)", (t) => {
  const { l4, buildCompleteAt } = l4AnchorDir(t);
  fs.writeFileSync(path.join(l4, "build-progress.json"), JSON.stringify({ updated_at: buildCompleteAt, build: { pushed_at: buildCompleteAt } }));
  const { result: withProgressRc } = captureOutput(() => cmdGovernanceCheck(["--anchor-dir", l4, "--level", "L4"]));
  assert.equal(withProgressRc, 0);
});

// FAFF-1040 (supersedes FAFF-690 F1b): the merge_floor holdout leg is level-agnostic. It consults the
// capability posture (resolveHoldoutLeg), never the anchor-derived level. An L4-anchored dir with a clean
// AC + review floor and no holdout artifact passes (the absent capability is pass-through), at any anchor
// level and as the live floor does. With no events.jsonl the integrity leg trivially passes, which
// isolates merge_floor as the variable.
function levelAnchorDir(t) {
  const anchorDir = mkTmpRunDir("faff-govcheck-anchorlevel-");
  removeAfter(t, anchorDir);
  fs.writeFileSync(path.join(anchorDir, "ac-checklist.json"), JSON.stringify({ all_verified: true }));
  fs.writeFileSync(path.join(anchorDir, "review-verdict.json"), JSON.stringify({ signal: "pass", findings: [] }));
  return anchorDir;
}

test("FAFF-1040: L4 anchor-ledger + no holdout → merge-floor PASSES (holdout leg is level-agnostic, absent → pass-through)", (t) => {
  const anchorDir = levelAnchorDir(t);
  writeLedger(anchorDir, { run_id: "anchored", level: "L4" });
  const { result: l4NoHoldout } = captureOutput(() => cmdGovernanceCheck(["--anchor-dir", anchorDir])); // no --level → flag default L3
  assert.equal(l4NoHoldout, 0);
});

test("FAFF-1040: L3 anchor-ledger + clean floor (no holdout) → passes", (t) => {
  const anchorDir = levelAnchorDir(t);
  writeLedger(anchorDir, { run_id: "anchored", level: "L3" });
  const { result: l3Anchor } = captureOutput(() => cmdGovernanceCheck(["--anchor-dir", anchorDir]));
  assert.equal(l3Anchor, 0);
});

test("FAFF-1040: level-less anchor-ledger + clean floor → passes", (t) => {
  const anchorDir = levelAnchorDir(t);
  writeLedger(anchorDir, { run_id: "anchored" });
  const { result: noLevel } = captureOutput(() => cmdGovernanceCheck(["--anchor-dir", anchorDir]));
  assert.equal(noLevel, 0);
});

// A run dir carrying a clean chain still passes end-to-end (integrity wired into the full sweep).
test("run-dir: clean chain + valid floor → exit 0 (integrity leg passes in full sweep)", (t) => {
  const tmp = mkTmpRunDir("faff-govcheck-rundir-chain-");
  removeAfter(t, tmp);
  writeLedger(tmp, { run_id: "run-rc", admitted: ["FAFF-1"], outcomes: { "FAFF-1": "shipped" } });
  writeFloorArtifacts(tmp, "FAFF-1", { acComplete: true, reviewVerdict: "pass" });
  buildChainFixture(tmp, "run-rc", [
    { phase: "run", type: "run-start" },
    { phase: "build", type: "issue-outcome", issue: "FAFF-1", data: { outcome: "shipped" } },
  ]);
  const { result } = captureOutput(() => cmdGovernanceCheck(["--run-dir", tmp, "--issue", "FAFF-1"]));
  assert.equal(result, 0);
});

// --- FAFF-796: evaluateAnchorDir's outcome-aware merge_floor. It is n/a for a non-shipped run-level issue
// (pass, keyed off the anchor's own committed run-ledger.json outcome), still FAILS a shipped issue lacking
// floor files (never n/a on mere file absence), and is unchanged for a per-PR anchor (undefined outcome,
// anchored before its issue's outcome is recorded). ---
function parkedAnchorDir(t) {
  const parked = mkTmpRunDir("faff-govcheck-796-nonshipped-");
  removeAfter(t, parked);
  buildChainFixture(parked, "run-796", [
    { phase: "run", type: "run-start" },
    { phase: "build", type: "build-start", issue: "FAFF-1" },
  ]);
  writeWitness(parked, "run-796", "FAFF-1");
  return parked;
}

// No ac-checklist.json/review-verdict.json at all: a parked issue never reached review.
function parkedAnchorResult(t) {
  const parked = parkedAnchorDir(t);
  writeLedger(parked, { run_id: "run-796", admitted: ["FAFF-1"], outcomes: { "FAFF-1": "parked" } });
  return evaluateAnchorDir(parked, "pass", "L3");
}

test("FAFF-796: parked outcome + no floor files → merge_floor n/a (pass)", (t) => {
  const r = parkedAnchorResult(t);
  assert.equal(r.legs.merge_floor.pass, true);
});

test("FAFF-796: merge_floor.detail names n/a + the outcome", (t) => {
  const r = parkedAnchorResult(t);
  assert.match(r.legs.merge_floor.detail, /n\/a/);
  assert.match(r.legs.merge_floor.detail, /parked/);
});

test("FAFF-796: integrity still unconditional (on, even for a non-shipped issue)", (t) => {
  const r = parkedAnchorResult(t);
  assert.equal(r.legs.integrity.pass, true);
});

test("FAFF-796: overall pass (integrity on, merge_floor n/a)", (t) => {
  const r = parkedAnchorResult(t);
  assert.equal(r.pass, true);
});

for (const outcome of ["errored", "routed-out", "superseded"]) {
  test(`FAFF-796: ${outcome} outcome → merge_floor n/a (pass) too`, (t) => {
    const parked = parkedAnchorDir(t);
    writeLedger(parked, { run_id: "run-796", admitted: ["FAFF-1"], outcomes: { "FAFF-1": outcome } });
    const rr = evaluateAnchorDir(parked, "pass", "L3");
    assert.equal(rr.legs.merge_floor.pass, true);
    assert.equal(rr.pass, true);
  });
}

// A genuinely shipped issue with NO floor files must still FAIL: the n/a branch is keyed off a
// positive non-shipped outcome, never mere file absence.
function shippedAnchorDir(t) {
  const shipped = mkTmpRunDir("faff-govcheck-796-shipped-");
  removeAfter(t, shipped);
  buildChainFixture(shipped, "run-796s", [
    { phase: "run", type: "run-start" },
    { phase: "build", type: "build-start", issue: "FAFF-2" },
  ]);
  writeWitness(shipped, "run-796s", "FAFF-2");
  writeLedger(shipped, { run_id: "run-796s", admitted: ["FAFF-2"], outcomes: { "FAFF-2": "shipped" } });
  return shipped;
}

test("FAFF-796: shipped outcome + NO floor files → merge_floor still FAILS (never n/a on absence)", (t) => {
  const shipped = shippedAnchorDir(t);
  const noFloor = evaluateAnchorDir(shipped, "pass", "L3");
  assert.equal(noFloor.legs.merge_floor.pass, false);
  assert.equal(noFloor.pass, false);
});

test("FAFF-796: shipped outcome + valid floor files → merge_floor passes (evaluated as today)", (t) => {
  const shipped = shippedAnchorDir(t);
  fs.writeFileSync(path.join(shipped, "ac-checklist.json"), JSON.stringify({ all_verified: true }));
  fs.writeFileSync(path.join(shipped, "review-verdict.json"), JSON.stringify({ signal: "pass", findings: [] }));
  const withFloor = evaluateAnchorDir(shipped, "pass", "L3");
  assert.equal(withFloor.legs.merge_floor.pass, true);
  assert.equal(withFloor.pass, true);
});

// A per-PR anchor's ledger has no outcome recorded for its own issue yet (it is anchored before the
// ship handoff), so the outcome-aware branch must fall through to today's evaluation unchanged, not
// misread the absence as non-shipped.
function perPrAnchorDir(t) {
  const perPr = mkTmpRunDir("faff-govcheck-796-perpr-");
  removeAfter(t, perPr);
  buildChainFixture(perPr, "run-796p", [
    { phase: "run", type: "run-start" },
    { phase: "build", type: "build-start", issue: "FAFF-3" },
  ]);
  writeWitness(perPr, "run-796p", "FAFF-3");
  writeLedger(perPr, { run_id: "run-796p", admitted: ["FAFF-3"], outcomes: {} }); // no outcome yet
  return perPr;
}

test("FAFF-796: per-PR anchor, outcome not yet recorded, no floor files → merge_floor FAILS (unchanged today's behaviour)", (t) => {
  const perPr = perPrAnchorDir(t);
  const noFloor = evaluateAnchorDir(perPr, "pass", "L3");
  assert.equal(noFloor.legs.merge_floor.pass, false);
});

test("FAFF-796: per-PR anchor, outcome not yet recorded, valid floor → merge_floor passes (unchanged today's behaviour)", (t) => {
  const perPr = perPrAnchorDir(t);
  fs.writeFileSync(path.join(perPr, "ac-checklist.json"), JSON.stringify({ all_verified: true }));
  fs.writeFileSync(path.join(perPr, "review-verdict.json"), JSON.stringify({ signal: "pass", findings: [] }));
  const withFloor = evaluateAnchorDir(perPr, "pass", "L3");
  assert.equal(withFloor.legs.merge_floor.pass, true);
  assert.equal(withFloor.pass, true);
});

// --- FAFF-796: --from-tree discovery, the git-only filesystem-walk source. It reuses deriveAnchorDirs's
// own containment/traversal/deletion-skip logic (never a forked walk). ---
function fromTreeFixture(t) {
  const tmp = mkTmpRunDir("faff-govcheck-796-fromtree-");
  removeAfter(t, tmp);
  fs.mkdirSync(path.join(tmp, "anchors", "run-A", "FAFF-1"), { recursive: true });
  fs.mkdirSync(path.join(tmp, "anchors", "run-A", "FAFF-2"), { recursive: true });
  fs.mkdirSync(path.join(tmp, "anchors", "run-B", "FAFF-9"), { recursive: true });
  fs.writeFileSync(path.join(tmp, "anchors", "run-A", "summary.md"), "# a\n"); // depth-1 file, must be excluded
  fs.writeFileSync(path.join(tmp, "anchors", "run-A", ".DS_Store"), ""); // a stray non-summary file, must also be excluded and reported
  return tmp;
}

test("from-tree: whole-tree walk discovers every <run>/<issue> dir", (t) => {
  const tmp = fromTreeFixture(t);
  const whole = deriveAnchorDirsFromTree(path.join(tmp, "anchors"));
  assert.equal(whole.dirs.sort().join(","), [
    path.join(tmp, "anchors", "run-A", "FAFF-1"),
    path.join(tmp, "anchors", "run-A", "FAFF-2"),
    path.join(tmp, "anchors", "run-B", "FAFF-9"),
  ].sort().join(","));
});

test("from-tree: the run-level summary.md is excluded from dirs[]", (t) => {
  const tmp = fromTreeFixture(t);
  const whole = deriveAnchorDirsFromTree(path.join(tmp, "anchors"));
  assert.ok(!whole.dirs.some((d) => d.endsWith("summary.md")));
});

test("from-tree: …but IS reported in dropped[] (diagnostic parity with the stdin source; FAFF-796 adversarial finding)", (t) => {
  const tmp = fromTreeFixture(t);
  const whole = deriveAnchorDirsFromTree(path.join(tmp, "anchors"));
  assert.ok(whole.dropped.some((d) => d.path === path.join(tmp, "anchors", "run-A", "summary.md") && /summary\.md/.test(d.reason)));
});

test("from-tree: a stray non-summary file is also excluded from dirs[] AND reported in dropped[]", (t) => {
  const tmp = fromTreeFixture(t);
  const whole = deriveAnchorDirsFromTree(path.join(tmp, "anchors"));
  assert.ok(!whole.dirs.some((d) => d.endsWith(".DS_Store")));
  assert.ok(whole.dropped.some((d) => d.path === path.join(tmp, "anchors", "run-A", ".DS_Store") && /not a directory/.test(d.reason)));
});

test("from-tree: --run scopes the walk to exactly that run", (t) => {
  const tmp = fromTreeFixture(t);
  const scoped = deriveAnchorDirsFromTree(path.join(tmp, "anchors"), "run-A");
  assert.equal(scoped.dirs.sort().join(","), [
    path.join(tmp, "anchors", "run-A", "FAFF-1"),
    path.join(tmp, "anchors", "run-A", "FAFF-2"),
  ].sort().join(","));
});

test("from-tree: a named run that doesn't exist → empty, no throw", (t) => {
  const tmp = fromTreeFixture(t);
  assert.equal(deriveAnchorDirsFromTree(path.join(tmp, "anchors"), "run-gone").dirs.length, 0);
});

test("from-tree: an absent anchors-path entirely → empty, no throw", (t) => {
  const tmp = fromTreeFixture(t);
  assert.equal(deriveAnchorDirsFromTree(path.join(tmp, "nope")).dirs.length, 0);
});

// End to end through cmdGovernanceCheck: --from-tree + --run, cwd-relative anchors-path.
test("from-tree: CLI shell (--derive-anchor-dirs + --from-tree + --run) exit 0", (t) => {
  const tmp = fromTreeFixture(t);
  chdirFor(t, tmp);
  const { result } = captureOutput(() => cmdGovernanceCheck(["--derive-anchor-dirs", "anchors", "--from-tree", "--run", "run-A"]));
  assert.equal(result, 0);
});

test("from-tree: CLI shell prints exactly run-A's derived dirs", (t) => {
  const tmp = fromTreeFixture(t);
  chdirFor(t, tmp);
  const { stdout } = captureOutput(() => cmdGovernanceCheck(["--derive-anchor-dirs", "anchors", "--from-tree", "--run", "run-A"]));
  assert.equal(stdout.split("\n").filter(Boolean).sort().join(","), ["anchors/run-A/FAFF-1", "anchors/run-A/FAFF-2"].sort().join(","));
});

// Integration: an anchor-run-minted, all-parked run-level tree discovers via --from-tree and the discovered
// subdir passes evaluateAnchorDir (integrity on, merge_floor n/a).
function e2eAnchorsRoot(t) {
  const anchorsRoot = mkTmpRunDir("faff-govcheck-796-e2e-");
  removeAfter(t, anchorsRoot);
  const runDir = path.join(anchorsRoot, "run-796e2e");
  fs.mkdirSync(path.join(runDir, "FAFF-1"), { recursive: true });
  const ledgerObj = { run_id: "run-796e2e", admitted: ["FAFF-1"], outcomes: { "FAFF-1": "parked" } };
  const ledgerBytes = JSON.stringify(ledgerObj, null, 2) + "\n";
  buildChainFixture(runDir, "run-796e2e", [
    { phase: "run", type: "run-start" },
    { phase: "run", type: "ledger-write", data: { ledger_sha256: sha256Hex(Buffer.from(ledgerBytes, "utf8")) } },
  ]);
  writeWitness(runDir, "run-796e2e", "FAFF-1");
  fs.writeFileSync(path.join(runDir, "run-ledger.json"), ledgerBytes);

  const dest = path.join(anchorsRoot, "run-796e2e", "FAFF-1");
  fs.copyFileSync(path.join(runDir, "events.jsonl"), path.join(dest, "events.jsonl"));
  fs.copyFileSync(path.join(runDir, "chain-head.json"), path.join(dest, "chain-head.json"));
  fs.copyFileSync(path.join(runDir, "run-ledger.json"), path.join(dest, "run-ledger.json"));
  return { anchorsRoot, dest };
}

test("e2e: --from-tree discovers the anchored all-parked issue subdir", (t) => {
  const { anchorsRoot, dest } = e2eAnchorsRoot(t);
  const disc = deriveAnchorDirsFromTree(anchorsRoot, "run-796e2e");
  assert.equal(disc.dirs.length, 1);
  assert.equal(disc.dirs[0], dest);
});

test("e2e: discovered subdir passes evaluateAnchorDir (integrity on, merge_floor n/a)", (t) => {
  const { anchorsRoot } = e2eAnchorsRoot(t);
  const disc = deriveAnchorDirsFromTree(anchorsRoot, "run-796e2e");
  const v = evaluateAnchorDir(disc.dirs[0], "pass", "L3");
  assert.equal(v.pass, true);
});

// --- usage errors ---
test("cmd: no --run-dir/--anchor-dir → exit 2 (usage)", () => {
  const { result } = captureOutput(() => cmdGovernanceCheck([]));
  assert.equal(result, 2);
});

test("cmd: unrecognised --level → exit 2 (usage)", (t) => {
  const tmp = mkTmpRunDir("faff-govcheck-badlevel-");
  removeAfter(t, tmp);
  writeLedger(tmp, { run_id: "R6", admitted: [], outcomes: {} });
  const { result } = captureOutput(() => cmdGovernanceCheck(["--run-dir", tmp, "--level", "L9"]));
  assert.equal(result, 2);
});

test("cmd: nonexistent --run-dir → exit 2 (usage)", () => {
  const { result } = captureOutput(() => cmdGovernanceCheck(["--run-dir", "/definitely/not/a/real/path"]));
  assert.equal(result, 2);
});

// The CLI seam, in a temporary folder with its own .faff/config.yaml.
test("a clean run dir through the CLI → exit 0 with a passing --json verdict", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "faff-governance-check-cli-"));
  removeAfter(t, root);
  fs.mkdirSync(path.join(root, ".faff"));
  fs.writeFileSync(path.join(root, ".faff", "config.yaml"), "");
  const runDir = path.join(root, "run");
  fs.mkdirSync(runDir);
  writeLedger(runDir, { run_id: "R1", admitted: ["FAFF-1"], outcomes: { "FAFF-1": "shipped" } });
  writeFloorArtifacts(runDir, "FAFF-1", { acComplete: true, reviewVerdict: "pass" });
  const r = runCli(["governance-check", "--run-dir", runDir, "--issue", "FAFF-1", "--json"], { cwd: root });
  assert.equal(r.code, 0);
  assert.equal(JSON.parse(r.stdout).pass, true);
});
