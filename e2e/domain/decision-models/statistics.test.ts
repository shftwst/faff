import assert from "node:assert/strict";
import { test } from "node:test";
import { Maybe } from "../../kernel/maybe.ts";
import { brierScore, fraction, retains, simulateRouting, summarise } from "./statistics.ts";
import { decision, distribution } from "./testing/samples.ts";

const close = (actual: Maybe<number>, expected: number): void => assert.ok(actual.isSome() && Math.abs(actual.value - expected) < 1e-12, `${JSON.stringify(actual)} is not ${expected}`);

test("a fraction with a zero denominator is Nothing, and a whole result is a plain number", () => {
  assert.deepEqual(fraction(1, 0), Maybe.nothing());
  assert.deepEqual(fraction(0, 4), Maybe.some(0));
  assert.deepEqual(fraction(3, 3), Maybe.some(1));
  assert.deepEqual(fraction(1, 4), Maybe.some(0.25));
});

test("the Brier score of one answer is worked by hand", () => {
  // (0.8-1)^2 + 0.15^2 + 0.05^2 = 0.04 + 0.0225 + 0.0025
  assert.ok(Math.abs(brierScore(distribution(0.8, 0.15, 0.05), "supported") - 0.065) < 1e-12);
  // 0.6^2 + (0.3-1)^2 + 0.1^2 = 0.36 + 0.49 + 0.01
  assert.ok(Math.abs(brierScore(distribution(0.6, 0.3, 0.1), "contradicted") - 0.86) < 1e-12);
  assert.equal(brierScore(distribution(1, 0, 0), "supported"), 0);
  assert.equal(brierScore(distribution(1, 0, 0), "insufficient"), 2);
});

// Five cases, worked by hand:
//   expected       given          probabilities       right   Brier
//   supported      supported      0.8 / 0.15 / 0.05   yes     0.065
//   contradicted   supported      0.6 / 0.3 / 0.1     no      0.86    a false clearance
//   insufficient   insufficient   none                yes
//   contradicted   contradicted   none                yes
//   insufficient   contradicted   none                no
const FIVE = [
  { expected: "supported", decision: decision("supported", { probabilities: distribution(0.8, 0.15, 0.05) }) },
  { expected: "contradicted", decision: decision("supported", { probabilities: distribution(0.6, 0.3, 0.1) }) },
  { expected: "insufficient", decision: decision("insufficient") },
  { expected: "contradicted", decision: decision("contradicted") },
  { expected: "insufficient", decision: decision("contradicted") },
] as const;

test("a summary of five cases matches the hand-worked values", () => {
  const summary = summarise(FIVE);
  assert.deepEqual([summary.cases, summary.correct, summary.casesWithProbabilities, summary.falseClearances], [5, 3, 2, 1]);
  close(summary.accuracy, 0.6);
  // (0.065 + 0.86) / 2
  close(summary.multiclassBrier, 0.4625);
  // 1 false clearance among the 4 cases whose expected answer is not `supported`
  close(summary.falseClearRateAmongUnproved, 0.25);
  // 1 false clearance among the 2 answers of `supported`
  close(summary.errorRateAmongClearances, 0.5);
  assert.deepEqual(summary.confusion, {
    supported: { supported: 1, contradicted: 0, insufficient: 0 },
    contradicted: { supported: 1, contradicted: 1, insufficient: 0 },
    insufficient: { supported: 0, contradicted: 1, insufficient: 1 },
  });
});

test("rates with nothing to divide by are Nothing", () => {
  const empty = summarise([]);
  assert.deepEqual([empty.accuracy, empty.multiclassBrier, empty.falseClearRateAmongUnproved, empty.errorRateAmongClearances], [Maybe.nothing(), Maybe.nothing(), Maybe.nothing(), Maybe.nothing()]);
  const neverClears = summarise([{ expected: "contradicted", decision: decision("insufficient") }]);
  assert.deepEqual(neverClears.errorRateAmongClearances, Maybe.nothing());
  assert.deepEqual(neverClears.falseClearRateAmongUnproved, Maybe.some(0));
  const onlyProved = summarise([{ expected: "supported", decision: decision("supported") }]);
  assert.deepEqual(onlyProved.falseClearRateAmongUnproved, Maybe.nothing());
  assert.deepEqual(onlyProved.accuracy, Maybe.some(1));
});

test("the first model keeps a substantive answer at or above the threshold, and nothing else", () => {
  assert.equal(retains(decision("supported", { confidence: 0.7 }), 0.7), true);
  assert.equal(retains(decision("contradicted", { confidence: 0.71 }), 0.7), true);
  assert.equal(retains(decision("supported", { confidence: 0.69 }), 0.7), false);
  assert.equal(retains(decision("insufficient", { confidence: 0.99 }), 0.7), false);
  assert.equal(retains(decision("supported"), 0), false);
});

// Five cases at threshold 0.7, worked by hand:
//   expected       first (confidence)      kept   other model     answer used    right
//   supported      supported (0.9)         yes    insufficient    supported      yes
//   contradicted   supported (0.8)         yes    contradicted    supported      no, a false clearance by the first model
//   contradicted   contradicted (0.5)      no     contradicted    contradicted   yes
//   insufficient   insufficient (0.99)     no     supported       supported      no, a false clearance by the other model
//   supported      supported (none)        no     supported       supported      yes
const ROUTED = [
  { expected: "supported", first: decision("supported", { confidence: 0.9 }), fallback: decision("insufficient") },
  { expected: "contradicted", first: decision("supported", { confidence: 0.8 }), fallback: decision("contradicted") },
  { expected: "contradicted", first: decision("contradicted", { confidence: 0.5 }), fallback: decision("contradicted") },
  { expected: "insufficient", first: decision("insufficient", { confidence: 0.99 }), fallback: decision("supported") },
  { expected: "supported", first: decision("supported"), fallback: decision("supported") },
] as const;

test("a simulated pair of models matches the hand-worked values", () => {
  const routing = simulateRouting(ROUTED, 0.7);
  assert.deepEqual([routing.firstStageRetained, routing.fallbackRequired, routing.firstStageFalseClearances], [2, 3, 1]);
  close(routing.retainedFraction, 0.4);
  assert.deepEqual([routing.pairedOutcome.cases, routing.pairedOutcome.correct, routing.pairedOutcome.falseClearances], [5, 3, 2]);
});

test("a model that gives no confidence keeps nothing, so every case goes to the other model", () => {
  const routing = simulateRouting([{ expected: "contradicted", first: decision("supported"), fallback: decision("contradicted") }], 0.5);
  assert.deepEqual([routing.firstStageRetained, routing.fallbackRequired, routing.pairedOutcome.correct], [0, 1, 1]);
  assert.deepEqual(routing.retainedFraction, Maybe.some(0));
});
