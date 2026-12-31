// How a fault is put into one step of a journey. Arming a fault changes nothing in the world; it
// gives what the step's program must be started with for the fault to happen, and afterwards the
// port says whether the fault was reached.

import type { Maybe } from "../../../kernel/maybe.ts";
import type { Result } from "../../../kernel/result.ts";
import type { SiteError } from "../../../domain/failure/journey-site.ts";
import type { Injection } from "../../../domain/journey/journey.ts";

export interface ArmedFault {
  /** Variables to add to the step's environment. */
  readonly environment: ReadonlyMap<string, string>;
  /** A folder to put at the front of the step's PATH. */
  readonly pathFront: Maybe<string>;
  /** The file the fault writes to when it is reached. */
  readonly marker: string;
}

export interface FaultRequest {
  /** The journey's folder. */
  readonly folder: string;
  /** A name no other step of the journey has, for the fault's own files. */
  readonly step: string;
  readonly injection: Injection;
  /** The `gh` the step would otherwise reach. */
  readonly forge: string;
}

export interface StepFaults {
  arm(request: FaultRequest): Promise<Result<ArmedFault, SiteError>>;
  /** Whether the fault was reached since it was armed. */
  reached(armed: ArmedFault): Promise<Result<boolean, SiteError>>;
}
