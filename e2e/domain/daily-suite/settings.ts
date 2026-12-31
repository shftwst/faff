// The daily suite's settings. The host launcher reads them from its settings files and hands them
// on as environment variables; a variable that is not set takes the default written here. The two
// baseline settings have no default: they are committed in e2e/host/suite.conf and change together.

import { unreachable } from "../../kernel/defect.ts";
import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";

export const SCHEDULES = ["daily", "weekly", "off"] as const;
export type Schedule = (typeof SCHEDULES)[number];

/** A local model as the paired trials name it, and the id the gateway serves it under. */
export interface LocalModel {
  readonly name: string;
  readonly served: string;
}

export interface Settings {
  /** Steps that report "warn" on failure and do not fail the run. */
  readonly advisorySteps: readonly string[];
  /** The ledger step fails when total SKILL.md bytes grow by more than this percentage. */
  readonly ledgerGrowthLimit: number;
  /** The commit whose prose is the control of paired trials on main. A run against main needs it. */
  readonly baselineRef: Maybe<string>;
  /** The baseline file, under the host folder's baselines/, each run is compared with. */
  readonly baselineFile: Maybe<string>;
  readonly pairedModels: readonly string[];
  readonly pairedRepeats: number;
  readonly pairedFanout: number;
  readonly pairedOnlyOnChange: boolean;
  readonly pairedLocalRepeats: number;
  readonly pairedLocalModels: readonly LocalModel[];
  readonly labelModel: Maybe<string>;
  readonly labelThreshold: number;
  /** The most seconds one run spends asking the label model. */
  readonly labelBudgetSeconds: number;
  readonly installedModel: string;
  readonly installedReviewModel: Maybe<string>;
  readonly installedJudgeModel: Maybe<string>;
  readonly installedSequential: Schedule;
  readonly installedParallel: Schedule;
  /** The day weekly steps run on: 1 is Monday and 7 is Sunday, in UTC. */
  readonly weeklyDay: number;
  readonly weeklyTokenCap: number;
  readonly onlyOnChange: boolean;
  readonly keepRuns: number;
  /** Whether the launcher was given a local model gateway. */
  readonly gatewaySet: boolean;
}

/** Every variable the settings are read from. The launcher passes exactly these into the suite's container. */
export const SETTING_NAMES = [
  "ADVISORY_STEPS", "LEDGER_GROWTH_LIMIT", "BASELINE_REF", "BASELINE_FILE", "PAIRED_MODELS", "PAIRED_REPEATS", "PAIRED_FANOUT", "PAIRED_ONLY_ON_CHANGE",
  "PAIRED_LOCAL_REPEATS", "PAIRED_LOCAL_MODELS", "LABEL_MODEL", "LABEL_THRESHOLD", "LABEL_BUDGET_SECONDS", "WAVE_MODEL", "WAVE_REVIEW_MODEL", "WAVE_JUDGE_MODEL",
  "WAVE_SEQUENTIAL", "WAVE_PARALLEL", "WEEKLY_DAY", "WEEKLY_TOKEN_CAP", "ONLY_ON_CHANGE", "KEEP_RUNS", "LOCAL_BASE_URL",
] as const;

export type SettingsError =
  | { readonly kind: "not-a-number"; readonly name: string; readonly value: string; readonly wanted: string }
  | { readonly kind: "not-a-choice"; readonly name: string; readonly value: string; readonly choices: readonly string[] }
  | { readonly kind: "local-models-malformed"; readonly value: string };

export const describeSettingsError = (error: SettingsError): string => {
  switch (error.kind) {
    case "not-a-number":
      return `${error.name} takes ${error.wanted}, not "${error.value}"`;
    case "not-a-choice":
      return `${error.name} takes one of ${error.choices.join(", ")}, not "${error.value}"`;
    case "local-models-malformed":
      return `PAIRED_LOCAL_MODELS takes name=served-id pairs, comma separated, not "${error.value}"`;
    default:
      return unreachable(error, "describeSettingsError");
  }
};

type Environment = ReadonlyMap<string, string>;

/** A variable that is set to something. An empty value is the same as no value. */
const set = (environment: Environment, name: string): Maybe<string> => Maybe.fromNullable(environment.get(name)).filter((value) => value.trim() !== "");

const commaList = (value: string): readonly string[] => value.split(",").map((item) => item.trim()).filter((item) => item !== "");

const wholeNumber = (environment: Environment, name: string, fallback: number, least: number): Result<number, SettingsError> =>
  set(environment, name).match({
    nothing: () => Result.ok(fallback),
    some: (value) => (/^\d+$/.test(value.trim()) && Number(value) >= least ? Result.ok(Number(value)) : Result.err({ kind: "not-a-number", name, value, wanted: `a whole number of ${least} or more` })),
  });

const decimal = (environment: Environment, name: string, fallback: number): Result<number, SettingsError> =>
  set(environment, name).match({
    nothing: () => Result.ok(fallback),
    some: (value) => (/^\d+(\.\d+)?$/.test(value.trim()) ? Result.ok(Number(value)) : Result.err({ kind: "not-a-number", name, value, wanted: "a number of zero or more" })),
  });

const choice = <T extends string>(environment: Environment, name: string, choices: readonly T[], fallback: T): Result<T, SettingsError> =>
  set(environment, name).match({
    nothing: () => Result.ok(fallback),
    some: (value) => Maybe.fromNullable(choices.find((candidate) => candidate === value.trim())).toResult((): SettingsError => ({ kind: "not-a-choice", name, value, choices })),
  });

const yesOrNo = (environment: Environment, name: string, fallback: "yes" | "no"): Result<boolean, SettingsError> => choice(environment, name, ["yes", "no"] as const, fallback).map((answer) => answer === "yes");

export const parseLocalModels = (value: string): Result<readonly LocalModel[], SettingsError> => {
  const pairs = commaList(value).map((item) => {
    const cut = item.indexOf("=");
    return { name: cut < 0 ? "" : item.slice(0, cut).trim(), served: cut < 0 ? "" : item.slice(cut + 1).trim() };
  });
  return pairs.every((pair) => pair.name !== "" && pair.served !== "") ? Result.ok(pairs) : Result.err({ kind: "local-models-malformed", value });
};

export const parseSettings = (environment: Environment): Result<Settings, SettingsError> =>
  Result.struct({
    ledgerGrowthLimit: decimal(environment, "LEDGER_GROWTH_LIMIT", 2),
    pairedRepeats: wholeNumber(environment, "PAIRED_REPEATS", 3, 1),
    pairedFanout: wholeNumber(environment, "PAIRED_FANOUT", 4, 1),
    pairedOnlyOnChange: yesOrNo(environment, "PAIRED_ONLY_ON_CHANGE", "yes"),
    pairedLocalRepeats: wholeNumber(environment, "PAIRED_LOCAL_REPEATS", 10, 1),
    pairedLocalModels: parseLocalModels(set(environment, "PAIRED_LOCAL_MODELS").unwrapOr("")),
    labelThreshold: decimal(environment, "LABEL_THRESHOLD", 0.8),
    labelBudgetSeconds: wholeNumber(environment, "LABEL_BUDGET_SECONDS", 3600, 0),
    installedSequential: choice(environment, "WAVE_SEQUENTIAL", SCHEDULES, "weekly"),
    installedParallel: choice(environment, "WAVE_PARALLEL", SCHEDULES, "off"),
    weeklyDay: wholeNumber(environment, "WEEKLY_DAY", 7, 1),
    weeklyTokenCap: wholeNumber(environment, "WEEKLY_TOKEN_CAP", 80_000_000, 0),
    onlyOnChange: yesOrNo(environment, "ONLY_ON_CHANGE", "yes"),
    keepRuns: wholeNumber(environment, "KEEP_RUNS", 120, 1),
  }).map(
    (read): Settings => ({
      ...read,
      advisorySteps: set(environment, "ADVISORY_STEPS").unwrapOr("workflow-suite-quick wave-sequential wave-parallel").split(/\s+/).filter((name) => name !== ""),
      baselineRef: set(environment, "BASELINE_REF"),
      baselineFile: set(environment, "BASELINE_FILE"),
      // An empty PAIRED_MODELS turns the hosted models off, so only a variable that is not set takes the default.
      pairedModels: commaList(Maybe.fromNullable(environment.get("PAIRED_MODELS")).unwrapOr("haiku,sonnet")),
      labelModel: set(environment, "LABEL_MODEL"),
      installedModel: set(environment, "WAVE_MODEL").unwrapOr("claude-sonnet-5-5"),
      installedReviewModel: set(environment, "WAVE_REVIEW_MODEL"),
      installedJudgeModel: set(environment, "WAVE_JUDGE_MODEL"),
      gatewaySet: set(environment, "LOCAL_BASE_URL").isSome(),
    }),
  );
