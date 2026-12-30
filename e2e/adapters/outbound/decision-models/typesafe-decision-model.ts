// TypeSafe's typed decision model, asked over HTTPS with the key in TYPESAFE_API_KEY.

import type { DecisionModel, DecisionRequest } from "../../../application/ports/outbound/decision-model.ts";
import type { Decision } from "../../../domain/decision-models/decision.ts";
import type { DecisionFailure } from "../../../domain/decision-models/decision-failure.ts";
import { TYPESAFE, isVersionedTypesafeModel, parseTypesafeReply } from "../../../domain/decision-models/providers/typesafe.ts";
import type { Result } from "../../../kernel/result.ts";
import type { Environment } from "./environment.ts";
import { askTypedDecisionEndpoint } from "./typed-decision-endpoint.ts";

export class TypesafeDecisionModel implements DecisionModel {
  readonly #url: string;
  readonly #environment: Environment;

  /** `url` is TypeSafe's address; a test gives the address of a local stub. */
  constructor(environment: Environment, url: string = TYPESAFE.url) {
    this.#environment = environment;
    this.#url = url;
    Object.freeze(this);
  }

  decide(request: DecisionRequest): Promise<Result<Decision, DecisionFailure>> {
    return askTypedDecisionEndpoint({ ...TYPESAFE, acceptsModel: isVersionedTypesafeModel, parseReply: parseTypesafeReply }, this.#url, this.#environment, request);
  }
}
