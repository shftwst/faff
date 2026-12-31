// One model's answer about one packet, with what the answer cost. `parseDecision` is the gate every
// answer passes, whether it came from a provider, from an adapter program or from a run file.

import { unreachable } from "../../kernel/defect.ts";
import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import { type JsonObject, anObject } from "../json/shapes.ts";
import type { Document } from "../json/document.ts";
import { orderedDocument } from "../json/json-text.ts";
import { type Label, LABELS, parseLabel } from "./label.ts";

/** A counter in the provider's own units, such as input_tokens or cost_usd. */
export interface UsageCounter {
  readonly name: string;
  readonly value: number;
}

export interface LabelProbability {
  readonly label: Label;
  readonly probability: number;
}

export interface Decision {
  readonly label: Label;
  /** The model the answer says it came from. */
  readonly model: string;
  /** Nothing when the model gave no confidence. */
  readonly confidence: Maybe<number>;
  readonly usage: readonly UsageCounter[];
  /** One probability for each of the three answers, in the order the model gave them. */
  readonly probabilities: Maybe<readonly LabelProbability[]>;
}

export type DecisionError =
  | { readonly kind: "not-an-object" }
  | { readonly kind: "label-invalid" }
  | { readonly kind: "model-differs"; readonly asked: string }
  /** Confidence must be absent or a number from 0 to 1. */
  | { readonly kind: "confidence-invalid" }
  /** Usage must be an object of numbers of zero or more. */
  | { readonly kind: "usage-invalid" }
  /** Probabilities must cover exactly the three answers, each from 0 to 1, total 1 within 0.001, with the chosen answer the largest. */
  | { readonly kind: "probabilities-invalid" };

export const describeDecisionError = (error: DecisionError): string => {
  switch (error.kind) {
    case "not-an-object":
      return "the answer is not an object";
    case "label-invalid":
      return "invalid label";
    case "model-differs":
      return `the answer names a different model than ${error.asked}`;
    case "confidence-invalid":
      return "invalid confidence";
    case "usage-invalid":
      return "usage must contain nonnegative numeric counters";
    case "probabilities-invalid":
      return "invalid probability distribution";
    default:
      return unreachable(error, "describeDecisionError");
  }
};

const finite = (value: unknown): Maybe<number> => (typeof value === "number" && Number.isFinite(value) ? Maybe.some(value) : Maybe.nothing());

export const inUnitInterval = (value: unknown): Maybe<number> => finite(value).filter((number) => number >= 0 && number <= 1);

const TOLERANCE = 0.001;

/** The probabilities of an object that names exactly the three answers, in the object's order, when they form a distribution led by `label`. */
export const parseProbabilities = (value: unknown, label: Label): Maybe<readonly LabelProbability[]> =>
  anObject.narrow(value).andThen((object) => {
    const entries = Object.entries(object).flatMap(([name, raw]) =>
      parseLabel(name)
        .andThen((known) => inUnitInterval(raw).map((probability) => ({ label: known, probability })))
        .match({ some: (entry) => [entry], nothing: () => [] }),
    );
    const complete = entries.length === LABELS.length && Object.keys(object).length === LABELS.length;
    const total = entries.reduce((sum, entry) => sum + entry.probability, 0);
    const largest = Math.max(...entries.map((entry) => entry.probability));
    const leads = entries.some((entry) => entry.label === label && entry.probability === largest);
    return complete && Math.abs(total - 1) <= TOLERANCE && leads ? Maybe.some(entries) : Maybe.nothing();
  });

/** A label the list does not name was given no probability, which is a probability of nought. */
export const probabilityOf = (probabilities: readonly LabelProbability[], label: Label): number =>
  Maybe.fromNullable(probabilities.find((entry) => entry.label === label))
    .map((entry) => entry.probability)
    .unwrapOr(0);

const parseUsage = (fields: JsonObject): Maybe<readonly UsageCounter[]> => {
  if (!Object.hasOwn(fields, "usage")) return Maybe.some([]);
  return anObject.narrow(fields["usage"]).andThen((usage) => {
    const counters = Object.entries(usage).flatMap(([name, raw]) =>
      finite(raw)
        .filter((value) => value >= 0)
        .match({ some: (value) => [{ name, value }], nothing: () => [] }),
    );
    return counters.length === Object.keys(usage).length ? Maybe.some(counters) : Maybe.nothing();
  });
};

/** An absent field and a JSON null both mean "not given". */
const given = (value: unknown): Maybe<unknown> => Maybe.fromNullable(value);

const optional = <T, E>(value: unknown, parse: (present: unknown) => Maybe<T>, error: E): Result<Maybe<T>, E> =>
  given(value).match({
    nothing: () => Result.ok(Maybe.nothing()),
    some: (present) => parse(present).map((parsed) => Maybe.some(parsed)).toResult(() => error),
  });

/** Reads an answer and holds it to the model that was asked. */
export const parseDecision = (json: unknown, model: string): Result<Decision, DecisionError> =>
  anObject
    .narrow(json)
    .toResult((): DecisionError => ({ kind: "not-an-object" }))
    .andThen((fields) =>
      parseLabel(fields["label"])
        .toResult((): DecisionError => ({ kind: "label-invalid" }))
        .andThen((label) => {
          if (fields["model"] !== model) return Result.err<DecisionError>({ kind: "model-differs", asked: model });
          return Result.struct({
            confidence: optional<number, DecisionError>(fields["confidence"], inUnitInterval, { kind: "confidence-invalid" }),
            usage: parseUsage(fields).toResult((): DecisionError => ({ kind: "usage-invalid" })),
            probabilities: optional<readonly LabelProbability[], DecisionError>(fields["probabilities"], (present) => parseProbabilities(present, label), { kind: "probabilities-invalid" }),
          }).map((rest) => ({ label, model, ...rest }));
        }),
    );

export const usageDocument = (usage: readonly UsageCounter[]): Document => orderedDocument(usage.map((counter) => [counter.name, counter.value]));

/** The answer as a run file holds it and as an adapter program prints it. */
export const decisionDocument = (decision: Decision): Document => ({
  label: decision.label,
  model: decision.model,
  confidence: decision.confidence,
  usage: usageDocument(decision.usage),
  ...decision.probabilities.match({
    some: (probabilities) => ({ probabilities: orderedDocument(probabilities.map((entry) => [entry.label, entry.probability])) }),
    nothing: () => ({}),
  }),
});

export const withCounter = (decision: Decision, name: string, value: number): Decision => ({ ...decision, usage: [...decision.usage.filter((counter) => counter.name !== name), { name, value }] });
