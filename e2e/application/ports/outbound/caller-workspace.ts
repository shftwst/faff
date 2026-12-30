// What a command may read from where it was run: the branch checked out there, a file the caller
// named, and what the caller piped in.

import type { Maybe } from "../../../kernel/maybe.ts";
import type { Result } from "../../../kernel/result.ts";
import type { WorkspaceError } from "../../../domain/failure/caller-workspace.ts";

export { type WorkspaceError, describeWorkspaceError } from "../../../domain/failure/caller-workspace.ts";

export interface CallerWorkspace {
  /** Nothing when the working folder is on no branch. */
  currentBranch(): Promise<Result<Maybe<string>, WorkspaceError>>;
  /** A path is read as the caller wrote it, relative to the working folder. */
  readText(path: string): Promise<Result<string, WorkspaceError>>;
  readStandardInput(): Promise<Result<string, WorkspaceError>>;
}
