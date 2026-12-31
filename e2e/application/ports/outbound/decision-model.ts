// A decision model: something that can be asked to decide one packet. Each provider, and an
// adapter program the operator names, is one implementation.

import type { Result } from "../../../kernel/result.ts";
import type { BuiltInProvider } from "../../../domain/decision-models/arm.ts";
import type { Decision } from "../../../domain/decision-models/decision.ts";
import type { DecisionFailure } from "../../../domain/decision-models/decision-failure.ts";
import type { Packet } from "../../../domain/decision-models/packet.ts";

export interface DecisionRequest {
  /** The exact model to ask. An answer from any other model is a failure. */
  readonly model: string;
  readonly packet: Packet;
}

export interface DecisionModel {
  decide(request: DecisionRequest): Promise<Result<Decision, DecisionFailure>>;
}

/** The decision models an arm can be collected from. */
export interface DecisionModels {
  builtIn(provider: BuiltInProvider): DecisionModel;
  /** An adapter program, started once for each packet with the given command line. */
  external(command: readonly string[], timeoutMs: number): DecisionModel;
}
