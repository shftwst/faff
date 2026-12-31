import assert from "node:assert/strict";
import { test } from "node:test";
import { Maybe } from "../../kernel/maybe.ts";
import { stopHookFault } from "../scoring/stop-hooks.ts";
import type { StopDecision, StopHookEvent } from "../session/session-entry.ts";
import { stopHookCounts } from "./stop-hook-proof.ts";

const SESSION = "s";

const started = (id: string, sessionId = SESSION): StopHookEvent => ({ kind: "stop-hook", sessionId: Maybe.some(sessionId), phase: "started", hookId: Maybe.some(id), endedCleanly: false, decision: "missing" });
const finished = (id: string, decision: StopDecision = "silent", sessionId = SESSION): StopHookEvent => ({ ...started(id, sessionId), phase: "finished", endedCleanly: true, decision });

/** One attempt to stop: the three hooks start, then finish in the opposite order. With `block`, the middle one to finish blocks. */
const stop = (offset = 0, block = false, sessionId = SESSION): readonly StopHookEvent[] => {
  const ids = [0, 1, 2].map((index) => String(index + offset));
  return [...ids.map((id) => started(id, sessionId)), ...ids.toReversed().map((id, index) => finished(id, block && index === 1 ? "block" : "silent", sessionId))];
};

const isClean = (events: readonly StopHookEvent[]): boolean => stopHookFault(stopHookCounts(events, SESSION)).isNothing();

test("one clean stop is proof, and a blocked stop followed by a clean one shows the block", () => {
  assert.deepEqual(stopHookCounts(stop(), SESSION), { started: 3, completed: 3, errors: 0, blocks: 0, terminalBlocks: 0 });
  const events = [...stop(0, true), ...stop(9, false, "a worker's session"), ...stop(3)];
  assert.deepEqual(stopHookCounts(events, SESSION), { started: 6, completed: 6, errors: 0, blocks: 1, terminalBlocks: 0 });
  assert.equal(isClean(events), true);
});

test("no events, a cut-off stop, a stop with no start, repeated hook ids and a last stop that was blocked are not proof", () => {
  const traces = [[], stop().slice(0, -1), stop().slice(3), [...stop(), ...stop()], stop(0, true), stop(0, false, "other")];
  for (const trace of traces) assert.equal(isClean(trace), false, JSON.stringify(trace.map((event) => `${event.phase} ${event.hookId.unwrapOr("")}`)));
});

test("a hook that finished badly counts as an error, whatever else it said", () => {
  const faults: readonly Partial<StopHookEvent>[] = [{ decision: "unreadable" }, { decision: "other" }, { decision: "missing" }, { endedCleanly: false }, { hookId: Maybe.some("unknown") }, { hookId: Maybe.nothing() }];
  for (const fault of faults) {
    const events = stop().map((event, index) => (index === 4 ? { ...event, ...fault } : event));
    assert.equal(stopHookCounts(events, SESSION).errors > 0, true, JSON.stringify(fault));
    assert.equal(isClean(events), false, JSON.stringify(fault));
  }
});

test("entries that are not Stop hook events are left out of the count", () => {
  assert.deepEqual(stopHookCounts([{ kind: "other" }, { kind: "unreadable", reason: "not JSON" }, ...stop()], SESSION).completed, 3);
});
