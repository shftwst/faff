// Why the review-comment lab could not set a trial up, serve a call or score what was left. None of
// these is a failure of the prose under test: a trial that meets one is recorded as an error.

import { unreachable } from "../../kernel/defect.ts";
import { type ProcessError, describeProcessError } from "../failure/process.ts";
import { type FilesError, describeFilesError } from "../failure/suite-files.ts";

export type LabFault =
  | { readonly kind: "files"; readonly cause: FilesError }
  | { readonly kind: "record-malformed"; readonly file: string; readonly wanted: string }
  | { readonly kind: "program-not-run"; readonly label: string; readonly cause: ProcessError }
  | { readonly kind: "program-failed"; readonly label: string; readonly code: number; readonly stderr: string }
  /** The CLI ran, and what it wrote or printed is not what a recorded pass looks like. */
  | { readonly kind: "receipt-wrong"; readonly what: string };

export const describeLabFault = (fault: LabFault): string => {
  switch (fault.kind) {
    case "files":
      return describeFilesError(fault.cause);
    case "record-malformed":
      return `${fault.file} is not ${fault.wanted}`;
    case "program-not-run":
      return `CLI ${fault.label}: ${describeProcessError(fault.cause)}`;
    case "program-failed":
      return `CLI ${fault.label} exited with ${fault.code}: ${fault.stderr.slice(0, 115)}`;
    case "receipt-wrong":
      return fault.what;
    default:
      return unreachable(fault, "describeLabFault");
  }
};
