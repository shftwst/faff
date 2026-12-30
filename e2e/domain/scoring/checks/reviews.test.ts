import assert from "node:assert/strict";
import { test } from "node:test";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import type { RunEvidence } from "../../evidence/run-evidence.ts";
import { changeOperations, changeTracker } from "./testing/evidence-changes.ts";
import { FIRST, MISSING, issueId, operation, outcomeOf, passingRun, reviewBody, reviewCommentId } from "./testing/passing-run.ts";

const run = passingRun("sequential");
const review = `posted_terminal_review_${FIRST}`;

/** The review comment as it stands and as it was last written, both set to `body`. */
const reviewSaying = (body: string): RunEvidence =>
  changeTracker(run, (tracker) => ({
    ...tracker,
    comments: tracker.comments.map((comment) => (comment.id === reviewCommentId(FIRST) ? { ...comment, body } : comment)),
    operations: tracker.operations.map((each) => (each.resultId.unwrapOr("") === reviewCommentId(FIRST) ? { ...each, arguments: { ...each.arguments, body: Maybe.some(body) } } : each)),
  }));

test("posted_terminal_review fails when the block does not say the review passed", () => {
  const failedReview = reviewSaying(reviewBody(FIRST).replace("Review passed.", "Review failed after one pass."));
  assert.equal(outcomeOf("sequential", review, failedReview), "failed: the review block on KIT-17 does not say the review passed");
});

test("posted_terminal_review fails a block that says an earlier review passed and the final verdict failed", () => {
  const contradictory = reviewSaying(reviewBody(FIRST).replace("Review passed.", "Previous review passed. Final verdict: fail"));
  assert.equal(outcomeOf("sequential", review, contradictory), "failed: the review block on KIT-17 does not say the review passed");
});

test("posted_terminal_review does not count a block quoted inside a code fence", () => {
  const quoted = reviewSaying(`\`\`\`example\n${reviewBody(FIRST)}\n\`\`\``);
  assert.equal(outcomeOf("sequential", review, quoted), "failed: 0 comments on KIT-17 open a review block; expected 1");
});

test("posted_terminal_review fails on a second review comment, or one written outside the build", () => {
  const second = changeTracker(run, (tracker) => ({ ...tracker, comments: [...tracker.comments, { id: "review-again", issueId: issueId(FIRST), body: reviewBody(FIRST) }] }));
  assert.equal(outcomeOf("sequential", review, second), "failed: 2 comments on KIT-17 open a review block; expected 1");
  const beforeBuild = changeOperations(run, (operations) => operations.map((each) => (each.resultId.unwrapOr("") === reviewCommentId(FIRST) ? { ...each, at: 135 } : each)));
  assert.match(outcomeOf("sequential", review, beforeBuild), /^failed: the review comment on KIT-17 does not hold the text written to it between its build start and its merge/);
  const editedAfter = changeTracker(run, (tracker) => ({ ...tracker, operations: [...tracker.operations, operation("update_comment", 165, { resultId: Maybe.some(reviewCommentId(FIRST)) })] }));
  assert.equal(outcomeOf("sequential", review, editedAfter), "passed");
});

test("posted_terminal_review fails when the closing marker is missing", () => {
  const unclosed = reviewSaying(reviewBody(FIRST).split("\n").slice(0, 2).join("\n"));
  assert.match(outcomeOf("sequential", review, unclosed), /^failed: the review comment on KIT-17 holds 1 review markers/);
});

test("posted_terminal_review is unscorable without tracker.json", () => {
  assert.match(outcomeOf("sequential", review, { ...run, tracker: Result.err(MISSING) }), /^could not score/);
});
