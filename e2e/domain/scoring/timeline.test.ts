import assert from "node:assert/strict";
import { test } from "node:test";
import { Maybe } from "../../kernel/maybe.ts";
import type { RunEvent } from "../evidence/events.ts";
import { firstBuildStart, prepOutcomeFault, prepWindow, shippedAt } from "./timeline.ts";

const A = "KIT-17";
const step = (type: string, at: number, outcome: string = "", issue: string = A): RunEvent => ({
  line: at,
  runId: Maybe.some("run-1"),
  type,
  issue: Maybe.some(issue),
  at,
  outcome: outcome === "" ? Maybe.nothing() : Maybe.some(outcome),
});
const window = (events: readonly RunEvent[]): string => prepWindow(events, A).match({ ok: (found) => `${found.admittedAt}-${found.preparedAt}`, err: (why) => why });

const START = step("prep-start", 1);
const DONE = step("prep-done", 2, "promoted");
const AGAIN = step("prep-start", 2);
const REFRESHED = step("prep-done", 3, "refreshed");
const BUILD = step("build-start", 3);

const fault = (events: readonly RunEvent[]): string => prepOutcomeFault(events, A).unwrapOr("none");

test("one round of prep then a build gives the window, and the outcome is judged apart", () => {
  assert.equal(window([START, step("prep-done", 2), BUILD]), "1-2");
  assert.equal(window([step("build-start", 9, "", "KIT-18"), START, DONE, BUILD]), "1-2");
  assert.equal(fault([START, DONE, BUILD]), "none");
  assert.equal(fault([START, step("prep-done", 2, "promoted-needs-review"), BUILD]), "none");
  assert.equal(fault([START, step("prep-done", 2, "parked"), BUILD]), "prep ran 1 time and one round ended with outcome parked; a build may follow only promoted or refreshed prep");
  assert.match(fault([START, step("prep-done", 2), BUILD]), /one round ended with outcome none;/);
});

test("a refreshed prep keeps the first admission and the last finish", () => {
  assert.equal(window([START, DONE, AGAIN, REFRESHED, BUILD]), "1-3");
});

test("a resumed build's repeated build-start does not move the window", () => {
  assert.equal(window([START, DONE, BUILD, step("build-start", 4), step("build-start", 5)]), "1-2");
});

test("prep that does not form complete rounds before the build gives no window", () => {
  const cases: readonly (readonly [string, readonly RunEvent[]])[] = [
    ["no events", []],
    ["never built", [START, DONE]],
    ["unfinished second round", [START, DONE, AGAIN, BUILD]],
    ["finish with no start", [START, DONE, REFRESHED, BUILD]],
    ["overlapping rounds", [START, DONE, AGAIN, AGAIN, REFRESHED, REFRESHED, BUILD]],
    ["inverted round", [START, DONE, REFRESHED, AGAIN, BUILD]],
    ["round across the build", [START, DONE, AGAIN, BUILD, step("prep-done", 4, "refreshed")]],
    ["round after the build", [START, DONE, BUILD, step("prep-start", 3), REFRESHED]],
  ];
  for (const [name, events] of cases) assert.match(window(events), /^saw .*expected rounds of prep-start then prep-done, followed by build-start$/, name);
});

test("a second round must refresh, and the first must not have parked", () => {
  assert.match(fault([START, DONE, AGAIN, step("prep-done", 3, "parked"), BUILD]), /^prep ran 2 times and one round ended with outcome parked;/);
  assert.match(fault([START, DONE, AGAIN, step("prep-done", 3), BUILD]), /one round ended with outcome none;/);
  assert.match(fault([START, DONE, AGAIN, step("prep-done", 3, "promoted"), BUILD]), /one round ended with outcome promoted;/);
  assert.match(fault([START, step("prep-done", 2, "parked"), AGAIN, REFRESHED, BUILD]), /one round ended with outcome parked;/);
  assert.equal(fault([START, DONE, AGAIN, REFRESHED, BUILD]), "none");
});

test("events out of time order give no window", () => {
  assert.match(window([START, DONE, step("prep-start", 1), REFRESHED, step("build-start", 2)]), /out of time order/);
});

test("the build time is the first build-start", () => {
  assert.equal(firstBuildStart([START, DONE, BUILD, step("build-start", 7)], A).unwrapOr(0), 3);
  assert.equal(firstBuildStart([START, DONE], A).isNothing(), true);
});

test("a ticket shipped when every outcome event says so, in order, and the first one gives the time", () => {
  const shipped = (events: readonly RunEvent[]): string => shippedAt(events, A, "shipped").match({ ok: String, err: (why) => why });
  assert.equal(shipped([step("issue-outcome", 5, "shipped"), step("issue-outcome", 6, "shipped")]), "5");
  assert.equal(shipped([step("issue-outcome", 5, "shipped"), step("issue-outcome", 6, "parked")]), "its issue-outcome events say shipped, parked; expected only shipped");
  assert.equal(shipped([]), "it has no issue-outcome event");
  assert.equal(shipped([step("issue-outcome", 6, "shipped"), step("issue-outcome", 5, "shipped")]), "its issue-outcome events are out of time order");
});
