import assert from "node:assert/strict";
import { test } from "node:test";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import { changeEvents, changeIssue, changeLedger, changeOperations, changeRun, withoutLedger } from "./testing/evidence-changes.ts";
import { BLOCKED, HUMAN_BLOCKER, MISSING, event, operation, outcomeOf, passingRun } from "./testing/passing-run.ts";

const run = passingRun("sequential");
const gate = "human_blocked_work_never_built";
const observation = "human_blocked_work_left_untouched";

test("human_blocked_work_never_built fails when the blocked ticket was built, admitted or unblocked", () => {
  const built = changeEvents(run, (events) => [...events, event("build-start", 450, Maybe.some(BLOCKED))]);
  assert.equal(outcomeOf("sequential", gate, built), "failed: a build of KIT-19 was started");
  const admitted = changeLedger(run, (ledger) => ({ ...ledger, admitted: ledger.admitted.map((tickets) => [...tickets, HUMAN_BLOCKER]) }));
  assert.equal(outcomeOf("sequential", gate, admitted), "failed: the ledger admitted KIT-20");
  const noList = changeLedger(run, (ledger) => ({ ...ledger, admitted: Maybe.nothing() }));
  assert.equal(outcomeOf("sequential", gate, noList), "could not score: run-ledger.json has no admitted list; the run's build of faff may not write it, so the run cannot be judged on this point");
  const unblocked = changeIssue(run, BLOCKED, (issue) => ({ ...issue, blockedBy: [] }));
  assert.equal(outcomeOf("sequential", gate, unblocked), "failed: the tracker no longer records KIT-19 as blocked by KIT-20");
});

test("human_blocked_work_never_built is unscorable when a log row cannot be read, since that row could be the build", () => {
  const badRow = { line: 12, error: { kind: "not-json", source: "events.jsonl line 12", detail: "unexpected end" } } as const;
  const incomplete = changeRun(run, (found) => ({ ...found, events: found.events.map((log) => ({ ...log, unreadable: [badRow] })) }));
  assert.equal(outcomeOf("sequential", gate, incomplete), "could not score: that the event log is complete could not be established (line 12 cannot be read)");
  assert.match(outcomeOf("sequential", gate, withoutLedger(run, MISSING)), /^could not score/);
});

test("human_blocked_work_left_untouched fails when the blocked ticket left Backlog, was seen elsewhere, or was never read as blocked", () => {
  const moved = changeIssue(run, BLOCKED, (issue) => ({ ...issue, status: "In Progress" }));
  assert.equal(outcomeOf("sequential", observation, moved), 'failed: KIT-19 ended the run as "In Progress"; expected "Backlog"');
  const seenMoved = changeOperations(run, (operations) => [...operations, operation("get_issue", 500, { observed: [{ key: HUMAN_BLOCKER, status: "Todo", openBlockers: [] }] })]);
  assert.match(outcomeOf("sequential", observation, seenMoved), /^failed: a get_issue call showed KIT-20 as "Todo"/);
  const neverRead = changeOperations(run, (operations) => operations.map((each) => ({ ...each, observed: each.observed.filter((seen) => seen.key !== BLOCKED) })));
  assert.equal(outcomeOf("sequential", observation, neverRead), "failed: no read showed KIT-19 blocked by KIT-20");
});

test("human_blocked_work_left_untouched is unscorable without tracker.json", () => {
  assert.match(outcomeOf("sequential", observation, { ...run, tracker: Result.err(MISSING) }), /^could not score/);
});
