import assert from "node:assert/strict";
import { test } from "node:test";
import { Maybe } from "../../kernel/maybe.ts";
import type { RunEvent } from "../evidence/events.ts";
import { WAVE_SCENARIO } from "../scenario/wave-scenario.ts";
import { groupResponses } from "./analysis.ts";
import { TOOLS, instantAt, recorded, timelineCall } from "./testing/sessions.ts";

const event = (type: string, second: number): RunEvent => ({ line: 1, runId: Maybe.nothing(), type, issue: Maybe.nothing(), at: instantAt(second), outcome: Maybe.nothing() });
const usage = { input_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 2 };
const counts = (groups: ReadonlyMap<string, { readonly responses: number }>): readonly (readonly [string, number])[] => [...groups].map(([name, totals]) => [name, totals.responses]);

test("each response is counted once by who made it, in which phase, and for which tickets", () => {
  const dispatch = timelineCall("d", "Dispatch", "", { issues: ["KIT-17"] });
  const rows = [
    recorded(1, undefined, [], usage),
    recorded(11, undefined, [dispatch], usage),
    recorded(12, "d", [timelineCall("r", "ReadFile")], usage),
    recorded(21, undefined, [timelineCall("x", "Shell", "", { issues: ["KIT-21"] })], usage),
    recorded(22, undefined, [timelineCall("y", "Shell", "", { issues: ["KIT-19"] })], usage),
    recorded(23, undefined, [timelineCall("z", "Shell", "", { issues: ["KIT-17", "KIT-21"] })], usage),
  ];
  const grouped = groupResponses(WAVE_SCENARIO, TOOLS, rows, [event("prep-start", 10), event("build-start", 20), event("heartbeat", 21)]);
  assert.deepEqual(grouped.total, { responses: 6, input_tokens: 6, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 12 });
  assert.deepEqual(counts(grouped.groups), [
    ["role/parent", 5],
    ["phase/startup/parent", 1],
    ["scope/mixed/unassigned", 2],
    ["phase/prep/parent", 1],
    ["scope/shared", 2],
    ["role/worker", 1],
    ["phase/prep/worker", 1],
    ["phase/build/parent", 3],
    ["scope/extra", 1],
    ["scope/blocked", 1],
  ]);
});

test("a worker's responses take the tickets of every dispatch above them, and a chain that loops ends", () => {
  const outer = timelineCall("outer", "Dispatch", "", { issues: ["KIT-17"] });
  const inner = timelineCall("inner", "Dispatch", "", { issues: ["KIT-18"] });
  const nested = groupResponses(WAVE_SCENARIO, TOOLS, [recorded(1, undefined, [outer]), recorded(2, "outer", [inner]), recorded(3, "inner")], []);
  assert.deepEqual(counts(nested.groups).filter(([name]) => name.startsWith("scope/")), [["scope/shared", 3]]);
  const looped = groupResponses(WAVE_SCENARIO, TOOLS, [recorded(1, "b", [timelineCall("a", "Dispatch", "", { issues: ["KIT-17"] })]), recorded(2, "a", [timelineCall("b", "Dispatch")])], []);
  assert.deepEqual(counts(looped.groups).filter(([name]) => name.startsWith("scope/")), [["scope/shared", 2]]);
});

test("a response is a candidate to merge when the one before it in the same context did the same kind of small work in the same phase", () => {
  const read = (id: string) => timelineCall(id, "ReadFile");
  const bookkeeping = (id: string) => timelineCall(id, "Shell", "", { categories: ["heartbeat"] });
  const rows = [
    recorded(1, undefined, [read("1")], usage),
    recorded(2, "d", [read("w1")], usage),
    recorded(3, undefined, [read("2"), read("3")], usage),
    recorded(4, undefined, [read("4"), bookkeeping("5")], usage),
    recorded(5, undefined, [bookkeeping("6")], usage),
    recorded(6, undefined, [bookkeeping("7")], usage),
    recorded(11, undefined, [bookkeeping("8")], usage),
    recorded(12, undefined, [timelineCall("9", "Shell", "", { categories: ["git "] })], usage),
    recorded(13, undefined, [], usage),
    recorded(14, undefined, [timelineCall("t1", "TaskNote")], usage),
    recorded(15, undefined, [timelineCall("t2", "TaskNote")], usage),
    recorded(16, undefined, [timelineCall("g1", "tracker.get_issue")], usage),
  ];
  const grouped = groupResponses(WAVE_SCENARIO, TOOLS, rows, [event("prep-start", 10)]);
  assert.deepEqual(counts(grouped.adjacent), [["file reads", 1], ["workflow bookkeeping", 1], ["task bookkeeping", 1]]);
});
