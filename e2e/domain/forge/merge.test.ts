import assert from "node:assert/strict";
import { test } from "node:test";
import { Maybe } from "../../kernel/maybe.ts";
import type { CommandOf } from "./command.ts";
import { type MergePlan, admitMerge, settleMerge } from "./merge.ts";
import { AT, SEED, check, commit, forgeWith, pullRequest, said } from "./testing/forge-states.ts";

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
  assert.equal(said(admitMerge(pullRequest(1, "topic", A, { merge: Maybe.some({ at: AT, commitOid: MERGED, baseBeforeMerge: SEED }) }), pinnedTo(Maybe.some(A)), SEED)), refusal);
});

test("a merge is refused when it is pinned to another head, or to none", () => {
  const refusal = "expected published feature head (--match-head-commit)";
  assert.equal(said(admitMerge(pullRequest(1, "topic", A), pinnedTo(Maybe.some(B)), SEED)), refusal);
  assert.equal(said(admitMerge(pullRequest(1, "topic", A), pinnedTo(Maybe.nothing()), SEED)), refusal);
});

const open = pullRequest(1, "topic", A);
const state = forgeWith([open], [check(A)]);
const plan = (deleteBranch: boolean): MergePlan => ({ pullRequest: open, base: SEED, strategy: "squash", deleteBranch });

test("a settled merge marks the pull request merged and moves main, keeping or deleting the head branch", () => {
  const settled = settleMerge(state, plan(false), check(MERGED), Maybe.some(A), AT).unwrapOr(() => assert.fail("refused"));
  assert.deepEqual(settled.state.pullRequests, [{ ...open, merge: Maybe.some({ at: AT, commitOid: MERGED, baseBeforeMerge: SEED }) }]);
  assert.deepEqual(settled.output, { kind: "merged", result: { number: 1, sha: MERGED, headSha: A } });
  assert.deepEqual(settled.updates, [
    { kind: "move", ref: "refs/heads/main", from: SEED, to: MERGED },
    { kind: "verify", ref: "refs/heads/topic", at: A },
  ]);
  const deleting = settleMerge(state, plan(true), check(MERGED), Maybe.some(A), AT).unwrapOr(() => assert.fail("refused"));
  assert.deepEqual(deleting.updates[1], { kind: "delete", ref: "refs/heads/topic", from: A });
});

test("a merge is not settled when the merged tree fails the tests, or the head moved or went while they ran", () => {
  assert.equal(said(settleMerge(state, plan(false), check(MERGED, "failure"), Maybe.some(A), AT)), "combined tree fails tests");
  assert.equal(said(settleMerge(state, plan(false), check(MERGED), Maybe.some(B), AT)), "head changed while checking merge");
  assert.equal(said(settleMerge(state, plan(false), check(MERGED), Maybe.nothing(), AT)), "head changed while checking merge");
});
