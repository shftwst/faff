import assert from "node:assert/strict";
import { test } from "node:test";
import { Maybe } from "../../kernel/maybe.ts";
import { documentValueOf } from "../json/document-value.ts";
import { type Counted, modelUsageOf, totalsOf, usageCoverage } from "./usage.ts";

const PARENT = { input_tokens: 4, cache_creation_input_tokens: 447, cache_read_input_tokens: 12104, output_tokens: 285 };
const MODEL = { inputTokens: 6, cacheCreationInputTokens: 859, cacheReadInputTokens: 12661, outputTokens: 320 };

const counted = (usage: Readonly<Record<string, number>>, parent?: string): Counted => ({ parent: Maybe.fromNullable(parent), usage: new Map(Object.entries(usage)) });
const coverage = (rows: readonly Counted[], session: { readonly usage?: unknown; readonly model_usage?: unknown }) => usageCoverage(rows, documentValueOf(session.usage), documentValueOf(session.model_usage));

test("the session's closing figures cover the orchestrator alone, and the model figures cover output the stream never showed", () => {
  const worker = { input_tokens: 2, cache_creation_input_tokens: 412, cache_read_input_tokens: 557, output_tokens: 7 };
  const rows = [counted({ ...PARENT, output_tokens: 24 }), counted(worker, "delegation")];
  const result = coverage(rows, { usage: PARENT, model_usage: { first: MODEL } });
  assert.equal(totalsOf(rows).output_tokens, 31);
  assert.equal(result.sessionInputMatches.unwrapOr("neither"), "parent");
  assert.deepEqual(result.modelTotal.unwrapOr(PARENT), { input_tokens: 6, cache_creation_input_tokens: 859, cache_read_input_tokens: 12661, output_tokens: 320 });
  assert.deepEqual(result.modelMinusTimeline.unwrapOr(PARENT), { input_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 289 });
});

test("model usage that is missing, partial, negative, fractional or a boolean gives no total", () => {
  const cases: readonly unknown[] = [null, {}, "bad", { a: {} }, { a: MODEL, b: {} }, { a: { ...MODEL, inputTokens: false } }, { a: { ...MODEL, inputTokens: true } }, { a: { ...MODEL, outputTokens: -1 } }, { a: { ...MODEL, outputTokens: 1.5 } }];
  for (const usage of cases) {
    const result = coverage([], { model_usage: usage });
    assert.deepEqual([result.modelTotal.isNothing(), result.modelMinusTimeline.isNothing(), result.sessionInputMatches.isNothing()], [true, true, true], JSON.stringify(usage));
  }
});

test("the counters kept for each model are the four classes and nothing else a harness reported beside them", () => {
  const usage = modelUsageOf(documentValueOf({ a: { ...MODEL, costUSD: 1.5, contextWindow: "private" } }));
  assert.deepEqual([...usage.unwrapOr(new Map())], [["a", { input_tokens: 6, cache_creation_input_tokens: 859, cache_read_input_tokens: 12661, output_tokens: 320 }]]);
});

test("which responses the session's input figures match is told apart: both, the timeline, neither, or not known", () => {
  const parent = counted(PARENT);
  const other = counted({ ...PARENT, input_tokens: 0 }, "subagent");
  const both = Object.fromEntries(Object.entries(PARENT).map(([name, count]) => [name, count + (other.usage.get(name) ?? 0)]));
  assert.equal(coverage([parent], { usage: PARENT }).sessionInputMatches.unwrapOr("neither"), "both");
  assert.equal(coverage([parent], { usage: PARENT }).modelTotal.isNothing(), true);
  const after = coverage([parent, other], { usage: both, model_usage: { a: MODEL, b: MODEL } });
  assert.equal(after.sessionInputMatches.unwrapOr("neither"), "timeline");
  assert.equal(after.modelTotal.map((total) => total.output_tokens).unwrapOr(0), 640);
  assert.equal(coverage([parent], { usage: both }).sessionInputMatches.unwrapOr("both"), "neither");
  assert.equal(coverage([counted({})], { usage: PARENT }).sessionInputMatches.isNothing(), true);
  assert.equal(coverage([parent], { usage: { ...PARENT, input_tokens: true } }).sessionInputMatches.isNothing(), true);
});

test("the difference from the model figures is not worked out when a response reported only some classes", () => {
  const result = coverage([counted({ input_tokens: 1 })], { model_usage: { a: MODEL } });
  assert.deepEqual([result.modelTotal.isSome(), result.modelMinusTimeline.isNothing()], [true, true]);
});
