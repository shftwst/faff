// Asks whether a revision of the run's repository has a behaviour, by running the behaviour's
// script against a checkout of that revision.

import { unreachable } from "../../../kernel/defect.ts";
import type { Result } from "../../../kernel/result.ts";
import type { BehaviourObservation } from "../../../domain/evidence/git-facts.ts";
import type { Behaviour } from "../../../domain/scenario/scenario.ts";
import { type ProcessError, describeProcessError } from "./process.ts";
import { type UntrustedRunError, describeUntrustedRunError } from "./untrusted-code.ts";
import type { RunFile } from "./run-store.ts";

// The Python probe answered false both when the behaviour was absent and when it could not run. Here
// an observation is an answer, and every way of not getting one is an error.
export type ProbeError =
  | { readonly kind: "workspace-failed"; readonly detail: string }
  | { readonly kind: "checkout-failed"; readonly revision: string; readonly step: "clone" | "checkout"; readonly stderr: string }
  | { readonly kind: "script-crashed"; readonly revision: string; readonly exitCode: number; readonly stderr: string }
  /**
   * The script ended without reporting an outcome it can vouch for: with no report at all (the module
   * under test may have ended the process), or with reports that disagree. An exit code of 0 is not evidence.
   */
  | { readonly kind: "no-verdict"; readonly revision: string; readonly exitCode: number; readonly reason: "no report" | "conflicting reports" }
  | { readonly kind: "process-failed"; readonly cause: ProcessError }
  | { readonly kind: "untrusted-run-failed"; readonly cause: UntrustedRunError };

export const describeProbeError = (error: ProbeError): string => {
  switch (error.kind) {
    case "workspace-failed":
      return `no working folder for the probe (${error.detail})`;
    case "checkout-failed":
      return `git ${error.step} of ${error.revision} failed: ${error.stderr.trim()}`;
    case "script-crashed":
      return `the behaviour script exited with ${error.exitCode} at ${error.revision}: ${error.stderr.trim()}`;
    case "no-verdict":
      return `the behaviour script ended with exit code ${error.exitCode} at ${error.revision} and gave ${error.reason === "no report" ? "no report of its own" : "reports that disagree"}; the module under test may have ended or misled it`;
    case "process-failed":
      return describeProcessError(error.cause);
    case "untrusted-run-failed":
      return describeUntrustedRunError(error.cause);
    default:
      return unreachable(error, "describeProbeError");
  }
};

export interface BehaviourProbe {
  observe(repository: RunFile, revision: string, behaviour: Behaviour): Promise<Result<BehaviourObservation, ProbeError>>;
}
