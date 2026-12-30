import assert from "node:assert/strict";
import { test } from "node:test";
import { Maybe } from "../../kernel/maybe.ts";
import type { CommandOf } from "./command.ts";
import { type MergePlan, abandonMerge, admitMerge, completeMerge, planMerge, recoveryOf, resultOf, settleInterrupted } from "./merge.ts";
import { type MergeIntent, withPendingMerge } from "./state.ts";
import { AT, SEED, check, commit, forgeWith, pullRequest, said, mergedInto } from "./testing/forge-states.ts";

const [A, B, MERGED] = [commit("a"), commit("b"), commit("c")];

const pinnedTo = (head: Maybe<string>, more: Partial<CommandOf<"pr-merge">> = {}): CommandOf<"pr-merge"> => ({ kind: "pr-merge", selector: Maybe.some("1"), matchHeadCommit: head, strategy: "squash", deleteBranch: false, ...more });

test("a merge is admitted for an open pull request with passing checks, pinned to its head", () => {
  const open = pullRequest(1, "topic", A);
  const plan = admitMerge(open, pinnedTo(Maybe.some(A), { strategy: "merge", deleteBranch: true }), SEED);
  assert.deepEqual(plan.unwrapOr(() => assert.fail("refused")), { pullRequest: open, base: SEED, strategy: "merge", deleteBranch: true });
});

test("a merge is refused for a draft, failing checks or a pull request that is already merged", () => {
  const refusal = "PR is closed, draft, or has failing checks";
  assert.equal(said(admitMerge(pullRequest(1, "topic", A, { isDraft: true }), pinnedTo(Maybe.some(A)), SEED)), refusal);
  assert.equal(said(admitMerge(pullRequest(1, "topic", A, { conclusion: "failure" }), pinnedTo(Maybe.some(A)), SEED)), refusal);
  assert.equal(said(admitMerge(pullRequest(1, "topic", A, { lifecycle: mergedInto(MERGED) }), pinnedTo(Maybe.some(A)), SEED)), refusal);
});

test("a merge is refused when it is pinned to another head, or to none", () => {
  const refusal = "expected published feature head (--match-head-commit)";
  assert.equal(said(admitMerge(pullRequest(1, "topic", A), pinnedTo(Maybe.some(B)), SEED)), refusal);
  assert.equal(said(admitMerge(pullRequest(1, "topic", A), pinnedTo(Maybe.nothing()), SEED)), refusal);
});

const open = pullRequest(1, "topic", A);
const state = forgeWith([open], [check(A)]);
const plan = (deleteBranch: boolean): MergePlan => ({ pullRequest: open, base: SEED, strategy: "squash", deleteBranch });

const INTENT: MergeIntent = { number: 1, at: AT, baseRefName: "main", baseBeforeMerge: SEED, headRefName: "topic", headOid: A, mergeCommit: MERGED, deleteBranch: false };

test("a planned merge names what it intends and the ref updates that publish it, keeping or deleting the head branch", () => {
  const planned = planMerge(plan(false), check(MERGED), Maybe.some(A), AT).unwrapOr(() => assert.fail("refused"));
  assert.deepEqual(planned.intent, INTENT);
  assert.deepEqual(planned.updates, [
    { kind: "move", ref: "refs/heads/main", from: SEED, to: MERGED },
    { kind: "verify", ref: "refs/heads/topic", at: A },
  ]);
  const deleting = planMerge(plan(true), check(MERGED), Maybe.some(A), AT).unwrapOr(() => assert.fail("refused"));
  assert.deepEqual(deleting.updates[1], { kind: "delete", ref: "refs/heads/topic", from: A });
  assert.equal(deleting.intent.deleteBranch, true);
});

test("a merge is not planned when the merged tree fails the tests, or the head moved or went while they ran", () => {
  assert.equal(said(planMerge(plan(false), check(MERGED, "failure"), Maybe.some(A), AT)), "combined tree fails tests");
  assert.equal(said(planMerge(plan(false), check(MERGED), Maybe.some(B), AT)), "head changed while checking merge");
  assert.equal(said(planMerge(plan(false), check(MERGED), Maybe.nothing(), AT)), "head changed while checking merge");
});

test("a merge is refused for a pull request that conflicts with its base or was closed", () => {
  const refusal = "PR is closed, draft, or has failing checks";
  assert.equal(said(admitMerge(pullRequest(1, "topic", A, { mergeable: "CONFLICTING" }), pinnedTo(Maybe.some(A)), SEED)), refusal);
  assert.equal(said(admitMerge(pullRequest(1, "topic", A, { lifecycle: { kind: "closed", at: AT } }), pinnedTo(Maybe.some(A)), SEED)), refusal);
});

test("completing a merge marks the pull request merged and clears the intent; abandoning it leaves the pull request open", () => {
  const intended = withPendingMerge(state, Maybe.some(INTENT));
  assert.deepEqual(completeMerge(intended, INTENT), { ...state, pullRequests: [{ ...open, lifecycle: mergedInto(MERGED) }] });
  assert.deepEqual(abandonMerge(intended), state);
  assert.deepEqual(resultOf(INTENT), { number: 1, sha: MERGED, headSha: A });
});

test("an unfinished merge is settled by where the base branch points", () => {
  assert.equal(recoveryOf(INTENT, Maybe.some(MERGED)), "published");
  assert.equal(recoveryOf(INTENT, Maybe.some(SEED)), "not-published");
  assert.equal(recoveryOf(INTENT, Maybe.nothing()), "not-published");
  assert.equal(recoveryOf(INTENT, Maybe.some(B)), "ask-history", "the base moved on, so only its history can say");
  const intended = withPendingMerge(state, Maybe.some(INTENT));
  assert.equal(settleInterrupted(intended, INTENT, true).pullRequests[0]?.lifecycle.kind, "merged");
  assert.deepEqual(settleInterrupted(intended, INTENT, false), state);
});
