// Compares two arms that answered the same packets, graded by the same key: each arm's accuracy and
// false clearances, where the two disagree, what each used, and what asking one first would give.

import { unreachable } from "../../kernel/defect.ts";
import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import { type AnswerKey, type KeyRow, type Split, SPLITS, keyDigest } from "./answer-key.ts";
import type { ArmIdentity } from "./arm.ts";
import type { Decision, UsageCounter } from "./decision.ts";
import type { Hashes } from "./hashes.ts";
import { type RunRecord, decisionFor } from "./run-record.ts";
import { type Routing, type Summary, simulateRouting, summarise } from "./statistics.ts";

export const SPLIT_CHOICES = [...SPLITS, "all"] as const;
export type SplitChoice = (typeof SPLIT_CHOICES)[number];
export const parseSplitChoice = (value: string): Maybe<SplitChoice> => Maybe.fromNullable(SPLIT_CHOICES.find((choice) => choice === value));

export const DEFAULT_THRESHOLD = 0.9;

export const PAIRED_OUTCOMES = ["both_correct", "only_a_correct", "only_b_correct", "both_wrong"] as const;
export type ScenarioOutcome = (typeof PAIRED_OUTCOMES)[number];

export interface OutcomeCount {
  readonly outcome: ScenarioOutcome;
  readonly cases: number;
}

export interface Panel {
  /** `all`, or `corpus:` and the name of a case file. */
  readonly name: string;
  readonly a: Summary;
  readonly b: Summary;
  /** Only the outcomes that happened, in the order first met. */
  readonly pairedCorrectness: readonly OutcomeCount[];
}

export interface Usage {
  /** Each counter added up over the cases, and the number of cases that reported it. */
  readonly totalsOnSuccess: readonly UsageCounter[];
  readonly casesReportingEachCounter: readonly UsageCounter[];
  readonly recordedAttempts: number;
  readonly failedOrIncompleteAttempts: number;
}

export interface SplitReport {
  readonly split: Split;
  readonly panels: readonly Panel[];
  readonly usageA: Usage;
  readonly usageB: Usage;
  /** The case ids on which the two arms gave different answers. */
  readonly disagreementIds: readonly string[];
  readonly simulatedAThenB: Routing;
  readonly simulatedBThenA: Routing;
}

export interface Comparison {
  readonly a: ArmIdentity;
  readonly b: ArmIdentity;
  readonly threshold: number;
  readonly splits: readonly SplitReport[];
}

export type ArmName = "a" | "b";

export type ComparisonError =
  | { readonly kind: "threshold-out-of-range"; readonly threshold: number }
  /** The run answered a different packets file than the key grades. */
  | { readonly kind: "packets-differ"; readonly arm: ArmName }
  | { readonly kind: "answer-key-changed"; readonly arm: ArmName }
  | { readonly kind: "run-incomplete"; readonly arm: ArmName; readonly undecided: number; readonly unexpected: number }
  | { readonly kind: "split-empty"; readonly split: Split };

export const describeComparisonError = (error: ComparisonError): string => {
  switch (error.kind) {
    case "threshold-out-of-range":
      return `invalid routing threshold ${error.threshold}: it must be from 0 to 1`;
    case "packets-differ":
      return `packet manifest differs: run ${error.arm} answered other packets than this key grades`;
    case "answer-key-changed":
      return `answer key has changed since run ${error.arm} was collected`;
    case "run-incomplete":
      return `run incomplete or contains unexpected cases: run ${error.arm} lacks ${error.undecided} of the key's cases and holds ${error.unexpected} the key does not`;
    case "split-empty":
      return `empty ${error.split} split`;
    default:
      return unreachable(error, "describeComparisonError");
  }
};

/** A case with the answers both arms gave. */
interface Answered {
  readonly row: KeyRow;
  readonly a: Decision;
  readonly b: Decision;
}

const checkRun = (arm: ArmName, run: RunRecord, key: AnswerKey, digest: string): Result<RunRecord, ComparisonError> => {
  if (run.arm.suite !== key.suite) return Result.err({ kind: "packets-differ", arm });
  if (run.arm.keyDigest !== digest) return Result.err({ kind: "answer-key-changed", arm });
  const keyed = new Set(key.rows.map((row) => row.packetId));
  const undecided = key.rows.filter((row) => decisionFor(run, row.packetId).isNothing()).length;
  const unexpected = run.results.filter((result) => !keyed.has(result.packetId)).length;
  return undecided === 0 && unexpected === 0 ? Result.ok(run) : Result.err({ kind: "run-incomplete", arm, undecided, unexpected });
};

const answered = (key: AnswerKey, a: RunRecord, b: RunRecord): readonly Answered[] =>
  key.rows.flatMap((row) =>
    decisionFor(a, row.packetId)
      .andThen((first) => decisionFor(b, row.packetId).map((second) => ({ row, a: first, b: second })))
      .match({ some: (entry) => [entry], nothing: () => [] }),
  );

const outcomeOf = (entry: Answered): ScenarioOutcome => {
  const aRight = entry.a.label === entry.row.expected;
  const bRight = entry.b.label === entry.row.expected;
  if (aRight) return bRight ? "both_correct" : "only_a_correct";
  return bRight ? "only_b_correct" : "both_wrong";
};

const pairedCorrectness = (cases: readonly Answered[]): readonly OutcomeCount[] => {
  const outcomes = cases.map(outcomeOf);
  return [...new Set(outcomes)].map((outcome) => ({ outcome, cases: outcomes.filter((each) => each === outcome).length }));
};

const panel = (name: string, cases: readonly Answered[]): Panel => ({
  name,
  a: summarise(cases.map((entry) => ({ expected: entry.row.expected, decision: entry.a }))),
  b: summarise(cases.map((entry) => ({ expected: entry.row.expected, decision: entry.b }))),
  pairedCorrectness: pairedCorrectness(cases),
});

const panelsOf = (cases: readonly Answered[]): readonly Panel[] => {
  const corpora = [...new Set(cases.map((entry) => entry.row.corpus))].toSorted();
  return [panel("all", cases), ...corpora.map((corpus) => panel(`corpus:${corpus}`, cases.filter((entry) => entry.row.corpus === corpus)))];
};

/** What an arm used on a set of packets: its counters over the answers kept, and its attempts, failed ones included. */
export const usageOf = (run: RunRecord, packetIds: readonly string[]): Usage => {
  const wanted = new Set(packetIds);
  const counters = packetIds.flatMap((packetId) => decisionFor(run, packetId).match({ some: (decision) => [...decision.usage], nothing: () => [] }));
  const names = [...new Set(counters.map((counter) => counter.name))];
  const named = (name: string): readonly UsageCounter[] => counters.filter((counter) => counter.name === name);
  const attempts = run.attempts.filter((attempt) => wanted.has(attempt.packetId));
  return {
    totalsOnSuccess: names.map((name) => ({ name, value: named(name).reduce((total, counter) => total + counter.value, 0) })),
    casesReportingEachCounter: names.map((name) => ({ name, value: named(name).length })),
    recordedAttempts: attempts.length,
    failedOrIncompleteAttempts: attempts.filter((attempt) => attempt.status !== "ok").length,
  };
};

const splitReport = (split: Split, all: readonly Answered[], a: RunRecord, b: RunRecord, threshold: number): Result<SplitReport, ComparisonError> => {
  const cases = all.filter((entry) => entry.row.split === split);
  if (cases.length === 0) return Result.err({ kind: "split-empty", split });
  const packetIds = cases.map((entry) => entry.row.packetId);
  return Result.ok({
    split,
    panels: panelsOf(cases),
    usageA: usageOf(a, packetIds),
    usageB: usageOf(b, packetIds),
    disagreementIds: cases.filter((entry) => entry.a.label !== entry.b.label).map((entry) => entry.row.caseId),
    simulatedAThenB: simulateRouting(cases.map((entry) => ({ expected: entry.row.expected, first: entry.a, fallback: entry.b })), threshold),
    simulatedBThenA: simulateRouting(cases.map((entry) => ({ expected: entry.row.expected, first: entry.b, fallback: entry.a })), threshold),
  });
};

export const compareArms = (key: AnswerKey, a: RunRecord, b: RunRecord, threshold: number, choice: SplitChoice, hashes: Hashes): Result<Comparison, ComparisonError> => {
  if (!(Number.isFinite(threshold) && threshold >= 0 && threshold <= 1)) return Result.err({ kind: "threshold-out-of-range", threshold });
  const digest = keyDigest(key.rows, hashes);
  const splits: readonly Split[] = choice === "all" ? SPLITS : [choice];
  return checkRun("a", a, key, digest)
    .andThen(() => checkRun("b", b, key, digest))
    .andThen(() => Result.all(splits.map((split) => splitReport(split, answered(key, a, b), a, b, threshold))))
    .map((reports) => ({ a: a.arm, b: b.arm, threshold, splits: reports }));
};
