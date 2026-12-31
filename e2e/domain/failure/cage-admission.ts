// Why faff's admission check gave no verdict, and the words for it. A check that refuses the machine
// has given a verdict and is no failure: these are the cases where nothing was learned.

import { unreachable } from "../../kernel/defect.ts";
import { type ParseError, describeParseError } from "../json/parse-error.ts";
import { type ProcessError, describeProcessError } from "./process.ts";

export type CageAdmissionError =
  | { readonly kind: "check-not-run"; readonly cause: ProcessError }
  /** An exit code that means neither "admitted" nor "refused", such as a usage error. */
  | { readonly kind: "unexpected-exit"; readonly code: number; readonly stderr: string }
  | { readonly kind: "verdict-unreadable"; readonly cause: ParseError }
  /** The printed verdict and the exit code disagree, so neither is believed. */
  | { readonly kind: "verdict-contradicts-exit"; readonly verdict: string; readonly code: number };

const STDERR_KEPT = 200;

export const describeCageAdmissionError = (error: CageAdmissionError): string => {
  switch (error.kind) {
    case "check-not-run":
      return describeProcessError(error.cause);
    case "unexpected-exit":
      return `it exited with ${error.code}${error.stderr.trim() === "" ? "" : ` (${error.stderr.trim().slice(0, STDERR_KEPT)})`}`;
    case "verdict-unreadable":
      return describeParseError(error.cause);
    case "verdict-contradicts-exit":
      return `it printed the verdict "${error.verdict}" and exited with ${error.code}`;
    default:
      return unreachable(error, "describeCageAdmissionError");
  }
};
