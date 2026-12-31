// The gauges a run leaves for Prometheus: a small file in the text format a textfile collector
// reads, written whole at the end of every run. Everything in it is worked out from the record
// store and the files beside it, which stay the source of truth. A gauge whose source is absent is
// left out, so "no data" is never shown as zero.

import { Maybe } from "../../kernel/maybe.ts";
import type { JsonObject } from "../json/shapes.ts";
import type { Measured } from "./baseline.ts";
import { CLASS_ORDER } from "./findings.ts";
import { COUNTERS, type Counters } from "./ledger.ts";
import { byText, groupedBy, objectsAt, present, textAt } from "./loose.ts";
import { CADENCES, GATE_OUTCOMES, type PooledGate, type PooledRun, type PooledTrial, isRed, tallyOf } from "./pooled-records.ts";
import { scenarioOf } from "./records.ts";
import { DAY_MS, startOf } from "./run-stamp.ts";
import { RED_CAUSES } from "./summary.ts";

/** The file the gauges are written to, in the folder the settings name. A textfile collector reads every *.prom file of its folder. */
export const METRICS_FILE = "faff-e2e.prom";

export interface MetricFamily {
  readonly name: string;
  readonly help: string;
  readonly labels: readonly string[];
}

/** Every gauge the suite writes. Label values come from short fixed lists, or from the settings (the models) and the scenarios folder. */
export const METRIC_FAMILIES: readonly MetricFamily[] = [
  { name: "faff_e2e_written_timestamp_seconds", help: "Unix time these gauges were written, at the end of a run.", labels: [] },
  { name: "faff_e2e_last_run_timestamp_seconds", help: "Unix time the newest run against main began, by cadence (daily, or the local tier alone).", labels: ["cadence"] },
  { name: "faff_e2e_last_green_run_timestamp_seconds", help: "Unix time the newest run against main that was not red began, by cadence.", labels: ["cadence"] },
  { name: "faff_e2e_last_run_red", help: "1 when the newest run against main was red, 0 when it was not, by cadence.", labels: ["cadence"] },
  { name: "faff_e2e_last_run_red_cause", help: "1 for each cause that made the newest run against main red, by cadence.", labels: ["cadence", "cause"] },
  { name: "faff_e2e_last_run_trials", help: "Model trials in the newest run against main, by cadence.", labels: ["cadence"] },
  { name: "faff_e2e_scenario_last_pass_rate", help: "Share of trials that passed in the newest run against main that ran the scenario on the model, from 0 to 1.", labels: ["scenario", "model"] },
  { name: "faff_e2e_scenario_last_trials", help: "Trials that ran to a verdict in that run.", labels: ["scenario", "model"] },
  { name: "faff_e2e_scenario_last_trial_errors", help: "Trials that ended in an error or a timeout in that run.", labels: ["scenario", "model"] },
  { name: "faff_e2e_scenario_last_run_timestamp_seconds", help: "Unix time that run began.", labels: ["scenario", "model"] },
  { name: "faff_e2e_installed_last_run_timestamp_seconds", help: "Unix time the newest installed run against main that left gates began, by mode.", labels: ["mode"] },
  { name: "faff_e2e_installed_last_gates", help: "Gates of that installed run by outcome: pass, fail, or unscorable.", labels: ["mode", "outcome"] },
  { name: "faff_e2e_tokens_used_last_7_days", help: "Model tokens recorded for runs that began in the last seven days.", labels: [] },
  { name: "faff_e2e_tokens_weekly_cap", help: "The seven-day token count at which paid steps are skipped.", labels: [] },
  { name: "faff_e2e_open_findings", help: "Findings in the newest pooled report, by class.", labels: ["class"] },
  { name: "faff_e2e_baseline_timestamp_seconds", help: "Unix time of the baseline the runs are compared with: its newest run, or the day in its file name.", labels: [] },
  { name: "faff_e2e_ledger", help: "The size ledger's counters at the newest commit measured on main.", labels: ["counter"] },
];

export interface Sample {
  readonly name: string;
  /** In the order of the family's labels. */
  readonly labels: readonly (readonly [string, string])[];
  readonly value: number;
}

export interface MetricsInputs {
  readonly now: number;
  /** Every run against main, oldest first. */
  readonly runs: readonly PooledRun[];
  readonly trials: readonly PooledTrial[];
  readonly gates: readonly PooledGate[];
  readonly tokensUsed: number;
  readonly tokenCap: number;
  /** findings/latest.json. Nothing when it is absent or is not a JSON object. */
  readonly findings: Maybe<JsonObject>;
  /** When the baseline was measured. Nothing when no baseline is named or its time cannot be told. */
  readonly baselineAt: Maybe<number>;
  /** The newest readable row of ledger.csv. */
  readonly ledger: Maybe<Counters>;
}

/** A scenario's last result is shown for this long after its run. After that the model or the scenario is taken to be retired. */
export const SCENARIO_SHOWN_DAYS = 14;

const seconds = (epochMs: number): number => Math.floor(epochMs / 1000);

const sample = (name: string, labels: readonly (readonly [string, string])[], value: number): Sample => ({ name, labels, value });

const runSamples = (inputs: MetricsInputs): readonly Sample[] =>
  CADENCES.flatMap((cadence) => {
    const ofCadence = inputs.runs.filter((run) => run.cadence === cadence);
    const labels = [["cadence", cadence]] as const;
    return present(Maybe.fromNullable(ofCadence.at(-1))).flatMap((last) => [
      sample("faff_e2e_last_run_timestamp_seconds", labels, seconds(last.began)),
      ...present(Maybe.fromNullable(ofCadence.findLast((run) => !isRed(run)))).map((green) => sample("faff_e2e_last_green_run_timestamp_seconds", labels, seconds(green.began))),
      sample("faff_e2e_last_run_red", labels, isRed(last) ? 1 : 0),
      ...RED_CAUSES.map((cause) => sample("faff_e2e_last_run_red_cause", [...labels, ["cause", cause]], last.causes.includes(cause) ? 1 : 0)),
      sample("faff_e2e_last_run_trials", labels, inputs.trials.filter((trial) => trial.run === last.run).length),
    ]);
  });

const SEPARATOR = "\u0000";

const scenarioSamples = (inputs: MetricsInputs): readonly Sample[] => {
  const since = inputs.now - SCENARIO_SHOWN_DAYS * DAY_MS;
  const groups = groupedBy(inputs.trials.filter((trial) => trial.began >= since), (trial) => `${trial.scenario}${SEPARATOR}${trial.model}`);
  return [...groups]
    .toSorted(([left], [right]) => byText(left, right))
    .flatMap(([, trials]) =>
      present(Maybe.fromNullable(trials.toSorted((left, right) => byText(left.run, right.run)).at(-1))).flatMap((newest) => {
        const tally = tallyOf(trials.filter((trial) => trial.run === newest.run));
        const labels = [["scenario", newest.scenario], ["model", newest.model]] as const;
        return [
          ...(tally.trials > 0 ? [sample("faff_e2e_scenario_last_pass_rate", labels, tally.passed / tally.trials)] : []),
          sample("faff_e2e_scenario_last_trials", labels, tally.trials),
          sample("faff_e2e_scenario_last_trial_errors", labels, tally.errors),
          sample("faff_e2e_scenario_last_run_timestamp_seconds", labels, seconds(newest.began)),
        ];
      }),
    );
};

const installedSamples = (inputs: MetricsInputs): readonly Sample[] =>
  [...groupedBy(inputs.gates, (gate) => gate.step)]
    .toSorted(([left], [right]) => byText(left, right))
    .flatMap(([step, gates]) =>
      present(Maybe.fromNullable(gates.toSorted((left, right) => byText(left.run, right.run)).at(-1))).flatMap((newest) => {
        const ofRun = gates.filter((gate) => gate.run === newest.run);
        const mode = ["mode", scenarioOf(step)] as const;
        return [
          sample("faff_e2e_installed_last_run_timestamp_seconds", [mode], seconds(newest.began)),
          ...GATE_OUTCOMES.map((outcome) => sample("faff_e2e_installed_last_gates", [mode, ["outcome", outcome]], ofRun.filter((gate) => gate.outcome === outcome).length)),
        ];
      }),
    );

const findingSamples = (findings: Maybe<JsonObject>): readonly Sample[] =>
  present(findings).flatMap((report) => {
    const classes = objectsAt(report, "findings").map((finding) => textAt(finding, "class").unwrapOr(""));
    return CLASS_ORDER.map((cls) => sample("faff_e2e_open_findings", [["class", cls]], classes.filter((found) => found === cls).length));
  });

export const samples = (inputs: MetricsInputs): readonly Sample[] => [
  sample("faff_e2e_written_timestamp_seconds", [], seconds(inputs.now)),
  ...runSamples(inputs),
  ...scenarioSamples(inputs),
  ...installedSamples(inputs),
  sample("faff_e2e_tokens_used_last_7_days", [], inputs.tokensUsed),
  sample("faff_e2e_tokens_weekly_cap", [], inputs.tokenCap),
  ...findingSamples(inputs.findings),
  ...present(inputs.baselineAt).map((at) => sample("faff_e2e_baseline_timestamp_seconds", [], seconds(at))),
  ...present(inputs.ledger).flatMap((counters) => COUNTERS.map((counter) => sample("faff_e2e_ledger", [["counter", counter]], counters[counter]))),
];

const DATED_NAME = /^(\d{4})-(\d{2})-(\d{2})-/;

/**
 * When a baseline was measured: the start of the newest run it was captured from, and for a file
 * that names no run, the day its name begins with (2026-12-27-<commit>.json), at midnight UTC.
 */
export const baselineTime = (fileName: string, baseline: Measured): Maybe<number> =>
  Maybe.fromNullable(Maybe.values(baseline.runs.map(startOf)).toSorted((left, right) => left - right).at(-1)).orElse(() =>
    Maybe.fromNullable(DATED_NAME.exec(fileName))
      .map((match) => Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])))
      .filter((at) => Number.isFinite(at)),
  );

const escaped = (value: string): string => value.replaceAll("\\", "\\\\").replaceAll('"', '\\"').replaceAll("\n", "\\n");

const line = (each: Sample): string => {
  const labels = each.labels.map(([name, value]) => `${name}="${escaped(value)}"`).join(",");
  return `${each.name}${labels === "" ? "" : `{${labels}}`} ${each.value}\n`;
};

/** The samples in the Prometheus text format: each family's help and type, then its samples. A family with no sample is left out. */
export const prometheusText = (all: readonly Sample[]): string =>
  METRIC_FAMILIES.map((family) => {
    const own = all.filter((each) => each.name === family.name && Number.isFinite(each.value));
    return own.length === 0 ? "" : `# HELP ${family.name} ${family.help}\n# TYPE ${family.name} gauge\n${own.map(line).join("")}`;
  }).join("");
