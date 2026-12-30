// The failures the git repository port returns, and their words. They are kept in the domain so that a use case's own
// error, which an inbound port declares, can carry one as its cause.

import { unreachable } from "../../kernel/defect.ts";
import { type ProcessError, describeProcessError } from "./process.ts";

export type GitError =
  | { readonly kind: "git-not-run"; readonly cause: ProcessError }
  /** git ran and answered neither yes nor no. */
  | { readonly kind: "git-failed"; readonly query: string; readonly exitCode: number; readonly stderr: string };

export const describeGitError = (error: GitError): string => {
  switch (error.kind) {
    case "git-not-run":
      return describeProcessError(error.cause);
    case "git-failed":
      return `git ${error.query} exited with ${error.exitCode}: ${error.stderr.trim()}`;
    default:
      return unreachable(error, "describeGitError");
  }
};
