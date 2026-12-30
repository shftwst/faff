// OpenRouter's hosted decision models: which model ids are accepted, and how a reply is read.

import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import { type JsonObject, anObject } from "../../evidence/shapes.ts";
import { type Decision, type UsageCounter, probabilityOf } from "../decision.ts";
import { verdictOf, verdictProbabilities, wholeCount } from "./typed-decision.ts";

export const OPENROUTER = {
  provider: "OpenRouter",
  url: "https://openrouter.ai/api/alpha/decisions",
  keyVariable: "OPENROUTER_API_KEY",
  modelRule: "Use a canonical decision model ID",
} as const;

/** A canonical id is `maker/model` in lower case and never ends in "latest". */
export const isCanonicalOpenrouterModel = (model: string): boolean => /^[a-z0-9.-]+\/[a-z0-9._-]+$/.test(model) && !model.endsWith("-latest") && !model.endsWith("/latest");

/** JSON null, false, 0, "" and an empty object or list all mean the provider reported no usage, as they did to the Python harness. */
const reportsNothing = (usage: unknown): boolean => !usage || (typeof usage === "object" && Object.keys(usage).length === 0);

const metering = (fields: JsonObject): Result<JsonObject, string> => (reportsNothing(fields["usage"]) ? Result.ok({}) : anObject.narrow(fields["usage"]).toResult(() => "sent usage that is not an object"));

const tokenCounter = (usage: JsonObject, name: string): Result<readonly UsageCounter[], string> =>
  Object.hasOwn(usage, name)
    ? wholeCount(usage[name])
        .map((value) => [{ name, value }])
        .toResult(() => `sent a ${name} counter that is not a whole number of zero or more`)
    : Result.ok([]);

const cost = (usage: JsonObject): Result<readonly UsageCounter[], string> => {
  if (!Object.hasOwn(usage, "cost")) return Result.ok([]);
  const value = usage["cost"];
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Result.ok([{ name: "cost_usd", value }]) : Result.err("sent a cost that is not a number of zero or more");
};

const usageOf = (fields: JsonObject): Result<readonly UsageCounter[], string> =>
  metering(fields).andThen((usage) =>
    Result.all([tokenCounter(usage, "input_tokens"), tokenCounter(usage, "output_tokens"), cost(usage)]).map((counters) => [{ name: "requests", value: 1 }, ...counters.flat()]),
  );

/** Reads a reply into a decision. A model that sends a choice without probabilities gets no confidence. */
export const parseOpenrouterReply = (reply: unknown, model: string): Result<Decision, string> =>
  anObject
    .narrow(reply)
    .toResult(() => "sent a reply that is not an object")
    .andThen((fields) => {
      if (fields["model"] !== model) return Result.err("returned a different model");
      return verdictOf(fields).andThen((verdict) =>
        usageOf(fields).andThen((usage) => {
          const base = { label: verdict.label, model, usage };
          if (Maybe.fromNullable(verdict.fields["probabilities"]).isNothing()) return Result.ok({ ...base, confidence: Maybe.nothing<number>(), probabilities: Maybe.nothing() });
          return verdictProbabilities(verdict).map((probabilities) => ({ ...base, confidence: Maybe.some(probabilityOf(probabilities, verdict.label)), probabilities: Maybe.some(probabilities) }));
        }),
      );
    });
