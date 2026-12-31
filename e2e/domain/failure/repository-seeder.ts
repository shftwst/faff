// The failures the repository seeder port returns, and their words. They are kept in the domain so that a use case's own
// error, which an inbound port declares, can carry one as its cause.

import { unreachable } from "../../kernel/defect.ts";
import { type ProcessError, describeProcessError } from "./process.ts";

export type SeedError =
  | { readonly kind: "write-failed"; readonly path: string; readonly detail: string }
  | { readonly kind: "git-failed"; readonly step: string; readonly exitCode: number; readonly stderr: string }
  | { readonly kind: "git-not-run"; readonly cause: ProcessError };

export const describeSeedError = (error: SeedError): string => {
  switch (error.kind) {
    case "write-failed":
      return `${error.path} could not be written (${error.detail})`;
    case "git-failed":
      return `git ${error.step} exited with ${error.exitCode}: ${error.stderr.trim()}`;
    case "git-not-run":
      return describeProcessError(error.cause);
    default:
      return unreachable(error, "describeSeedError");
  }
};
