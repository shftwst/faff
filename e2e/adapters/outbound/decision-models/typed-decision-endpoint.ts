// Asks a typed-decision endpoint (TypeSafe or OpenRouter Decisions) for one decision. The two
// providers differ in their address, key, model ids and reply; this holds what they share: the key
// is read here and nowhere else, one request is sent, and the time it took is added to the usage.

import type { DecisionRequest } from "../../../application/ports/outbound/decision-model.ts";
import { type Decision, withCounter } from "../../../domain/decision-models/decision.ts";
import type { DecisionFailure } from "../../../domain/decision-models/decision-failure.ts";
import { decisionPost } from "../../../domain/decision-models/providers/typed-decision.ts";
import { publicQuestion } from "../../../domain/decision-models/question.ts";
import { parseJson } from "../../../domain/json/parse.ts";
import { Result } from "../../../kernel/result.ts";
import { type Environment, variable } from "./environment.ts";
import { type PostFailure, postOnce } from "./post-once.ts";
import type { ReplyFault } from "../../../domain/decision-models/providers/reply-fault.ts";

export const HTTP_TIMEOUT_MS = 90_000;

export interface TypedDecisionProvider {
  readonly provider: string;
  readonly keyVariable: string;
  readonly modelRule: string;
  readonly acceptsModel: (model: string) => boolean;
  readonly parseReply: (reply: unknown, model: string) => Result<Decision, ReplyFault>;
}

export const postFailure = (provider: string, failure: PostFailure): DecisionFailure => {
  switch (failure.kind) {
    case "http-status":
      return { kind: "http-status", provider, status: failure.status };
    case "redirected":
      return { kind: "redirected", provider };
    case "no-response":
      return { kind: "no-response", provider, cause: failure.cause };
  }
};

/** The reply text as a decision, with the time the exchange took. */
export const readReply = (provider: string, text: string, model: string, parse: (reply: unknown, model: string) => Result<Decision, ReplyFault>, startedAt: number): Result<Decision, DecisionFailure> =>
  parseJson(provider, text)
    .mapErr((cause): DecisionFailure => ({ kind: "reply-refused", provider, fault: { kind: "not-json", cause } }))
    .andThen((reply) => parse(reply, model).mapErr((fault): DecisionFailure => ({ kind: "reply-refused", provider, fault })))
    .map((decision) => withCounter(decision, "latency_ms", Math.round(performance.now() - startedAt)));

export const askTypedDecisionEndpoint = async (which: TypedDecisionProvider, url: string, environment: Environment, request: DecisionRequest): Promise<Result<Decision, DecisionFailure>> => {
  const { provider } = which;
  if (!which.acceptsModel(request.model)) return Result.err({ kind: "model-not-pinned", provider, rule: which.modelRule });
  const key = variable(environment, which.keyVariable);
  if (key.isNothing()) return Result.err({ kind: "credential-missing", provider, variable: which.keyVariable });
  const startedAt = performance.now();
  const answered = await postOnce(decisionPost(url, key.value, request.model, publicQuestion(request.packet)), HTTP_TIMEOUT_MS);
  return answered.mapErr((failure) => postFailure(provider, failure)).andThen((text) => readReply(provider, text, request.model, which.parseReply, startedAt));
};
