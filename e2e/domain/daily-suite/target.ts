// What a run tests and what it is compared with. A run against main tests origin/main against the
// baseline commit. A run for a pull request tests the pull request merged into its base, and the
// base is the control; the cases below say what is tested when that merge cannot be had.

import { unreachable } from "../../kernel/defect.ts";

export interface RunTarget {
  /** The commit to check out and test. */
  readonly commit: string;
  /** The commit the control prose and the base sizes come from. */
  readonly control: string;
}

export type CandidateBasis =
  /** GitHub's own merge of the pull request into its base, which is today's main. */
  | { readonly kind: "merged-into-base" }
  /** GitHub's merge is into a base that is no ancestor of main. */
  | { readonly kind: "merged-into-another-branch" }
  /** GitHub's merge was against an older main, so the head was merged into today's main here. */
  | { readonly kind: "merged-into-main-here" }
  /** That local merge conflicted, so the head is tested as it is, against where it left main. */
  | { readonly kind: "conflicts-with-main" }
  /** GitHub holds no merge of the pull request's current head, so the head is tested as it is. */
  | { readonly kind: "conflicts-with-base" };

const short = (commit: string): string => commit.slice(0, 9);

/** What was checked, in the words the run's summary gives. */
export const candidateNote = (pullRequest: string, basis: CandidateBasis, target: RunTarget): string => {
  const base = short(target.control);
  switch (basis.kind) {
    case "merged-into-base":
      return `PR #${pullRequest} merged into its base at ${base}`;
    case "merged-into-another-branch":
      return `PR #${pullRequest} merged into its base at ${base}, a branch other than main`;
    case "merged-into-main-here":
      return `PR #${pullRequest} merged into main at ${base}`;
    case "conflicts-with-main":
      return `PR #${pullRequest} conflicts with main today, so its head was checked as it is, against ${base}. Rebase it and check again`;
    case "conflicts-with-base":
      return `PR #${pullRequest} conflicts with its base, so its head was checked as it is, against ${base}. Rebase it and check again`;
    default:
      return unreachable(basis, "candidateNote");
  }
};

/** The refs the launcher fetches a pull request into. */
export const headRef = (pullRequest: string): string => `refs/remotes/origin/pr-${pullRequest}-head`;
export const mergeRef = (pullRequest: string): string => `refs/remotes/origin/pr-${pullRequest}-merge`;
export const MAIN = "origin/main";
