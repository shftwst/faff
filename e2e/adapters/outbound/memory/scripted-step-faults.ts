// Step faults that arm nothing: a test says which steps' faults count as reached, and can look at
// every fault that was asked for.

import type { SiteError } from "../../../application/ports/outbound/journey-site.ts";
import type { ArmedFault, FaultRequest, StepFaults } from "../../../application/ports/outbound/step-faults.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";

export class ScriptedStepFaults implements StepFaults {
  readonly armed: FaultRequest[] = [];
  readonly #reached: (marker: string) => boolean;

  /** `reached` is asked with the marker of each armed fault, which ends with the step's name. */
  constructor(reached: (marker: string) => boolean) {
    this.#reached = reached;
  }

  async arm(request: FaultRequest): Promise<Result<ArmedFault, SiteError>> {
    this.armed.push(request);
    return Result.ok({ environment: new Map([["FAULT", request.injection.kind]]), pathFront: Maybe.nothing(), marker: `${request.folder}/faults/${request.step}` });
  }

  async reached(armed: ArmedFault): Promise<Result<boolean, SiteError>> {
    return Result.ok(this.#reached(armed.marker));
  }
}
