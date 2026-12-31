// A pull request as the forge holds it, and the rules that depend on nothing else.

import { Maybe } from "../../kernel/maybe.ts";
import type { Result } from "../../kernel/result.ts";
import type { Timestamp } from "../time/timestamp.ts";
import type { CheckOutcome, CheckRun } from "./check-run.ts";
import { outcomeOf } from "./check-run.ts";
import type { ForgeError } from "./forge-error.ts";

export interface Merged {
  readonly kind: "merged";
  readonly at: Timestamp;
  /** The commit the merge put on the base branch. */
  readonly commitOid: string;
  /** Where the base branch pointed just before. */
  readonly baseBeforeMerge: string;
}

/** Where a pull request is in its life. Only an open one follows its branch, is tested again or can merge. */
export type PullRequestLifecycle = { readonly kind: "open" } | Merged | { readonly kind: "closed"; readonly at: Timestamp };

export const OPEN: PullRequestLifecycle = Object.freeze({ kind: "open" });

/** Whether the head merges into the tip of the base without a conflict, as last observed. */
export type Mergeability = "MERGEABLE" | "CONFLICTING";

export interface PullRequestRecord {
  readonly number: number;
  readonly url: string;
  readonly baseRefName: string;
  readonly headRefName: string;
  /** Where the base branch pointed when the pull request was opened. It does not follow the branch. */
  readonly baseRefOid: string;
  /** The head as last observed: the live branch tip while open, the last head seen after. */
  readonly headRefOid: string;
  readonly title: string;
  readonly body: string;
  readonly createdAt: Timestamp;
  readonly isDraft: boolean;
  readonly checks: CheckOutcome;
  readonly mergeable: Mergeability;
  readonly lifecycle: PullRequestLifecycle;
}

export type PullRequestState = "OPEN" | "MERGED" | "CLOSED";

const STATE_OF: Readonly<Record<PullRequestLifecycle["kind"], PullRequestState>> = { open: "OPEN", merged: "MERGED", closed: "CLOSED" };

export const stateOf = (pullRequest: PullRequestRecord): PullRequestState => STATE_OF[pullRequest.lifecycle.kind];

export const isOpen = (pullRequest: PullRequestRecord): boolean => pullRequest.lifecycle.kind === "open";

export const mergeOf = (pullRequest: PullRequestRecord): Maybe<Merged> => (pullRequest.lifecycle.kind === "merged" ? Maybe.some(pullRequest.lifecycle) : Maybe.nothing());

export type MergeStateStatus = "CLEAN" | "BLOCKED" | "DIRTY";

/**
 * Dirty when the head conflicts with the base, clean when the checks passed on the head and the
 * pull request is not a draft, blocked otherwise.
 * The real contract is unverified here: GitHub also has DRAFT, UNSTABLE, BEHIND and UNKNOWN, and
 * may give DRAFT where this gives BLOCKED.
 */
export const mergeStateOf = (pullRequest: PullRequestRecord): MergeStateStatus => {
  if (pullRequest.mergeable === "CONFLICTING") return "DIRTY";
  return pullRequest.checks.conclusion === "success" && !pullRequest.isDraft ? "CLEAN" : "BLOCKED";
};

/**
 * The pull request a caller means by a number, a URL or a head branch. When several match, as when
 * a branch has been merged and opened again, the newest is meant.
 */
export const selectPullRequest = (pullRequests: readonly PullRequestRecord[], selector: string): Result<PullRequestRecord, ForgeError> =>
  Maybe.fromNullable(pullRequests.toReversed().find((each) => selector === each.url || selector === String(each.number) || selector === each.headRefName)).toResult(() => ({
    kind: "no-pull-request",
    selector,
  }));

/** The pull request showing a newly observed head, the check that ran on it, and whether it merges cleanly. */
export const observedAt = (pullRequest: PullRequestRecord, check: CheckRun, mergeable: Mergeability): PullRequestRecord => ({
  ...pullRequest,
  headRefOid: check.headSha,
  checks: outcomeOf(check),
  mergeable,
});
