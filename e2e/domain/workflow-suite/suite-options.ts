// What the operator asked a run to do, and the checks on those choices that need no catalogue.

import { unreachable } from "../../kernel/defect.ts";
import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import type { Profile } from "./profile.ts";

export const CANDIDATE = "candidate";
export const BASELINE = "baseline";
export const DEFAULT_REVISION = "HEAD";
export const DEFAULT_MODEL = "claude-opus-5-5";
/** Covers the two-hour model limit of an installed run plus its setup. */
export const DEFAULT_TIMEOUT_SECONDS = 7500;

export interface SuiteOptions {
  readonly profile: Profile;
  /** Scenarios named one by one. When there are any, they replace the profile. */
  readonly scenarioNames: readonly string[];
  /** The revision under test. */
  readonly candidate: string;
  /** A second revision to run the same tests against, for comparison. */
  readonly baseline: Maybe<string>;
  readonly models: readonly string[];
  /** How many times each installed scenario runs for each model. */
  readonly repeat: number;
  readonly timeoutSeconds: number;
}

export type OptionsError =
  | { readonly kind: "invalid-revision"; readonly arm: string; readonly revision: string }
  | { readonly kind: "invalid-model"; readonly model: string }
  | { readonly kind: "repeated-model"; readonly model: string }
  | { readonly kind: "not-positive"; readonly option: "repeat" | "timeout"; readonly value: number };

export const describeOptionsError = (error: OptionsError): string => {
  switch (error.kind) {
    case "invalid-revision":
      return `"${error.revision}" is not a git revision (${error.arm})`;
    case "invalid-model":
      return `"${error.model}" is not a model id`;
    case "repeated-model":
      return `model ${error.model} is named more than once`;
    case "not-positive":
      return `--${error.option} must be 1 or more, not ${error.value}`;
    default:
      return unreachable(error, "describeOptionsError");
  }
};

/** The revision each arm of the run was asked to test, candidate first. */
export const requestedRevisions = (options: SuiteOptions): readonly { readonly arm: string; readonly revision: string }[] => [
  { arm: CANDIDATE, revision: options.candidate },
  ...options.baseline.match({ some: (revision) => [{ arm: BASELINE, revision }], nothing: () => [] }),
];

// A revision that starts with a dash would be read by git as an option.
const isRevision = (text: string): boolean => text !== "" && !text.startsWith("-");

const isModel = (text: string): boolean => text.trim() !== "" && !text.startsWith("-");

export const checkOptions = (options: SuiteOptions): Result<SuiteOptions, OptionsError> => {
  const badRevision = Maybe.fromNullable(requestedRevisions(options).find((requested) => !isRevision(requested.revision)));
  if (badRevision.isSome()) return Result.err({ kind: "invalid-revision", ...badRevision.value });
  const badModel = Maybe.fromNullable(options.models.find((model) => !isModel(model)));
  if (badModel.isSome()) return Result.err({ kind: "invalid-model", model: badModel.value });
  const repeatedModel = Maybe.fromNullable(options.models.find((model, index) => options.models.indexOf(model) !== index));
  if (repeatedModel.isSome()) return Result.err({ kind: "repeated-model", model: repeatedModel.value });
  if (!Number.isInteger(options.repeat) || options.repeat < 1) return Result.err({ kind: "not-positive", option: "repeat", value: options.repeat });
  if (!Number.isInteger(options.timeoutSeconds) || options.timeoutSeconds < 1) return Result.err({ kind: "not-positive", option: "timeout", value: options.timeoutSeconds });
  return Result.ok(options);
};

const RELEASE_NUMBER = /^v?\d+\.\d+\.\d+(?:-[\w.-]+)?$/;

/** The names to try for a revision, in order: as written, then, for a release number, faff's release tag. */
export const revisionNames = (revision: string): readonly string[] =>
  RELEASE_NUMBER.test(revision) ? [revision, `faff--v${revision.replace(/^v/, "")}`] : [revision];

const twoDigits = (value: number): string => String(value).padStart(2, "0");

/** The name of a run folder made at this time: a UTC timestamp to the millisecond, which sorts by time. */
export const runStamp = (epochMs: number): string => {
  const at = new Date(epochMs);
  const date = `${at.getUTCFullYear()}${twoDigits(at.getUTCMonth() + 1)}${twoDigits(at.getUTCDate())}`;
  const time = `${twoDigits(at.getUTCHours())}${twoDigits(at.getUTCMinutes())}${twoDigits(at.getUTCSeconds())}`;
  return `${date}T${time}${String(at.getUTCMilliseconds()).padStart(3, "0")}Z`;
};
