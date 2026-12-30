// A pull request as the forge holds it, and the rules that depend on nothing else.

import { Maybe } from "../../kernel/maybe.ts";
import type { Result } from "../../kernel/result.ts";
import type { Timestamp } from "../time/timestamp.ts";
import type { CheckConclusion, CheckRun } from "./check-run.ts";
import type { ForgeError } from "./forge-error.ts";

export interface Merge {
  readonly at: Timestamp;
  /** The commit the merge put on the base branch. */
  readonly commitOid: string;
  /** Where the base branch pointed just before. */
  readonly baseBeforeMerge: string;
}

export interface PullRequestRecord {
  readonly number: number;
  readonly url: string;
  readonly baseRefName: string;
  readonly headRefName: string;
  /** Where the base branch pointed when the pull request was opened. It does not follow the branch. */
  readonly baseRefOid: string;
  /** The head as last observed: the live branch tip while open, the merged head after. */
  readonly headRefOid: string;
  readonly title: string;
  readonly body: string;
  readonly createdAt: Timestamp;
  readonly isDraft: boolean;
  /** The head commit the checks ran against, and how they ended. */
  readonly testedHeadOid: string;
  readonly conclusion: CheckConclusion;
  /** Nothing while the pull request is open. */
  readonly merge: Maybe<Merge>;
}

export type PullRequestState = "OPEN" | "MERGED";

export const stateOf = (pullRequest: PullRequestRecord): PullRequestState => (pullRequest.merge.isSome() ? "MERGED" : "OPEN");

export const isOpen = (pullRequest: PullRequestRecord): boolean => pullRequest.merge.isNothing();

export type MergeStateStatus = "CLEAN" | "BLOCKED";

/** Clean when the checks passed on the head and the pull request is not a draft. */
export const mergeStateOf = (pullRequest: PullRequestRecord): MergeStateStatus => (pullRequest.conclusion === "success" && !pullRequest.isDraft ? "CLEAN" : "BLOCKED");

/**
 * The pull request a caller means by a number, a URL or a head branch. When several match, as when
 * a branch has been merged and opened again, the newest is meant.
 */
export const selectPullRequest = (pullRequests: readonly PullRequestRecord[], selector: string): Result<PullRequestRecord, ForgeError> =>
  Maybe.fromNullable(pullRequests.toReversed().find((each) => selector === each.url || selector === String(each.number) || selector === each.headRefName)).toResult(() => ({
    kind: "no-pull-request",
    selector,
  }));

/** The pull request showing a newly observed head and the check that ran on it. */
export const observedAt = (pullRequest: PullRequestRecord, check: CheckRun): PullRequestRecord => ({
  ...pullRequest,
  headRefOid: check.headSha,
  testedHeadOid: check.headSha,
  conclusion: check.conclusion,
});
