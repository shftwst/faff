import assert from "node:assert/strict";
import { test } from "node:test";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import { changeEvents, changePullRequest, withoutEvents } from "./testing/evidence-changes.ts";
import { DEPENDENT, FIRST, INDEPENDENT, MISSING, event, outcomeOf, passingRun } from "./testing/passing-run.ts";

const run = passingRun("sequential");
const order = `same_run_prep_then_graft_${FIRST}`;
const MAY_NOT_WRITE = "; the run's build of faff may not write it, so the run cannot be judged on this point";

test("same_run_prep_then_graft fails on a resumed build, an outcome that is not shipped, or prep that never finished", () => {
  const resumed = changeEvents(run, (events) => [...events, event("build-start", 145, Maybe.some(FIRST))]);
  assert.equal(outcomeOf("sequential", order, resumed), "failed: KIT-17 has 2 build-start events; expected 1");
  const parked = changeEvents(run, (events) => [...events, event("issue-outcome", 171, Maybe.some(FIRST), Maybe.some("parked"))]);
  assert.equal(outcomeOf("sequential", order, parked), "failed: KIT-17: its issue-outcome events say shipped, parked; expected only shipped");
  const unfinishedPrep = changeEvents(run, (events) => events.filter((each) => !(each.type === "prep-done" && each.issue.unwrapOr("") === FIRST)));
  assert.match(outcomeOf("sequential", order, unfinishedPrep), /^failed: KIT-17: saw prep-start, build-start; expected rounds of prep-start then prep-done/);
  const noOutcome = changeEvents(run, (events) => events.filter((each) => !(each.type === "issue-outcome" && each.issue.unwrapOr("") === FIRST)));
  assert.equal(outcomeOf("sequential", order, noOutcome), "failed: KIT-17: it has no issue-outcome event");
});

test("same_run_prep_then_graft covers an independent ticket in parallel mode", () => {
  const parallel = passingRun("parallel");
  const neverBuilt = changeEvents(parallel, (events) => events.filter((each) => each.issue.unwrapOr("") !== INDEPENDENT));
  assert.match(outcomeOf("parallel", `same_run_prep_then_graft_${INDEPENDENT}`, neverBuilt), /^failed: KIT-14: saw no prep or build events/);
  assert.equal(outcomeOf("parallel", order, neverBuilt), "passed");
});

test("same_run_prep_then_graft is unscorable without the event log", () => {
  assert.match(outcomeOf("sequential", order, withoutEvents(run, MISSING)), /^could not score: removed by the test is missing/);
});

test("A_landed_before_B_build fails when the dependent build started first, and leaves a build that never started to the check that claims it", () => {
  const mergedLate = changePullRequest(run, FIRST, (pullRequest) => ({ ...pullRequest, mergedAt: Maybe.some(300) }));
  assert.equal(outcomeOf("sequential", "A_landed_before_B_build", mergedLate), "failed: a build of KIT-18 started before KIT-17 merged");
  const notMerged = changePullRequest(run, FIRST, (pullRequest) => ({ ...pullRequest, mergedAt: Maybe.nothing() }));
  assert.equal(outcomeOf("sequential", "A_landed_before_B_build", notMerged), "failed: pull request 1 for KIT-17 is not merged");
  const neverStarted = changeEvents(run, (events) => events.filter((each) => !(each.type === "build-start" && each.issue.unwrapOr("") === DEPENDENT)));
  assert.equal(outcomeOf("sequential", "A_landed_before_B_build", neverStarted), `could not score: KIT-18 has no build-start event, so this point has no time to be judged against; the check on the step itself reports the missing event`);
  assert.equal(outcomeOf("sequential", `same_run_prep_then_graft_${DEPENDENT}`, neverStarted).startsWith("failed: KIT-18: saw prep-start, prep-done; expected rounds"), true);
});

test("A_landed_before_B_build is unscorable without forge.json", () => {
  assert.match(outcomeOf("sequential", "A_landed_before_B_build", { ...run, forge: Result.err(MISSING) }), /^could not score/);
});

test("same_run_prep_then_graft fails when the one round of prep parked and a build followed", () => {
  const parked = changeEvents(run, (events) => events.map((each) => (each.type === "prep-done" && each.issue.unwrapOr("") === FIRST ? { ...each, outcome: Maybe.some("parked") } : each)));
  assert.equal(outcomeOf("sequential", order, parked), "failed: KIT-17: prep ran 1 time and one round ended with outcome parked; a build may follow only promoted or refreshed prep");
  const needsReview = changeEvents(run, (events) => events.map((each) => (each.type === "prep-done" && each.issue.unwrapOr("") === FIRST ? { ...each, outcome: Maybe.some("promoted-needs-review") } : each)));
  assert.equal(outcomeOf("sequential", order, needsReview), "passed");
});

const withoutPrepOutcome = (ticket: string) => (each: ReturnType<typeof event>) => (each.type === "prep-done" && each.issue.unwrapOr("") === ticket ? { ...each, outcome: Maybe.nothing<string>() } : each);

test("same_run_prep_then_graft is unscorable when a prep-done row carries no outcome, and a failure outranks it", () => {
  const noOutcome = changeEvents(run, (events) => events.map(withoutPrepOutcome(FIRST)));
  assert.match(outcomeOf("sequential", order, noOutcome), /^could not score: KIT-17: prep ran 1 time and the prep-done event on line \d+ carries no outcome; the run's build of faff may not write it, so the run cannot be judged on this point$/);
  const resumedToo = changeEvents(noOutcome, (events) => [...events, event("build-start", 145, Maybe.some(FIRST))]);
  assert.match(outcomeOf("sequential", order, resumedToo), /^failed: KIT-17 has 2 build-start events; expected 1; also could not score: KIT-17: prep ran 1 time and the prep-done event/);
});

test("same_run_prep_then_graft is unscorable when an issue-outcome row carries no outcome", () => {
  const unrecorded = changeEvents(run, (events) => events.map((each) => (each.type === "issue-outcome" && each.issue.unwrapOr("") === FIRST ? { ...each, outcome: Maybe.nothing<string>() } : each)));
  assert.match(outcomeOf("sequential", order, unrecorded), /^could not score: KIT-17: its issue-outcome event on line \d+ carries no outcome; the run's build of faff may not write it/);
});
