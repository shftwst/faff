// The failures the plugin snapshot port returns, and their words. They are kept in the domain so that a use case's own
// error, which an inbound port declares, can carry one as its cause.

import { unreachable } from "../../kernel/defect.ts";
import { type ProcessError, describeProcessError } from "./process.ts";

/** A git command that did not do what `doing` says: it could not be run, or it ran and exited with a failure. */
export type GitStepFault =
  | { readonly kind: "git-not-run"; readonly doing: string; readonly cause: ProcessError }
  | { readonly kind: "git-failed"; readonly doing: string; readonly exitCode: number; readonly stderr: string };

const describeGitStepFault = (fault: GitStepFault): string =>
  fault.kind === "git-not-run" ? `could not ${fault.doing}: ${describeProcessError(fault.cause)}` : `could not ${fault.doing}: git exited with ${fault.exitCode}: ${fault.stderr.trim()}`;

export type PluginSnapshotError =
  | { readonly kind: "revision-not-found"; readonly source: string; readonly ref: string; readonly cause: GitStepFault }
  /** `detail` is what the system said. */
  | { readonly kind: "scratch-folder-not-made"; readonly detail: string }
  | { readonly kind: "snapshot-not-taken"; readonly cause: GitStepFault }
  | { readonly kind: "snapshot-not-removed"; readonly folder: string; readonly detail: string }
  | { readonly kind: "folder-not-digested"; readonly folder: string; readonly detail: string };

export const describePluginSnapshotError = (error: PluginSnapshotError): string => {
  switch (error.kind) {
    case "revision-not-found":
      return `${error.ref} names no commit in ${error.source} (${describeGitStepFault(error.cause)})`;
    case "scratch-folder-not-made":
      return `the snapshot could not be taken at make a scratch folder (${error.detail})`;
    case "snapshot-not-taken":
      return `the snapshot could not be taken at clone and check out (${describeGitStepFault(error.cause)})`;
    case "snapshot-not-removed":
      return `the snapshot at ${error.folder} could not be removed (${error.detail})`;
    case "folder-not-digested":
      return `${error.folder} could not be read to compare its content (${error.detail})`;
    default:
      return unreachable(error, "describePluginSnapshotError");
  }
};
