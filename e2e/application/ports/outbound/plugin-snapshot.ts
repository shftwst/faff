// The copy of faff an installed run tests: one commit of a repository, checked out into a folder of
// its own, so the run cannot be changed by, or change, the checkout it came from.

import type { Result } from "../../../kernel/result.ts";
import type { PluginSnapshotError } from "../../../domain/failure/plugin-snapshot.ts";

export { type GitStepFault, type PluginSnapshotError, describePluginSnapshotError } from "../../../domain/failure/plugin-snapshot.ts";

export interface PluginSnapshot {
  /** The scratch folder the snapshot was made in, which `discard` removes. */
  readonly scratch: string;
  /** The checkout itself. */
  readonly folder: string;
  /** The commit checked out. */
  readonly revision: string;
}

export interface PluginSnapshots {
  take(source: string, ref: string): Promise<Result<PluginSnapshot, PluginSnapshotError>>;
  discard(snapshot: PluginSnapshot): Promise<Result<PluginSnapshot, PluginSnapshotError>>;
  /** One digest of every file under a folder, by path and content, so two folders with the same files give the same digest. */
  contentDigest(folder: string): Promise<Result<string, PluginSnapshotError>>;
}
