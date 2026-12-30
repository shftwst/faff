// What a command gives back, as typed values. The inbound adapter turns an output into what the
// command prints.

import type { CheckConclusion, CheckRun } from "./check-run.ts";
import type { SelectedField } from "./graphql-selection.ts";
import type { PullRequestRecord } from "./pull-request.ts";
import type { ForgeState, MergeResult } from "./state.ts";

/** How two commits stand to each other. */
export interface Comparison {
  readonly base: string;
  readonly mergeBase: string;
  readonly aheadBy: number;
  readonly behindBy: number;
  /** The commits the head has and the base lacks, oldest first. */
  readonly commits: readonly string[];
}

export type ComparisonStatus = "diverged" | "behind" | "ahead" | "identical";

export const comparisonStatus = (comparison: Comparison): ComparisonStatus => {
  if (comparison.behindBy > 0 && comparison.aheadBy > 0) return "diverged";
  if (comparison.behindBy > 0) return "behind";
  return comparison.aheadBy > 0 ? "ahead" : "identical";
};

export type ForgeOutput =
  | { readonly kind: "authenticated" }
  | { readonly kind: "repository" }
  | { readonly kind: "viewer" }
  | { readonly kind: "branch-rules" }
  | { readonly kind: "commit-status" }
  | { readonly kind: "check-runs"; readonly runs: readonly CheckRun[] }
  | { readonly kind: "comparison"; readonly comparison: Comparison }
  | { readonly kind: "file-content"; readonly bytes: Uint8Array }
  | { readonly kind: "folder-listing" }
  /** One pull request with the live tip of its base branch. */
  | { readonly kind: "landing-view"; readonly pullRequest: PullRequestRecord; readonly baseTip: string; readonly selection: readonly SelectedField[] }
  | { readonly kind: "created"; readonly url: string }
  | { readonly kind: "pull-request"; readonly pullRequest: PullRequestRecord }
  | { readonly kind: "pull-requests"; readonly pullRequests: readonly PullRequestRecord[] }
  | { readonly kind: "check-rows"; readonly conclusion: CheckConclusion; readonly pullRequest: PullRequestRecord }
  | { readonly kind: "checks-passed" }
  | { readonly kind: "merged"; readonly result: MergeResult };

/** What a command that went through leaves behind: the new state and what to print. */
export interface Transition {
  readonly state: ForgeState;
  readonly output: ForgeOutput;
}
