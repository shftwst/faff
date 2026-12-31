// A cage admission that asks nothing: it gives the answer it was built with and counts the times
// it was asked.

import type { CageAdmission, CageAdmissionError } from "../../../application/ports/outbound/cage-admission.ts";
import type { CageVerdict } from "../../../domain/untrusted-code/cage-verdict.ts";
import type { Result } from "../../../kernel/result.ts";

export class FixedCageAdmission implements CageAdmission {
  asked = 0;
  readonly #answer: Result<CageVerdict, CageAdmissionError>;

  constructor(answer: Result<CageVerdict, CageAdmissionError>) {
    this.#answer = answer;
  }

  async verdict(): Promise<Result<CageVerdict, CageAdmissionError>> {
    this.asked += 1;
    return this.#answer;
  }
}
