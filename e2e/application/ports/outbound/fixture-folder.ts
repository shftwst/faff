// How the fixture writes the parts of a run folder that are neither a state nor the repository.

import { unreachable } from "../../../kernel/defect.ts";
import type { Result } from "../../../kernel/result.ts";
import type { Document } from "../../../domain/json/document.ts";
import type { RunFile } from "./run-store.ts";

export type FolderError = { readonly kind: "already-exists"; readonly path: string } | { readonly kind: "unwritable"; readonly path: string; readonly detail: string };

export const describeFolderError = (error: FolderError): string => {
  switch (error.kind) {
    case "already-exists":
      return `${error.path} already exists`;
    case "unwritable":
      return `${error.path} could not be written (${error.detail})`;
    default:
      return unreachable(error, "describeFolderError");
  }
};

export interface FixtureFolder {
  /** The path of a file on this machine, for a program that is started outside this one. */
  locate(file: RunFile): string;
  /** Makes a folder, and the folders above it. Fails when it is already there: a fixture is built into a fresh run folder. */
  makeFolder(folder: RunFile): Promise<Result<RunFile, FolderError>>;
  writeJson(file: RunFile, document: Document): Promise<Result<RunFile, FolderError>>;
  /** Writes a program that runs `command` with whatever arguments it is given. */
  writeLauncher(file: RunFile, command: readonly string[]): Promise<Result<RunFile, FolderError>>;
}
