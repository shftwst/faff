// Decides where code the harness did not write runs, with the real adapters: the container runtime
// on the PATH, and the admission check of the faff in the harness's own checkout.

import path from "node:path";
import { fileURLToPath } from "node:url";
import { FaffCageAdmission, faffIn } from "./adapters/outbound/node/faff-cage-admission.ts";
import { type Chosen, chooseUntrustedCode } from "./adapters/outbound/node/untrusted-code-choice.ts";
import type { ProcessRunner } from "./application/ports/outbound/process.ts";
import type { Result } from "./kernel/result.ts";

/** The checkout this harness is in. Its faff is asked, never the revision under test. */
const HARNESS_CHECKOUT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

export const untrustedCodeHere = (override: boolean, processes: ProcessRunner, environment: ReadonlyMap<string, string>): Promise<Result<Chosen, string>> =>
  chooseUntrustedCode(override, { processes, admission: new FaffCageAdmission(processes, faffIn(HARNESS_CHECKOUT)), environment });
