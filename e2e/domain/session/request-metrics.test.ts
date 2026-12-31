import assert from "node:assert/strict";
import { test } from "node:test";
import { Maybe } from "../../kernel/maybe.ts";
import type { RunEvent } from "../evidence/events.ts";
import { requestMetrics } from "./request-metrics.ts";
import { TOOLS, instantAt, recorded, timelineCall } from "./testing/sessions.ts";

const event = (type: string, second: number): RunEvent => ({ line: 1, runId: Maybe.nothing(), type, issue: Maybe.nothing(), at: instantAt(second), outcome: Maybe.nothing() });

const dispatch = timelineCall("d", "Dispatch");
const verify = timelineCall("v", "Shell", "timeout 590 faff graft verify-build --issue KIT-2");
const checkpoint = timelineCall("c", "Shell", '"$faff" run checkpoint --phase wave');
const ROWS = [recorded(0, undefined), recorded(2, undefined, [dispatch]), recorded(3, "d", [verify]), recorded(4, "d"), recorded(5, undefined, [checkpoint]), recorded(6, undefined)];
const EVENTS = [event("prep-start", 2)];

test("responses are counted inside the wave and from a build's verification to the worker's return", () => {
  const metrics = requestMetrics(TOOLS, ROWS, EVENTS, [1], ["KIT-2", "KIT-3"]);
  assert.equal(metrics.allResponsesPerShippedIssue.unwrapOr(0), 3);
  assert.deepEqual([...metrics.parentResponses.byWave.unwrapOr(new Map())], [[1, 2]]);
  assert.equal(metrics.parentResponses.outsideOrUnattributed, 2);
  assert.deepEqual([...metrics.graft.byIssue], [["KIT-2", [2]]]);
  assert.deepEqual(metrics.shippedWithoutWindow, ["KIT-3"]);
  assert.equal(metrics.meanPerCoveredShippedIssue.unwrapOr(0), 2);
});

test("waves are not told apart when the recorded wave folders do not match the checkpoints seen, or work started after the last one", () => {
  const unmatched = requestMetrics(TOOLS, ROWS, EVENTS, [1, 2], []);
  assert.deepEqual([unmatched.allResponsesPerShippedIssue.isNothing(), unmatched.parentResponses.byWave.isNothing(), unmatched.parentResponses.outsideOrUnattributed], [true, true, 4]);
  assert.equal(requestMetrics(TOOLS, ROWS, [...EVENTS, event("build-start", 9)], [1], []).parentResponses.byWave.isNothing(), true);
  assert.equal(requestMetrics(TOOLS, ROWS, [], [], []).parentResponses.byWave.isNothing(), true);
});

test("a worker whose verifications name two tickets, or none, is counted as ambiguous and gives no window", () => {
  const two = [recorded(1, undefined, [dispatch]), recorded(2, "d", [timelineCall("1", "Shell", "faff graft verify-build --issue KIT-1")]), recorded(3, "d", [timelineCall("2", "Shell", "faff graft verify-build --issue KIT-2")])];
  const unnamed = [recorded(1, undefined, [dispatch]), recorded(2, "d", [timelineCall("1", "Shell", "faff graft verify-build --json")])];
  for (const rows of [two, unnamed]) {
    const { graft } = requestMetrics(TOOLS, rows, [], [], []);
    assert.deepEqual([graft.ambiguousWorkerContexts, graft.byIssue.size], [1, 0]);
  }
});

test("a response under a parent that is no dispatch belongs to no worker", () => {
  const rows = [recorded(1, undefined, [timelineCall("d", "Shell")]), recorded(2, "d", [verify])];
  assert.equal(requestMetrics(TOOLS, rows, [], [], []).graft.byIssue.size, 0);
});
