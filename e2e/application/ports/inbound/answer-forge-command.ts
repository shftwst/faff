// What the application offers a caller of `gh`: answer one command against the fake forge.

import type { Result } from "../../../kernel/result.ts";
import { type WorkspaceError, describeWorkspaceError } from "../../../domain/failure/caller-workspace.ts";
import { type TestError, describeTestError } from "../../../domain/failure/commit-tester.ts";
import { type GitError, describeGitError } from "../../../domain/failure/git-repository.ts";
import { type StateStoreError, describeStateStoreError } from "../../../domain/failure/state-store.ts";
import { type ForgeError, describeForgeError } from "../../../domain/forge/forge-error.ts";
import type { ForgeOutput } from "../../../domain/forge/output.ts";

export interface ForgeCommandRequest {
  /** The arguments after the program name. */
  readonly arguments: readonly string[];
}

/**
 * The forge refused the command (a ForgeError), something it depends on failed while answering, or
 * its state could not be used at all. All but the last two are written to the forge's call log.
 */
export type ForgeCommandError =
  | ForgeError
  /** git could not be run against the origin repository, or ran and failed. */
  | { readonly kind: "repository-failed"; readonly cause: GitError }
  | { readonly kind: "tests-not-run"; readonly revision: string; readonly cause: TestError }
  | { readonly kind: "input-unreadable"; readonly cause: WorkspaceError }
  /** The fixture has not created the forge's state. */
  | { readonly kind: "forge-not-initialised" }
  | { readonly kind: "forge-state-failed"; readonly cause: StateStoreError };

// When git ran and failed, what it printed is passed on as it is, as the Python forge did.
const describeRepositoryFailure = (cause: GitError): string => {
  if (cause.kind !== "git-failed") return describeGitError(cause);
  return cause.stderr.trim() === "" ? "Git operation failed" : cause.stderr.trim();
};

/** Each kind this port adds is answered here; what is left is a ForgeError, which the compiler checks. */
export const describeForgeCommandError = (error: ForgeCommandError): string => {
  if (error.kind === "repository-failed") return describeRepositoryFailure(error.cause);
  if (error.kind === "tests-not-run") return `the tests could not be run at ${error.revision}: ${describeTestError(error.cause)}`;
  if (error.kind === "input-unreadable") return describeWorkspaceError(error.cause);
  if (error.kind === "forge-not-initialised") return "the forge has no state: the fixture has not been built in this run folder";
  if (error.kind === "forge-state-failed") return `the forge's state could not be used: ${describeStateStoreError(error.cause)}`;
  return describeForgeError(error);
};

export interface AnswerForgeCommand {
  execute(request: ForgeCommandRequest): Promise<Result<ForgeOutput, ForgeCommandError>>;
}
