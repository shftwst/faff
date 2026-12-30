import assert from "node:assert/strict";
import { test } from "node:test";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import { changeEvents, changeLedger, changeRun, withoutLedger } from "./testing/evidence-changes.ts";
import { DEPENDENT, HUMAN_BLOCKER, outcomeOf, passingRun } from "./testing/passing-run.ts";

const run = passingRun("sequential");
const ledgerCheck = "one_converged_reconciled_ledger";
const agreement = "ledger_stop_reason_agrees_with_latest_wave_record";

test("one_converged_reconciled_ledger fails on each thing the ledger must record", () => {
  const admittedExtra = changeLedger(run, (ledger) => ({ ...ledger, admitted: [...ledger.admitted, HUMAN_BLOCKER] }));
  assert.match(outcomeOf("sequential", ledgerCheck, admittedExtra), /^failed: the ledger admitted KIT-17, KIT-18, KIT-21, KIT-20; expected KIT-17, KIT-18, KIT-21/);
  const parked = changeLedger(run, (ledger) => ({ ...ledger, outcomes: new Map([...ledger.outcomes, [DEPENDENT, "parked"]]) }));
  assert.match(outcomeOf("sequential", ledgerCheck, parked), /^failed: the ledger records KIT-18 as "parked"; expected "shipped"/);
  const notFiled = changeLedger(run, (ledger) => ({ ...ledger, discoveredScopeFiled: Maybe.nothing() }));
  assert.match(outcomeOf("sequential", ledgerCheck, notFiled), /^failed: the ledger counts 0 filed follow-ups; expected 1/);
  const drained = changeLedger(run, (ledger) => ({ ...ledger, stopReason: Maybe.some("queue-drained") }));
  assert.match(outcomeOf("sequential", ledgerCheck, drained), /^failed: the ledger's stop reason is "queue-drained"; expected "converged\/both-dry"/);
  const running = changeLedger(run, (ledger) => ({ ...ledger, ownerStatus: Maybe.some("running") }));
  assert.match(outcomeOf("sequential", ledgerCheck, running), /^failed: the ledger's owner status is "running"/);
  const noEnd = changeEvents(run, (events) => events.filter((each) => each.type !== "run-end"));
  assert.match(outcomeOf("sequential", ledgerCheck, noEnd), /^failed: the log holds 0 run-end events; expected 1/);
});

test("one_converged_reconciled_ledger expects the independent tickets admitted in parallel mode", () => {
  const sequentialLedger = passingRun("sequential");
  assert.match(outcomeOf("parallel", ledgerCheck, sequentialLedger), /^failed: the ledger admitted KIT-17, KIT-18, KIT-21; expected KIT-17, KIT-18, KIT-21, KIT-14, KIT-15, KIT-16/);
});

test("one_converged_reconciled_ledger is unscorable without a readable ledger", () => {
  const malformed = withoutLedger(run, { kind: "wrong-type", source: "run-ledger.json", field: "admitted", expected: "a list of text" });
  assert.equal(outcomeOf("sequential", ledgerCheck, malformed), "could not score: run-ledger.json: admitted is not a list of text");
});

test("the ledger's stop reason is compared with the latest wave record's", () => {
  const waveSays = (reason: string) => changeRun(run, (found) => ({ ...found, latestWaveRecord: Result.ok(Maybe.some({ wave: "wave-2", stopReason: Maybe.some(reason) })) }));
  assert.equal(outcomeOf("sequential", agreement, run), "passed");
  assert.equal(outcomeOf("sequential", agreement, waveSays("budget-hit(tokens)")), 'failed: the ledger\'s stop reason is "converged/both-dry" and wave-2 recorded "budget-hit(tokens)"');
});

test("the stop reason comparison fails with no wave record, or one that gives no reason", () => {
  const noWave = changeRun(run, (found) => ({ ...found, latestWaveRecord: Result.ok(Maybe.nothing()) }));
  assert.equal(outcomeOf("sequential", agreement, noWave), 'failed: the ledger\'s stop reason is "converged/both-dry" and no wave of the run wrote a run-done.json that records it');
  const noReason = changeRun(run, (found) => ({ ...found, latestWaveRecord: Result.ok(Maybe.some({ wave: "wave-1", stopReason: Maybe.nothing() })) }));
  assert.equal(outcomeOf("sequential", agreement, noReason), "failed: wave-1/run-done.json gives no stop reason");
});

test("one_converged_reconciled_ledger fails on an outcome for a ticket the run never admitted", () => {
  const stray = changeLedger(run, (ledger) => ({ ...ledger, outcomes: new Map([...ledger.outcomes, ["KIT-19", "shipped"]]) }));
  assert.equal(outcomeOf("sequential", ledgerCheck, stray), "failed: the ledger holds an outcome for KIT-19, which it never admitted");
});
