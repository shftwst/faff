// faff run-ledger: the pure ledger builders, the live-run guard and the terminal-outcome edit, then a
// real mint into a temporary folder (genesis chain and capture-capability). The mint verbs and the
// anchor are covered in run-ledger-init-interactive.test.mjs and run-ledger-init-self-drain.test.mjs.

import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { buildInteractiveLedger, buildSelfDrainLedger, applyTerminalOutcome, isLiveHigherLevel, MINT_MARKER_KEY, cmdRunLedger } from "../plugin/skills/faff/bin/lib/run-ledger.js";
import { mutateLedgerUnderLock } from "../plugin/skills/faff/bin/lib/heartbeat.js";
import { appendRecordUnderLock, verifyChain, verifyExitCode } from "../plugin/skills/faff/bin/lib/events.js";
import { runCli } from "./helpers/run-cli.mjs";

const nowIso = "2026-08-11T00:00:00.000Z";

// --- pure shape assertions over buildInteractiveLedger (no fs) ---

test("ledger level is the constant L2", () => {
  const led = buildInteractiveLedger({ runId: "run-20260811-000000-graft-TEST-1", issue: "TEST-1", nowIso, sessionId: null, pid: 4242 });
  assert.equal(led.level, "L2");
});

test("ledger admitted is exactly [issue]", () => {
  const led = buildInteractiveLedger({ runId: "run-20260811-000000-graft-TEST-1", issue: "TEST-1", nowIso, sessionId: null, pid: 4242 });
  assert.ok(Array.isArray(led.admitted));
  assert.equal(led.admitted.length, 1);
  assert.equal(led.admitted[0], "TEST-1");
});

test("ledger outcomes is EMPTY at mint", () => {
  const led = buildInteractiveLedger({ runId: "run-20260811-000000-graft-TEST-1", issue: "TEST-1", nowIso, sessionId: null, pid: 4242 });
  assert.ok(led.outcomes);
  assert.equal(typeof led.outcomes, "object");
  assert.equal(Object.keys(led.outcomes).length, 0);
});

test("ledger owner is running with the mint fields", () => {
  const led = buildInteractiveLedger({ runId: "run-20260811-000000-graft-TEST-1", issue: "TEST-1", nowIso, sessionId: null, pid: 4242 });
  assert.ok(led.owner);
  assert.equal(led.owner.status, "running");
  assert.equal(led.owner.pid, 4242);
  assert.equal(led.owner.started_at, nowIso);
  assert.equal(led.owner.last_heartbeat, nowIso);
});

test("ledger owner.session_id falls back to run_id when session unset", () => {
  const led = buildInteractiveLedger({ runId: "run-20260811-000000-graft-TEST-1", issue: "TEST-1", nowIso, sessionId: null, pid: 4242 });
  assert.equal(led.owner.session_id, "run-20260811-000000-graft-TEST-1");
});

test("ledger carries a minimal honest budget.envelope", () => {
  const led = buildInteractiveLedger({ runId: "run-20260811-000000-graft-TEST-1", issue: "TEST-1", nowIso, sessionId: null, pid: 4242 });
  assert.ok(led.budget);
  assert.ok(led.budget.envelope);
  assert.equal(typeof led.budget.envelope.ceilings, "object");
  assert.equal(led.budget.envelope.at_ceiling, "stop");
});

// --- FAFF-1028: base_sha + the post-feature mint marker ---

test("ledger stamps the post-feature mint marker unconditionally", () => {
  const led = buildInteractiveLedger({ runId: "run-20260811-000000-graft-TEST-1", issue: "TEST-1", nowIso, sessionId: null, pid: 4242 });
  assert.equal(led[MINT_MARKER_KEY], true);
});

test("ledger base_sha defaults to null when unresolved (never thrown, never omitted)", () => {
  const led = buildInteractiveLedger({ runId: "run-20260811-000000-graft-TEST-1", issue: "TEST-1", nowIso, sessionId: null, pid: 4242 });
  assert.equal(led.base_sha, null);
});

test("ledger base_sha carries a resolved sha verbatim", () => {
  const ledWithBase = buildInteractiveLedger({ runId: "run-20260811-000000-graft-TEST-2", issue: "TEST-2", nowIso, sessionId: null, pid: 1, baseSha: "deadbeef" });
  assert.equal(ledWithBase.base_sha, "deadbeef");
});

test("self-drain ledger also stamps the mint marker", () => {
  const drainLed = buildSelfDrainLedger({ runId: "run-20260811-000000-beepboop-full-abc123", nowIso, sessionId: null, pid: 1 });
  assert.equal(drainLed[MINT_MARKER_KEY], true);
});

test("self-drain ledger base_sha defaults to null when unresolved", () => {
  const drainLed = buildSelfDrainLedger({ runId: "run-20260811-000000-beepboop-full-abc123", nowIso, sessionId: null, pid: 1 });
  assert.equal(drainLed.base_sha, null);
});

// --- guard predicate ---

test("guard trips on a live L3 run", () => {
  assert.equal(isLiveHigherLevel({ level: "L3", owner: { status: "running" } }), true);
});

test("guard trips on a live L4 run", () => {
  assert.equal(isLiveHigherLevel({ level: "L4", owner: { status: "running" } }), true);
});

test("guard does NOT trip on a DONE higher-level run", () => {
  assert.equal(isLiveHigherLevel({ level: "L4", owner: { status: "done" } }), false);
});

test("guard does NOT trip on an L2 run", () => {
  assert.equal(isLiveHigherLevel({ level: "L2", owner: { status: "running" } }), false);
});

test("guard fail-safe: null/level-absent ledger never trips", () => {
  assert.equal(isLiveHigherLevel(null), false);
  assert.equal(isLiveHigherLevel({ owner: { status: "running" } }), false);
});

// --- terminal-outcome edit ---

test("terminal write records outcomes[issue]", () => {
  const term = applyTerminalOutcome(buildInteractiveLedger({ runId: "r", issue: "TEST-1", nowIso, sessionId: null, pid: 1 }), "TEST-1", "shipped", "2026-08-11T01:00:00.000Z");
  assert.equal(term.outcomes["TEST-1"], "shipped");
});

test("terminal write flips owner.status to done", () => {
  const term = applyTerminalOutcome(buildInteractiveLedger({ runId: "r", issue: "TEST-1", nowIso, sessionId: null, pid: 1 }), "TEST-1", "shipped", "2026-08-11T01:00:00.000Z");
  assert.equal(term.owner.status, "done");
  assert.equal(term.owner.last_heartbeat, "2026-08-11T01:00:00.000Z");
});

test("terminal write keeps admitted intact (completeness: admitted ⊆ outcomes.keys)", () => {
  const term = applyTerminalOutcome(buildInteractiveLedger({ runId: "r", issue: "TEST-1", nowIso, sessionId: null, pid: 1 }), "TEST-1", "shipped", "2026-08-11T01:00:00.000Z");
  assert.ok(term.admitted.every((i) => i in term.outcomes));
});

test("terminal write works for a non-shipped terminal (parked)", () => {
  const parkedTerm = applyTerminalOutcome({ admitted: ["X"], outcomes: {}, owner: { status: "running" } }, "X", "parked", nowIso);
  assert.equal(parkedTerm.outcomes["X"], "parked");
  assert.equal(parkedTerm.owner.status, "done");
});

// --- FAFF-1024: drain-gated owner-flip on a multi-issue (L4-style) ledger ---

test("multi-issue first outcome: outcomes[A] recorded", () => {
  const midDrain = applyTerminalOutcome({ admitted: ["A", "B"], outcomes: {}, owner: { status: "running" } }, "A", "shipped", "2026-08-11T02:00:00.000Z");
  assert.equal(midDrain.outcomes["A"], "shipped");
});

test("multi-issue first outcome: owner stays running (NOT drained; B is still queued)", () => {
  const midDrain = applyTerminalOutcome({ admitted: ["A", "B"], outcomes: {}, owner: { status: "running" } }, "A", "shipped", "2026-08-11T02:00:00.000Z");
  assert.equal(midDrain.owner.status, "running");
});

test("multi-issue first outcome: last_heartbeat still refreshed (proof of life)", () => {
  const midDrain = applyTerminalOutcome({ admitted: ["A", "B"], outcomes: {}, owner: { status: "running" } }, "A", "shipped", "2026-08-11T02:00:00.000Z");
  assert.equal(midDrain.owner.last_heartbeat, "2026-08-11T02:00:00.000Z");
});

test("multi-issue last outcome: outcomes[B] recorded", () => {
  const fullDrain = applyTerminalOutcome({ admitted: ["A", "B"], outcomes: { A: "shipped" }, owner: { status: "running" } }, "B", "shipped", "2026-08-11T03:00:00.000Z");
  assert.equal(fullDrain.outcomes["B"], "shipped");
});

test("multi-issue last outcome: owner flips to done (queue now drained)", () => {
  const fullDrain = applyTerminalOutcome({ admitted: ["A", "B"], outcomes: { A: "shipped" }, owner: { status: "running" } }, "B", "shipped", "2026-08-11T03:00:00.000Z");
  assert.equal(fullDrain.owner.status, "done");
});

test("non-draining write leaves a pre-existing owner.status untouched (never invented)", () => {
  const preexistingStatus = applyTerminalOutcome({ admitted: ["A", "B"], outcomes: {}, owner: { status: "paused" } }, "A", "shipped", nowIso);
  assert.equal(preexistingStatus.owner.status, "paused");
});

test("duplicate admitted entry does not miscount drain state (still running; B outstanding)", () => {
  const dupedAdmitted = applyTerminalOutcome({ admitted: ["A", "A", "B"], outcomes: {}, owner: { status: "running" } }, "A", "shipped", nowIso);
  assert.equal(dupedAdmitted.owner.status, "running");
});

test("duplicate admitted entry: draining the deduped set flips owner to done", () => {
  const dupedAdmittedDrained = applyTerminalOutcome({ admitted: ["A", "A", "B"], outcomes: { A: "shipped" }, owner: { status: "running" } }, "B", "shipped", nowIso);
  assert.equal(dupedAdmittedDrained.owner.status, "done");
});

// FAFF-1024 (adversarial finding): an admitted id that collides with an inherited Object.prototype key
// must not read as already-dispatched through the `in` operator's prototype-chain walk; only an own key counts
// (Object.hasOwn).

test("admitted id 'constructor' (Object.prototype key) is NOT treated as already-dispatched; owner stays running", () => {
  const protoCollision = applyTerminalOutcome({ admitted: ["A", "constructor"], outcomes: {}, owner: { status: "running" } }, "A", "shipped", nowIso);
  assert.equal(protoCollision.owner.status, "running");
});

test("recording the 'constructor' id itself correctly drains the queue", () => {
  const protoCollisionDrained = applyTerminalOutcome({ admitted: ["A", "constructor"], outcomes: { A: "shipped" }, owner: { status: "running" } }, "constructor", "shipped", nowIso);
  assert.equal(protoCollisionDrained.owner.status, "done");
  assert.ok(Object.hasOwn(protoCollisionDrained.outcomes, "constructor"));
});

// --- real mint into a temporary folder: the genesis chain verifies (basename == run_id, so prev == SHA-256(run_id)) ---

function mintRealRun(t) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "faff-run-ledger-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const runId = "run-20260811-000000-graft-TEST-1";
  const runDir = path.join(tmp, ".faff", "runs", runId);
  fs.mkdirSync(runDir, { recursive: true });
  mutateLedgerUnderLock(runDir, () => buildInteractiveLedger({ runId, issue: "TEST-1", nowIso, sessionId: null, pid: process.pid }));
  appendRecordUnderLock(runDir, (seq, _p, prevHash) => ({ schema: 2, run_id: runId, seq, ts: nowIso, prev: prevHash, phase: "run", type: "run-start" }));
  return { tmp, runId, runDir };
}

const readLedger = (runDir) => JSON.parse(fs.readFileSync(path.join(runDir, "run-ledger.json"), "utf8"));
const readEvents = (runDir) => fs.readFileSync(path.join(runDir, "events.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));

test("persisted ledger round-trips level L2", (t) => {
  const { runDir } = mintRealRun(t);
  const persisted = readLedger(runDir);
  assert.equal(persisted.level, "L2");
});

test("persisted ledger round-trips the FAFF-1028 mint marker", (t) => {
  const { runDir } = mintRealRun(t);
  const persisted = readLedger(runDir);
  assert.equal(persisted[MINT_MARKER_KEY], true);
});

// The physical seq-0 record is the `ledger-write` event that writing the ledger folds in (FAFF-564); the
// run-start is seq 1. The genesis invariant that matters is prev == SHA-256(run_id), which is why the
// chain still verifies after `events anchor` relocates the run directory.

test("genesis seq is 0 and schema 2", (t) => {
  const { runDir } = mintRealRun(t);
  const lines = readEvents(runDir);
  const genesis = lines[0];
  assert.equal(genesis.seq, 0);
  assert.equal(genesis.schema, 2);
  assert.equal(genesis.phase, "run");
});

test("genesis prev == SHA-256(run_id) (survives anchor relocation)", (t) => {
  const { runId, runDir } = mintRealRun(t);
  const lines = readEvents(runDir);
  const genesis = lines[0];
  const runIdHash = crypto.createHash("sha256").update(Buffer.from(runId, "utf8")).digest("hex");
  assert.equal(genesis.prev, runIdHash);
});

test("a run-start event is present in the genesis chain", (t) => {
  const { runDir } = mintRealRun(t);
  const lines = readEvents(runDir);
  assert.ok(lines.some((r) => r.type === "run-start"));
});

test("genesis chain verifies (faff events verify → verified)", (t) => {
  const { runDir } = mintRealRun(t);
  const verify = verifyChain(runDir);
  assert.equal(verifyExitCode(verify, "fail"), 0);
});

// --- FAFF-1116: capture-capability writes capabilities[issue].sut_env_stood; level is re-inherited ---

const capture = (tmp, runDir, stood) =>
  runCli(["run-ledger", "capture-capability", "--issue", "TEST-1", "--sut-env-stood", stood, "--run-dir", runDir], { cwd: tmp });

test("capture-capability exits 0", (t) => {
  const { runDir } = mintRealRun(t);
  const capRc = cmdRunLedger(["capture-capability", "--issue", "TEST-1", "--sut-env-stood", "true", "--run-dir", runDir]);
  assert.equal(capRc, 0);
});

test("capture-capability writes capabilities[issue].sut_env_stood=true", (t) => {
  const { tmp, runDir } = mintRealRun(t);
  capture(tmp, runDir, "true");
  const afterCap = readLedger(runDir);
  assert.ok(afterCap.capabilities);
  assert.ok(afterCap.capabilities["TEST-1"]);
  assert.equal(afterCap.capabilities["TEST-1"].sut_env_stood, true);
});

test("capture-capability preserves level by omission (no LEVEL_WRITE_ONCE)", (t) => {
  const { tmp, runDir } = mintRealRun(t);
  capture(tmp, runDir, "true");
  const afterCap = readLedger(runDir);
  assert.equal(afterCap.level, "L2");
});

test("capture-capability leaves admitted/outcomes/owner intact (additive)", (t) => {
  const { tmp, runDir } = mintRealRun(t);
  capture(tmp, runDir, "true");
  const afterCap = readLedger(runDir);
  assert.ok(Array.isArray(afterCap.admitted));
  assert.equal(afterCap.admitted[0], "TEST-1");
  assert.equal(Object.keys(afterCap.outcomes).length, 0);
  assert.ok(afterCap.owner);
  assert.equal(afterCap.owner.status, "running");
});

test("capture-capability re-write flips the field, level still L2", (t) => {
  const { tmp, runDir } = mintRealRun(t);
  capture(tmp, runDir, "true");
  capture(tmp, runDir, "false");
  const afterFlip = readLedger(runDir);
  assert.equal(afterFlip.capabilities["TEST-1"].sut_env_stood, false);
  assert.equal(afterFlip.level, "L2");
});
