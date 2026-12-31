// The failures the untrusted code port returns, and their words. They are kept in the domain so that a use case's own
// error, which an inbound port declares, can carry one as its cause.

import { unreachable } from "../../kernel/defect.ts";
import { type ProcessError, describeProcessError } from "./process.ts";

export type UntrustedRunError =
  /** Includes a run that passed its time limit or wrote more than is kept: both come back with what was written. */
  | { readonly kind: "process-failed"; readonly cause: ProcessError }
  /** The sandbox itself did not start or did not hold, so nothing is known about the code. */
  | { readonly kind: "sandbox-failed"; readonly sandbox: string; readonly detail: string }
  /** No inner container can be started, the machine is not an admitted cage, and the operator has not agreed to run the code unsandboxed. */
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
