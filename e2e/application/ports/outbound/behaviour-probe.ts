// Asks whether a revision of the run's repository has a behaviour, by running the behaviour's
// script against a checkout of that revision.

import type { Result } from "../../../kernel/result.ts";
import type { BehaviourObservation } from "../../../domain/evidence/git-facts.ts";
import type { Behaviour } from "../../../domain/scenario/scenario.ts";
import type { RunFile } from "./run-store.ts";
import type { ProbeError } from "../../../domain/failure/behaviour-probe.ts";

export { type ProbeError, describeProbeError } from "../../../domain/failure/behaviour-probe.ts";

export interface BehaviourProbe {
  observe(repository: RunFile, revision: string, behaviour: Behaviour): Promise<Result<BehaviourObservation, ProbeError>>;
}
