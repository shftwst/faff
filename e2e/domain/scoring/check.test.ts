import assert from "node:assert/strict";
import { test } from "node:test";
import { type Check, type Outcome, type Role, describeOutcome, failed, passed, passedWith, score, unscorable } from "./check.ts";

const check = (name: string, role: Role, outcome: Outcome): Check<number> => ({ name, role, claim: name, evaluate: () => outcome });
const gate = (name: string, outcome: Outcome): Check<number> => check(name, "gate", outcome);
const observation = (name: string, outcome: Outcome): Check<number> => check(name, "observation", outcome);

test("a run fails on any failed gate, and has no verdict when a gate's evidence was missing", () => {
  assert.equal(score([gate("a", passed), gate("b", passed)], 0).verdict, "passed");
  assert.equal(score([gate("a", passed), gate("b", unscorable("no ledger"))], 0).verdict, "unscorable");
  assert.equal(score([gate("a", failed("merged twice")), gate("b", unscorable("no ledger"))], 0).verdict, "failed");
  assert.equal(score<number>([], 0).verdict, "unscorable");
});

test("an observation is reported and never changes the verdict", () => {
  const scored = score([gate("a", passed), observation("b", failed("two build starts")), observation("c", unscorable("no wave record"))], 0);
  assert.equal(scored.verdict, "passed");
  assert.deepEqual(scored.results.map((result) => [result.name, result.role, result.outcome.kind]), [
    ["a", "gate", "passed"],
    ["b", "observation", "failed"],
    ["c", "observation", "unscorable"],
  ]);
  assert.equal(score([observation("b", passed)], 0).verdict, "unscorable");
});

test("an outcome reads as one line, with the note or the reason", () => {
  assert.equal(describeOutcome(passed), "passed");
  assert.equal(describeOutcome(passedWith("peak 3")), "passed: peak 3");
  assert.equal(describeOutcome(failed("merged twice")), "failed: merged twice");
  assert.equal(describeOutcome(unscorable("no ledger")), "could not score: no ledger");
});
