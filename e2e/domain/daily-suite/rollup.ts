// The weekly roll-up: what the record store holds for one ISO week of runs against main, what
// moved against the four weeks before it, and how much results varied on identical commits. It
// reads every row the store holds, where the findings read fourteen days, and it calls no model.
//
// The trend rule. A share this week (trials passed, runs without a deterministic red, a gate's
// passes) is compared with the same share pooled over the four weeks before. A move is stated only
// when each side holds at least TREND_MIN outcomes and a one-sided Fisher exact test puts the
// chance of a gap this large below TREND_ALPHA / 2 in that direction, so the two directions
// together keep to TREND_ALPHA. With fewer outcomes the roll-up says there are too few. Pass rates
// are compared within one scorer version: verdicts from different scorers are never pooled.

import { Maybe } from "../../kernel/maybe.ts";
import type { DatedRow } from "./ledger.ts";
import { byText, groupedBy, present, sum } from "./loose.ts";
import { type GateOutcome, type InstalledRun, type PooledGate, type PooledRun, type PooledStep, type PooledTrial, type UsageRow, finished, installedRuns, isDeterministicRed, isRed, tallyOf } from "./pooled-records.ts";
import { DAY_MS, dateOf, isoWeekOf, weekdayOf } from "./run-stamp.ts";
import { chanceOfGap } from "./statistics.ts";
import { RED_CAUSES, type RedCause } from "./summary.ts";

export const TREND_WEEKS = 4;
export const TREND_MIN = 10;
export const TREND_ALPHA = 0.05;

const WEEK_MS = 7 * DAY_MS;

/** Monday 00:00 UTC of the ISO week a time falls in. */
export const weekStartOf = (epochMs: number): number => Math.floor(epochMs / DAY_MS) * DAY_MS - (weekdayOf(epochMs) - 1) * DAY_MS;

export interface RollupInputs {
  readonly runs: readonly PooledRun[];
  readonly steps: readonly PooledStep[];
  readonly trials: readonly PooledTrial[];
  readonly gates: readonly PooledGate[];
  readonly usage: readonly UsageRow[];
  readonly ledger: readonly DatedRow[];
}

/** The start of every week the store holds a row for, oldest first. */
export const weeksIn = (inputs: RollupInputs): readonly number[] =>
  [...new Set([...inputs.runs, ...inputs.steps, ...inputs.trials, ...inputs.gates, ...inputs.usage].map((row) => weekStartOf(row.began)))].toSorted((left, right) => left - right);

/** So many good outcomes of so many. */
export interface Share {
  readonly good: number;
  readonly of: number;
}

export type Move = "down" | "up" | "steady" | "too-few";

export interface Compared {
  readonly subject: string;
  readonly now: Share;
  readonly before: Share;
  readonly move: Move;
  /** The chance of a gap this large in the direction named. Nothing when no direction is named. */
  readonly chance: Maybe<number>;
}

export const compared = (subject: string, now: Share, before: Share): Compared => {
  if (now.of < TREND_MIN || before.of < TREND_MIN) return { subject, now, before, move: "too-few", chance: Maybe.nothing() };
  const down = chanceOfGap(before.good, before.of, now.good, now.of);
  const up = chanceOfGap(now.good, now.of, before.good, before.of);
  if (down < TREND_ALPHA / 2) return { subject, now, before, move: "down", chance: Maybe.some(down) };
  if (up < TREND_ALPHA / 2) return { subject, now, before, move: "up", chance: Maybe.some(up) };
  return { subject, now, before, move: "steady", chance: Maybe.nothing() };
};

export interface RunCounts {
  readonly total: number;
  readonly daily: number;
  readonly local: number;
  readonly red: number;
  /** Red on a cause the operator is told of at once. */
  readonly deterministicRed: number;
  /** Red on a scenario's pass rate and nothing else. */
  readonly passRateOnlyRed: number;
  readonly byCause: readonly (readonly [RedCause, number])[];
  /** Runs from before runs.jsonl was kept, whose only known cause is a failed step. */
  readonly fromSteps: number;
}

export interface PassRate {
  readonly scenario: string;
  readonly model: string;
  readonly trials: number;
  readonly passed: number;
  readonly errors: number;
}

export interface InstalledResult extends InstalledRun {
  readonly pass: number;
  readonly fail: number;
  readonly unscorable: number;
}

export interface GateCount {
  readonly step: string;
  readonly check: string;
  readonly pass: number;
  readonly fail: number;
  readonly unscorable: number;
}

export interface LedgerChange {
  readonly counter: string;
  /** The value at the last commit measured before the week. Nothing when the ledger holds none. */
  readonly before: Maybe<number>;
  readonly after: number;
}

export interface PassRateTrend extends Compared {
  /** Trials in the five weeks that another scorer version judged, and that are left out. */
  readonly otherScorer: number;
}

export interface Trend {
  readonly passRates: readonly PassRateTrend[];
  /** Runs without a deterministic red, of all runs. */
  readonly runs: Compared;
  /** The gates with enough outcomes on each side to compare. */
  readonly gates: readonly Compared[];
  readonly gatesWithTooFew: number;
  readonly tokensNow: number;
  /** The tokens of each of the four weeks before, oldest first. */
  readonly tokensBefore: readonly number[];
}

export interface RepeatedPassRate {
  readonly scenario: string;
  readonly model: string;
  readonly commit: string;
  readonly runs: number;
  readonly trials: number;
  readonly passed: number;
  /** The lowest and the highest pass rate any one of the runs gave. */
  readonly lowest: number;
  readonly highest: number;
}

export interface RepeatedGate {
  readonly step: string;
  readonly check: string;
  readonly commit: string;
  readonly pass: number;
  readonly fail: number;
}

export interface Noise {
  /** Each scenario, model and commit that more than one run tried, widest spread first. */
  readonly passRates: readonly RepeatedPassRate[];
  /** Gates judged more than once on one commit. */
  readonly gatesRepeated: number;
  /** Those that both passed and failed there. */
  readonly gatesFlipped: readonly RepeatedGate[];
}

export interface WeekRollup {
  /** 2026-W53 */
  readonly week: string;
  /** The week's Monday and Sunday, as dates in UTC. */
  readonly from: string;
  readonly to: string;
  readonly runs: RunCounts;
  readonly passRates: readonly PassRate[];
  readonly installed: readonly InstalledResult[];
  readonly gates: readonly GateCount[];
  readonly tokens: number;
  readonly tokensByStep: readonly (readonly [string, number])[];
  /** Commits the size ledger measured in the week. */
  readonly ledgerCommits: number;
  readonly ledger: readonly LedgerChange[];
  readonly trend: Trend;
  readonly noise: Noise;
}

const SEPARATOR = "\u0000";

const between = <Row extends { readonly began: number }>(rows: readonly Row[], from: number, to: number): readonly Row[] => rows.filter((row) => row.began >= from && row.began < to);

const count = (gates: readonly PooledGate[], outcome: GateOutcome): number => gates.filter((gate) => gate.outcome === outcome).length;

const runCounts = (runs: readonly PooledRun[]): RunCounts => ({
  total: runs.length,
  daily: runs.filter((run) => run.cadence === "daily").length,
  local: runs.filter((run) => run.cadence === "local").length,
  red: runs.filter(isRed).length,
  deterministicRed: runs.filter(isDeterministicRed).length,
  passRateOnlyRed: runs.filter((run) => isRed(run) && !isDeterministicRed(run)).length,
  byCause: RED_CAUSES.map((cause) => [cause, runs.filter((run) => run.causes.includes(cause)).length] as const),
  fromSteps: runs.filter((run) => run.fromSteps).length,
});

const pairKey = (trial: PooledTrial): string => `${trial.scenario}${SEPARATOR}${trial.model}`;

const passRates = (trials: readonly PooledTrial[]): readonly PassRate[] =>
  [...groupedBy(trials, pairKey)]
    .toSorted(([left], [right]) => byText(left, right))
    .flatMap(([, group]) => present(Maybe.first(group)).map((first) => ({ scenario: first.scenario, model: first.model, ...tallyOf(group) })));

const gateKey = (gate: PooledGate): string => `${gate.step}${SEPARATOR}${gate.check}`;

const gateCounts = (gates: readonly PooledGate[]): readonly GateCount[] =>
  [...groupedBy(gates, gateKey)]
    .toSorted(([left], [right]) => byText(left, right))
    .flatMap(([, group]) => present(Maybe.first(group)).map((first) => ({ step: first.step, check: first.check, pass: count(group, "pass"), fail: count(group, "fail"), unscorable: count(group, "unscorable") })));

const installedResults = (steps: readonly PooledStep[], gates: readonly PooledGate[]): readonly InstalledResult[] =>
  installedRuns(steps)
    .toSorted((left, right) => byText(left.run + left.step, right.run + right.step))
    .map((installed) => {
      const own = gates.filter((gate) => gate.run === installed.run && gate.step === installed.step);
      return { ...installed, pass: count(own, "pass"), fail: count(own, "fail"), unscorable: count(own, "unscorable") };
    });

const tokensByStep = (usage: readonly UsageRow[]): readonly (readonly [string, number])[] =>
  [...groupedBy(usage, (row) => row.step)].map(([step, rows]) => [step, sum(rows.map((row) => row.tokens))] as const).toSorted(([left], [right]) => byText(left, right));

/** The counters a week's ledger change is shown for. */
export const LEDGER_SHOWN = ["skill_md_bytes", "skills_markdown_bytes", "cli_lib_bytes", "legacy_js_modules"] as const;

const ledgerChange = (ledger: readonly DatedRow[], from: string, to: string): { readonly commits: number; readonly changes: readonly LedgerChange[] } => {
  const inWeek = ledger.filter((row) => row.date >= from && row.date <= to);
  const before = Maybe.fromNullable(ledger.filter((row) => row.date !== "" && row.date < from).at(-1));
  return {
    commits: new Set(inWeek.map((row) => row.commit)).size,
    changes: present(Maybe.fromNullable(inWeek.at(-1))).flatMap((last) => LEDGER_SHOWN.map((counter) => ({ counter, before: before.map((row) => row.counters[counter]), after: last.counters[counter] }))),
  };
};

const passRateTrend = (now: readonly PooledTrial[], before: readonly PooledTrial[]): readonly PassRateTrend[] =>
  [...groupedBy(now, pairKey)]
    .toSorted(([left], [right]) => byText(left, right))
    .flatMap(([key, group]) =>
      // The scorer of the pair's newest run this week is the one both sides are read by.
      present(Maybe.fromNullable(group.toSorted((left, right) => byText(left.run, right.run)).at(-1))).map((newest) => {
        const earlier = before.filter((trial) => pairKey(trial) === key);
        const sameScorer = (trial: PooledTrial): boolean => trial.scorer === newest.scorer;
        const share = (trials: readonly PooledTrial[]): Share => ({ good: tallyOf(trials.filter(sameScorer)).passed, of: tallyOf(trials.filter(sameScorer)).trials });
        return { ...compared(`${newest.scenario} on ${newest.model}`, share(group), share(earlier)), otherScorer: [...group, ...earlier].filter((trial) => finished(trial) && !sameScorer(trial)).length };
      }),
    );

const withoutDeterministicRed = (runs: readonly PooledRun[]): Share => ({ good: runs.filter((run) => !isDeterministicRed(run)).length, of: runs.length });

const judged = (gates: readonly PooledGate[]): Share => ({ good: count(gates, "pass"), of: count(gates, "pass") + count(gates, "fail") });

const trendOf = (inputs: RollupInputs, start: number): Trend => {
  const from = start - TREND_WEEKS * WEEK_MS;
  const gatesNow = groupedBy(between(inputs.gates, start, start + WEEK_MS), gateKey);
  const gatesBefore = between(inputs.gates, from, start);
  const gates = [...gatesNow]
    .toSorted(([left], [right]) => byText(left, right))
    .flatMap(([key, group]) => present(Maybe.first(group)).map((first) => compared(`${first.check} (${first.step})`, judged(group), judged(gatesBefore.filter((gate) => gateKey(gate) === key)))));
  return {
    passRates: passRateTrend(between(inputs.trials, start, start + WEEK_MS), between(inputs.trials, from, start)),
    runs: compared("runs without a deterministic red", withoutDeterministicRed(between(inputs.runs, start, start + WEEK_MS)), withoutDeterministicRed(between(inputs.runs, from, start))),
    gates: gates.filter((gate) => gate.move !== "too-few"),
    gatesWithTooFew: gates.filter((gate) => gate.move === "too-few").length,
    tokensNow: sum(between(inputs.usage, start, start + WEEK_MS).map((row) => row.tokens)),
    tokensBefore: Array.from({ length: TREND_WEEKS }, (_, index) => start - (TREND_WEEKS - index) * WEEK_MS).map((week) => sum(between(inputs.usage, week, week + WEEK_MS).map((row) => row.tokens))),
  };
};

const UNKNOWN_COMMIT = "unknown";

const repeatedPassRates = (trials: readonly PooledTrial[]): readonly RepeatedPassRate[] =>
  [...groupedBy(trials.filter(finished), (trial) => [trial.scenario, trial.model, trial.commit.unwrapOr(UNKNOWN_COMMIT), trial.scorer].join(SEPARATOR)).values()]
    .flatMap((group) => {
      const rates = [...groupedBy(group, (trial) => trial.run).values()].map((ofRun) => tallyOf(ofRun)).map((tally) => tally.passed / tally.trials);
      return present(Maybe.first(group))
        .filter(() => rates.length > 1)
        .map((first) => ({ scenario: first.scenario, model: first.model, commit: first.commit.unwrapOr(UNKNOWN_COMMIT), runs: rates.length, trials: group.length, passed: group.filter((trial) => trial.passed).length, lowest: Math.min(...rates), highest: Math.max(...rates) }));
    })
    .toSorted((left, right) => right.highest - right.lowest - (left.highest - left.lowest) || byText(`${left.scenario}${left.model}${left.commit}`, `${right.scenario}${right.model}${right.commit}`));

const noiseOf = (inputs: RollupInputs, start: number): Noise => {
  const from = start - TREND_WEEKS * WEEK_MS;
  const repeated = [...groupedBy(between(inputs.gates, from, start + WEEK_MS).filter((gate) => gate.outcome !== "unscorable"), (gate) => [gateKey(gate), gate.commit.unwrapOr(UNKNOWN_COMMIT)].join(SEPARATOR)).values()].filter(
    (group) => new Set(group.map((gate) => gate.run)).size > 1,
  );
  return {
    passRates: repeatedPassRates(between(inputs.trials, from, start + WEEK_MS)),
    gatesRepeated: repeated.length,
    gatesFlipped: repeated
      .flatMap((group) => present(Maybe.first(group)).map((first) => ({ step: first.step, check: first.check, commit: first.commit.unwrapOr(UNKNOWN_COMMIT), pass: count(group, "pass"), fail: count(group, "fail") })))
      .filter((gate) => gate.pass > 0 && gate.fail > 0)
      .toSorted((left, right) => byText(`${left.step}${left.check}${left.commit}`, `${right.step}${right.check}${right.commit}`)),
  };
};

/** The roll-up of the week that begins at `start`, a Monday at 00:00 UTC. */
export const rollupOf = (inputs: RollupInputs, start: number): WeekRollup => {
  const end = start + WEEK_MS;
  const from = dateOf(start);
  const to = dateOf(end - DAY_MS);
  const gates = between(inputs.gates, start, end);
  const usage = between(inputs.usage, start, end);
  const ledger = ledgerChange(inputs.ledger, from, to);
  return {
    week: isoWeekOf(start),
    from,
    to,
    runs: runCounts(between(inputs.runs, start, end)),
    passRates: passRates(between(inputs.trials, start, end)),
    installed: installedResults(between(inputs.steps, start, end), gates),
    gates: gateCounts(gates),
    tokens: sum(usage.map((row) => row.tokens)),
    tokensByStep: tokensByStep(usage),
    ledgerCommits: ledger.commits,
    ledger: ledger.changes,
    trend: trendOf(inputs, start),
    noise: noiseOf(inputs, start),
  };
};
