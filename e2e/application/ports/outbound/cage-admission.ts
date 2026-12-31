// Asks faff whether the machine the harness is on is a cage that code may run in with no further
// sandbox. The criteria are faff's (`faff container-check --gate`); the harness only asks.

import type { Result } from "../../../kernel/result.ts";
import type { CageAdmissionError } from "../../../domain/failure/cage-admission.ts";
import type { CageVerdict } from "../../../domain/untrusted-code/cage-verdict.ts";

export { type CageAdmissionError, describeCageAdmissionError } from "../../../domain/failure/cage-admission.ts";

export interface CageAdmission {
  /** An error means no verdict could be had, which a caller treats as not admitted. */
  verdict(): Promise<Result<CageVerdict, CageAdmissionError>>;
}
