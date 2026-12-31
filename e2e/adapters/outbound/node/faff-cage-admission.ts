// Asks faff's own admission check, `faff container-check --gate --json`, through the process port.
// The faff asked is the one in the harness's checkout, never the revision under test: a pull
// request must not be able to change the check that decides where its code runs.

import path from "node:path";
import type { CageAdmission, CageAdmissionError } from "../../../application/ports/outbound/cage-admission.ts";
import type { ProcessRunner } from "../../../application/ports/outbound/process.ts";
import { type CageVerdict, parseCageVerdict } from "../../../domain/untrusted-code/cage-verdict.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import type { Result } from "../../../kernel/result.ts";

export const GATE_ARGUMENTS = ["container-check", "--gate", "--json"] as const;
const TIMEOUT_MS = 20_000;

/** Where a checkout of faff keeps its command line. */
export const faffIn = (checkout: string): string => path.join(checkout, "plugin", "skills", "faff", "bin", "faff");

export class FaffCageAdmission implements CageAdmission {
  readonly #processes: ProcessRunner;
  readonly #faff: string;

  constructor(processes: ProcessRunner, faff: string) {
    this.#processes = processes;
    this.#faff = faff;
    Object.freeze(this);
  }

  async verdict(): Promise<Result<CageVerdict, CageAdmissionError>> {
    const ran = await this.#processes.run({ program: this.#faff, args: GATE_ARGUMENTS, cwd: Maybe.nothing(), env: Maybe.nothing(), stdin: Maybe.nothing(), timeoutMs: TIMEOUT_MS });
    return ran.mapErr((cause): CageAdmissionError => ({ kind: "check-not-run", cause })).andThen(parseCageVerdict);
  }
}
