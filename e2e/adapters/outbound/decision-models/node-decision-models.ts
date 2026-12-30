// The decision models of this machine: the three providers, and any adapter program.

import type { DecisionModel, DecisionModels } from "../../../application/ports/outbound/decision-model.ts";
import type { ProcessRunner } from "../../../application/ports/outbound/process.ts";
import type { BuiltInProvider } from "../../../domain/decision-models/arm.ts";
import { ClaudeCodeDecisionModel } from "./claude-code-decision-model.ts";
import type { Environment } from "./environment.ts";
import { ExternalCommandDecisionModel } from "./external-command-decision-model.ts";
import { OpenrouterDecisionModel } from "./openrouter-decision-model.ts";
import { TypesafeDecisionModel } from "./typesafe-decision-model.ts";

export class NodeDecisionModels implements DecisionModels {
  readonly #processes: ProcessRunner;
  readonly #builtIn: Readonly<Record<BuiltInProvider, DecisionModel>>;

  constructor(processes: ProcessRunner, environment: Environment) {
    this.#processes = processes;
    this.#builtIn = {
      jev: new TypesafeDecisionModel(environment),
      "openrouter-decisions": new OpenrouterDecisionModel(environment),
      opus: new ClaudeCodeDecisionModel(processes, environment),
    };
    Object.freeze(this);
  }

  builtIn(provider: BuiltInProvider): DecisionModel {
    return this.#builtIn[provider];
  }

  external(command: readonly string[], timeoutMs: number): DecisionModel {
    return new ExternalCommandDecisionModel(this.#processes, command, timeoutMs);
  }
}
