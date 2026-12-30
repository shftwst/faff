// How the suite pins what it tests: it asks a checkout which commit a revision names, and copies a
// commit into a folder of its own. The checkout is only read.

import { unreachable } from "../../../kernel/defect.ts";
import type { Maybe } from "../../../kernel/maybe.ts";
import type { Result } from "../../../kernel/result.ts";
import { type ProcessError, describeProcessError } from "./process.ts";
import type { RunFile } from "./run-store.ts";

/** `step` names what git was asked to do. A git that ran out of time is git-not-run, with the time limit in its cause. */
export type SnapshotError =
  | { readonly kind: "git-not-run"; readonly step: string; readonly cause: ProcessError }
  | { readonly kind: "git-failed"; readonly step: string; readonly exitCode: number; readonly stderr: string }
  | { readonly kind: "folder-not-made"; readonly path: string; readonly detail: string };

export const describeSnapshotError = (error: SnapshotError): string => {
  switch (error.kind) {
    case "git-not-run":
      return `${error.step}: ${describeProcessError(error.cause)}`;
    case "git-failed":
      return `${error.step}: git exited with ${error.exitCode}: ${error.stderr.trim()}`;
    case "folder-not-made":
      return `${error.path} could not be made (${error.detail})`;
    default:
      return unreachable(error, "describeSnapshotError");
  }
};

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
