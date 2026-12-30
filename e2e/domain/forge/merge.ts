// Merging a pull request, as three decisions with the repository's work between them: admit the
// merge, then (once the merge commit exists and has been tested) settle it, giving the ref updates
// that publish it and the state to keep if they apply.

import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import type { Timestamp } from "../time/timestamp.ts";
import type { CheckRun } from "./check-run.ts";
import type { CommandOf, MergeStrategy } from "./command.ts";
import type { ForgeError } from "./forge-error.ts";
import type { Transition } from "./output.ts";
import { type PullRequestRecord, isOpen, mergeStateOf } from "./pull-request.ts";
import { branchRef } from "./repository.ts";
import { type ForgeState, withPullRequest } from "./state.ts";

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

/** A merge needs an open pull request that is not a draft, passing checks, and the caller's word for which head it means. */
export const admitMerge = (pullRequest: PullRequestRecord, command: CommandOf<"pr-merge">, base: string): Result<MergePlan, ForgeError> => {
  if (!isOpen(pullRequest) || mergeStateOf(pullRequest) !== "CLEAN") return Result.err({ kind: "not-mergeable", number: pullRequest.number });
  if (command.matchHeadCommit.unwrapOr("") !== pullRequest.headRefOid) return Result.err({ kind: "head-not-matched", number: pullRequest.number, head: pullRequest.headRefOid });
  return Result.ok({ pullRequest, base, strategy: command.strategy, deleteBranch: command.deleteBranch });
};

export interface SettledMerge extends Transition {
  readonly updates: readonly RefUpdate[];
}

/**
 * `check` is the test result of the merge commit the repository built for the plan, and `headNow`
 * the head branch's tip read after that test ran. The merge goes ahead only if the merged tree
 * passes the tests and the head has not moved meanwhile.
 */
export const settleMerge = (state: ForgeState, plan: MergePlan, check: CheckRun, headNow: Maybe<string>, at: Timestamp): Result<SettledMerge, ForgeError> => {
  const { pullRequest, base } = plan;
  const head = pullRequest.headRefOid;
  const mergeCommit = check.headSha;
  if (check.conclusion !== "success") return Result.err({ kind: "merged-tree-fails-tests", commit: mergeCommit });
  if (headNow.unwrapOr("") !== head) return Result.err({ kind: "head-moved", branch: pullRequest.headRefName, expected: head });
  const headRef = branchRef(pullRequest.headRefName);
  return Result.ok({
    state: withPullRequest(state, { ...pullRequest, merge: Maybe.some({ at, commitOid: mergeCommit, baseBeforeMerge: base }) }),
    output: { kind: "merged", result: { number: pullRequest.number, sha: mergeCommit, headSha: head } },
    updates: [{ kind: "move", ref: branchRef(pullRequest.baseRefName), from: base, to: mergeCommit }, plan.deleteBranch ? { kind: "delete", ref: headRef, from: head } : { kind: "verify", ref: headRef, at: head }],
  });
};
