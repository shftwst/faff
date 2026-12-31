// The failures the revision snapshots port returns, and their words. They are kept in the domain so that a use case's own
// error, which an inbound port declares, can carry one as its cause.

import { unreachable } from "../../kernel/defect.ts";
import { type ProcessError, describeProcessError } from "./process.ts";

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
