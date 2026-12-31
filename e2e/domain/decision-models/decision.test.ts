import assert from "node:assert/strict";
import { test } from "node:test";
import { Maybe } from "../../kernel/maybe.ts";
import { decisionDocument, parseDecision, withCounter } from "./decision.ts";
import { STDERR_EXCERPT_LIMIT, describeDecisionFailure, stderrExcerpt } from "./decision-failure.ts";
import { COMPACT, jsonText } from "../json/json-text.ts";
import { decision, distribution, errorOf, valueOf } from "./testing/samples.ts";

const ANSWER = { model: "model-1", label: "supported", confidence: 0.8, usage: { requests: 1, cost_usd: 0.25 }, probabilities: { supported: 0.8, insufficient: 0.05, contradicted: 0.15 } };

test("an answer is read with its confidence, its usage and its probabilities in the order given", () => {
  assert.deepEqual(valueOf(parseDecision(ANSWER, "model-1")), {
    label: "supported",
    model: "model-1",
    confidence: Maybe.some(0.8),
    usage: [{ name: "requests", value: 1 }, { name: "cost_usd", value: 0.25 }],
    probabilities: Maybe.some([{ label: "supported", probability: 0.8 }, { label: "insufficient", probability: 0.05 }, { label: "contradicted", probability: 0.15 }]),
  });
});

test("confidence, usage and probabilities may be left out, and a null confidence means none", () => {
  assert.deepEqual(valueOf(parseDecision({ model: "model-1", label: "insufficient" }, "model-1")), decision("insufficient"));
  assert.deepEqual(valueOf(parseDecision({ model: "model-1", label: "insufficient", confidence: null, probabilities: null, usage: {} }, "model-1")), decision("insufficient"));
});

test("each way an answer can be wrong is its own error", () => {
  const kindOf = (answer: unknown) => errorOf(parseDecision(answer, "model-1")).kind;
  assert.equal(kindOf("supported"), "not-an-object");
  assert.equal(kindOf({}), "label-invalid");
  assert.equal(kindOf({ ...ANSWER, label: "unsure" }), "label-invalid");
  assert.deepEqual(errorOf(parseDecision({ ...ANSWER, model: "model-2" }, "model-1")), { kind: "model-differs", asked: "model-1" });
  assert.equal(kindOf({ label: "supported" }), "model-differs");
  for (const confidence of [2, -0.1, true, "0.5"]) assert.equal(kindOf({ ...ANSWER, confidence }), "confidence-invalid", String(confidence));
  for (const usage of [null, [], { requests: -1 }, { requests: "1" }, { requests: true }]) assert.equal(kindOf({ ...ANSWER, usage }), "usage-invalid", JSON.stringify(usage));
  const distributions = [
    { supported: 1 },
    { supported: 0.1, contradicted: 0.8, insufficient: 0.1 },
    { supported: 0.5, contradicted: 0.5, insufficient: 0.5 },
    { supported: 0.8, contradicted: 0.15, insufficient: 0.05, other: 0 },
    { supported: 1.2, contradicted: -0.1, insufficient: -0.1 },
    [0.8, 0.15, 0.05],
  ];
  for (const probabilities of distributions) assert.equal(kindOf({ ...ANSWER, probabilities }), "probabilities-invalid", JSON.stringify(probabilities));
});

test("probabilities may miss a total of 1 by 0.001 and no more, and a tie for the largest still leads", () => {
  assert.ok(parseDecision({ ...ANSWER, probabilities: { supported: 0.8, contradicted: 0.15, insufficient: 0.0505 } }, "model-1").isOk());
  assert.ok(parseDecision({ ...ANSWER, probabilities: { supported: 0.8, contradicted: 0.15, insufficient: 0.052 } }, "model-1").isErr());
  assert.ok(parseDecision({ ...ANSWER, probabilities: { supported: 0.4, contradicted: 0.4, insufficient: 0.2 } }, "model-1").isOk());
});

test("an answer is written as label, model, confidence, usage, and probabilities only when it has them", () => {
  assert.equal(jsonText(decisionDocument(valueOf(parseDecision(ANSWER, "model-1"))), COMPACT), '{"label":"supported","model":"model-1","confidence":0.8,"usage":{"requests":1,"cost_usd":0.25},"probabilities":{"supported":0.8,"insufficient":0.05,"contradicted":0.15}}');
  assert.equal(jsonText(decisionDocument(decision("insufficient")), COMPACT), '{"label":"insufficient","model":"model-1","confidence":null,"usage":{}}');
});

test("a counter is added at the end, replacing one of the same name", () => {
  const timed = withCounter(decision("supported", { usage: [{ name: "latency_ms", value: 1 }, { name: "requests", value: 1 }] }), "latency_ms", 7);
  assert.deepEqual(timed.usage, [{ name: "requests", value: 1 }, { name: "latency_ms", value: 7 }]);
});

test("the excerpt of standard error is its end, cut to a fixed length", () => {
  assert.equal(stderrExcerpt("  short\n"), "short");
  const long = `${"x".repeat(5000)}the last words`;
  const excerpt = stderrExcerpt(long);
  assert.equal(excerpt.length, STDERR_EXCERPT_LIMIT + "[...] ".length);
  assert.ok(excerpt.startsWith("[...] x") && excerpt.endsWith("the last words"));
});

test("a failure is described with what the operator needs: the variable to set, the status, the program's last words", () => {
  assert.equal(describeDecisionFailure({ kind: "credential-missing", provider: "TypeSafe", variable: "TYPESAFE_API_KEY" }), "Set TYPESAFE_API_KEY for TypeSafe");
  assert.equal(describeDecisionFailure({ kind: "http-status", provider: "TypeSafe", status: 403 }), "TypeSafe returned HTTP 403");
  assert.equal(describeDecisionFailure({ kind: "program-failed", program: "adapter", ending: { kind: "exit-code", code: 3 }, stderr: "quota exceeded" }), "adapter ended with exit code 3; standard error ended: quota exceeded");
  assert.equal(describeDecisionFailure({ kind: "program-failed", program: "adapter", ending: { kind: "exit-code", code: 3 }, stderr: "" }), "adapter ended with exit code 3; it wrote nothing to standard error");
  assert.equal(describeDecisionFailure({ kind: "program-timed-out", program: "adapter", afterMs: 2500, stderr: "" }), "adapter timed out after 2.5 seconds; it wrote nothing to standard error");
  assert.equal(describeDecisionFailure({ kind: "decision-invalid", error: { kind: "label-invalid" }, stderr: "" }), "invalid label");
});

test("probabilities read in a test helper's order are the ones written", () => {
  assert.deepEqual(decisionDocument(decision("supported", { probabilities: distribution(0.8, 0.15, 0.05) }))["probabilities"], { supported: 0.8, contradicted: 0.15, insufficient: 0.05 });
});
