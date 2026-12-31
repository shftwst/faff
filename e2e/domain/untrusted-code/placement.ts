// Where code the harness did not write was run, and why there, as each command reports it.

import type { Document } from "../json/document.ts";

export const PLACES = ["inner-container", "admitted-cage", "operator-override"] as const;

/**
 * `inner-container`: a container the harness started for the code. `admitted-cage`: in place,
 * because faff's own admission check passed the machine the harness is on. `operator-override`:
 * in place, because the operator passed the flag on a machine that check did not pass.
 */
export type Place = (typeof PLACES)[number];

export interface UntrustedCodePlacement {
  readonly where: Place;
  /** What was found that led there, in words. */
  readonly basis: string;
}

export const placementDocument = (placement: UntrustedCodePlacement): Document => ({ where: placement.where, basis: placement.basis });
