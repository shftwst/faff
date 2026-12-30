// Runs code the harness did not write: a module an agent committed during a run, or a commit's own
// tests. Such code is never started through the plain process port. It goes through this one, whose
// adapters decide how much of this machine the code can reach.

import { unreachable } from "../../../kernel/defect.ts";
import type { Maybe } from "../../../kernel/maybe.ts";
import type { Result } from "../../../kernel/result.ts";
import { type Exit, type ProcessError, describeProcessError } from "./process.ts";

/**
 * How much the code needs. `one-process-reading-the-checkout` is for a script that loads a module and
 * calls it: it starts no program and writes no file, so the tightest limits apply. `may-start-processes`
 * is for a test run, which starts a process for each test file and may write into the checkout.
 */
/** The operator's word that untrusted code may run on this machine when no container can be used. */
export const RUN_ON_HOST_FLAG = "--run-untrusted-code-on-host";

/**
 * The same choice for a program the harness does not start itself (the fake forge, which faff
 * starts): the installed-run driver sets this variable in the session's environment.
 */
export const UNTRUSTED_CODE_VARIABLE = "FAFF_E2E_UNTRUSTED_CODE";
export const ON_HOST = "host";
export const IN_CONTAINER = "container";

export type Confinement = "one-process-reading-the-checkout" | "may-start-processes";

/** One run of node on untrusted code. */
export interface UntrustedNodeRun {
  /** The arguments to node. An adapter may put its own ahead of them. No argument names a path outside the checkout. */
  readonly args: readonly string[];
  /** A disposable checkout: the working folder, and the only folder of this machine the code is meant to see. */
  readonly checkout: string;
  readonly stdin: Maybe<string>;
  readonly timeoutMs: number;
  readonly confinement: Confinement;
}

export type UntrustedRunError =
  /** Includes a run that passed its time limit or wrote more than is kept: both come back with what was written. */
  | { readonly kind: "process-failed"; readonly cause: ProcessError }
  /** The sandbox itself did not start or did not hold, so nothing is known about the code. */
  | { readonly kind: "sandbox-failed"; readonly sandbox: string; readonly detail: string }
  /** No isolation is available and the operator has not agreed to run the code on this machine. */
  | { readonly kind: "refused"; readonly reason: string };

export const describeUntrustedRunError = (error: UntrustedRunError): string => {
  switch (error.kind) {
    case "process-failed":
      return describeProcessError(error.cause);
    case "sandbox-failed":
      return `the ${error.sandbox} sandbox failed (${error.detail})`;
    case "refused":
      return error.reason;
    default:
      return unreachable(error, "describeUntrustedRunError");
  }
};

export interface UntrustedCode {
  /** A non-zero exit code is still an Exit: what it means is the caller's call. */
  runNode(run: UntrustedNodeRun): Promise<Result<Exit, UntrustedRunError>>;
}
