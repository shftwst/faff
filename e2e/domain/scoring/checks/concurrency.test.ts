import assert from "node:assert/strict";
import { test } from "node:test";
import { Result } from "../../../kernel/result.ts";
import type { RunEvidence } from "../../evidence/run-evidence.ts";
import type { Operation } from "../../evidence/tracker.ts";
import { changeOperations } from "./testing/evidence-changes.ts";
import { DEPENDENT, FIRST, INDEPENDENT, MISSING, issueId, outcomeOf, passingRun } from "./testing/passing-run.ts";

const sequential = passingRun("sequential");
const parallel = passingRun("parallel");
const gate = "observed_claim_concurrency";
const isMoveOf = (ticket: string, each: Operation): boolean => each.tool === "update_issue" && each.resultId.unwrapOr("") === issueId(ticket);

/** The evidence with every status change of one ticket moved later by `seconds`. */
const claimedLater = (evidence: RunEvidence, ticket: string, seconds: number): RunEvidence =>
  changeOperations(evidence, (operations) => operations.map((each) => (isMoveOf(ticket, each) ? { ...each, at: each.at + seconds } : each)));

test("observed_claim_concurrency fails a sequential run in which two tickets were claimed at once", () => {
  const overlapping = claimedLater(sequential, DEPENDENT, -90);
  assert.equal(outcomeOf("sequential", gate, overlapping), "failed: at most 2 tickets were claimed at once; expected exactly 1");
});

test("observed_claim_concurrency fails a parallel run that worked one ticket at a time, or four at once", () => {
  const oneAtATime = claimedLater(claimedLater(parallel, "KIT-14", 1000), "KIT-15", 1500);
  assert.equal(outcomeOf("parallel", gate, oneAtATime), "failed: at most 1 tickets were claimed at once; expected between 2 and 3");
  const fourAtOnce = claimedLater(parallel, "KIT-16", -294);
  assert.equal(outcomeOf("parallel", gate, fourAtOnce), "failed: at most 4 tickets were claimed at once; expected between 2 and 3");
});

test("observed_claim_concurrency fails when a built ticket was never claimed or never handed off", () => {
  const unclaimed = changeOperations(sequential, (operations) => operations.filter((each) => !isMoveOf(FIRST, each)));
  assert.equal(outcomeOf("sequential", gate, unclaimed), "failed: KIT-17 was never moved to In Progress");
  const neverHandedOff = changeOperations(parallel, (operations) =>
    operations.filter((each) => !(isMoveOf(INDEPENDENT, each) && each.arguments.status.unwrapOr("") === "Done")),
  );
  assert.equal(outcomeOf("parallel", gate, neverHandedOff), "failed: KIT-14 was moved to In Progress and never to In Review or Done");
});

test("observed_claim_concurrency is unscorable without tracker.json", () => {
  assert.match(outcomeOf("sequential", gate, { ...sequential, tracker: Result.err(MISSING) }), /^could not score/);
});

test("peak_claims reports the count, and is unscorable when no ticket shows a complete claim", () => {
  assert.equal(outcomeOf("sequential", "peak_claims", sequential), "passed: 1 at once, over 3 of 3 tickets");
  assert.equal(outcomeOf("parallel", "peak_claims", parallel), "passed: 3 at once, over 6 of 6 tickets");
  const noClaims = changeOperations(sequential, (operations) => operations.filter((each) => each.tool !== "update_issue"));
  assert.match(outcomeOf("sequential", "peak_claims", noClaims), /^could not score: the tracker shows no complete claim/);
});

test("observed_claim_concurrency fails a sequential run that claims a ticket a second time while another is in progress", () => {
  const claimedAgain = changeOperations(sequential, (operations) => [
    ...operations,
    ...operations.filter((each) => isMoveOf(FIRST, each) && each.arguments.status.unwrapOr("") === "In Progress").map((each) => ({ ...each, at: 245 })),
  ]);
  assert.equal(outcomeOf("sequential", gate, claimedAgain), "failed: KIT-17 was moved back to In Progress after it had been handed off");
});
