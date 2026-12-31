// What the application offers before a study: freeze case files into blinded packets and a key.

import { unreachable } from "../../../kernel/defect.ts";
import type { Result } from "../../../kernel/result.ts";
import { type CaseError, describeCaseError } from "../../../domain/decision-models/case.ts";
import { type PrepareError, describePrepareError } from "../../../domain/decision-models/prepare.ts";
import { type ParseError, describeParseError } from "../../../domain/json/parse-error.ts";
import { describeStudyFileError, type StudyFileError } from "../../../domain/failure/study-files.ts";

export interface PreparePacketsRequest {
  /** The case files, in the order their cases are keyed. */
  readonly corpusPaths: readonly string[];
  /** A folder that does not exist yet. It receives packets.json and key.json. */
  readonly outFolder: string;
  /** Decides the order of the packets and which groups calibrate. */
  readonly seed: string;
}

export interface PreparedPackets {
  readonly cases: number;
}

export type PreparePacketsError = { readonly kind: "study-file-failed"; readonly cause: StudyFileError } | { readonly kind: "corpus-not-json"; readonly cause: ParseError } | CaseError | PrepareError;

export const describePreparePacketsError = (error: PreparePacketsError): string => {
  switch (error.kind) {
    case "study-file-failed":
      return describeStudyFileError(error.cause);
    case "corpus-not-json":
      return describeParseError(error.cause);
    case "not-a-case-list":
    case "case-invalid":
      return describeCaseError(error);
    case "duplicate-packet":
    case "duplicate-case-id":
    case "too-few-groups":
      return describePrepareError(error);
    default:
      return unreachable(error, "describePreparePacketsError");
  }
};

export interface PreparePackets {
  execute(request: PreparePacketsRequest): Promise<Result<PreparedPackets, PreparePacketsError>>;
}
