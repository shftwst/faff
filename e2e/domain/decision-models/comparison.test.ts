import assert from "node:assert/strict";
import { test } from "node:test";
import { Maybe } from "../../kernel/maybe.ts";
import type { AnswerKey, KeyRow } from "./answer-key.ts";
import { keyDigest } from "./answer-key.ts";
import type { ArmIdentity } from "./arm.ts";
import { compareArms, usageOf } from "./comparison.ts";
import type { Decision } from "./decision.ts";
import type { Label } from "./label.ts";
import type { Attempt, RunRecord } from "./run-record.ts";
import { HASHES, decision, errorOf, valueOf } from "./testing/samples.ts";

const row = (packetId: string, expected: Label, corpus: string, split: KeyRow["split"]): KeyRow => ({ packetId, caseId: `case-${packetId}`, group: `group-${packetId}`, expected, basis: "why", corpus, split });

// Six cases: four held out (two from each file) and two for calibration.
const ROWS = [
  row("p1", "supported", "history", "holdout"),
  row("p2", "contradicted", "history", "holdout"),
  row("p3", "insufficient", "controls", "holdout"),
  row("p4", "contradicted", "controls", "holdout"),
  row("p5", "supported", "controls", "calibration"),
  row("p6", "insufficient", "controls", "calibration"),
];
const KEY: AnswerKey = { suite: "suite", rows: ROWS };

const arm = (model: string): ArmIdentity => ({ schema: 2, suite: "suite", provider: "external", model, adapter: "adapter", adapterRevision: Maybe.nothing(), keyDigest: keyDigest(ROWS, HASHES) });
const ok = (packetId: string): Attempt => ({ packetId, status: "ok", error: Maybe.nothing(), elapsedMs: Maybe.some(1) });
const run = (model: string, answers: readonly Decision[], attempts: readonly Attempt[] = ROWS.map((each) => ok(each.packetId))): RunRecord => ({
  arm: arm(model),
  results: answers.map((answer, index) => ({ packetId: ROWS[index]?.packetId ?? "", decision: answer })),
  attempts,
});

const tokens = (count: number) => [{ name: "requests", value: 1 }, { name: "input_tokens", value: count }];
//                 p1 right            p2 false clearance      p3 right                 p4 right                  p5 right               p6 wrong
const A = run("a", [
  decision("supported", { confidence: 0.95, usage: tokens(10) }), decision("supported", { confidence: 0.95, usage: tokens(20) }), decision("insufficient", { usage: tokens(30) }),
  decision("contradicted", { confidence: 0.5, usage: [{ name: "requests", value: 1 }] }), decision("supported", { confidence: 0.95 }), decision("contradicted", { confidence: 0.95 }),
]);
//                 p1 wrong                 p2 right                   p3 right                 p4 right                   p5 right               p6 right
const B = run("b", [decision("insufficient"), decision("contradicted"), decision("insufficient"), decision("contradicted"), decision("supported"), decision("insufficient")]);

test("the holdout cases are reported in a panel for all and one for each case file, in file-name order", () => {
  const comparison = valueOf(compareArms(KEY, A, B, 0.9, "holdout", HASHES));
  assert.deepEqual(comparison.splits.map((report) => report.split), ["holdout"]);
  const [holdout] = comparison.splits;
  assert.ok(holdout !== undefined);
  assert.deepEqual(holdout.panels.map((panel) => panel.name), ["all", "corpus:controls", "corpus:history"]);
  const [all, controls, history] = holdout.panels;
  assert.deepEqual([all?.a.cases, all?.a.correct, all?.a.falseClearances, all?.b.correct, all?.b.falseClearances], [4, 3, 1, 3, 0]);
  assert.deepEqual([controls?.a.cases, controls?.a.correct, history?.a.cases, history?.a.correct], [2, 2, 2, 1]);
  assert.deepEqual(all?.pairedCorrectness, [{ outcome: "only_a_correct", cases: 1 }, { outcome: "only_b_correct", cases: 1 }, { outcome: "both_correct", cases: 2 }]);
  assert.deepEqual(history?.pairedCorrectness, [{ outcome: "only_a_correct", cases: 1 }, { outcome: "only_b_correct", cases: 1 }]);
  assert.deepEqual(holdout.disagreementIds, ["case-p1", "case-p2"]);
});

test("asking one model first is simulated in both directions at the threshold", () => {
  const [holdout] = valueOf(compareArms(KEY, A, B, 0.9, "holdout", HASHES)).splits;
  assert.ok(holdout !== undefined);
  // A keeps p1 and p2 (0.95), passes p3 (insufficient) and p4 (0.5) to B; p2 stays a false clearance.
  assert.deepEqual([holdout.simulatedAThenB.firstStageRetained, holdout.simulatedAThenB.fallbackRequired, holdout.simulatedAThenB.firstStageFalseClearances, holdout.simulatedAThenB.pairedOutcome.correct], [2, 2, 1, 3]);
  // B gives no confidence, so every case goes to A.
  assert.deepEqual([holdout.simulatedBThenA.firstStageRetained, holdout.simulatedBThenA.fallbackRequired, holdout.simulatedBThenA.pairedOutcome.correct], [0, 4, 3]);
  const [strict] = valueOf(compareArms(KEY, A, B, 0.99, "holdout", HASHES)).splits;
  assert.equal(strict?.simulatedAThenB.firstStageRetained, 0);
});

test("all reports calibration then holdout, and each split counts only its own cases", () => {
  const comparison = valueOf(compareArms(KEY, A, B, 0.9, "all", HASHES));
  assert.deepEqual(comparison.splits.map((report) => [report.split, report.panels[0]?.a.cases]), [["calibration", 2], ["holdout", 4]]);
  assert.deepEqual([comparison.a.model, comparison.b.model, comparison.threshold], ["a", "b", 0.9]);
});

test("usage adds each counter over the answers kept and counts the cases that reported it and the attempts made", () => {
  const attempts: readonly Attempt[] = [ok("p1"), { ...ok("p2"), status: "failed" }, ok("p2"), { packetId: "p3", status: "started", error: Maybe.nothing(), elapsedMs: Maybe.nothing() }, ok("p3"), ok("p4"), ok("p5"), ok("p6")];
  const usage = usageOf({ ...A, attempts }, ["p1", "p2", "p3", "p4"]);
  assert.deepEqual(usage, {
    totalsOnSuccess: [{ name: "requests", value: 4 }, { name: "input_tokens", value: 60 }],
    casesReportingEachCounter: [{ name: "requests", value: 4 }, { name: "input_tokens", value: 3 }],
    recordedAttempts: 6,
    failedOrIncompleteAttempts: 2,
  });
});

test("a comparison is refused when the threshold, the packets, the key or the runs do not fit", () => {
  for (const threshold of [-0.1, 1.1, Number.NaN, Number.POSITIVE_INFINITY]) assert.equal(errorOf(compareArms(KEY, A, B, threshold, "all", HASHES)).kind, "threshold-out-of-range", String(threshold));
  assert.deepEqual(errorOf(compareArms(KEY, { ...A, arm: { ...A.arm, suite: "other" } }, B, 0.9, "all", HASHES)), { kind: "packets-differ", arm: "a" });
  const [first, ...rest] = ROWS;
  assert.ok(first !== undefined);
  const changedKey: AnswerKey = { suite: "suite", rows: [{ ...first, expected: "contradicted" }, ...rest] };
  assert.deepEqual(errorOf(compareArms(changedKey, A, B, 0.9, "all", HASHES)), { kind: "answer-key-changed", arm: "a" });
  assert.deepEqual(errorOf(compareArms(KEY, A, { ...B, results: B.results.slice(0, 4) }, 0.9, "all", HASHES)), { kind: "run-incomplete", arm: "b", undecided: 2, unexpected: 0 });
  assert.deepEqual(errorOf(compareArms(KEY, { ...A, results: [...A.results, { packetId: "p9", decision: decision("supported") }] }, B, 0.9, "all", HASHES)), { kind: "run-incomplete", arm: "a", undecided: 0, unexpected: 1 });
  const onlyHoldout: AnswerKey = { suite: "suite", rows: ROWS.slice(0, 4) };
  const fits = (record: RunRecord): RunRecord => ({ ...record, arm: { ...record.arm, keyDigest: keyDigest(onlyHoldout.rows, HASHES) }, results: record.results.slice(0, 4) });
  assert.deepEqual(errorOf(compareArms(onlyHoldout, fits(A), fits(B), 0.9, "all", HASHES)), { kind: "split-empty", split: "calibration" });
});

test("swapping the arms swaps the report and changes nothing else", () => {
  const forward = valueOf(compareArms(KEY, A, B, 0.9, "holdout", HASHES)).splits[0];
  const reversed = valueOf(compareArms(KEY, B, A, 0.9, "holdout", HASHES)).splits[0];
  assert.deepEqual(reversed?.panels[0]?.b, forward?.panels[0]?.a);
  assert.deepEqual(reversed?.simulatedBThenA, forward?.simulatedAThenB);
  assert.deepEqual(reversed?.usageB, forward?.usageA);
});
