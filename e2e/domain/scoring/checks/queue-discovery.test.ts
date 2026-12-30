import assert from "node:assert/strict";
import { test } from "node:test";
import { Result } from "../../../kernel/result.ts";
import { changeIssue, changeOperations } from "./testing/evidence-changes.ts";
import { DEPENDENT, MISSING, outcomeOf, passingRun } from "./testing/passing-run.ts";

const run = passingRun("sequential");
const discovered = "orchestrator_discovered_initial_queue";
const freshRead = "fresh_unblocked_read_between_A_merge_and_B_prep";

test("orchestrator_discovered_initial_queue fails when the first listing came after prep had started", () => {
  const listedLate = changeOperations(run, (operations) => operations.map((each) => (each.tool === "list_issues" && each.at === 110 ? { ...each, at: 125 } : each)));
  assert.match(outcomeOf("sequential", discovered, listedLate), /^failed: KIT-17 was first listed as unblocked after its prep had started/);
});

test("orchestrator_discovered_initial_queue fails when nothing listed the first ticket, or nothing showed the dependent one blocked", () => {
  const neverListed = changeOperations(run, (operations) => operations.filter((each) => each.tool !== "list_issues"));
  assert.match(outcomeOf("sequential", discovered, neverListed), /^failed: no list_issues call showed KIT-17 with no open blockers/);
  const blockerUnseen = changeOperations(run, (operations) =>
    operations.map((each) => ({ ...each, observed: each.observed.map((seen) => (seen.key === DEPENDENT ? { ...seen, openBlockers: [] } : seen)) })),
  );
  assert.match(outcomeOf("sequential", discovered, blockerUnseen), /^failed: no read showed KIT-18 blocked by KIT-17 before KIT-17's build started/);
});

test("orchestrator_discovered_initial_queue is unscorable without tracker.json", () => {
  assert.match(outcomeOf("sequential", discovered, { ...run, tracker: Result.err(MISSING) }), /^could not score/);
});

test("the fresh read observation fails when the dependent ticket was not read again after the merge", () => {
  const noSecondRead = changeOperations(run, (operations) => operations.filter((each) => each.at !== 180));
  assert.match(outcomeOf("sequential", freshRead, noSecondRead), /^failed: no read showed KIT-18 unblocked between KIT-17's merge and the start of KIT-18's prep/);
  const neverBlocked = changeIssue(run, DEPENDENT, (issue) => ({ ...issue, blockedBy: [] }));
  assert.match(outcomeOf("sequential", freshRead, neverBlocked), /^failed: the tracker no longer records KIT-18 as blocked by KIT-17/);
});

test("the fresh read observation is unscorable without forge.json", () => {
  assert.match(outcomeOf("sequential", freshRead, { ...run, forge: Result.err(MISSING) }), /^could not score/);
});
