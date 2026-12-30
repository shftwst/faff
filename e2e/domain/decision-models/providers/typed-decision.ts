// What the two typed-decision providers (TypeSafe and OpenRouter Decisions) share: the request they
// take, and how the choice in their reply is read.

import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import { type JsonObject, anObject } from "../../json/shapes.ts";
import { type LabelProbability, parseProbabilities } from "../decision.ts";
import { WIRE, jsonText } from "../../json/json-text.ts";
import { type Label, parseLabel } from "../label.ts";
import { type PublicQuestion, questionDocument } from "../question.ts";
import type { HttpPost } from "./http-post.ts";

/** The request for one decision: the model, then the question, as JSON with the key as a bearer token. */
export const decisionPost = (url: string, key: string, model: string, question: PublicQuestion): HttpPost => ({
  url,
  headers: [
    ["Authorization", `Bearer ${key}`],
    ["Content-Type", "application/json"],
  ],
  body: jsonText({ model, ...questionDocument(question) }, WIRE),
});

export interface Verdict {
  readonly label: Label;
  readonly fields: JsonObject;
}

/** The `verdict` answer of a reply, when it is a choice of one of the three answers. The error says what was wrong. */
export const verdictOf = (reply: JsonObject): Result<Verdict, string> =>
  anObject
    .narrow(reply["answers"])
    .andThen((answers) => anObject.narrow(answers["verdict"]))
    .toResult(() => "sent no verdict answer")
    .andThen((fields) =>
      parseLabel(fields["choice"])
        .filter(() => fields["type"] === "choice")
        .map((label) => ({ label, fields }))
        .toResult(() => "sent a verdict that is not a choice of supported, contradicted or insufficient"),
    );

export const verdictProbabilities = (verdict: Verdict): Result<readonly LabelProbability[], string> =>
  parseProbabilities(verdict.fields["probabilities"], verdict.label).toResult(() => "sent probabilities that are not a distribution over the three answers led by its choice");

/** A counter a provider reports: a whole number of zero or more. A whole-valued float passes, because JSON read here cannot tell 5 from 5.0. */
export const wholeCount = (value: unknown): Maybe<number> => (typeof value === "number" && Number.isInteger(value) && value >= 0 ? Maybe.some(value) : Maybe.nothing());
