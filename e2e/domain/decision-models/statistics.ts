// The numbers a comparison reports for one arm over a set of cases. Every rate is a Maybe: Nothing
// means its denominator was zero, which the report writes as null.

import { Maybe } from "../../kernel/maybe.ts";
import type { Decision, LabelProbability } from "./decision.ts";
import { type Label, LABELS } from "./label.ts";

/** One case as graded: the answer expected and the answer an arm gave. */
export interface Graded {
  readonly expected: Label;
  readonly decision: Decision;
}

export type Confusion = Readonly<Record<Label, Readonly<Record<Label, number>>>>;

export interface Summary {
  readonly cases: number;
  readonly correct: number;
  readonly accuracy: Maybe<number>;
  /** The mean Brier score over the cases that came with probabilities. */
  readonly multiclassBrier: Maybe<number>;
  readonly casesWithProbabilities: number;
  /** Counts by expected answer, then by the answer given. */
  readonly confusion: Confusion;
  /** Cases answered `supported` whose expected answer was something else. */
  readonly falseClearances: number;
  /** False clearances as a share of the cases whose expected answer was not `supported`. */
  readonly falseClearRateAmongUnproved: Maybe<number>;
  /** False clearances as a share of every `supported` answer given. */
  readonly errorRateAmongClearances: Maybe<number>;
}

export const fraction = (numerator: number, denominator: number): Maybe<number> => (denominator === 0 ? Maybe.nothing() : Maybe.some(numerator / denominator));

const sum = (numbers: readonly number[]): number => numbers.reduce((total, number) => total + number, 0);

/** The multiclass Brier score of one answer: the squared distance of each probability from 1 for the expected answer and from 0 for the others, added up. 0 is best and 2 is worst. */
export const brierScore = (probabilities: readonly LabelProbability[], expected: Label): number => sum(probabilities.map((entry) => (entry.probability - (entry.label === expected ? 1 : 0)) ** 2));

const count = (graded: readonly Graded[], expected: Label, given: Label): number => graded.filter((entry) => entry.expected === expected && entry.decision.label === given).length;

const confusionOf = (graded: readonly Graded[]): Confusion => {
  const row = (expected: Label): Readonly<Record<Label, number>> => ({
    supported: count(graded, expected, "supported"),
    contradicted: count(graded, expected, "contradicted"),
    insufficient: count(graded, expected, "insufficient"),
  });
  return { supported: row("supported"), contradicted: row("contradicted"), insufficient: row("insufficient") };
};

export const summarise = (graded: readonly Graded[]): Summary => {
  const confusion = confusionOf(graded);
  const correct = sum(LABELS.map((label) => confusion[label][label]));
  const clearances = sum(LABELS.map((label) => confusion[label].supported));
  const falseClearances = clearances - confusion.supported.supported;
  const unproved = graded.filter((entry) => entry.expected !== "supported").length;
  const brierScores = graded.flatMap((entry) => entry.decision.probabilities.match({ some: (probabilities) => [brierScore(probabilities, entry.expected)], nothing: () => [] }));
  return {
    cases: graded.length,
    correct,
    accuracy: fraction(correct, graded.length),
    multiclassBrier: fraction(sum(brierScores), brierScores.length),
    casesWithProbabilities: brierScores.length,
    confusion,
    falseClearances,
    falseClearRateAmongUnproved: fraction(falseClearances, unproved),
    errorRateAmongClearances: fraction(falseClearances, clearances),
  };
};

/** One case with both arms' answers, for a simulation of asking one model first. */
export interface Paired {
  readonly expected: Label;
  readonly first: Decision;
  readonly fallback: Decision;
}

export interface Routing {
  readonly firstStageRetained: number;
  readonly fallbackRequired: number;
  readonly retainedFraction: Maybe<number>;
  readonly firstStageFalseClearances: number;
  /** The result when each case takes the first model's answer if retained and the other model's answer if not. */
  readonly pairedOutcome: Summary;
}

/**
 * The first model keeps a case when it answers `supported` or `contradicted` with a confidence at
 * or above the threshold. An answer of `insufficient`, or one with no confidence, goes to the
 * other model.
 */
export const retains = (first: Decision, threshold: number): boolean => first.label !== "insufficient" && first.confidence.match({ some: (confidence) => confidence >= threshold, nothing: () => false });

export const simulateRouting = (cases: readonly Paired[], threshold: number): Routing => {
  const retained = cases.filter((entry) => retains(entry.first, threshold));
  return {
    firstStageRetained: retained.length,
    fallbackRequired: cases.length - retained.length,
    retainedFraction: fraction(retained.length, cases.length),
    firstStageFalseClearances: summarise(retained.map((entry) => ({ expected: entry.expected, decision: entry.first }))).falseClearances,
    pairedOutcome: summarise(cases.map((entry) => ({ expected: entry.expected, decision: retains(entry.first, threshold) ? entry.first : entry.fallback }))),
  };
};
