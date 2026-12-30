// TypeSafe's typed decision model ("jev"): which model ids are accepted, and how its reply is read.

import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import { anObject } from "../../evidence/shapes.ts";
import { type Decision, inUnitInterval, probabilityOf } from "../decision.ts";
import { tokenCounts } from "./token-counts.ts";
import { verdictOf, verdictProbabilities } from "./typed-decision.ts";

export const TYPESAFE = {
  provider: "TypeSafe",
  url: "https://api.typesafe.ai/v1/systemone",
  keyVariable: "TYPESAFE_API_KEY",
  modelRule: "Use a versioned TypeSafe model such as jev-1.14.0",
} as const;

export const isVersionedTypesafeModel = (model: string): boolean => /^jev-\d+\.\d+\.\d+$/.test(model);

/** Reads a reply into a decision whose confidence is the probability of the chosen answer. The error says what was wrong with the reply. */
export const parseTypesafeReply = (reply: unknown, model: string): Result<Decision, string> =>
  anObject
    .narrow(reply)
    .toResult(() => "sent a reply that is not an object")
    .andThen((fields) => {
      if (fields["model"] !== model) return Result.err("returned a different model");
      return verdictOf(fields).andThen((verdict) =>
        verdictProbabilities(verdict).andThen((probabilities) => {
          // The provider's own confidence is checked and not kept: the run file records the probability of the choice.
          if (inUnitInterval(verdict.fields["confidence"]).isNothing()) return Result.err("sent a confidence that is not a number from 0 to 1");
          return tokenCounts(fields["usage"]).map((tokens) => ({
            label: verdict.label,
            model,
            confidence: Maybe.some(probabilityOf(probabilities, verdict.label)),
            usage: [...tokens, { name: "requests", value: 1 }],
            probabilities: Maybe.some(probabilities),
          }));
        }),
      );
    });
