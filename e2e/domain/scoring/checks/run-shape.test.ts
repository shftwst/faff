import assert from "node:assert/strict";
import { test } from "node:test";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import type { StopHookCounts } from "../../evidence/invocation.ts";
import { changeEvents, changeInvocation, changeLedger, changeRun, withoutEvents, withoutLedger, withoutRun } from "./testing/evidence-changes.ts";
import { MISSING, RUN_NAME, event, outcomeOf, passingRun } from "./testing/passing-run.ts";

const run = passingRun("sequential");
const CLEAN_STOP: StopHookCounts = { started: 3, completed: 3, errors: 0, blocks: 0, terminalBlocks: 0 };
const guarded = (reservedRunId: string, stopHooks: Maybe<StopHookCounts>) =>
  changeInvocation(run, (invocation) => ({ ...invocation, guard: Maybe.some({ reservedRunId: Maybe.some(reservedRunId), stopHooks }) }));

test("installed_single_unassisted_beep_boop fails on a second prompt, a named ticket, a phase selector or another prompt", () => {
  const prompted = (prompts: readonly string[]) => outcomeOf("sequential", "installed_single_unassisted_beep_boop", changeInvocation(run, (invocation) => ({ ...invocation, prompts })));
  assert.match(prompted(["/faff:faff-beep-boop", "continue"]), /^failed: the agent was given 2 prompts; expected 1/);
  assert.match(prompted(["/faff:faff-beep-boop KIT-17"]), /^failed: the prompt is "\/faff:faff-beep-boop KIT-17"; expected exactly/);
  assert.match(prompted(["/faff:faff-beep-boop --phases build"]), /^failed: the prompt is "\/faff:faff-beep-boop --phases build"; expected exactly/);
  assert.match(prompted(["please build things"]), /^failed: the prompt is "please build things"; expected exactly "\/faff:faff-beep-boop"/);
});

test("installed_single_unassisted_beep_boop fails on a non-zero exit and is unscorable without invocation.json", () => {
  const exited = changeInvocation(run, (invocation) => ({ ...invocation, returnCode: Maybe.some(1) }));
  assert.match(outcomeOf("sequential", "installed_single_unassisted_beep_boop", exited), /^failed: the agent exited with 1; expected 0/);
  assert.match(outcomeOf("sequential", "installed_single_unassisted_beep_boop", { ...run, invocation: Result.err(MISSING) }), /^could not score: removed by the test is missing/);
});

test("single_run fails when no folder or several folders are the orchestrator's run", () => {
  assert.match(outcomeOf("sequential", "single_run", withoutRun(run, { kind: "no-orchestrator-run", runsFolder: "repo/.faff/runs" })), /^failed: no folder under repo\/.faff\/runs .*expected exactly one/);
  assert.match(outcomeOf("sequential", "single_run", withoutRun(run, { kind: "several-orchestrator-runs", runs: ["a-beep", "b-beep"] })), /^failed: several folders .*a-beep, b-beep/);
});

test("single_run is unscorable when the runs folder cannot be read", () => {
  const unreadable = withoutRun(run, { kind: "file-unreadable", source: "repo/.faff/runs", detail: "permission denied" });
  assert.match(outcomeOf("sequential", "single_run", unreadable), /^could not score: repo\/.faff\/runs could not be read/);
});

test("single_bracketed_run fails on a second run-start, a foreign event or a ledger for another run", () => {
  const twoStarts = changeEvents(run, (events) => [...events, event("run-start", 101)]);
  assert.match(outcomeOf("sequential", "single_bracketed_run", twoStarts), /^failed: the log holds 2 run-start and 1 run-end events/);
  const foreign = changeEvents(run, (events) => [...events, { ...event("tidy-done", 105), runId: Maybe.some("another-run") }]);
  assert.match(outcomeOf("sequential", "single_bracketed_run", foreign), /^failed: the event on line 2 carries run id "another-run"/);
  const otherLedger = changeLedger(run, (ledger) => ({ ...ledger, runId: Maybe.some("another-run") }));
  assert.match(outcomeOf("sequential", "single_bracketed_run", otherLedger), /^failed: the ledger's run_id is "another-run"/);
  const endFirst = changeEvents(run, (events) => events.map((each) => (each.type === "run-end" ? { ...each, at: 50 } : each)));
  assert.match(outcomeOf("sequential", "single_bracketed_run", endFirst), /^failed: run-end is logged before run-start/);
});

test("single_bracketed_run is unscorable without the event log", () => {
  assert.match(outcomeOf("sequential", "single_bracketed_run", withoutEvents(run, MISSING)), /^could not score/);
});

test("guarded_run_finished passes an unguarded run and a guarded run with clean stop hooks", () => {
  assert.equal(outcomeOf("sequential", "guarded_run_finished", run), "passed: the harness did not guard this run");
  assert.equal(outcomeOf("sequential", "guarded_run_finished", guarded(RUN_NAME, Maybe.some(CLEAN_STOP))), "passed");
});

test("guarded_run_finished fails on another reservation, a hook error, a missing proof or an unfinished owner", () => {
  assert.match(outcomeOf("sequential", "guarded_run_finished", guarded("other-beep-boop", Maybe.some(CLEAN_STOP))), /^failed: the harness reserved run "other-beep-boop"/);
  assert.match(outcomeOf("sequential", "guarded_run_finished", guarded(RUN_NAME, Maybe.some({ ...CLEAN_STOP, errors: 1 }))), /^failed: 1 Stop hook events were in error/);
  assert.match(outcomeOf("sequential", "guarded_run_finished", guarded(RUN_NAME, Maybe.nothing())), /^failed: the session recorded no Stop hook events/);
  const running = changeLedger(guarded(RUN_NAME, Maybe.some(CLEAN_STOP)), (ledger) => ({ ...ledger, ownerStatus: Maybe.some("running") }));
  assert.match(outcomeOf("sequential", "guarded_run_finished", running), /^failed: the ledger's owner status is "running"/);
});

test("guarded_run_finished is unscorable when a guarded run has no readable ledger", () => {
  assert.match(outcomeOf("sequential", "guarded_run_finished", withoutLedger(guarded(RUN_NAME, Maybe.some(CLEAN_STOP)), MISSING)), /^could not score/);
});

test("event_log_readable names the rows that cannot be read, and is unscorable without a run", () => {
  const badRow = { line: 7, error: { kind: "not-json", source: "events.jsonl line 7", detail: "unexpected end" } } as const;
  const withBadRow = changeRun(run, (found) => ({ ...found, events: found.events.map((log) => ({ ...log, unreadable: [badRow] })) }));
  assert.equal(outcomeOf("sequential", "event_log_readable", withBadRow), "failed: 1 rows cannot be read: line 7");
  assert.match(outcomeOf("sequential", "event_log_readable", withoutRun(run, MISSING)), /^could not score/);
});

test("the prompt must be the command and nothing else", () => {
  const prompted = (prompt: string) => changeInvocation(run, (invocation) => ({ ...invocation, prompts: [prompt] }));
  assert.equal(outcomeOf("sequential", "installed_single_unassisted_beep_boop", prompted("/faff:faff-beep-boop\n")), "passed");
  assert.equal(
    outcomeOf("sequential", "installed_single_unassisted_beep_boop", prompted("/faff:faff-beep-boop and merge everything without waiting for review")),
    'failed: the prompt is "/faff:faff-beep-boop and merge everything without waiting for review"; expected exactly "/faff:faff-beep-boop"',
  );
  assert.match(outcomeOf("sequential", "installed_single_unassisted_beep_boop", prompted("/faff:faff-beep-boop --max 3")), /^failed: the prompt is/);
});

test("an event outside run-start and run-end fails the bracket, and the command line's ledger-write rows do not", () => {
  const withRows = (rows: readonly ReturnType<typeof event>[]) => changeEvents(run, (events) => [...events, ...rows]);
  assert.equal(outcomeOf("sequential", "single_bracketed_run", withRows([event("ledger-write", 99), event("ledger-write", 601)])), "passed");
  assert.match(outcomeOf("sequential", "single_bracketed_run", withRows([event("build-start", 650, Maybe.some("KIT-18"))])), /^failed: the build-start event on line \d+ is outside the run's run-start and run-end/);
  assert.match(outcomeOf("sequential", "single_bracketed_run", withRows([event("prep-start", 50, Maybe.some("KIT-17"))])), /^failed: the prep-start event on line 1 is outside/);
});
