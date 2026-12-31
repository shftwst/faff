// The record store's rows as the gauges and the weekly roll-up read them. Both look only at runs
// against main: a pull request's rows are stored and left out here, as they are left out of the
// findings. Rows written by the Python suite and by earlier versions of this one lack some fields,
// and each reader says what an absent field means.

import { Maybe } from "../../kernel/maybe.ts";
import type { JsonObject } from "../json/shapes.ts";
import { type StepRow, type TrialRow, parseStepRow, parseTrialRow } from "./findings.ts";
import { byText, textAt, textsAt, truthy } from "./loose.ts";
import { isInstalledStep } from "./records.ts";
import { startOf } from "./run-stamp.ts";
import { FAILING, type StepStatus } from "./step.ts";
import { RED_CAUSES, type RedCause } from "./summary.ts";

/** Which timer a run belongs to: the local tier alone, which runs every six hours, or anything else, which is the daily run. */
export const CADENCES = ["daily", "local"] as const;
export type Cadence = (typeof CADENCES)[number];

const LOCAL_TIER = "local";

/** A run is of the local cadence when the launcher named the local tier and no other. A run whose tiers are not known counts as daily, so a run that broke before it could say is not missed. */
export const cadenceOf = (tiers: Maybe<readonly string[]>): Cadence =>
  tiers.filter((asked) => asked.length > 0 && asked.every((tier) => tier === LOCAL_TIER)).match({ some: (): Cadence => "local", nothing: (): Cadence => "daily" });

export interface PooledRun {
  readonly run: string;
  /** When the run began, from its name. */
  readonly began: number;
  readonly commit: Maybe<string>;
  readonly cadence: Cadence;
  readonly causes: readonly RedCause[];
  /** A run from before runs.jsonl was kept: its one known cause is a failed step, read from steps.jsonl. */
  readonly fromSteps: boolean;
}

export const isRed = (run: PooledRun): boolean => run.causes.length > 0;

/** Whether a cause is one the operator is told of at once. A red with none of these came from a pass rate alone. */
export const isDeterministic = (cause: RedCause): boolean => cause !== "scenario-pass-rate";

export const isDeterministicRed = (run: PooledRun): boolean => run.causes.some(isDeterministic);

const knownCauses = (names: readonly string[]): readonly RedCause[] => RED_CAUSES.filter((cause) => names.includes(cause));

const againstMain = (row: JsonObject): boolean => !truthy(row["pr"]);

const FAILING_NAMES: readonly string[] = FAILING;

export interface PooledStep extends StepRow {
  readonly began: number;
}

/** The step rows of runs against main whose run name holds a time. */
export const pooledSteps = (rows: readonly JsonObject[]): readonly PooledStep[] =>
  rows.filter(againstMain).flatMap((row) => parseStepRow(row).andThen((step) => startOf(step.run).map((began) => ({ ...step, began }))).match({ some: (step) => [step], nothing: () => [] }));

/**
 * Every run against main, oldest first. A run is taken from its row in runs.jsonl; a run that has
 * step rows and no run row is from before that file was kept, and is counted red when one of its
 * steps failed or timed out, which is all its rows can say.
 */
export const pooledRuns = (runRows: readonly JsonObject[], steps: readonly PooledStep[]): readonly PooledRun[] => {
  const recorded = runRows.filter(againstMain).flatMap((row) =>
    textAt(row, "run")
      .andThen((run) => startOf(run).map((began) => ({ run, began })))
      .map(({ run, began }): PooledRun => ({
        run, began, commit: textAt(row, "sha"), fromSteps: false,
        cadence: cadenceOf(Array.isArray(row["tiers"]) ? Maybe.some(textsAt(row, "tiers")) : Maybe.nothing()),
        causes: knownCauses(textsAt(row, "red_causes")),
      }))
      .match({ some: (run) => [run], nothing: () => [] }),
  );
  const named = new Set(recorded.map((run) => run.run));
  const older = new Map<string, PooledRun>();
  for (const step of steps.filter((each) => !named.has(each.run))) {
    const before = Maybe.fromNullable(older.get(step.run));
    const failed = FAILING_NAMES.includes(step.status) || before.map(isRed).unwrapOr(false);
    older.set(step.run, { run: step.run, began: step.began, commit: step.commit === "None" ? Maybe.nothing() : Maybe.some(step.commit), cadence: "daily", causes: failed ? ["step-failed"] : [], fromSteps: true });
  }
  return [...recorded, ...older.values()].toSorted((left, right) => byText(left.run, right.run));
};

export interface PooledTrial extends TrialRow {
  readonly began: number;
}

/** The arm that reads the prose at the commit under test. A control arm, in rows from paired runs, read an older commit and is left out. */
const UNDER_TEST = "candidate";

/** The trials of runs against main at the commit under test, whose run name holds a time. */
export const pooledTrials = (rows: readonly JsonObject[]): readonly PooledTrial[] =>
  rows.filter(againstMain).flatMap((row) =>
    parseTrialRow(row)
      .filter((trial) => trial.arm === UNDER_TEST)
      .andThen((trial) => startOf(trial.run).map((began) => ({ ...trial, began })))
      .match({ some: (trial) => [trial], nothing: () => [] }),
  );

/** A trial that ran to a verdict. Any other status is an error or a timeout, and says nothing about the prose. */
export const finished = (trial: TrialRow): boolean => trial.status === "ok" || trial.status === "fail";

export interface Tally {
  readonly trials: number;
  readonly passed: number;
  /** Trials that did not run to a verdict. */
  readonly errors: number;
}

export const tallyOf = (trials: readonly TrialRow[]): Tally => {
  const judged = trials.filter(finished);
  return { trials: judged.length, passed: judged.filter((trial) => trial.passed).length, errors: trials.length - judged.length };
};

export const GATE_OUTCOMES = ["pass", "fail", "unscorable"] as const;
export type GateOutcome = (typeof GATE_OUTCOMES)[number];

/** One gate of one installed run. */
export interface PooledGate {
  readonly run: string;
  readonly began: number;
  /** The step that made the installed run: wave-sequential or wave-parallel. */
  readonly step: string;
  readonly check: string;
  readonly commit: Maybe<string>;
  readonly outcome: GateOutcome;
}

/** The installed-run gates of runs against main. A gate the scorer could not score is kept apart from one that failed. */
export const pooledGates = (rows: readonly JsonObject[]): readonly PooledGate[] =>
  rows.filter(againstMain).flatMap((row) =>
    textAt(row, "run")
      .andThen((run) => startOf(run).map((began) => ({ run, began })))
      .andThen(({ run, began }) =>
        textAt(row, "check").andThen((check) =>
          textAt(row, "step").map((step): PooledGate => ({ run, began, step, check, commit: textAt(row, "sha"), outcome: row["unscorable"] === true ? "unscorable" : truthy(row["passed"]) ? "pass" : "fail" })),
        ),
      )
      .match({ some: (gate) => [gate], nothing: () => [] }),
  );

/** The installed runs that judged something, with how each step ended. */
export interface InstalledRun {
  readonly run: string;
  readonly began: number;
  readonly step: string;
  readonly status: string;
}

const NOT_RUN_NAMES: readonly StepStatus[] = ["skipped", "stale"];

export const installedRuns = (steps: readonly PooledStep[]): readonly InstalledRun[] =>
  steps.filter((step) => isInstalledStep(step.name) && !NOT_RUN_NAMES.some((status) => status === step.status)).map((step) => ({ run: step.run, began: step.began, step: step.name, status: step.status }));

export interface UsageRow {
  readonly run: string;
  readonly began: number;
  readonly step: string;
  readonly tokens: number;
}

/** The rows of usage.csv that name a run with a time and a whole number of tokens. A pull request's run is kept: its tokens were spent. */
export const usageRows = (records: readonly ReadonlyMap<string, string>[]): readonly UsageRow[] =>
  records.flatMap((record) =>
    Maybe.fromNullable(record.get("run"))
      .andThen((run) => startOf(run).map((began) => ({ run, began })))
      .andThen(({ run, began }) =>
        Maybe.fromNullable(record.get("tokens"))
          .filter((tokens) => /^\d+$/.test(tokens))
          .map((tokens) => ({ run, began, step: Maybe.fromNullable(record.get("step")).unwrapOr(""), tokens: Number(tokens) })),
      )
      .match({ some: (row) => [row], nothing: () => [] }),
  );
