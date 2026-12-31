// What the application offers to keep the history cases honest: check every piece of their
// evidence against the repository's git history.

import { unreachable } from "../../../kernel/defect.ts";
import type { Result } from "../../../kernel/result.ts";
import { type HistoryError, describeHistoryError } from "../../../domain/decision-models/history.ts";
import { type GitHistoryError, describeGitHistoryError } from "../../../domain/failure/git-history.ts";
import { type StudyFileError, describeStudyFileError } from "../../../domain/failure/study-files.ts";
import { type ParseError, describeParseError } from "../../../domain/json/parse-error.ts";

export interface VerifyHistoryRequest {
  /** The folder that holds history-cases.json and history-sources.json. */
  readonly dataFolder: string;
  /** A folder inside a checkout that holds the commits the sources name. */
  readonly repository: string;
}

export interface VerifiedHistory {
  readonly cases: number;
  readonly excerpts: number;
  readonly commits: number;
}

export type VerifyHistoryError =
  | { readonly kind: "study-file-failed"; readonly cause: StudyFileError }
  | { readonly kind: "study-file-not-json"; readonly cause: ParseError }
  /** git could not be asked, or could not answer, for example because the checkout does not hold a commit. */
  | { readonly kind: "git-history-failed"; readonly cause: GitHistoryError }
  /** The data files, or a piece of evidence, do not hold to the rules of the check. */
  | { readonly kind: "evidence-not-upheld"; readonly cause: HistoryError };

const FAILED = "Historical evidence check failed";

export const describeVerifyHistoryError = (error: VerifyHistoryError): string => {
  switch (error.kind) {
    case "study-file-failed":
      return `${FAILED}: ${describeStudyFileError(error.cause)}`;
    case "study-file-not-json":
      return `${FAILED}: ${describeParseError(error.cause)}`;
    case "git-history-failed":
      // What git itself wrote is passed on as it is, which is how the Python check reported it.
      return error.cause.kind === "git-failed" ? `Git could not resolve the source in the selected checkout.\n${error.cause.stderr.trim()}` : `${FAILED}: ${describeGitHistoryError(error.cause)}`;
    case "evidence-not-upheld":
      return `${FAILED}: ${describeHistoryError(error.cause)}`;
    default:
      return unreachable(error, "describeVerifyHistoryError");
  }
};

export interface VerifyHistory {
  execute(request: VerifyHistoryRequest): Promise<Result<VerifiedHistory, VerifyHistoryError>>;
}
