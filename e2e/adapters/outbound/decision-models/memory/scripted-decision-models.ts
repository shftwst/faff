// Decision models that answer from a script, for tests. Every request is kept, so a test can
// count how many times a model was asked and see what it was shown.

import type { DecisionModel, DecisionModels, DecisionRequest } from "../../../../application/ports/outbound/decision-model.ts";
import type { BuiltInProvider } from "../../../../domain/decision-models/arm.ts";
import type { Decision } from "../../../../domain/decision-models/decision.ts";
import type { DecisionFailure } from "../../../../domain/decision-models/decision-failure.ts";
import type { Result } from "../../../../kernel/result.ts";

export type Script = (request: DecisionRequest) => Result<Decision, DecisionFailure>;

export interface Asked {
  /** A built-in provider's name, or `external`. */
  readonly through: string;
  readonly command: readonly string[];
  readonly timeoutMs: number;
  readonly request: DecisionRequest;
}

export class ScriptedDecisionModels implements DecisionModels {
  readonly #script: Script;
  readonly #asked: Asked[] = [];

  constructor(script: Script) {
    this.#script = script;
  }

  asked(): readonly Asked[] {
    return [...this.#asked];
  }

  builtIn(provider: BuiltInProvider): DecisionModel {
    return this.#model({ through: provider, command: [], timeoutMs: 0 });
  }

  external(command: readonly string[], timeoutMs: number): DecisionModel {
    return this.#model({ through: "external", command, timeoutMs });
  }

  #model(how: Omit<Asked, "request">): DecisionModel {
    return {
      decide: async (request) => {
        this.#asked.push({ ...how, request });
        return this.#script(request);
      },
    };
  }
}
