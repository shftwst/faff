// The files the daily suite and the paired trials keep and read: run folders, the record store,
// state marks and scratch folders. Paths are whole paths with "/" between their parts.

import type { Result } from "../../../kernel/result.ts";
import type { FilesError } from "../../../domain/failure/suite-files.ts";

export { type FilesError, describeFilesError } from "../../../domain/failure/suite-files.ts";

export interface FolderItem {
  readonly name: string;
  readonly isFolder: boolean;
}

export interface SuiteFiles {
  readText(path: string): Promise<Result<string, FilesError>>;
  /** Writes the file whole, making the folders above it. A reader never sees half a file. */
  writeText(path: string, text: string): Promise<Result<string, FilesError>>;
  /** Adds to the end of the file, making it and the folders above it when they are not there. */
  appendText(path: string, text: string): Promise<Result<string, FilesError>>;
  /** What is directly inside a folder, sorted by name. */
  list(folder: string): Promise<Result<readonly FolderItem[], FilesError>>;
  /** Every file below a folder, as paths from the folder, sorted. A folder that is not there holds none. */
  filesBelow(folder: string): Promise<Result<readonly string[], FilesError>>;
  makeFolder(path: string): Promise<Result<string, FilesError>>;
  /** A new empty folder for one piece of work, as its real path. */
  makeScratchFolder(prefix: string): Promise<Result<string, FilesError>>;
  /** Removes a file or a folder with everything in it. Removing what is not there succeeds. */
  remove(path: string): Promise<Result<string, FilesError>>;
  rename(from: string, to: string): Promise<Result<string, FilesError>>;
  /** Makes `link` a symbolic link to `target`, in place of whatever was there. */
  pointLink(link: string, target: string): Promise<Result<string, FilesError>>;
}
