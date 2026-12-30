// How the application reads a finished run's folder. It never writes to one.

import { unreachable } from "../../../kernel/defect.ts";
import type { Result } from "../../../kernel/result.ts";

/** A file or folder inside a run folder. `path` is relative to the run folder, with "/" between its parts, and "" is the run folder itself. */
export interface RunFile {
  readonly runFolder: string;
  readonly path: string;
}

export interface FolderEntry {
  readonly name: string;
  readonly isFolder: boolean;
}

export type StoreError =
  | { readonly kind: "not-found"; readonly path: string }
  | { readonly kind: "unreadable"; readonly path: string; readonly detail: string };

export const describeStoreError = (error: StoreError): string => {
  switch (error.kind) {
    case "not-found":
      return `${error.path} does not exist`;
    case "unreadable":
      return `${error.path} could not be read (${error.detail})`;
    default:
      return unreachable(error, "describeStoreError");
  }
};

export interface RunStore {
  readText(file: RunFile): Promise<Result<string, StoreError>>;
  readBytes(file: RunFile): Promise<Result<Uint8Array, StoreError>>;
  /** The entries directly inside a folder, sorted by name. */
  list(folder: RunFile): Promise<Result<readonly FolderEntry[], StoreError>>;
}
