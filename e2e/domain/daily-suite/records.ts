// The record store's rows: one for each model trial, suite step and installed-run check of a
// finished run. They outlive the run folders, and the findings are pooled from them. The fields
// and the line layout are the Python suite's, so rows written before and after the switch pool together.

import { Maybe } from "../../kernel/maybe.ts";
import type { Document } from "../json/document.ts";
import { documentValueOf } from "../json/document-value.ts";
import { type JsonStyle, jsonText } from "../json/json-text.ts";
import type { JsonObject } from "../json/shapes.ts";
import { byText, objectAt, textAt, textsAt, truthy } from "./loose.ts";
import { pullRequestOf } from "./run-stamp.ts";
import { storedSummary } from "./summary.ts";

/** One line of a records file: Python's json.dumps with sorted keys. */
const RECORD_LINE: JsonStyle = { layout: "spaced", sortKeys: true, asciiOnly: true };

export const recordLine = (row: Document): string => `${jsonText(row, RECORD_LINE)}\n`;

/** The files of the record store, each named `<stream>.jsonl`. A label row is written by labels.ts. */
export const RECORD_STREAMS = ["runs", "steps", "checks", "trials", "labels"] as const;
export type RecordStream = (typeof RECORD_STREAMS)[number];

/**
 * Every field a row of each file can hold. A view outside this program (a dashboard query, a
 * roll-up) names fields from these lists, and records.test.ts holds the lists to the rows written.
 */
export const RECORD_FIELDS: Readonly<Record<RecordStream, readonly string[]>> = {
  runs: ["run", "sha", "pr", "result", "red", "red_causes", "tiers"],
  steps: ["run", "sha", "pr", "tier", "name", "status", "seconds", "detail"],
  checks: ["run", "sha", "pr", "step", "check", "passed", "unscorable"],
  trials: [
    "run", "sha", "pr", "step", "scenario", "model", "model_id", "arm", "case", "repeat", "status", "reason", "pass", "strict",
    "requests", "input", "output", "seconds", "prose", "scorer", "ref", "file", "mode",
  ],
  labels: ["file", "run", "labelled_by", "p_workaround", "workaround"],
};

/** A step that ran a scenario: `scenario-` and `local-` today, and `paired-` in runs from before the suite ran scenarios single-arm. */
export const isTrialStep = (name: string): boolean => ["scenario-", "paired-", "local-"].some((prefix) => name.startsWith(prefix));
export const isInstalledStep = (name: string): boolean => name.startsWith("wave-");

/** The part of a step's name after its first hyphen: the scenario the step ran. */
export const scenarioOf = (step: string): string => step.slice(step.indexOf("-") + 1);

/** A trial record as it was found in a run folder. */
export interface TrialFile {
  /** The path from the suite's root, which is how a trial is named in the store. */
  readonly path: string;
  readonly record: JsonObject;
}

/** What a finished run's step folder holds, for the steps that leave records. */
export interface StepFiles {
  /** The scenario's summary.json. */
  readonly summary: Maybe<JsonObject>;
  readonly trials: readonly TrialFile[];
  /** The installed run's workflow.json. */
  readonly workflow: Maybe<JsonObject>;
}

export interface RunRows {
  /** One row for the run itself: whether it was red, and why. */
  readonly run: Document;
  readonly trials: readonly Document[];
  readonly steps: readonly Document[];
  readonly checks: readonly Document[];
}

const trialRows = (base: Document, step: string, files: StepFiles): readonly Document[] => {
  const arms = objectAt(files.summary.unwrapOr({}), "arms");
  return files.trials
    .toSorted((left, right) => byText(left.path, right.path))
    .flatMap(({ path, record }) =>
      textAt(record, "arm").match({
        nothing: () => [],
        some: (arm): readonly Document[] => {
          const armInfo = objectAt(arms, arm);
          const kept = (name: string) => documentValueOf(record[name]);
          return [
            {
              ...base, step, scenario: scenarioOf(step), model: kept("model"), model_id: kept("model_id"), arm, case: kept("case"), repeat: kept("repeat"),
              status: kept("status"), reason: kept("reason"), pass: truthy(record["pass_case"]), strict: truthy(record["ok"]),
              requests: kept("requests"), input: kept("input"), output: kept("output"), seconds: kept("seconds"),
              prose: textAt(record, "excerpt").filter((excerpt) => excerpt !== "").orElse(() => textAt(armInfo, "excerpt")),
              // Trials from before scorers carried a version were scored by version 1.
              scorer: textAt(record, "scorer").filter((scorer) => scorer !== "").unwrapOr("1"),
              ref: documentValueOf(armInfo["commit"]), file: path,
              // A trial from before runs had modes was one arm of a paired run.
              mode: textAt(record, "mode").unwrapOr("paired"),
            },
          ];
        },
      }),
    );
};

const checkRows = (base: Document, step: string, workflow: JsonObject): readonly Document[] => {
  const unscored = textsAt(workflow, "could_not_score");
  return Object.entries(objectAt(workflow, "checks")).map(([check, passed]) => ({
    ...base, step, check, passed: documentValueOf(passed),
    // A gate that could not be scored reads false above. The mark keeps it from counting as a result.
    ...(unscored.includes(check) ? { unscorable: true } : {}),
  }));
};

/** The rows of one finished run. `summary` is its summary.json, and `files` holds what each step left, by step name. */
export const runRows = (run: string, summary: JsonObject, files: ReadonlyMap<string, StepFiles>): RunRows => {
  const stored = storedSummary(summary);
  const base: Document = { run, sha: stored.commit, pr: pullRequestOf(run).unwrapOr("") };
  const named = stored.steps.flatMap((step) => textAt(step, "name").match({ some: (name) => [{ name, step }], nothing: () => [] }));
  const filesOf = (name: string): StepFiles => Maybe.fromNullable(files.get(name)).unwrapOr({ summary: Maybe.nothing(), trials: [], workflow: Maybe.nothing() });
  // A summary from before causes were kept says only what its steps said.
  const causes = Array.isArray(summary["red_causes"]) ? textsAt(summary, "red_causes") : stored.result.filter((result) => result === "fail").match({ some: () => ["step-failed"], nothing: () => [] });
  return {
    // A summary from before the tiers were kept has none, and its row has none either.
    run: { ...base, result: stored.result, red: causes.length > 0, red_causes: causes, ...(Array.isArray(summary["tiers"]) ? { tiers: textsAt(summary, "tiers") } : {}) },
    steps: named.map(({ name, step }) => ({
      ...base, tier: documentValueOf(step["tier"]), name, status: documentValueOf(step["status"]), seconds: documentValueOf(step["seconds"]), detail: textAt(step, "detail").unwrapOr(""),
    })),
    trials: named.filter(({ name }) => isTrialStep(name)).flatMap(({ name }) => trialRows(base, name, filesOf(name))),
    checks: named.filter(({ name }) => isInstalledStep(name)).flatMap(({ name }) => checkRows(base, name, filesOf(name).workflow.unwrapOr({}))),
  };
};
