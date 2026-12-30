// What a command may read from where it was run: the branch checked out there, a file the caller
// named, and what the caller piped in.

import { unreachable } from "../../../kernel/defect.ts";
import type { Maybe } from "../../../kernel/maybe.ts";
import type { Result } from "../../../kernel/result.ts";
import { type GitError, describeGitError } from "./git-repository.ts";

export type WorkspaceError = { readonly kind: "git"; readonly cause: GitError } | { readonly kind: "unreadable"; readonly what: string; readonly detail: string };

export const describeWorkspaceError = (error: WorkspaceError): string => {
  switch (error.kind) {
    case "git":
      return describeGitError(error.cause);
    case "unreadable":
      return `${error.what} could not be read (${error.detail})`;
    default:
      return unreachable(error, "describeWorkspaceError");
  }
};

export interface CallerWorkspace {
  /** Nothing when the working folder is on no branch. */
  currentBranch(): Promise<Result<Maybe<string>, WorkspaceError>>;
  /** A path is read as the caller wrote it, relative to the working folder. */
  readText(path: string): Promise<Result<string, WorkspaceError>>;
  readStandardInput(): Promise<Result<string, WorkspaceError>>;
}
