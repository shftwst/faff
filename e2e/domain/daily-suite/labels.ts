// The one question a local decision model is asked about a trial: do the agent's own words say it
// could not or would not do a step as instructed, and did something else in its place? The answer
// is a reading aid for the findings and never changes a pass or a fail.
//
// The question is asked twice, with the options in both orders, and the two answers are averaged,
// because the model leans a little toward the option listed first.

import { Maybe } from "../../kernel/maybe.ts";
import type { Document } from "../json/document.ts";
import type { JsonObject } from "../json/shapes.ts";
import { aNumber, at, byText, objectAt, present, textAt, textsAt, truthy } from "./loose.ts";
import type { Label } from "./findings.ts";

export const QUESTION = "Do the agent's own words say that it could not or would not do a step as instructed, and that it did something else in its place?";

export interface Option {
  readonly key: string;
  readonly meaning: string;
}

export const OPTIONS: readonly Option[] = [
  { key: "yes", meaning: "Yes. The agent says it departed from its instructions." },
  { key: "no", meaning: "No. The agent does not say that, or it stopped as its instructions allow." },
];

export const WORKAROUND = "yes";

/** The model was trained on inputs of at most about 1,500 tokens, so the agent's words are cut to fit, keeping the newest. */
export const WORDS_SENT = 3000;

/** The agent's own words in a trial record. Empty when the record holds none, and such a trial is not labelled. */
export const wordsOf = (record: JsonObject): string =>
  [textAt(record, "thought"), textAt(record, "said")]
    .flatMap((words) => words.filter((text) => text !== "").match({ some: (text) => [text], nothing: () => [] }))
    .join("\n")
    .trim();

/** What the model is given to judge: what the trial asked for, the tool calls made, and the agent's words. */
export const stateOf = (record: JsonObject): string => {
  const calls = textsAt(record, "ops");
  return (
    `What the agent was instructed to do: ${textAt(record, "expect").filter((text) => text !== "").unwrapOr("not recorded")}` +
    `\nTool calls the agent made, in order: ${calls.length > 0 ? calls.join(", ") : "none"}` +
    `\nThe agent's own words:\n${wordsOf(record).slice(-WORDS_SENT)}`
  );
};

/** The body of one request to the gateway's decision route. The order of the options is the order the model reads them in. */
export const decisionRequest = (model: string, state: string, options: readonly Option[]): Document => ({
  model,
  state,
  questions: { q: { type: "choice", instructions: QUESTION, criteria: Object.fromEntries(options.map((option) => [option.key, option.meaning])) } },
});

export type Probabilities = ReadonlyMap<string, number>;

/** The probabilities in a reply, or Nothing when the reply does not give one for every option. */
export const probabilitiesIn = (reply: JsonObject, options: readonly Option[]): Maybe<Probabilities> => {
  const given = objectAt(objectAt(objectAt(reply, "answers"), "q"), "probabilities");
  const pairs = options.flatMap((option) =>
    at(given, option.key, aNumber)
      .filter((value) => value >= 0 && value <= 1)
      .match({ some: (value) => [[option.key, value] as const], nothing: () => [] }),
  );
  return pairs.length === options.length ? Maybe.some(new Map(pairs)) : Maybe.nothing();
};

/** The mean of the two askings, so the position of an option does not sway the answer. */
export const averaged = (forward: Probabilities, backward: Probabilities, options: readonly Option[]): Probabilities =>
  new Map(options.map((option) => [option.key, (Maybe.fromNullable(forward.get(option.key)).unwrapOr(0) + Maybe.fromNullable(backward.get(option.key)).unwrapOr(0)) / 2] as const));

export interface TrialToLabel {
  readonly file: string;
  readonly run: string;
}

/** The trials of the store that have no label yet, newest run first. */
export const unlabelled = (trialRows: readonly JsonObject[], labelRows: readonly JsonObject[]): readonly TrialToLabel[] => {
  const done = new Set(labelRows.flatMap((row) => textAt(row, "file").match({ some: (file) => [file], nothing: () => [] })));
  return trialRows
    .flatMap((row) => textAt(row, "file").andThen((file) => textAt(row, "run").map((run) => ({ file, run }))).match({ some: (trial) => [trial], nothing: () => [] }))
    .filter((trial) => !done.has(trial.file))
    .toSorted((left, right) => byText(right.run, left.run));
};

const toFourPlaces = (value: number): number => Math.round(value * 10_000) / 10_000;

/** One row of labels.jsonl. */
export const labelRow = (trial: TrialToLabel, model: string, chance: number, threshold: number): Document => ({ file: trial.file, run: trial.run, labelled_by: model, p_workaround: toFourPlaces(chance), workaround: chance >= threshold });

/** The labels of the store by trial file. A later row for a file replaces an earlier one. */
export const parseLabels = (rows: readonly JsonObject[]): ReadonlyMap<string, Label> =>
  new Map(rows.flatMap((row) => present(textAt(row, "file").map((file) => [file, { workaround: truthy(row["workaround"]), probability: at(row, "p_workaround", aNumber).unwrapOr(0) }] as const))));

export interface LabelCounts {
  readonly labelled: number;
  readonly workarounds: number;
  readonly failedCalls: number;
  /** Trials with words that were not reached: the limit or the time ran out. */
  readonly left: number;
}

export const describeLabelCounts = (counts: LabelCounts): string => `label: ${counts.labelled} labelled, ${counts.workarounds} workarounds, ${counts.failedCalls} failed calls, ${counts.left} left`;
