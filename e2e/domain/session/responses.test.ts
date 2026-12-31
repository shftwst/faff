import assert from "node:assert/strict";
import { test } from "node:test";
import { Maybe } from "../../kernel/maybe.ts";
import type { RecordedRow } from "./recorded-row.ts";
import { backfillMarkers, joinRows } from "./responses.ts";
import { RULES, instantAt, timelineCall } from "./testing/sessions.ts";
import type { TimelineCall } from "./timeline.ts";

const row = (response: string, second: number, calls: readonly TimelineCall[], usage: Readonly<Record<string, number>> = {}, parent?: string): RecordedRow => ({
  at: instantAt(second),
  response,
  parent: Maybe.fromNullable(parent),
  model: Maybe.nothing(),
  calls,
  usage: new Map(Object.entries(usage)),
});

const unmarked = (id: string, name: string): TimelineCall => timelineCall(id, name);

test("rows that share a response id are one response: the first row's time, every call, the highest of each counter", () => {
  const rows = [row("a", 1, [unmarked("1", "Shell")], { output_tokens: 3, input_tokens: 9 }), row("b", 2, []), row("a", 5, [unmarked("2", "ReadFile")], { output_tokens: 24 })];
  const [first, second] = joinRows(rows);
  assert.deepEqual([first?.response, first?.at, first?.calls.map((call) => call.id.unwrapOr("")), [...(first?.usage ?? [])]], ["a", instantAt(1), ["1", "2"], [["output_tokens", 24], ["input_tokens", 9]]]);
  assert.equal(second?.response, "b");
});

test("a call seen twice under one id is kept once, and calls without an id are all kept", () => {
  const anonymous = { ...unmarked("", "Shell"), id: Maybe.nothing<string>() };
  const [response] = joinRows([row("a", 1, [unmarked("1", "Shell"), anonymous]), row("a", 2, [timelineCall("1", "Shell", "faff run checkpoint --phase wave"), anonymous])]);
  assert.deepEqual(response?.calls.map((call) => [call.id.unwrapOr("none"), call.waveCheckpoint]), [["1", true], ["none", false], ["none", false]]);
});

test("markers are filled in from the saved session when its calls agree with the timeline's, call for call", () => {
  const rows = [row("a", 1, [unmarked("d", "Dispatch")]), row("b", 2, [unmarked("v", "Shell")], {}, "d")];
  const saved = [
    { tool: Maybe.some("Dispatch"), parent: Maybe.nothing<string>(), command: "" },
    { tool: Maybe.some("Shell"), parent: Maybe.some("d"), command: "faff graft verify-build --issue KIT-4" },
  ];
  const filled = backfillMarkers(RULES, rows, joinRows(rows), saved);
  assert.equal(filled[1]?.calls[0]?.verifyBuild.andThen((found) => found.issue).unwrapOr(""), "KIT-4");
});

test("markers are left alone when the saved session is shorter, or names another tool or parent", () => {
  const rows = [row("a", 1, [unmarked("v", "Shell")])];
  const command = "faff graft verify-build --issue KIT-4";
  for (const saved of [[], [{ tool: Maybe.some("ReadFile"), parent: Maybe.nothing<string>(), command }], [{ tool: Maybe.some("Shell"), parent: Maybe.some("d"), command }]]) {
    assert.equal(backfillMarkers(RULES, rows, joinRows(rows), saved)[0]?.calls[0]?.verifyBuild.isNothing(), true);
  }
});
