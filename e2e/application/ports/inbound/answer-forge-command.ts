// What the application offers a caller of `gh`: answer one command against the fake forge.

import type { Result } from "../../../kernel/result.ts";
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
  /** git ran against the origin repository and failed. `said` is what it printed, which the Python forge passed on. */
  | { readonly kind: "repository-failed"; readonly said: string }
  | { readonly kind: "tests-not-run"; readonly revision: string; readonly detail: string }
  | { readonly kind: "input-unreadable"; readonly detail: string }
  /** The fixture has not created the forge's state. */
  | { readonly kind: "forge-not-initialised" }
  | { readonly kind: "forge-state-failed"; readonly detail: string };

/** Each kind this port adds is answered here; what is left is a ForgeError, which the compiler checks. */
export const describeForgeCommandError = (error: ForgeCommandError): string => {
  if (error.kind === "repository-failed") return error.said.trim() === "" ? "Git operation failed" : error.said.trim();
  if (error.kind === "tests-not-run") return `the tests could not be run at ${error.revision}: ${error.detail}`;
  if (error.kind === "input-unreadable") return error.detail;
  if (error.kind === "forge-not-initialised") return "the forge has no state: the fixture has not been built in this run folder";
  if (error.kind === "forge-state-failed") return `the forge's state could not be used: ${error.detail}`;
  return describeForgeError(error);
};

export interface AnswerForgeCommand {
  execute(request: ForgeCommandRequest): Promise<Result<ForgeOutput, ForgeCommandError>>;
}
