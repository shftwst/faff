// What the application offers after a study: grade two arms' run files against the key and compare them.

import { unreachable } from "../../../kernel/defect.ts";
import type { Result } from "../../../kernel/result.ts";
import { type AnswerKeyError, describeAnswerKeyError } from "../../../domain/decision-models/answer-key.ts";
import { type Comparison, type ComparisonError, type SplitChoice, describeComparisonError } from "../../../domain/decision-models/comparison.ts";
import { type RunRecordError, describeRunRecordError } from "../../../domain/decision-models/run-record.ts";
import { type ParseError, describeParseError } from "../../../domain/json/parse-error.ts";
import { describeStudyFileError, type StudyFileError } from "../../../domain/failure/study-files.ts";

export interface CompareArmsRequest {
  readonly keyPath: string;
  readonly aPath: string;
  readonly bPath: string;
  /** The confidence, from 0 to 1, at which the first model of a simulated pair keeps a case. */
  readonly threshold: number;
  readonly split: SplitChoice;
}

export type CompareArmsError =
  | { readonly kind: "study-file-failed"; readonly cause: StudyFileError }
  | { readonly kind: "study-file-not-json"; readonly cause: ParseError }
  | AnswerKeyError
  | RunRecordError
  | ComparisonError;

export const describeCompareArmsError = (error: CompareArmsError): string => {
  switch (error.kind) {
    case "study-file-failed":
      return describeStudyFileError(error.cause);
    case "study-file-not-json":
      return describeParseError(error.cause);
    case "answer-key-malformed":
      return describeAnswerKeyError(error);
    case "run-record-malformed":
    case "saved-decision-invalid":
      return describeRunRecordError(error);
    case "threshold-out-of-range":
    case "packets-differ":
    case "answer-key-changed":
    case "run-incomplete":
    case "split-empty":
      return describeComparisonError(error);
    default:
      return unreachable(error, "describeCompareArmsError");
  }
};

export interface CompareArms {
  execute(request: CompareArmsRequest): Promise<Result<Comparison, CompareArmsError>>;
}
