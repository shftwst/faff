// How the suite writes into its run folder: the report, each case's log and result, and the test
// files every arm shares.

import { unreachable } from "../../../kernel/defect.ts";
import type { Result } from "../../../kernel/result.ts";
import type { Document } from "../../../domain/wire/document.ts";
import type { RunFile } from "./run-store.ts";

export type WorkspaceError =
  | { readonly kind: "already-exists"; readonly path: string }
  | { readonly kind: "unwritable"; readonly path: string; readonly detail: string };

export const describeWorkspaceError = (error: WorkspaceError): string => {
  switch (error.kind) {
    case "already-exists":
      return `${error.path} already exists`;
    case "unwritable":
      return `${error.path} could not be written (${error.detail})`;
    default:
      return unreachable(error, "describeWorkspaceError");
  }
};

export interface SuiteWorkspace {
  /** Makes a fresh run folder, private to this user, and gives back its path with links followed. A folder that is already there is refused. */
  create(runFolder: string): Promise<Result<string, WorkspaceError>>;
  /** Writes a file, making the folders above it. A reader never sees it half written. */
  writeText(file: RunFile, text: string): Promise<Result<RunFile, WorkspaceError>>;
  /** `writeText` for a document, written as indented JSON. */
  writeJson(file: RunFile, document: Document): Promise<Result<RunFile, WorkspaceError>>;
  /** Copies a folder and everything in it, with links followed. */
  copyFolder(from: RunFile, to: RunFile): Promise<Result<RunFile, WorkspaceError>>;
  /** A new empty folder outside the run folder for one command's temporary files. */
  makeScratchFolder(): Promise<Result<string, WorkspaceError>>;
  removeScratchFolder(folder: string): Promise<Result<string, WorkspaceError>>;
}
