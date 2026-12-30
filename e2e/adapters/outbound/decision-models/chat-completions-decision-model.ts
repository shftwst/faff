// A general model behind a Chat Completions endpoint the operator names. A key is optional and is
// read from DECISION_CHAT_API_KEY.

import type { DecisionModel, DecisionRequest } from "../../../application/ports/outbound/decision-model.ts";
import type { Decision } from "../../../domain/decision-models/decision.ts";
import type { DecisionFailure } from "../../../domain/decision-models/decision-failure.ts";
import { CHAT_COMPLETIONS, chatPost, checkEndpoint, describeEndpointRefusal, isExplicitChatModel, parseChatReply } from "../../../domain/decision-models/providers/chat-completions.ts";
import { publicQuestion } from "../../../domain/decision-models/question.ts";
import { Result } from "../../../kernel/result.ts";
import { type Environment, variable } from "./environment.ts";
import { postOnce } from "./post-once.ts";
import { HTTP_TIMEOUT_MS, postFailure, readReply } from "./typed-decision-endpoint.ts";

export class ChatCompletionsDecisionModel implements DecisionModel {
  readonly #endpoint: string;
  readonly #environment: Environment;

  constructor(endpoint: string, environment: Environment) {
    this.#endpoint = endpoint;
    this.#environment = environment;
    Object.freeze(this);
  }

  async decide(request: DecisionRequest): Promise<Result<Decision, DecisionFailure>> {
    const { provider } = CHAT_COMPLETIONS;
    const endpoint = checkEndpoint(this.#endpoint).mapErr((refusal): DecisionFailure => ({ kind: "endpoint-refused", reason: describeEndpointRefusal(refusal) }));
    if (endpoint.isErr()) return Result.err(endpoint.error);
    if (!isExplicitChatModel(request.model)) return Result.err({ kind: "model-not-pinned", provider, rule: CHAT_COMPLETIONS.modelRule });
    const startedAt = performance.now();
    const post = chatPost(endpoint.value, request.model, publicQuestion(request.packet), variable(this.#environment, CHAT_COMPLETIONS.keyVariable));
    const answered = await postOnce(post, HTTP_TIMEOUT_MS);
    return answered.mapErr((failure) => postFailure(provider, failure)).andThen((text) => readReply(provider, text, request.model, parseChatReply, startedAt));
  }
}
