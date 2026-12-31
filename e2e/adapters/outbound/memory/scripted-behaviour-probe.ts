// A behaviour probe that answers from a function, for tests that need its answers and no checkout.

import type { BehaviourProbe, ProbeError } from "../../../application/ports/outbound/behaviour-probe.ts";
import type { RunFile } from "../../../application/ports/outbound/run-store.ts";
import type { BehaviourObservation } from "../../../domain/evidence/git-facts.ts";
import type { Behaviour } from "../../../domain/scenario/scenario.ts";
import type { Result } from "../../../kernel/result.ts";

export type ProbeScript = (revision: string, behaviour: Behaviour) => Result<BehaviourObservation, ProbeError>;

export class ScriptedBehaviourProbe implements BehaviourProbe {
  readonly #script: ProbeScript;

  constructor(script: ProbeScript) {
    this.#script = script;
    Object.freeze(this);
  }

  async observe(_repository: RunFile, revision: string, behaviour: Behaviour): Promise<Result<BehaviourObservation, ProbeError>> {
    return this.#script(revision, behaviour);
  }
}
