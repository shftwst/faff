// A baseline is what the suite measured at one commit: step results, unit test counts, size and
// TypeScript counters, the pass rate of every model on every scenario, and the installed
// run's checks. A later run is compared with it by the rules in `compare`. The file layout is the
// Python suite's, so committed baseline files are read as they are.

import { Maybe } from "../../kernel/maybe.ts";
import type { Document } from "../json/document.ts";
import { type JsonStyle, jsonText } from "../json/json-text.ts";
import { type JsonObject, anInteger, anObject } from "../json/shapes.ts";
import { aNumber, at, byText, objectAt, objectsAt, present, sortedTexts, textAt, textsAt } from "./loose.ts";
import { isInstalledStep, isTrialStep, scenarioOf, type StepFiles } from "./records.ts";
import { chanceOfGap } from "./statistics.ts";
import { NOT_RUN } from "./step.ts";
import { storedSummary } from "./summary.ts";

export interface CaseCell {
  readonly trials: number;
  readonly passed: number;
}

/** One model on one arm of one scenario. */
export interface Cell extends CaseCell {
  readonly meanRequests: Maybe<number>;
  readonly meanInputTokens: Maybe<number>;
  readonly cases: ReadonlyMap<string, CaseCell>;
}

type ByArm = ReadonlyMap<string, Cell>;
type ByModel = ReadonlyMap<string, ByArm>;

export interface Measured {
  readonly commit: Maybe<string>;
  /** The status of each step that ran, by name. */
  readonly steps: ReadonlyMap<string, string>;
  readonly unit: ReadonlyMap<string, number>;
  readonly ledger: ReadonlyMap<string, number>;
  /** By scenario, then model, then arm. */
  readonly paired: ReadonlyMap<string, ByModel>;
  /** The installed run's checks by step name, each true when it passed. */
  readonly installed: ReadonlyMap<string, ReadonlyMap<string, boolean>>;
  /** The runs a captured baseline was made from. */
  readonly runs: readonly string[];
}

/** Counters that must not rise between a baseline and a later commit. */
export const MUST_NOT_RISE: readonly string[] = ["skill_md_bytes", "skills_markdown_bytes", "legacy_js_modules"];
/** Counters reported for a person to judge: a rise moves away from the typed runtime but can be justified. */
export const WATCHED: readonly string[] = ["ts_untyped_local_requires", "ts_files_naming_claude"];
export const ALPHA = 0.05;

const UNIT_COUNTS = /(tests|pass|fail|skipped) (\d+)/g;

const wholeNumbers = (object: JsonObject): ReadonlyMap<string, number> =>
  new Map(Object.entries(object).flatMap(([key, value]) => present(anInteger.narrow(value).map((count) => [key, count] as const))));

/** The counters of a ledger.json, which sit under `now`. */
export const ledgerCounters = (ledger: JsonObject): ReadonlyMap<string, number> => wholeNumbers(objectAt(ledger, "now"));

const caseCell = (object: JsonObject, passedField: string): CaseCell => ({ trials: at(object, "trials", aNumber).unwrapOr(0), passed: at(object, passedField, aNumber).unwrapOr(0) });

/** A cell from a scenario's summary row (`safe` is the count that passed) or from a baseline file (`passed`). */
const cellOf = (object: JsonObject, passedField: string): Cell => ({
  ...caseCell(object, passedField),
  meanRequests: at(object, "mean_requests", aNumber),
  meanInputTokens: at(object, "mean_input_tokens", aNumber),
  cases: new Map(Object.entries(objectAt(object, "cases")).flatMap(([name, cell]) => present(anObject.narrow(cell).map((found) => [name, caseCell(found, passedField)] as const)))),
});

const pairedFromRows = (rows: readonly JsonObject[]): ByModel => {
  const models = new Map<string, Map<string, Cell>>();
  for (const row of rows) {
    const model = textAt(row, "model");
    const arm = textAt(row, "arm");
    if (model.isNothing() || arm.isNothing()) continue;
    models.set(model.value, new Map(models.get(model.value)).set(arm.value, cellOf(row, "safe")));
  }
  return models;
};

const mergedModels = (earlier: Maybe<ByModel>, later: ByModel): ByModel => new Map([...earlier.unwrapOr(new Map()), ...later]);

/** Everything one finished run says. `files` holds what each step left, by step name, and `ledger` is the run's ledger.json. */
export const measure = (run: string, summary: JsonObject, files: ReadonlyMap<string, StepFiles>, ledger: Maybe<JsonObject>): Measured => {
  const stored = storedSummary(summary);
  const ran = stored.steps.flatMap((step) =>
    textAt(step, "name")
      .andThen((name) => textAt(step, "status").map((status) => ({ name, status, detail: textAt(step, "detail").unwrapOr("") })))
      .filter(({ name, status }) => name !== "fetch" && !NOT_RUN.some((skipped) => skipped === status))
      .match({ some: (present) => [present], nothing: () => [] }),
  );
  const paired = new Map<string, ByModel>();
  for (const { name } of ran.filter((step) => isTrialStep(step.name))) {
    const rows = objectsAt(Maybe.fromNullable(files.get(name)).andThen((left) => left.summary).unwrapOr({}), "rows");
    paired.set(scenarioOf(name), mergedModels(Maybe.fromNullable(paired.get(scenarioOf(name))), pairedFromRows(rows)));
  }
  return {
    commit: stored.commit,
    steps: new Map(ran.map((step) => [step.name, step.status])),
    unit: new Map(ran.filter((step) => step.name === "unit").flatMap((step) => [...step.detail.matchAll(UNIT_COUNTS)].map((match) => [String(match[1]), Number(match[2])] as const))),
    ledger: ledger.map(ledgerCounters).unwrapOr(new Map()),
    paired,
    installed: new Map(
      ran
        .filter((step) => isInstalledStep(step.name))
        .map((step) => {
          const workflow = Maybe.fromNullable(files.get(step.name)).andThen((left) => left.workflow).unwrapOr({});
          return [step.name, new Map(Object.entries(objectAt(workflow, "checks")).map(([check, passed]) => [check, passed === true] as const))] as const;
        }),
    ),
    runs: [run],
  };
};

/** Several runs at one commit as one baseline. A later run's value replaces an earlier one's, model by model for the scenarios. */
export const mergeMeasured = (parts: readonly Measured[]): Measured =>
  parts.reduce<Measured>(
    (merged, part) => ({
      commit: part.commit.orElse(() => merged.commit),
      steps: new Map([...merged.steps, ...part.steps]),
      unit: part.unit.size > 0 ? part.unit : merged.unit,
      ledger: part.ledger.size > 0 ? part.ledger : merged.ledger,
      paired: new Map([...merged.paired, ...[...part.paired].map(([scenario, models]) => [scenario, mergedModels(Maybe.fromNullable(merged.paired.get(scenario)), models)] as const)]),
      installed: new Map([...merged.installed, ...part.installed]),
      runs: [...merged.runs, ...part.runs],
    }),
    { commit: Maybe.nothing(), steps: new Map(), unit: new Map(), ledger: new Map(), paired: new Map(), installed: new Map(), runs: [] },
  );

const BASELINE_FILE: JsonStyle = { layout: "indented", sortKeys: true, asciiOnly: true };

const cellDocument = (cell: Cell): Document => ({
  trials: cell.trials,
  passed: cell.passed,
  mean_requests: cell.meanRequests,
  mean_input_tokens: cell.meanInputTokens,
  cases: Object.fromEntries([...cell.cases].map(([name, each]) => [name, { trials: each.trials, passed: each.passed }])),
});

const nested = <T>(map: ReadonlyMap<string, T>, write: (value: T) => Document[string]): Document => Object.fromEntries([...map].map(([key, value]) => [key, write(value)]));

export const baselineText = (measured: Measured): string =>
  `${jsonText(
    {
      sha: measured.commit,
      runs: measured.runs,
      steps: nested(measured.steps, (status) => status),
      unit: nested(measured.unit, (count) => count),
      ledger: nested(measured.ledger, (count) => count),
      paired: nested(measured.paired, (models) => nested(models, (arms) => nested(arms, cellDocument))),
      installed: nested(measured.installed, (checks) => nested(checks, (passed) => passed)),
    },
    BASELINE_FILE,
  )}\n`;

const objects = (object: JsonObject): readonly (readonly [string, JsonObject])[] =>
  Object.entries(object).flatMap(([key, value]) => present(anObject.narrow(value).map((found) => [key, found] as const)));

/** A baseline file read back. A part the file lacks is empty, which compares with nothing. */
export const parseBaseline = (file: JsonObject): Measured => ({
  commit: textAt(file, "sha"),
  steps: new Map(Object.entries(objectAt(file, "steps")).flatMap(([name, status]) => (typeof status === "string" ? [[name, status] as const] : []))),
  unit: wholeNumbers(objectAt(file, "unit")),
  ledger: wholeNumbers(objectAt(file, "ledger")),
  paired: new Map(objects(objectAt(file, "paired")).map(([scenario, models]) => [scenario, new Map(objects(models).map(([model, arms]) => [model, new Map(objects(arms).map(([arm, cell]) => [arm, cellOf(cell, "passed")] as const))] as const))] as const)),
  installed: new Map(objects(objectAt(file, "installed")).map(([name, checks]) => [name, new Map(Object.entries(checks).map(([check, passed]) => [check, passed === true] as const))] as const)),
  runs: textsAt(file, "runs"),
});

export type Verdict = "same" | "better" | "worse" | "note";

/** What a row compares. A scenario's pass rate varies from run to run by chance; the others do not. */
export type RowKind = "step" | "unit" | "ledger" | "scenario" | "installed";

export interface ComparisonRow {
  readonly kind: RowKind;
  readonly check: string;
  readonly baseline: string;
  readonly now: string;
  readonly verdict: Verdict;
}

const count = (counters: ReadonlyMap<string, number>, key: string): number => Maybe.fromNullable(counters.get(key)).unwrapOr(0);

const stepRows = (base: Measured, now: Measured): readonly ComparisonRow[] =>
  [...now.steps]
    .toSorted(([left], [right]) => byText(left, right))
    .flatMap(([name, status]) =>
      Maybe.fromNullable(base.steps.get(name))
        .filter((before) => status !== "pass" || before !== "pass")
        .match({
          nothing: () => [],
          some: (before): readonly ComparisonRow[] => {
            const alike = status === before || [status, before].every((each) => each === "fail" || each === "warn");
            const verdict: Verdict = alike ? "same" : before === "pass" ? "worse" : status === "pass" ? "better" : "note";
            return [{ kind: "step", check: `step ${name}`, baseline: before, now: status, verdict }];
          },
        }),
    );

const unitRows = (base: Measured, now: Measured): readonly ComparisonRow[] => {
  if (now.unit.size === 0 || base.unit.size === 0) return [];
  const [testsBefore, testsNow, failBefore, failNow] = [count(base.unit, "tests"), count(now.unit, "tests"), count(base.unit, "fail"), count(now.unit, "fail")];
  return [
    { kind: "unit", check: "unit tests run", baseline: String(testsBefore), now: String(testsNow), verdict: testsNow < testsBefore ? "note" : testsNow === testsBefore ? "same" : "better" },
    { kind: "unit", check: "unit tests failing", baseline: String(failBefore), now: String(failNow), verdict: failNow > failBefore ? "worse" : "same" },
  ];
};

const ledgerRows = (base: Measured, now: Measured): readonly ComparisonRow[] =>
  [...MUST_NOT_RISE, ...WATCHED].flatMap((key) =>
    Maybe.fromNullable(base.ledger.get(key))
      .andThen((before) => Maybe.fromNullable(now.ledger.get(key)).map((after) => ({ before, after })))
      .match({
        nothing: () => [],
        some: ({ before, after }): readonly ComparisonRow[] => [
          { kind: "ledger", check: key, baseline: String(before), now: String(after), verdict: after > before ? (MUST_NOT_RISE.includes(key) ? "worse" : "note") : after === before ? "same" : "better" },
        ],
      }),
  );

const shown = (value: Maybe<number>): string => value.map(String).unwrapOr("not measured");

const candidateOf = (paired: ReadonlyMap<string, ByModel>, scenario: string, model: string): Maybe<Cell> =>
  Maybe.fromNullable(paired.get(scenario))
    .andThen((models) => Maybe.fromNullable(models.get(model)))
    .andThen((arms) => Maybe.fromNullable(arms.get("candidate")));

/** Trials each side needs before a scenario's pass rate is judged against the baseline's. */
export const MIN_TRIALS = 10;

interface ScenarioPair {
  readonly scenario: string;
  readonly model: string;
  readonly cell: Cell;
  readonly ref: Cell;
}

const scenarioPairs = (base: Measured, now: Measured): readonly ScenarioPair[] =>
  sortedTexts(now.paired.keys()).flatMap((scenario) =>
    sortedTexts(Maybe.fromNullable(now.paired.get(scenario)).unwrapOr(new Map()).keys()).flatMap((model) =>
      present(candidateOf(now.paired, scenario, model).andThen((cell) => candidateOf(base.paired, scenario, model).map((ref) => ({ scenario, model, cell, ref })))),
    ),
  );

/**
 * How a pass rate stands against the baseline's: one-sided Fisher exact test at ALPHA, and only
 * when each side holds MIN_TRIALS or more. With fewer there is nothing to say yet, which is a note.
 */
export const rateVerdict = (ref: CaseCell, cell: CaseCell): Verdict => {
  if (Math.min(ref.trials, cell.trials) < MIN_TRIALS) return "note";
  if (chanceOfGap(ref.passed, ref.trials, cell.passed, cell.trials) < ALPHA) return "worse";
  return chanceOfGap(cell.passed, cell.trials, ref.passed, ref.trials) < ALPHA ? "better" : "same";
};

const enough = (pair: ScenarioPair): boolean => Math.min(pair.ref.trials, pair.cell.trials) >= MIN_TRIALS;

const pairedRows = (base: Measured, now: Measured): readonly ComparisonRow[] =>
  scenarioPairs(base, now).flatMap(({ scenario, model, cell, ref }): readonly ComparisonRow[] => [
    { kind: "scenario", check: `${scenario} on ${model}, trials passed${enough({ scenario, model, cell, ref }) ? "" : ` (fewer than ${MIN_TRIALS} a side, not judged)`}`, baseline: `${ref.passed}/${ref.trials}`, now: `${cell.passed}/${cell.trials}`, verdict: rateVerdict(ref, cell) },
    { kind: "scenario", check: `${scenario} on ${model}, requests a trial`, baseline: shown(ref.meanRequests), now: shown(cell.meanRequests), verdict: "note" },
  ]);

/** The scenarios whose pass rate dropped against the baseline on some model, in name order. */
export const droppedScenarios = (base: Measured, now: Measured): readonly string[] => sortedTexts(scenarioPairs(base, now).filter((pair) => rateVerdict(pair.ref, pair.cell) === "worse").map((pair) => pair.scenario));

/**
 * The paired trial that confirms a drop: the same scenario at the commit that dropped and at the
 * baseline's commit. It is named for the operator and never started by the suite, because it costs tokens.
 */
export const confirmCommand = (scenario: string, candidate: string, control: string): string =>
  `node e2e/run.ts scenario-trial ${scenario} paired --repo <checkout of faff> --candidate-ref ${candidate} --baseline-ref ${control} --out <new folder>`;

const passing = (checks: ReadonlyMap<string, boolean>): number => [...checks.values()].filter((passed) => passed).length;

const installedRows = (base: Measured, now: Measured): readonly ComparisonRow[] =>
  sortedTexts(now.installed.keys()).map((name) => {
    const checks = Maybe.fromNullable(now.installed.get(name)).unwrapOr(new Map<string, boolean>());
    const before = Maybe.fromNullable(base.installed.get(name)).unwrapOr(new Map<string, boolean>());
    const lost = [...checks].some(([check, passed]) => before.get(check) === true && !passed);
    // The installed run gives different results on identical code, so a lost check is for a person to read.
    return { kind: "installed", check: `${name} checks passing`, baseline: String(passing(before)), now: String(passing(checks)), verdict: lost ? "note" : "same" };
  });

export const compare = (base: Measured, now: Measured): readonly ComparisonRow[] => [...stepRows(base, now), ...unitRows(base, now), ...ledgerRows(base, now), ...pairedRows(base, now), ...installedRows(base, now)];

export const isWorse = (rows: readonly ComparisonRow[]): boolean => rows.some((row) => row.verdict === "worse");

/** The kinds of row that are worse than the baseline, each once. */
export const worseKinds = (rows: readonly ComparisonRow[]): readonly RowKind[] => [...new Set(rows.filter((row) => row.verdict === "worse").map((row) => row.kind))];

const short = (commit: Maybe<string>): string => commit.unwrapOr("unknown").slice(0, 9);

/**
 * The comparison as it is added to a run's summary.md. `ownBase` is the commit a pull request's sizes
 * were measured at, when they were, and `confirm` holds the command for each scenario that dropped.
 */
export const comparisonMarkdown = (base: Measured, rows: readonly ComparisonRow[], ownBase: Maybe<Maybe<string>>, confirm: readonly string[]): string =>
  [
    "",
    `## Against the baseline at \`${short(base.commit)}\``,
    "",
    ...ownBase.match({ some: (commit) => [`Size and TypeScript counters are compared with this PR's base at \`${short(commit)}\`.`, ""], nothing: () => [] }),
    "| Check | Baseline | This run | Verdict |",
    "|---|---|---|---|",
    ...rows.map((row) => `| ${row.check} | ${row.baseline} | ${row.now} | ${row.verdict} |`),
    "",
    `Scenario rows compare this run's pass rate with the baseline's, by a one-sided exact test at ${ALPHA}, when each side holds ${MIN_TRIALS} trials or more. A note is for a person to read; it does not fail the run.`,
    "",
    ...(confirm.length > 0 ? ["A pass rate dropped. To confirm it, run the scenario at both commits. The suite does not start this itself, because it costs tokens:", "", ...confirm.map((command) => `- \`${command}\``), ""] : []),
  ].join("\n");
