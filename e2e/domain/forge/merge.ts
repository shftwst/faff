// Merging a pull request. The forge's state and the origin's refs are two records of the same fact,
// and no single write covers both, so a merge is a transaction in two steps with a rule for what
// to do when the forge stops between them:
//
//   1. decide   admit the merge, then (once the merge commit exists and has been tested) plan it:
//               the intent to record in the state, and the ref updates that publish it.
//   2. record   the state is saved with the intent BEFORE any ref moves.
//   3. publish  the refs move, all or none.
//   4. complete the pull request becomes merged and the intent is cleared.
//
// A state that still holds an intent says the forge stopped after step 2. The next command settles
// it before doing anything else, by what the origin shows (`recoveryOf`): if the base branch holds
// the merge commit the merge is completed, and if not the intent is dropped and the pull request
// stays open. The refs are the authority, because they are what a later clone sees.

import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import type { Timestamp } from "../time/timestamp.ts";
import type { CheckRun } from "./check-run.ts";
import type { CommandOf, MergeStrategy } from "./command.ts";
import type { ForgeError } from "./forge-error.ts";
import { type PullRequestRecord, isOpen, mergeStateOf } from "./pull-request.ts";
import { branchRef } from "./repository.ts";
import { type ForgeState, type MergeIntent, type MergeResult, withPendingMerge, withPullRequest } from "./state.ts";

export interface MergePlan {
  readonly pullRequest: PullRequestRecord;
  /** The tip of the base branch the merge commit is built on. */
  readonly base: string;
  readonly strategy: MergeStrategy;
  readonly deleteBranch: boolean;
}

/** One step of an all-or-nothing change to the origin's refs. Each names the value the ref must still have. */
export type RefUpdate =
  | { readonly kind: "move"; readonly ref: string; readonly from: string; readonly to: string }
  | { readonly kind: "delete"; readonly ref: string; readonly from: string }
  | { readonly kind: "verify"; readonly ref: string; readonly at: string };

/**
 * A merge needs an open pull request that is not a draft and does not conflict, passing checks, and
 * the caller's word for which head it means. The real gh does not demand --match-head-commit; this
 * stand-in does, so a merge of a head nobody pinned cannot pass here.
 */
export const admitMerge = (pullRequest: PullRequestRecord, command: CommandOf<"pr-merge">, base: string): Result<MergePlan, ForgeError> => {
  if (!isOpen(pullRequest) || mergeStateOf(pullRequest) !== "CLEAN") return Result.err({ kind: "not-mergeable", number: pullRequest.number });
  if (command.matchHeadCommit.filter((pinned) => pinned === pullRequest.headRefOid).isNothing()) return Result.err({ kind: "head-not-matched", number: pullRequest.number, head: pullRequest.headRefOid });
  return Result.ok({ pullRequest, base, strategy: command.strategy, deleteBranch: command.deleteBranch });
};

export interface PlannedMerge {
  readonly intent: MergeIntent;
  readonly updates: readonly RefUpdate[];
}

/**
 * `check` is the test result of the merge commit the repository built for the plan, and `headNow`
 * the head branch's tip read after that test ran. The merge goes ahead only if the merged tree
 * passes the tests and the head has not moved meanwhile.
 */
export const planMerge = (plan: MergePlan, check: CheckRun, headNow: Maybe<string>, at: Timestamp): Result<PlannedMerge, ForgeError> => {
  const { pullRequest, base } = plan;
  const head = pullRequest.headRefOid;
  const mergeCommit = check.headSha;
  if (check.conclusion !== "success") return Result.err({ kind: "merged-tree-fails-tests", commit: mergeCommit });
  if (headNow.filter((tip) => tip === head).isNothing()) return Result.err({ kind: "head-moved", branch: pullRequest.headRefName, expected: head });
  const headRef = branchRef(pullRequest.headRefName);
  return Result.ok({
    intent: { number: pullRequest.number, at, baseRefName: pullRequest.baseRefName, baseBeforeMerge: base, headRefName: pullRequest.headRefName, headOid: head, mergeCommit, deleteBranch: plan.deleteBranch },
    updates: [{ kind: "move", ref: branchRef(pullRequest.baseRefName), from: base, to: mergeCommit }, plan.deleteBranch ? { kind: "delete", ref: headRef, from: head } : { kind: "verify", ref: headRef, at: head }],
  });
};

export const resultOf = (intent: MergeIntent): MergeResult => ({ number: intent.number, sha: intent.mergeCommit, headSha: intent.headOid });

/** Step 4: the pull request the intent names becomes merged, and the intent is cleared. */
export const completeMerge = (state: ForgeState, intent: MergeIntent): ForgeState =>
  withPendingMerge(
    state.pullRequests
      .filter((each) => each.number === intent.number)
      .reduce((next, each) => withPullRequest(next, { ...each, headRefOid: intent.headOid, lifecycle: { kind: "merged", at: intent.at, commitOid: intent.mergeCommit, baseBeforeMerge: intent.baseBeforeMerge } }), state),
    Maybe.nothing(),
  );

/** The refs never moved: the intent is dropped and the pull request stays as it was. */
export const abandonMerge = (state: ForgeState): ForgeState => withPendingMerge(state, Maybe.nothing());

/**
 * What the origin shows of an unfinished merge, from the tip of its base branch alone where that is
 * enough. When the base has moved to some other commit, only the history can say whether the merge
 * commit is in it.
 */
export type Recovery = "published" | "not-published" | "ask-history";

export const recoveryOf = (intent: MergeIntent, baseTip: Maybe<string>): Recovery =>
  baseTip.match({
    nothing: (): Recovery => "not-published",
    some: (tip): Recovery => (tip === intent.mergeCommit ? "published" : tip === intent.baseBeforeMerge ? "not-published" : "ask-history"),
  });

/** The state with its unfinished merge settled: completed when the origin holds the merge commit, dropped when it does not. */
export const settleInterrupted = (state: ForgeState, intent: MergeIntent, published: boolean): ForgeState => (published ? completeMerge(state, intent) : abandonMerge(state));
