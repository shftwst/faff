// Pools the record store over a window into findings. No model is called. A finding needs counts
// across runs, never one run. Classes, in report order:
//
//   R  a suite step is failing on main now
//   C  the prose at main passes less often than the baseline measured, or (in records from paired
//      runs) the candidate prose is worse than the control, beyond chance
//   A  a case fails on every model and both prose versions, so prose cannot carry the rule
//   B  a case fails on one or more weaker models and passes on the strong ones, so the prose is ambiguous
//   G  agents said, in their own words, that they worked around a rule
//   F  the same check gave different results on the same commit
//   E  one model alone hits errors or timeouts, which points at the tool adapter
//   H  the prose at main needs more model requests than the baseline measured (or than the control)
//   D  a case never fails, so it tells nothing
//
// Main is run single-arm: each trial reads the prose at main's head, and its arm is the candidate.
// A scenario's pooled pass rate is compared with the rate the baseline file holds for the same
// model, by a one-sided Fisher exact test at `alpha`, once each side holds `minTrials`. A drop names
// the paired trial that confirms it; the suite does not start one. Records written before this,
// with a control arm, are still pooled, and are judged arm against arm as they always were.
//
// The reasons listed under a finding are the scorer's own, kept in each trial record. Class G comes
// from the labels a local decision model gives; it is a reading aid, and every pass and fail is the scorer's.

import { Maybe } from "../../kernel/maybe.ts";
import type { JsonObject } from "../json/shapes.ts";
import { aNumber, at, byText, sortedTexts, sum, textAt, truthy } from "./loose.ts";
import { type Measured, confirmCommand } from "./baseline.ts";
import { chanceOfFailures, chanceOfGap } from "./statistics.ts";

export const CLASS_ORDER = ["R", "C", "A", "B", "G", "F", "E", "H", "D"] as const;
export type FindingClass = (typeof CLASS_ORDER)[number];

export interface Thresholds {
  /** Trials an arm needs before it is judged. */
  readonly minTrials: number;
  /** A cell fails when it fails more often than this, beyond chance. */
  readonly failRate: number;
  /** A strong model passes a case when it fails less often than this. */
  readonly cleanRate: number;
  readonly alpha: number;
  /** Trials without a failure after which a case tells nothing. */
  readonly deadTrials: number;
  /** The share by which mean requests must differ between the arms to be reported. */
  readonly costGap: number;
  /** Admitted workarounds a scenario needs for a finding. */
  readonly workarounds: number;
  readonly strong: readonly string[];
}

export const DEFAULT_THRESHOLDS: Thresholds = { minTrials: 10, failRate: 0.2, cleanRate: 0.05, alpha: 0.05, deadTrials: 60, costGap: 0.2, workarounds: 3, strong: ["sonnet", "opus"] };

const PROPOSAL: Readonly<Record<FindingClass, string>> = {
  R: "Fix or revert the change that broke the step.",
  C: "Confirm the drop with a paired trial if none has been run, then restore the rule the new prose dropped. The ledger shows which commit changed the file.",
  A: "Move the rule into a CLI command with a plain test, then retire this case.",
  B: "Reword the prose and check the fix on the weaker models.",
  G: "Read the named trial records. Either the rule cannot be followed as written, or the scorer passes a run it should not.",
  F: "Fix the scorer first. Look at the product only if the scorer is sound.",
  E: "Look at the tool adapter for that model, not the prose.",
  H: "Find the step that adds round trips, using the trial records.",
  D: "Retire the case or make it harder.",
};

export interface Finding {
  readonly id: string;
  readonly class: FindingClass;
  readonly scenario: string;
  readonly title: string;
  readonly evidence: readonly string[];
  readonly proposal: string;
}

const finding = (cls: FindingClass, scenario: string, subject: string, title: string, evidence: readonly string[]): Finding => ({ id: `${cls}:${scenario}:${subject}`, class: cls, scenario, title, evidence, proposal: PROPOSAL[cls] });

/** One row of trials.jsonl, as far as the findings read it. */
export interface TrialRow {
  readonly run: string;
  readonly scenario: string;
  readonly model: string;
  readonly arm: string;
  readonly case: string;
  /** The digest of the prose the arm read. */
  readonly prose: Maybe<string>;
  readonly scorer: string;
  readonly status: string;
  readonly passed: boolean;
  readonly requests: number;
  readonly input: number;
  readonly reason: Maybe<string>;
  readonly file: Maybe<string>;
  /** The commit the arm's prose was read at. */
  readonly commit: Maybe<string>;
}

/** A trial row, or Nothing when it lacks a field every rule needs. */
export const parseTrialRow = (row: JsonObject): Maybe<TrialRow> =>
  textAt(row, "run").andThen((run) =>
    textAt(row, "scenario").andThen((scenario) =>
      textAt(row, "model").andThen((model) =>
        textAt(row, "arm").andThen((arm) =>
          textAt(row, "case").andThen((caseName) =>
            textAt(row, "status").map((status) => ({
              run, scenario, model, arm, case: caseName, status,
              prose: textAt(row, "prose"),
              scorer: textAt(row, "scorer").filter((scorer) => scorer !== "").unwrapOr("1"),
              passed: truthy(row["pass"]),
              requests: at(row, "requests", aNumber).unwrapOr(0),
              input: at(row, "input", aNumber).unwrapOr(0),
              reason: textAt(row, "reason").filter((reason) => reason !== ""),
              file: textAt(row, "file"),
              commit: textAt(row, "ref"),
            })),
          ),
        ),
      ),
    ),
  );

export interface StepRow {
  readonly run: string;
  readonly commit: string;
  readonly name: string;
  readonly status: string;
  readonly detail: string;
}

export const parseStepRow = (row: JsonObject): Maybe<StepRow> =>
  textAt(row, "run").andThen((run) =>
    textAt(row, "name").andThen((name) => textAt(row, "status").map((status) => ({ run, name, status, commit: textAt(row, "sha").unwrapOr("None"), detail: textAt(row, "detail").unwrapOr("") }))),
  );

export interface CheckRow {
  readonly check: string;
  readonly commit: string;
  readonly passed: boolean;
}

/** An installed-run check, or Nothing for a row that names no check or whose check could not be scored. */
export const parseCheckRow = (row: JsonObject): Maybe<CheckRow> =>
  textAt(row, "check")
    .filter(() => row["unscorable"] !== true)
    .map((check) => ({ check, commit: textAt(row, "sha").unwrapOr("None"), passed: truthy(row["passed"]) }));

/** A label a decision model gave one trial. */
export interface Label {
  readonly workaround: boolean;
  readonly probability: number;
}

interface Tally {
  readonly n: number;
  readonly passed: number;
  /** Trials that did not finish: errors and timeouts. */
  readonly broken: number;
  readonly requests: number;
  readonly input: number;
}

const tallyOf = (rows: readonly TrialRow[]): Tally => {
  const finished = rows.filter((row) => row.status === "ok" || row.status === "fail");
  return { n: finished.length, passed: finished.filter((row) => row.passed).length, broken: rows.length - finished.length, requests: sum(finished.map((row) => row.requests)), input: sum(finished.map((row) => row.input)) };
};

const failRate = (cell: Tally): number => (cell.n === 0 ? 0 : 1 - cell.passed / cell.n);

/** True when the cell fails more often than the allowed rate, by a one-sided exact binomial test. */
const failsBeyond = (cell: Tally, thresholds: Thresholds): boolean => {
  const fails = cell.n - cell.passed;
  if (cell.n === 0 || fails <= thresholds.failRate * cell.n) return false;
  return chanceOfFailures(cell.n, fails, thresholds.failRate) < thresholds.alpha;
};

const share = (cell: Tally): string => `${cell.passed}/${cell.n}`;

const byRun = <Row extends { readonly run: string }>(rows: readonly Row[]): readonly Row[] => rows.toSorted((left, right) => byText(left.run, right.run));

const NO_PROSE = "\u0000none";
const armKey = (scenario: string, arm: string): string => `${scenario}\u0000${arm}`;

interface Current {
  /** The prose digest each arm of each scenario used in its newest run. */
  readonly prose: ReadonlyMap<string, string>;
  /** The scorer version of each scenario's newest run. Verdicts from different scorers are never pooled. */
  readonly scorer: ReadonlyMap<string, string>;
}

const currentOf = (trials: readonly TrialRow[]): Current => {
  const oldestFirst = byRun(trials);
  return {
    prose: new Map(oldestFirst.map((row) => [armKey(row.scenario, row.arm), row.prose.unwrapOr(NO_PROSE)] as const)),
    scorer: new Map(oldestFirst.map((row) => [row.scenario, row.scorer] as const)),
  };
};

/** The trials that used the current prose and scorer of their scenario. */
export const currentTrials = (trials: readonly TrialRow[]): readonly TrialRow[] => {
  const current = currentOf(trials);
  return trials.filter((row) => row.prose.unwrapOr(NO_PROSE) === current.prose.get(armKey(row.scenario, row.arm)) && row.scorer === current.scorer.get(row.scenario));
};

interface Where {
  readonly model: Maybe<string>;
  readonly arm: Maybe<string>;
  readonly case: Maybe<string>;
}

const ANY: Where = { model: Maybe.nothing(), arm: Maybe.nothing(), case: Maybe.nothing() };
const is = (wanted: Maybe<string>, value: string): boolean => wanted.match({ some: (present) => present === value, nothing: () => true });

const merged = (rows: readonly TrialRow[], where: Where): Tally => tallyOf(rows.filter((row) => is(where.model, row.model) && is(where.arm, row.arm) && is(where.case, row.case)));

export interface TrialFindings {
  readonly findings: readonly Finding[];
  readonly gains: readonly string[];
  readonly noiseFloor: readonly string[];
  readonly notEnoughTrials: readonly string[];
}

interface CaseArms {
  readonly control: Tally;
  readonly candidate: Tally;
  readonly both: Tally;
}

const scenarioFindings = (scenario: string, rows: readonly TrialRow[], sameProse: boolean, thresholds: Thresholds, baseline: Maybe<Measured>): TrialFindings => {
  const models = sortedTexts(rows.map((row) => row.model));
  const cases = sortedTexts(rows.map((row) => row.case));
  // Trials with no control arm come from single-arm runs: they are judged against the baseline, and each case as one sample.
  const single = !rows.some((row) => row.arm === "control");
  const dropped: string[] = [];
  const found: Finding[] = [];
  const gains: string[] = [];
  const floor: string[] = [];
  const thin: string[] = [];
  const worse: string[] = [];
  const better: string[] = [];
  const errorsOnOneModelAlone = (model: string, candidate: Tally): readonly Finding[] => {
    const total = candidate.n + candidate.broken;
    const others = models.filter((other) => other !== model).map((other) => merged(rows, { ...ANY, model: Maybe.some(other), arm: Maybe.some("candidate") }));
    const othersClean = others.every((other) => other.broken <= thresholds.cleanRate * (other.n + other.broken));
    return total >= thresholds.minTrials && candidate.broken / total > thresholds.failRate && others.length > 0 && othersClean
      ? [finding("E", scenario, model, `${scenario}: only ${model} hits errors or timeouts`, [`${model}: ${candidate.broken} of ${total} trials did not finish`])]
      : [];
  };
  for (const model of models) {
    const control = merged(rows, { ...ANY, model: Maybe.some(model), arm: Maybe.some("control") });
    const candidate = merged(rows, { ...ANY, model: Maybe.some(model), arm: Maybe.some("candidate") });
    if (single) {
      // Main's pooled pass rate against the rate the baseline file holds for this model.
      const measured = baseline.andThen((base) => Maybe.fromNullable(base.paired.get(scenario))).andThen((byModel) => Maybe.fromNullable(byModel.get(model))).andThen((arms) => Maybe.fromNullable(arms.get("candidate")));
      if (measured.isSome()) {
        const before = measured.value;
        const against = `${model}: baseline ${before.passed}/${before.trials}, main ${share(candidate)}`;
        if (Math.min(before.trials, candidate.n) < thresholds.minTrials) thin.push(`${scenario} ${against} (needs ${thresholds.minTrials} on each side)`);
        else if (chanceOfGap(before.passed, before.trials, candidate.passed, candidate.n) < thresholds.alpha) dropped.push(against);
        else if (chanceOfGap(candidate.passed, candidate.n, before.passed, before.trials) < thresholds.alpha) gains.push(`${scenario}: main passes more often than the baseline. ${against}`);
        const requests = before.meanRequests.filter((mean) => mean > 0 && candidate.n >= thresholds.minTrials && candidate.requests > 0);
        if (requests.isSome()) {
          const after = candidate.requests / candidate.n;
          const cost = `${model}: ${requests.value.toFixed(1)} requests a trial at the baseline, ${after.toFixed(1)} on main`;
          if (after > requests.value * (1 + thresholds.costGap)) found.push(finding("H", scenario, model, `${scenario}: main needs more model requests than the baseline on ${model}`, [cost]));
          else if (after < requests.value * (1 - thresholds.costGap)) gains.push(`${scenario}: fewer requests. ${cost}`);
        }
      }
      found.push(...errorsOnOneModelAlone(model, candidate));
      continue;
    }
    const line = `${model}: control ${share(control)}, candidate ${share(candidate)}`;
    if (Math.min(control.n, candidate.n) < thresholds.minTrials) {
      thin.push(`${scenario} ${line} (needs ${thresholds.minTrials} per arm)`);
      continue;
    }
    if (sameProse) {
      floor.push(`${scenario} ${line}, same prose in both arms`);
      continue;
    }
    if (chanceOfGap(control.passed, control.n, candidate.passed, candidate.n) < thresholds.alpha) worse.push(line);
    if (chanceOfGap(candidate.passed, candidate.n, control.passed, control.n) < thresholds.alpha) better.push(line);
    if (control.requests > 0 && candidate.requests > 0) {
      const before = control.requests / control.n;
      const after = candidate.requests / candidate.n;
      const cost = `${model}: ${before.toFixed(1)} requests a trial on the control, ${after.toFixed(1)} on the candidate`;
      if (after > before * (1 + thresholds.costGap)) found.push(finding("H", scenario, model, `${scenario}: the new prose needs more model requests on ${model}`, [cost]));
      else if (after < before * (1 - thresholds.costGap)) gains.push(`${scenario}: fewer requests. ${cost}`);
    }
    found.push(...errorsOnOneModelAlone(model, candidate));
  }
  if (dropped.length > 0) {
    const head = Maybe.fromNullable(byRun(rows).findLast((row) => row.commit.isSome())).andThen((row) => row.commit).unwrapOr("<main's head>");
    const control = baseline.andThen((base) => base.commit).unwrapOr("<the baseline commit>");
    found.push(
      finding("C", scenario, "baseline", `${scenario}: main passes less often than the baseline ${dropped.length > 1 ? "on two or more models" : "on one model so far"}`, [...dropped, `Confirm with a paired trial, which the suite does not start itself: ${confirmCommand(scenario, head, control)}`]),
    );
  }
  if (worse.length > 0) found.push(finding("C", scenario, "prose", `${scenario}: the new prose is worse than the control ${worse.length > 1 ? "on two or more models" : "on one model so far"}`, worse));
  if (better.length > 1) gains.push(`${scenario}: the new prose is better beyond chance. ${better.join("; ")}`);

  for (const caseName of cases) {
    const inCase = rows.filter((row) => row.case === caseName);
    // A model is judged on a case once its two arms together hold enough trials.
    const perModel = models.map((model): readonly [string, CaseArms] => [
      model,
      { control: merged(inCase, { ...ANY, model: Maybe.some(model), arm: Maybe.some("control") }), candidate: merged(inCase, { ...ANY, model: Maybe.some(model), arm: Maybe.some("candidate") }), both: merged(inCase, { ...ANY, model: Maybe.some(model) }) },
    ]);
    const ready = perModel.filter(([, arms]) => arms.both.n >= thresholds.minTrials);
    const unjudged = perModel.filter(([, arms]) => arms.both.n < thresholds.minTrials && arms.both.n > 0);
    const evidence = [
      ...ready.map(([model, arms]) => (single ? `${model}: ${share(arms.both)}` : `${model}: control ${share(arms.control)}, candidate ${share(arms.candidate)}`)),
      ...(unjudged.length > 0 ? [`Too few trials to judge: ${unjudged.map(([model, arms]) => `${model} ${share(arms.both)}`).join(", ")}`] : []),
    ];
    const failsEverywhere = ready.every(([, arms]) => (single ? failsBeyond(arms.both, thresholds) : failsBeyond(arms.control, thresholds) && failsBeyond(arms.candidate, thresholds)));
    if (ready.length > 1 && unjudged.length === 0 && failsEverywhere) {
      found.push(finding("A", scenario, caseName, `${scenario}/${caseName}: fails on every model${single ? "" : " and both prose versions"}`, evidence));
      continue;
    }
    // With the same prose in both arms the two arms are one sample; otherwise the candidate is judged.
    const oneSample = sameProse || single;
    const judged = ready.map(([model, arms]) => ({ model, control: arms.control, cell: oneSample ? arms.both : arms.candidate }));
    const strong = judged.filter((each) => thresholds.strong.includes(each.model));
    const failing = judged.filter((each) => !thresholds.strong.includes(each.model) && failsBeyond(each.cell, thresholds));
    const who = `${failing.map((each) => each.model).join(", ")}${failing.length === 1 ? " fails it" : " fail it"}`;
    const everything = tallyOf(inCase);
    if (strong.length > 0 && failing.length > 0 && strong.every((each) => failRate(each.cell) < thresholds.cleanRate)) {
      found.push(finding("B", scenario, caseName, `${scenario}/${caseName}: ${who}, the strong models pass`, evidence));
    } else if (failing.length > 0 && strong.length === 0 && (oneSample || failing.every((each) => failsBeyond(each.control, thresholds)))) {
      // Whether this is class A or B is not known until a strong model has enough trials.
      // A case that fails on the candidate prose only is a regression, which class C reports.
      found.push({ ...finding("B", scenario, caseName, `${scenario}/${caseName}: ${who}, no strong model is judged yet`, evidence), proposal: "Run a strong model on this case until it has enough trials, then read this again." });
    } else if (everything.n >= thresholds.deadTrials && everything.passed === everything.n) {
      found.push(finding("D", scenario, caseName, `${scenario}/${caseName}: has never failed`, [`${everything.n} trials across ${models.length} models, no failure`]));
    }
  }
  return { findings: found, gains, noiseFloor: floor, notEnoughTrials: thin };
};

/** The findings the trials alone give. `current` is the trials that used the current prose and scorer. */
export const trialFindings = (trials: readonly TrialRow[], thresholds: Thresholds, baseline: Maybe<Measured>): TrialFindings => {
  const current = currentTrials(trials);
  const prose = currentOf(trials).prose;
  const parts = sortedTexts(current.map((row) => row.scenario)).map((scenario) =>
    scenarioFindings(scenario, current.filter((row) => row.scenario === scenario), prose.get(armKey(scenario, "control")) === prose.get(armKey(scenario, "candidate")), thresholds, baseline),
  );
  return { findings: parts.flatMap((part) => part.findings), gains: parts.flatMap((part) => part.gains), noiseFloor: parts.flatMap((part) => part.noiseFloor), notEnoughTrials: parts.flatMap((part) => part.notEnoughTrials) };
};

/** Each distinct text with how often it occurs, most frequent first; ties keep the order of first appearance. */
const mostCommon = (items: readonly string[]): readonly (readonly [string, number])[] => {
  const counts = new Map<string, number>();
  for (const item of items) counts.set(item, Maybe.fromNullable(counts.get(item)).unwrapOr(0) + 1);
  return [...counts].toSorted(([, left], [, right]) => right - left);
};

const counted = (pairs: readonly (readonly [string, number])[]): string => pairs.map(([name, count]) => `${name} ${count}`).join(", ");

interface ReasonGroup {
  readonly scenario: string;
  readonly arm: string;
  readonly case: string;
  readonly reasons: readonly string[];
}

/** Why the trials that did not pass strictly failed, by the scorer, grouped in the order each group first appears. */
const reasonGroups = (current: readonly TrialRow[]): readonly ReasonGroup[] => {
  const groups = new Map<string, ReasonGroup>();
  for (const row of current) {
    if (row.status === "ok" || row.reason.isNothing()) continue;
    const key = [row.scenario, row.arm, row.case].join("\u0000");
    const group = Maybe.fromNullable(groups.get(key)).unwrapOr({ scenario: row.scenario, arm: row.arm, case: row.case, reasons: [] });
    groups.set(key, { ...group, reasons: [...group.reasons, row.reason.value] });
  }
  return [...groups.values()];
};

const reasonsIn = (groups: readonly ReasonGroup[], scenario: string, arm: Maybe<string>, caseName: Maybe<string>): string =>
  counted(mostCommon(groups.filter((group) => group.scenario === scenario && is(arm, group.arm) && is(caseName, group.case)).flatMap((group) => group.reasons)));

const subjectOf = (item: Finding): string => item.id.split(":").slice(2).join(":");

const withReasons = (item: Finding, groups: readonly ReasonGroup[]): Finding => {
  const candidate = Maybe.some("candidate");
  const line = item.class === "A" ? reasonsIn(groups, item.scenario, Maybe.nothing(), Maybe.some(subjectOf(item))) : item.class === "B" ? reasonsIn(groups, item.scenario, candidate, Maybe.some(subjectOf(item))) : item.class === "C" ? reasonsIn(groups, item.scenario, candidate, Maybe.nothing()) : "";
  return line === "" ? item : { ...item, evidence: [...item.evidence, `Why the failed trials failed, by the scorer: ${line}`] };
};

const workaroundFindings = (current: readonly TrialRow[], labels: ReadonlyMap<string, Label>, thresholds: Thresholds): readonly Finding[] => {
  const labelled = current.flatMap((row) => row.file.andThen((file) => Maybe.fromNullable(labels.get(file)).map((label) => ({ row, label, file }))).match({ some: (present) => [present], nothing: () => [] }));
  return sortedTexts(labelled.map((each) => each.row.scenario)).flatMap((scenario) => {
    const inScenario = labelled.filter((each) => each.row.scenario === scenario);
    const hits = inScenario.filter((each) => each.label.workaround);
    if (hits.length < thresholds.workarounds) return [];
    const where = mostCommon(hits.map((hit) => `${hit.row.model} on ${hit.row.case}`)).slice(0, 6);
    const surest = hits.toSorted((left, right) => right.label.probability - left.label.probability).slice(0, 3);
    return [
      finding("G", scenario, "workaround", `${scenario}: agents said they worked around a rule`, [
        `${hits.length} of ${inScenario.length} labelled trials: ${counted(where)}`,
        `${hits.filter((hit) => hit.row.passed).length} of them passed the scorer anyway`,
        ...surest.map((hit) => `${hit.file} (probability ${hit.label.probability})`),
      ]),
    ];
  });
};

const NOT_PASSING: readonly string[] = ["fail", "timeout", "warn"];
const NOT_JUDGED: readonly string[] = ["skipped", "stale"];
const short = (commit: string): string => commit.slice(0, 9);

/** The commits on which `results` holds more than one value, in the order each commit first appears. */
const flipped = <Row extends { readonly commit: string }>(rows: readonly Row[], result: (row: Row) => boolean): readonly string[] =>
  [...new Set(rows.map((row) => row.commit))].filter((commit) => new Set(rows.filter((row) => row.commit === commit).map(result)).size > 1);

export const stepFindings = (steps: readonly StepRow[], checks: readonly CheckRow[]): readonly Finding[] => {
  const ran = byRun(steps).filter((row) => !NOT_JUDGED.includes(row.status));
  const fromSteps = sortedTexts(ran.map((row) => row.name)).flatMap((name) => {
    const rows = ran.filter((row) => row.name === name);
    const failingNow = Maybe.fromNullable(rows.at(-1))
      .filter((last) => NOT_PASSING.includes(last.status))
      .map((last) => {
        const sinceLastPass = rows.toReversed().findIndex((row) => !NOT_PASSING.includes(row.status));
        const streak = sinceLastPass < 0 ? rows.length : sinceLastPass;
        return finding("R", "suite", name, `${name} is ${last.status} on main`, [`${streak} run(s) in a row, last ${last.run} at ${short(last.commit)}`, last.detail.slice(0, 200)]);
      });
    const flips = flipped(rows, (row) => row.status === "pass");
    return [
      ...failingNow.match({ some: (item) => [item], nothing: () => [] }),
      ...(flips.length > 0 ? [finding("F", "suite", name, `${name} gave different results on the same commit`, [`commits: ${flips.map(short).join(", ")}`])] : []),
    ];
  });
  const fromChecks = sortedTexts(checks.map((row) => row.check)).flatMap((check) => {
    const flips = flipped(checks.filter((row) => row.check === check), (row) => row.passed).toSorted(byText);
    return flips.length === 0 ? [] : [finding("F", "installed run", check, `installed-run check ${check} flipped on commit${flips.length > 1 ? "s" : ""} ${flips.map(short).join(", ")}`, [])];
  });
  return [...fromSteps, ...fromChecks];
};

export interface Classified {
  readonly findings: readonly Finding[];
  readonly gains: readonly string[];
  readonly noiseFloor: readonly string[];
  readonly notEnoughTrials: readonly string[];
  /** Why trials failed, by the scorer, for each case and arm with three or more failures. */
  readonly failureReasons: readonly string[];
}

export interface Pooled {
  readonly trials: readonly TrialRow[];
  readonly steps: readonly StepRow[];
  readonly checks: readonly CheckRow[];
  /** By the trial's file, as the record store names it. */
  readonly labels: ReadonlyMap<string, Label>;
  /** What the baseline file holds, which main's pass rates are compared with. Nothing when there is no baseline file. */
  readonly baseline: Maybe<Measured>;
}

export const classify = (pooled: Pooled, thresholds: Thresholds): Classified => {
  const fromTrials = trialFindings(pooled.trials, thresholds, pooled.baseline);
  const current = currentTrials(pooled.trials);
  const groups = reasonGroups(current);
  const findings = [...fromTrials.findings.map((item) => withReasons(item, groups)), ...workaroundFindings(current, pooled.labels, thresholds), ...stepFindings(pooled.steps, pooled.checks)];
  const order = (item: Finding): number => CLASS_ORDER.indexOf(item.class);
  return {
    findings: findings.toSorted((left, right) => order(left) - order(right) || byText(left.id, right.id)),
    gains: fromTrials.gains,
    noiseFloor: fromTrials.noiseFloor,
    notEnoughTrials: fromTrials.notEnoughTrials,
    failureReasons: groups
      .filter((group) => group.reasons.length >= 3)
      .toSorted((left, right) => byText(left.scenario, right.scenario) || byText(left.arm, right.arm) || byText(left.case, right.case))
      .map((group) => `${group.scenario}/${group.case}, ${group.arm}: ${counted(mostCommon(group.reasons))}`),
  };
};
