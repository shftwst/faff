// How the application reads a finished run's folder. It never writes to one.

import type { Result } from "../../../kernel/result.ts";
import type { StoreError } from "../../../domain/failure/run-store.ts";

export { type StoreError, describeStoreError } from "../../../domain/failure/run-store.ts";

/** A file or folder inside a run folder. `path` is relative to the run folder, with "/" between its parts, and "" is the run folder itself. */
export interface RunFile {
  readonly runFolder: string;
  readonly path: string;
}

export interface FolderEntry {
  readonly name: string;
  readonly isFolder: boolean;
}

export interface RunStore {
  readText(file: RunFile): Promise<Result<string, StoreError>>;
  readBytes(file: RunFile): Promise<Result<Uint8Array, StoreError>>;
  /** The entries directly inside a folder, sorted by name. */
  list(folder: RunFile): Promise<Result<readonly FolderEntry[], StoreError>>;
}
