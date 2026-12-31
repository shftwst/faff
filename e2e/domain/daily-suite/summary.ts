// One run's steps as summary.json, summary.md and a row of history.csv. The three keep the layout
// the Python suite wrote, so the record store and a person read old runs and new ones alike.

import { Maybe } from "../../kernel/maybe.ts";
import type { Document } from "../json/document.ts";
import type { JsonObject } from "../json/shapes.ts";
import { csvRow } from "./csv.ts";
import { aNumber, at, objectAt, objectsAt, sum, textAt, textsAt } from "./loose.ts";
import { FAILING, NOT_RUN, type StepRecord } from "./step.ts";

/** What a step left behind that its one-line detail is read from. Each part is Nothing when the file is absent or unreadable. */
export interface StepEvidence {
  readonly log: Maybe<string>;
  /** The run's ledger.json. */
  readonly ledger: Maybe<JsonObject>;
  /** The step folder's summary.json, which a scenario writes. */
  readonly trialSummary: Maybe<JsonObject>;
  /** The step folder's workflow.json, which an installed run writes. */
  readonly workflow: Maybe<JsonObject>;
  /** The workflow suite's report.json. */
  readonly suiteReport: Maybe<JsonObject>;
}

export interface SummarisedStep extends StepRecord {
  readonly detail: string;
}

const NODE_TOTALS = /^(?:#|ℹ) (tests|pass|fail|skipped|cancelled) (\d+)\s*$/gm;
/** Steps whose log ends with the totals `node --test` prints. */
const NODE_TEST_STEPS: readonly string[] = ["unit", "e2e-check"];
/** `paired-` is the step's name in runs the Python suite made. */
const TRIAL_STEP = /^(scenario|local|paired)-/;
const INSTALLED_STEP = /^wave-/;

const lastLine = (text: string): string =>
  Maybe.fromNullable(
    text
      .trim()
      .split(/\r?\n/)
      .filter((line) => line.trim() !== "")
      .at(-1),
  )
    .map((line) => line.slice(0, 200))
    .unwrapOr("");

const nodeTotals = (text: string): string => {
  const totals = new Map([...text.matchAll(NODE_TOTALS)].map((match) => [String(match[1]), String(match[2])] as const));
  return ["tests", "pass", "fail", "skipped"].flatMap((key) => Maybe.fromNullable(totals.get(key)).match({ some: (count) => [`${key} ${count}`], nothing: () => [] })).join(", ");
};

export const signed = (value: number, digits: number): string => `${value < 0 ? "-" : "+"}${Math.abs(value).toFixed(digits)}`;

const ledgerDetail = (ledger: JsonObject): string => {
  const bytes = at(objectAt(ledger, "now"), "skill_md_bytes", aNumber).map(String).unwrapOr("?");
  return `SKILL.md ${bytes} bytes (${signed(at(ledger, "skill_md_growth_percent", aNumber).unwrapOr(0), 2)}% vs previous commit)`;
};

const trialDetail = (summary: Maybe<JsonObject>, log: string): string =>
  summary.match({
    nothing: () => lastLine(log),
    some: (present) => `${textAt(present, "verdict").unwrapOr("no summary")} ${textsAt(present, "reasons").join("; ")}`.trim().slice(0, 300),
  });

/** The names the installed run's scorer listed under a key, joined. An older scorer wrote the first two keys; the TypeScript one writes the third. */
const SCORER_NOTES: readonly (readonly [string, string])[] = [
  ["held_on_human_only_check", "held on a human-only check"],
  ["repeated_build_start", "build resumed"],
  ["could_not_score", "could not score"],
];

const installedDetail = (workflow: JsonObject): string => {
  const checks = Object.entries(objectAt(workflow, "checks"));
  if (checks.length === 0) return "";
  // A gate that could not be scored reads false in `checks`. It says nothing about faff, so it is not listed as failed.
  const unscored = textsAt(workflow, "could_not_score");
  const failed = checks.filter(([name, passed]) => passed === false && !unscored.includes(name)).map(([name]) => name);
  const passed = checks.filter(([, value]) => value === true).length;
  const notes = SCORER_NOTES.flatMap(([key, label]) => (textsAt(workflow, key).length > 0 ? [`${label}: ${textsAt(workflow, key).join(", ")}`] : []));
  return [`${passed}/${checks.length} checks pass; failed: ${failed.join(", ")}`, ...notes].join("; ");
};

const suiteDetail = (report: JsonObject): Maybe<string> => {
  const results = objectsAt(report, "results");
  if (results.length === 0) return Maybe.nothing();
  const failed = [...new Set(results.filter((row) => row["status"] !== "pass").map((row) => textAt(row, "scenario").unwrapOr("?")))];
  const passed = results.filter((row) => row["status"] === "pass").length;
  return Maybe.some(`${passed}/${results.length} cases pass${failed.length > 0 ? `; failed: ${failed.join(", ")}` : ""}`);
};

export const stepDetail = (name: string, evidence: StepEvidence): string => {
  const log = evidence.log.unwrapOr("");
  if (log.startsWith("skipped:")) return log.trim().slice(0, 200);
  if (NODE_TEST_STEPS.includes(name)) return nodeTotals(log);
  if (name === "size-ledger") return ledgerDetail(evidence.ledger.unwrapOr({}));
  if (TRIAL_STEP.test(name)) return trialDetail(evidence.trialSummary, log);
  if (INSTALLED_STEP.test(name)) return installedDetail(evidence.workflow.unwrapOr({}));
  if (name === "workflow-suite-quick") return evidence.suiteReport.andThen(suiteDetail).unwrapOr(lastLine(log));
  return lastLine(log);
};

export interface RunSummary {
  readonly run: string;
  readonly commit: string;
  readonly result: "pass" | "fail";
  readonly steps: readonly SummarisedStep[];
  /** Lines of the step log that could not be read. One fails the run, because a step's result is unknown. */
  readonly unreadableSteps: readonly string[];
}

export const failingSteps = (summary: RunSummary): readonly string[] => summary.steps.filter((step) => FAILING.includes(step.status)).map((step) => step.name);

export const summarise = (run: string, commit: string, steps: readonly SummarisedStep[], unreadableSteps: readonly string[]): RunSummary => {
  const failed = steps.some((step) => FAILING.includes(step.status)) || unreadableSteps.length > 0;
  return { run, commit, result: failed ? "fail" : "pass", steps, unreadableSteps };
};

/**
 * Why a run is red. A run can be red for several causes at once, and a later job that counts reds
 * by cause reads them from `red_causes` in summary.json and in the record store's runs.jsonl.
 */
export const RED_CAUSES = [
  /** A step failed or timed out. */
  "step-failed",
  /** A line of the step log could not be read, so a step's result is unknown. */
  "step-log-unreadable",
  /** The baseline file the settings name is missing or is not a JSON object. */
  "baseline-unreadable",
  /** A step, the unit test failures or a size counter is worse than the baseline. */
  "worse-than-baseline",
  /** A scenario's pass rate dropped against the baseline's. */
  "scenario-pass-rate",
] as const;
export type RedCause = (typeof RED_CAUSES)[number];

/**
 * Whether the operator is told at once. A pass rate varies by chance from run to run, so a drop in
 * one run makes the run red and is left for a trend to judge; every other cause is deterministic.
 */
export const tellsTheOperator = (cause: RedCause): boolean => cause !== "scenario-pass-rate";

/** The causes a run's own steps give, before it is compared with a baseline. */
export const stepCauses = (summary: RunSummary): readonly RedCause[] => [...(failingSteps(summary).length > 0 ? ["step-failed" as const] : []), ...(summary.unreadableSteps.length > 0 ? ["step-log-unreadable" as const] : [])];

/**
 * `result` is what the steps alone say, as it always was. `red` also counts the comparison with the
 * baseline. `tiers` is what the launcher asked for, and is left out when that is not known.
 */
export const summaryDocument = (summary: RunSummary, causes: readonly RedCause[], tiers: Maybe<readonly string[]>): Document => ({
  run: summary.run,
  sha: summary.commit,
  result: summary.result,
  red: causes.length > 0,
  red_causes: causes,
  ...tiers.match({ some: (asked) => ({ tiers: asked }), nothing: () => ({}) }),
  steps: summary.steps.map((step) => ({ tier: step.tier, name: step.name, status: step.status, exit: step.exit, seconds: step.seconds, detail: step.detail })),
});

/** `checked` says what a pull request run tested; a run against main tested origin/main. */
export const summaryMarkdown = (summary: RunSummary, checked: Maybe<string>): string => {
  const rows = summary.steps.map((step) => `| ${step.tier} | ${step.name} | ${step.status} | ${step.seconds}s | ${step.detail.replaceAll("|", "/")} |`).join("\n");
  const unread = summary.unreadableSteps.length === 0 ? "" : `\n\n${summary.unreadableSteps.length} line(s) of the step log could not be read, so the run is counted as failed.`;
  return (
    `# faff e2e run ${summary.run}\n\n` +
    `Commit under test: \`${summary.commit}\` (${checked.unwrapOr("origin/main")}). Result: **${summary.result}**.\n\n` +
    "| Tier | Step | Status | Time | Detail |\n|---|---|---|---|---|\n" +
    `${rows}${unread}\n\nLogs for each step are beside this file as \`<step>.log\`.\n`
  );
};

export const HISTORY_FIELDS = ["run", "sha", "result", "passed", "failed", "skipped", "seconds", "failing_steps"] as const;

export const historyHeader = (): string => csvRow(HISTORY_FIELDS);

export const historyRow = (summary: RunSummary): string =>
  csvRow([
    summary.run,
    summary.commit,
    summary.result,
    summary.steps.filter((step) => step.status === "pass").length,
    failingSteps(summary).length,
    summary.steps.filter((step) => NOT_RUN.includes(step.status)).length,
    sum(summary.steps.map((step) => step.seconds)),
    failingSteps(summary).join(" "),
  ]);

/** A summary.json read back, as far as the record store and the baseline need it. */
export interface StoredSummary {
  readonly commit: Maybe<string>;
  readonly result: Maybe<string>;
  readonly steps: readonly JsonObject[];
}

export const storedSummary = (summary: JsonObject): StoredSummary => ({ commit: textAt(summary, "sha"), result: textAt(summary, "result"), steps: objectsAt(summary, "steps") });
