// Test support: reads a parser's result as a plain value, so a test can compare it in one assertion.

import type { Result } from "../../../kernel/result.ts";
import { type ParseError, describeParseError } from "../../json/parse-error.ts";

/** The error, or the word "parsed". A not-json error is given without the JSON engine's own wording, which varies. */
export const errorOf = <T>(result: Result<T, ParseError>): unknown => {
  if (result.isOk()) return "parsed";
  return result.error.kind === "not-json" ? { kind: result.error.kind, source: result.error.source } : result.error;
};

/** The parsed value, or the error in words so a failed assertion shows why. */
export const valueOf = <T>(result: Result<T, ParseError>): T | string => (result.isOk() ? result.value : describeParseError(result.error));

export const json = (value: unknown): string => JSON.stringify(value);
