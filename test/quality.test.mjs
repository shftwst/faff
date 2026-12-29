// FAFF-418 — `faff quality`: per-run quality/outcome telemetry (the mirror of economics).
// A PURE, read-only reporting subcommand (parity with economics / budget check /
// runcheck): no tracker/network/LLM, touches no producer. It composes the run-ledger
// terminal outcomes (authoritative) + the events.jsonl issue-outcome events' FAFF-418
// gate/rework tags into a QualityReport. Drives the real entrypoint end-to-end over
// filesystem fixtures (mirrors economics.test.mjs), plus the event-schema extension. The
// last section calls the pure core (computeQualityReport, renderQualityReport) directly
// over in-memory ledgers and event arrays.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { computeQualityReport, renderQualityReport } from "../plugin/skills/faff/bin/lib/quality.js";

const CLI = join(dirname(fileURLToPath(import.meta.url)), "..", "plugin", "skills", "faff", "bin", "faff");

function run(args, env = {}, input) {
  const r = spawnSync("node", [CLI, ...args], {
    encoding: "utf8",
    input,
    env: { HOME: process.env.HOME, PATH: process.env.PATH, ...env },
  });
  return { code: r.status ?? 1, out: (r.stdout ?? "").toString(), err: (r.stderr ?? "").toString() };
}

function fixture({ ledger, events }) {
  const root = mkdtempSync(join(tmpdir(), "faff-quality-"));
  const runDir = join(root, ".faff", "runs", "run-test");
  mkdirSync(runDir, { recursive: true });
  writeFileSync(join(runDir, "run-ledger.json"), JSON.stringify(ledger));
  if (events != null) {
    writeFileSync(join(runDir, "events.jsonl"), events.map((e) => JSON.stringify(e)).join("\n") + "\n");
  }
  return { root, runDir, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

const ev = (issue, seq, data) => ({ schema: 1, run_id: "run-test", seq, ts: "t", phase: "build", type: "issue-outcome", issue, data });

test("quality --json: ledger+events derives park/rework/gate distribution", () => {
  const f = fixture({
    ledger: { run_id: "run-test", outcomes: { "FAFF-1": "shipped", "FAFF-2": "shipped", "FAFF-3": "parked", "FAFF-4": "routed-out" } },
    events: [
      ev("FAFF-1", 0, { outcome: "shipped", rework_turns: 0 }),
      ev("FAFF-2", 1, { outcome: "shipped", rework_turns: 2 }),
      ev("FAFF-3", 2, { outcome: "parked", gate: "adversarial", rework_turns: 1 }),
    ],
  });
  try {
    const r = run(["quality", "--run-dir", f.runDir, "--json"]);
    assert.equal(r.code, 0, r.err);
    const q = JSON.parse(r.out);
    assert.equal(q.source, "ledger+events");
    assert.equal(q.shipped_count, 2);
    // routed-out excluded from attempts (parity with economics).
    assert.equal(q.attempt_count, 3);
    assert.equal(q.parked_count, 1);
    assert.equal(q.park_rate, Number((1 / 3).toFixed(4)));
    assert.equal(q.rework.total_turns, 3);
    assert.equal(q.rework.reworked_attempts, 2);
    // mean_turns averages over tagged_attempts (3/3 here); full coverage ⇒ no warning.
    assert.equal(q.rework.tagged_attempts, 3);
    assert.equal(q.rework.mean_turns, 1);
    assert.equal(q.warnings.length, 0);
    assert.deepEqual(q.gate_catch, [{ gate: "adversarial", count: 1 }]);
    const pi3 = q.per_issue.find((p) => p.issue === "FAFF-3");
    assert.equal(pi3.gate, "adversarial");
    assert.equal(pi3.rework_turns, 1);
  } finally { f.cleanup(); }
});

test("quality: ledger-only run degrades cleanly (no events.jsonl)", () => {
  const f = fixture({ ledger: { run_id: "run-test", outcomes: { "FAFF-1": "shipped", "FAFF-2": "parked" } } });
  try {
    const r = run(["quality", "--run-dir", f.runDir, "--json"]);
    assert.equal(r.code, 0, r.err);
    const q = JSON.parse(r.out);
    assert.equal(q.source, "ledger");
    assert.deepEqual(q.gate_catch, []);
    assert.equal(q.rework.total_turns, null);
    assert.equal(q.rework.rework_rate, null);
    // outcome buckets + attempt_count still render off the ledger.
    assert.equal(q.attempt_count, 2);
    assert.equal(q.park_rate, 0.5);
  } finally { f.cleanup(); }
});

test("quality: table render names the run + park_rate", () => {
  const f = fixture({ ledger: { run_id: "run-test", outcomes: { "FAFF-1": "shipped" } } });
  try {
    const r = run(["quality", "--run-dir", f.runDir]);
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /# quality run-test/);
    assert.match(r.out, /park_rate=/);
  } finally { f.cleanup(); }
});

test("quality: no resolvable run dir exits 2", () => {
  const root = mkdtempSync(join(tmpdir(), "faff-quality-empty-"));
  try {
    // --root at an empty tree ⇒ latestRunDir finds nothing ⇒ exit 2.
    const r = run(["quality", "--root", root], { FAFF_RUN_DIR: "" });
    assert.equal(r.code, 2, r.out + r.err);
    assert.match(r.err, /no run dir/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// --- Event-schema extension (FAFF-418 gate / rework_turns tags) ---

test("events append: accepts valid gate + rework_turns on issue-outcome", () => {
  const root = mkdtempSync(join(tmpdir(), "faff-ev-"));
  mkdirSync(join(root, ".faff", "runs", "r"), { recursive: true });
  try {
    const r = run(["events", "append", "--run", "r", "--root", root],
      {}, JSON.stringify({ phase: "build", type: "issue-outcome", issue: "FAFF-1", data: { outcome: "parked", gate: "holdout", rework_turns: 3 } }));
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /"gate":"holdout"/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("events append: rejects off-vocab gate and negative rework_turns", () => {
  const root = mkdtempSync(join(tmpdir(), "faff-ev-"));
  mkdirSync(join(root, ".faff", "runs", "r"), { recursive: true });
  try {
    const bad = run(["events", "append", "--run", "r", "--root", root],
      {}, JSON.stringify({ phase: "build", type: "issue-outcome", issue: "FAFF-1", data: { outcome: "parked", gate: "linting" } }));
    assert.equal(bad.code, 1, "off-vocab gate must be rejected");
    assert.match(bad.err, /data\.gate/);
    const neg = run(["events", "append", "--run", "r", "--root", root],
      {}, JSON.stringify({ phase: "build", type: "issue-outcome", issue: "FAFF-1", data: { outcome: "shipped", rework_turns: -1 } }));
    assert.equal(neg.code, 1, "negative rework_turns must be rejected");
    assert.match(neg.err, /rework_turns/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// --- Pure core: computeQualityReport and renderQualityReport over in-memory ledgers and events ---

function sampleRun() {
  const ledger = {
    run_id: "r1",
    outcomes: {
      "FAFF-1": "shipped", "FAFF-2": "shipped", "FAFF-3": "parked",
      "FAFF-4": "errored", "FAFF-5": "routed-out", "FAFF-6": "unreached-budget",
    },
  };
  const events = [
    { type: "issue-outcome", issue: "FAFF-1", seq: 5, data: { outcome: "shipped", rework_turns: 0 } },
    { type: "issue-outcome", issue: "FAFF-2", seq: 6, data: { outcome: "shipped", rework_turns: 2 } },
    { type: "issue-outcome", issue: "FAFF-3", seq: 7, data: { outcome: "parked", gate: "adversarial", rework_turns: 1 } },
    { type: "issue-outcome", issue: "FAFF-4", seq: 8, data: { outcome: "errored", gate: "ci" } },
    { type: "build-start", issue: "FAFF-1", seq: 1, data: {} }, // non-outcome events ignored
  ];
  const q = computeQualityReport(ledger, events, { run_id: "r1" });
  return { ledger, q };
}

test("run_id from ledger", () => {
  const { q } = sampleRun();
  assert.equal(q.run_id, "r1");
});
test("shipped_count", () => {
  const { q } = sampleRun();
  assert.equal(q.shipped_count, 2);
});
// 6 outcomes minus routed-out + unreached-budget (2 non-attempts) = 4 attempts.
test("attempt_count excludes routed-out/unreached-budget", () => {
  const { q } = sampleRun();
  assert.equal(q.attempt_count, 4);
});
test("parked_count", () => {
  const { q } = sampleRun();
  assert.equal(q.parked_count, 1);
});
test("park_rate = 1/4", () => {
  const { q } = sampleRun();
  assert.equal(q.park_rate, 0.25);
});
test("source ledger+events", () => {
  const { q } = sampleRun();
  assert.equal(q.source, "ledger+events");
});
test("rework total_turns (0+2+1)", () => {
  const { q } = sampleRun();
  assert.equal(q.rework.total_turns, 3);
});
test("reworked_attempts (turns>0: FAFF-2, FAFF-3)", () => {
  const { q } = sampleRun();
  assert.equal(q.rework.reworked_attempts, 2);
});
test("tagged_attempts (rework_turns present: FAFF-1/2/3)", () => {
  const { q } = sampleRun();
  assert.equal(q.rework.tagged_attempts, 3);
});
test("rework_rate = 2/4 attempts", () => {
  const { q } = sampleRun();
  assert.equal(q.rework.rework_rate, 0.5);
});
test("mean_turns = 3/3 tagged (not diluted by the untagged FAFF-4)", () => {
  const { q } = sampleRun();
  assert.equal(q.rework.mean_turns, 1);
});
test("gate_catch fixed order (adversarial before ci)", () => {
  const { q } = sampleRun();
  assert.equal(q.gate_catch.length, 2);
  assert.equal(q.gate_catch[0].gate, "adversarial");
  assert.equal(q.gate_catch[1].gate, "ci");
});
test("outcomes bucket count matches ledger", () => {
  const { q } = sampleRun();
  assert.equal(q.outcomes.find((b) => b.bucket === "shipped").count, 2);
  assert.equal(q.outcomes.find((b) => b.bucket === "parked").count, 1);
});
test("per_issue enriched with gate + rework", () => {
  const { q } = sampleRun();
  const pi3 = q.per_issue.find((r) => r.issue === "FAFF-3");
  assert.ok(pi3);
  assert.equal(pi3.outcome, "parked");
  assert.equal(pi3.gate, "adversarial");
  assert.equal(pi3.rework_turns, 1);
});
test("per_issue includes a never-dispatched outcome, unenriched", () => {
  const { q } = sampleRun();
  const pi5 = q.per_issue.find((r) => r.issue === "FAFF-5");
  assert.ok(pi5);
  assert.equal(pi5.outcome, "routed-out");
  assert.equal(pi5.gate, undefined);
});
// Tags cover 3 of 4 attempts (FAFF-4 has no rework_turns): the coverage warning fires and
// the zero-ship warning does not, since 2 shipped.
test("rework-coverage warning fires (3 of 4 attempts tagged)", () => {
  const { q } = sampleRun();
  assert.equal(q.warnings.length, 1);
  assert.ok(q.warnings[0].includes("rework tags cover 3 of 4"));
});

// Ledger-only degradation (no events): outcome buckets still render, gate_catch is empty and
// every rework field is null except tagged_attempts, which is 0.
function ledgerOnlyRun() {
  const { ledger } = sampleRun();
  return computeQualityReport(ledger, [], { run_id: "r1" });
}
test("ledger-only source", () => {
  const qLedger = ledgerOnlyRun();
  assert.equal(qLedger.source, "ledger");
});
test("ledger-only gate_catch empty", () => {
  const qLedger = ledgerOnlyRun();
  assert.equal(qLedger.gate_catch.length, 0);
});
test("ledger-only rework nulled", () => {
  const qLedger = ledgerOnlyRun();
  assert.equal(qLedger.rework.total_turns, null);
  assert.equal(qLedger.rework.rework_rate, null);
});
test("ledger-only still has outcome buckets + attempt_count", () => {
  const qLedger = ledgerOnlyRun();
  assert.equal(qLedger.attempt_count, 4);
  assert.ok(qLedger.outcomes.length > 0);
});

// Zero-attempt run (only never-dispatched outcomes): rates are null, not 0/0.
const zeroAttemptRun = () => computeQualityReport({ run_id: "r0", outcomes: { "FAFF-9": "routed-out" } }, []);
test("zero-attempt park_rate null", () => {
  const qZero = zeroAttemptRun();
  assert.equal(qZero.park_rate, null);
  assert.equal(qZero.attempt_count, 0);
});
test("zero-attempt rework rates null", () => {
  const qZero = zeroAttemptRun();
  assert.equal(qZero.rework.rework_rate, null);
  assert.equal(qZero.rework.mean_turns, null);
});

test("empty ledger clean", () => {
  const qEmpty = computeQualityReport({}, []);
  assert.equal(qEmpty.attempt_count, 0);
  assert.equal(qEmpty.outcomes.length, 0);
  assert.equal(qEmpty.warnings.length, 0);
});

test("zero-ship warning fires on attempted-but-none-shipped", () => {
  const qNoShip = computeQualityReport({ run_id: "r", outcomes: { "FAFF-1": "parked", "FAFF-2": "errored" } }, []);
  assert.equal(qNoShip.warnings.length, 1);
  assert.equal(qNoShip.shipped_count, 0);
});

// gate_catch counts the gate that caught a non-shipped build, so a gate tag on a caught-then-shipped
// build stays out of it. Its rework still counts, and full tag coverage means no coverage warning.
function shippedGateRun() {
  return computeQualityReport(
    { run_id: "r2", outcomes: { "FAFF-7": "shipped" } },
    [{ type: "issue-outcome", issue: "FAFF-7", seq: 1, data: { outcome: "shipped", gate: "ci", rework_turns: 1 } }]
  );
}
test("gate on a shipped build excluded from gate_catch", () => {
  const qShipGate = shippedGateRun();
  assert.equal(qShipGate.gate_catch.length, 0);
});
test("rework on a shipped build still counted", () => {
  const qShipGate = shippedGateRun();
  assert.equal(qShipGate.rework.reworked_attempts, 1);
  assert.equal(qShipGate.rework.mean_turns, 1);
});
test("full tag coverage → no coverage warning", () => {
  const qShipGate = shippedGateRun();
  assert.equal(qShipGate.warnings.length, 0);
});

// A (malformed) reused seq keeps the first event encountered: only a strictly greater seq
// replaces the event already kept for the issue.
test("equal-seq duplicate keeps the first event", () => {
  const qDup = computeQualityReport(
    { run_id: "r3", outcomes: { "FAFF-8": "parked" } },
    [
      { type: "issue-outcome", issue: "FAFF-8", seq: 1, data: { outcome: "parked", gate: "ci" } },
      { type: "issue-outcome", issue: "FAFF-8", seq: 1, data: { outcome: "parked", gate: "holdout" } },
    ]
  );
  assert.equal(qDup.gate_catch.length, 1);
  assert.equal(qDup.gate_catch[0].gate, "ci");
});

// Render smoke: must not throw and must name the run.
test("render names run + park_rate", () => {
  const { q } = sampleRun();
  const rendered = renderQualityReport(q);
  assert.ok(rendered.includes("quality r1"));
  assert.ok(rendered.includes("park_rate=25.0%"));
});
