// Everything the fake forge holds: the pull requests, the check run of every commit it has tested,
// how often a merge was attempted, and a log of every call. A state is never changed; a command gives a new one.

import { Maybe } from "../../kernel/maybe.ts";
import type { Result } from "../../kernel/result.ts";
import type { Timestamp } from "../time/timestamp.ts";
import type { CheckRun } from "./check-run.ts";
import type { UntestedRevision } from "./forge-error.ts";
import type { PullRequestRecord } from "./pull-request.ts";

/** What a merge that went through reports. */
export interface MergeResult {
  readonly number: number;
  /** The commit now on the base branch. */
  readonly sha: string;
  /** The pull request head that was merged. */
  readonly headSha: string;
}

export type CallOutcome = { readonly kind: "answered"; readonly merged: Maybe<MergeResult> } | { readonly kind: "refused"; readonly error: string };

export interface CallRecord {
  /** The first two arguments, such as `pr` and `merge`. */
  readonly operation: readonly string[];
  /** The REST route, for an `api` call that names one. */
  readonly endpoint: Maybe<string>;
  readonly at: Timestamp;
  readonly outcome: CallOutcome;
}

/**
 * A merge the forge has decided on and may not have finished. It is written to the state before the
 * origin's refs are touched and cleared once they have moved, so a state that still holds one says
 * the forge stopped in between: the next command settles it against what the origin shows.
 */
export interface MergeIntent {
  readonly number: number;
  readonly at: Timestamp;
  readonly baseRefName: string;
  /** Where the base branch pointed when the merge commit was built. */
  readonly baseBeforeMerge: string;
  readonly headRefName: string;
  readonly headOid: string;
  /** The commit the base branch is to point at. */
  readonly mergeCommit: string;
  readonly deleteBranch: boolean;
}

export interface ForgeState {
  /** In the order they were opened: the pull request numbered n is at index n - 1. */
  readonly pullRequests: readonly PullRequestRecord[];
  readonly calls: readonly CallRecord[];
  readonly mergeAttempts: number;
  /** By the commit tested. */
  readonly checks: ReadonlyMap<string, CheckRun>;
  /** Nothing except between the two steps of a merge. */
  readonly pendingMerge: Maybe<MergeIntent>;
}

export const EMPTY_FORGE_STATE: ForgeState = Object.freeze({ pullRequests: Object.freeze([]), calls: Object.freeze([]), mergeAttempts: 0, checks: new Map(), pendingMerge: Maybe.nothing() });

export const withCheck = (state: ForgeState, check: CheckRun): ForgeState => ({ ...state, checks: new Map(state.checks).set(check.headSha, check) });

export const withCall = (state: ForgeState, call: CallRecord): ForgeState => ({ ...state, calls: [...state.calls, call] });

export const withMergeAttempt = (state: ForgeState): ForgeState => ({ ...state, mergeAttempts: state.mergeAttempts + 1 });

/** The state with this pull request added, or put in place of the one that has its number. */
export const withPullRequest = (state: ForgeState, pullRequest: PullRequestRecord): ForgeState => ({
  ...state,
  pullRequests: state.pullRequests.some((each) => each.number === pullRequest.number)
    ? state.pullRequests.map((each) => (each.number === pullRequest.number ? pullRequest : each))
    : [...state.pullRequests, pullRequest],
});

/** The check run of a commit, or the request to test it first. */
export const checkOf = (state: ForgeState, revision: string): Result<CheckRun, UntestedRevision> =>
  Maybe.fromNullable(state.checks.get(revision)).toResult(() => ({ kind: "revision-not-tested", revision }));

export const withPendingMerge = (state: ForgeState, pendingMerge: Maybe<MergeIntent>): ForgeState => ({ ...state, pendingMerge });
