// How the suite pins what it tests: it asks a checkout which commit a revision names, and copies a
// commit into a folder of its own. The checkout is only read.

import type { Maybe } from "../../../kernel/maybe.ts";
import type { Result } from "../../../kernel/result.ts";
import type { RunFile } from "./run-store.ts";
import type { SnapshotError } from "../../../domain/failure/revision-snapshots.ts";

export { type SnapshotError, describeSnapshotError } from "../../../domain/failure/revision-snapshots.ts";

export interface RevisionSnapshots {
  /** The commit a revision names in the checkout, or Nothing when the checkout has no such revision. */
  resolveCommit(checkout: string, revision: string): Promise<Result<Maybe<string>, SnapshotError>>;
  /** How many paths in the checkout are changed or untracked. */
  uncommittedPaths(checkout: string): Promise<Result<number, SnapshotError>>;
  /** The folder of the main checkout, which every worktree of the repository shares. */
  mainCheckout(checkout: string): Promise<Result<string, SnapshotError>>;
  /** Copies the files of one commit into a new folder, which must not exist yet. */
  snapshot(checkout: string, commit: string, into: RunFile): Promise<Result<RunFile, SnapshotError>>;
}
