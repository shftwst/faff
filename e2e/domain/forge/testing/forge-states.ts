// Test support: forge states, facts and pull requests with known values, and a way to read an outcome.

import { Maybe } from "../../../kernel/maybe.ts";
import type { Result } from "../../../kernel/result.ts";
import type { CheckConclusion, CheckRun } from "../check-run.ts";
import type { ForgeFacts } from "../facts.ts";
import { type ForgeError, type UntestedRevision, describeForgeError } from "../forge-error.ts";
import { type Merged, OPEN, type PullRequestRecord } from "../pull-request.ts";
import { pullRequestUrl } from "../repository.ts";
import { EMPTY_FORGE_STATE, type ForgeState, withCheck, withPullRequest } from "../state.ts";

export const AT = "2026-11-01T00:00:00+00:00";
export const SEED = "5".repeat(40);

/** A commit id made of one repeated character, so a test can name commits by a letter. */
export const commit = (letter: string): string => letter.repeat(40);

export const check = (revision: string, conclusion: CheckConclusion = "success"): CheckRun => ({ headSha: revision, conclusion, completedAt: AT });

/** An open pull request for a branch, tested at its head: green unless `conclusion` says otherwise. */
export const pullRequest = (number: number, branch: string, head: string, more: Partial<PullRequestRecord> & { readonly conclusion?: CheckConclusion } = {}): PullRequestRecord => {
  const { conclusion = "success", ...fields } = more;
  return {
    number,
    url: pullRequestUrl(number),
    baseRefName: "main",
    headRefName: branch,
    baseRefOid: SEED,
    headRefOid: head,
    title: `Change on ${branch}`,
    body: "",
    createdAt: AT,
    isDraft: false,
    checks: { headOid: head, conclusion },
    mergeable: "MERGEABLE",
    lifecycle: OPEN,
    ...fields,
  };
};

/** The lifecycle of a pull request merged into `commitOid` from the seed. */
export const mergedInto = (commitOid: string): Merged => ({ kind: "merged", at: AT, commitOid, baseBeforeMerge: SEED });

export const forgeWith = (pullRequests: readonly PullRequestRecord[], checks: readonly CheckRun[] = []): ForgeState =>
  checks.reduce(withCheck, pullRequests.reduce(withPullRequest, EMPTY_FORGE_STATE));

/** Facts with main at the seed and each named branch at its commit. */
export const factsWith = (branches: Readonly<Record<string, string>> = {}, more: Partial<ForgeFacts> = {}): ForgeFacts => ({
  at: AT,
  tips: new Map([["main", SEED], ...Object.entries(branches)]),
  conflicting: new Set(),
  currentBranch: Maybe.nothing(),
  bodyFile: Maybe.nothing(),
  ...more,
});

/** The words of a refusal, a request to test a commit first, or "went through". */
export const said = <T>(outcome: Result<T, ForgeError | UntestedRevision>): string =>
  outcome.match({ ok: () => "went through", err: (error) => (error.kind === "revision-not-tested" ? `test ${error.revision} first` : describeForgeError(error)) });
