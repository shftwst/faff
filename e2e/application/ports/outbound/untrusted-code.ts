// Runs code the harness did not write: a module an agent committed during a run, or a commit's own
// tests. Such code is never started through the plain process port. It goes through this one, whose
// adapters decide how much of this machine the code can reach.

import type { Maybe } from "../../../kernel/maybe.ts";
import type { Result } from "../../../kernel/result.ts";
import type { Exit } from "./process.ts";
import type { UntrustedRunError } from "../../../domain/failure/untrusted-code.ts";

export { type UntrustedRunError, describeUntrustedRunError } from "../../../domain/failure/untrusted-code.ts";

/**
 * How much the code needs. `one-process-reading-the-checkout` is for a script that loads a module and
 * calls it: it starts no program and writes no file, so the tightest limits apply. `may-start-processes`
 * is for a test run, which starts a process for each test file and may write into the checkout.
 */
/**
 * The operator's word that untrusted code may run with no sandbox around it: in place, on a machine
 * where no inner container can be started and which faff's admission check does not pass.
 */
export const RUN_UNSANDBOXED_FLAG = "--run-untrusted-code-unsandboxed";

/** The flag's former name. It read as leaving a container, so it is refused as a usage error that names the flag above. */
export const RETIRED_HOST_FLAG = "--run-untrusted-code-on-host";

/**
 * How the installed-run driver tells the fake forge where it decided untrusted code runs. faff
 * starts the forge inside the session, so the driver cannot pass it a flag and sets this variable
 * in the session's environment. `host` means in place, whether the driver chose that because the
 * cage is admitted or at the operator's word. It is not permission for any command an operator
 * starts: score, installed-run and workflow-suite ignore this variable.
 */
export const UNTRUSTED_CODE_VARIABLE = "FAFF_E2E_UNTRUSTED_CODE";
export const IN_PLACE = "host";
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

export interface UntrustedCode {
  /** A non-zero exit code is still an Exit: what it means is the caller's call. */
  runNode(run: UntrustedNodeRun): Promise<Result<Exit, UntrustedRunError>>;
}
