// The one check the forge runs on a commit: the repository's own tests. A commit is tested once and
// the result is kept, so asking again costs nothing and answers the same.

export const CHECK_NAME = "unit";

export type CheckConclusion = "success" | "failure";

export interface CheckRun {
  /** The commit that was tested. */
  readonly headSha: string;
  readonly conclusion: CheckConclusion;
  readonly completedAt: string;
}

/** How the checks stand on a pull request: the head commit they ran against, and how they ended. */
export interface CheckOutcome {
  readonly headOid: string;
  readonly conclusion: CheckConclusion;
}

export const outcomeOf = (run: CheckRun): CheckOutcome => ({ headOid: run.headSha, conclusion: run.conclusion });
