// What the application offers to keep the history cases honest: check every piece of their
// evidence against the repository's git history.

import type { Result } from "../../../kernel/result.ts";
import { type HistoryError, describeHistoryError } from "../../../domain/decision-models/history.ts";
import { type ParseError, describeParseError } from "../../../domain/evidence/parse-error.ts";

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
  | { readonly kind: "study-file-failed"; readonly detail: string }
  | { readonly kind: "study-file-not-json"; readonly error: ParseError }
  /** git ran and could not answer, for example because the checkout does not hold a commit. `said` is what git wrote. */
  | { readonly kind: "git-could-not-resolve"; readonly said: string }
  | { readonly kind: "git-history-unreadable"; readonly detail: string }
  | HistoryError;

export const describeVerifyHistoryError = (error: VerifyHistoryError): string => {
  switch (error.kind) {
    case "study-file-failed":
      return `Historical evidence check failed: ${error.detail}`;
    case "study-file-not-json":
      return `Historical evidence check failed: ${describeParseError(error.error)}`;
    case "git-could-not-resolve":
      return `Git could not resolve the source in the selected checkout.\n${error.said.trim()}`;
    case "git-history-unreadable":
      return `Historical evidence check failed: ${error.detail}`;
    default:
      return `Historical evidence check failed: ${describeHistoryError(error)}`;
  }
};

export interface VerifyHistory {
  execute(request: VerifyHistoryRequest): Promise<Result<VerifiedHistory, VerifyHistoryError>>;
}
