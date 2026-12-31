// A decision model hosted by OpenRouter, asked over HTTPS with the key in OPENROUTER_API_KEY.

import type { DecisionModel, DecisionRequest } from "../../../application/ports/outbound/decision-model.ts";
import type { Decision } from "../../../domain/decision-models/decision.ts";
import type { DecisionFailure } from "../../../domain/decision-models/decision-failure.ts";
import { OPENROUTER, isCanonicalOpenrouterModel, parseOpenrouterReply } from "../../../domain/decision-models/providers/openrouter.ts";
import type { Result } from "../../../kernel/result.ts";
import type { Environment } from "./environment.ts";
import { askTypedDecisionEndpoint } from "./typed-decision-endpoint.ts";

export class OpenrouterDecisionModel implements DecisionModel {
  readonly #url: string;
  readonly #environment: Environment;

  /** `url` is OpenRouter's address; a test gives the address of a local stub. */
  constructor(environment: Environment, url: string = OPENROUTER.url) {
    this.#environment = environment;
    this.#url = url;
    Object.freeze(this);
  }

  decide(request: DecisionRequest): Promise<Result<Decision, DecisionFailure>> {
    return askTypedDecisionEndpoint({ ...OPENROUTER, acceptsModel: isCanonicalOpenrouterModel, parseReply: parseOpenrouterReply }, this.#url, this.#environment, request);
  }
}
