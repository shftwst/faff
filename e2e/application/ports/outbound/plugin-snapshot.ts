// The copy of faff an installed run tests: one commit of a repository, checked out into a folder of
// its own, so the run cannot be changed by, or change, the checkout it came from.

import { unreachable } from "../../../kernel/defect.ts";
import type { Result } from "../../../kernel/result.ts";

export interface PluginSnapshot {
  /** The scratch folder the snapshot was made in, which `discard` removes. */
  readonly scratch: string;
  /** The checkout itself. */
  readonly folder: string;
  /** The commit checked out. */
  readonly revision: string;
}

export type PluginSnapshotError =
  | { readonly kind: "revision-not-found"; readonly source: string; readonly ref: string; readonly detail: string }
  | { readonly kind: "snapshot-not-taken"; readonly step: string; readonly detail: string }
  | { readonly kind: "snapshot-not-removed"; readonly folder: string; readonly detail: string }
  | { readonly kind: "folder-not-digested"; readonly folder: string; readonly detail: string };

export const describePluginSnapshotError = (error: PluginSnapshotError): string => {
  switch (error.kind) {
    case "revision-not-found":
      return `${error.ref} names no commit in ${error.source} (${error.detail})`;
    case "snapshot-not-taken":
      return `the snapshot could not be taken at ${error.step} (${error.detail})`;
    case "snapshot-not-removed":
      return `the snapshot at ${error.folder} could not be removed (${error.detail})`;
    case "folder-not-digested":
      return `${error.folder} could not be read to compare its content (${error.detail})`;
    default:
      return unreachable(error, "describePluginSnapshotError");
  }
};

export interface PluginSnapshots {
  take(source: string, ref: string): Promise<Result<PluginSnapshot, PluginSnapshotError>>;
  discard(snapshot: PluginSnapshot): Promise<Result<PluginSnapshot, PluginSnapshotError>>;
  /** One digest of every file under a folder, by path and content, so two folders with the same files give the same digest. */
  contentDigest(folder: string): Promise<Result<string, PluginSnapshotError>>;
}
