// Runs the repository's own tests at a commit: the forge's one check. The answer is how the tests
// ended; every way of not getting an answer is an error.

import { unreachable } from "../../../kernel/defect.ts";
import type { Result } from "../../../kernel/result.ts";
import type { CheckConclusion } from "../../../domain/forge/check-run.ts";
import { type ProcessError, describeProcessError } from "./process.ts";
import { type UntrustedRunError, describeUntrustedRunError } from "./untrusted-code.ts";
import type { RunFile } from "./run-store.ts";

export type TestError =
  | { readonly kind: "workspace-failed"; readonly detail: string }
  | { readonly kind: "checkout-failed"; readonly revision: string; readonly step: "clone" | "fetch" | "checkout"; readonly stderr: string }
  /** The test runner printed no summary that can be read, so the run says nothing about the commit. */
  | { readonly kind: "no-test-summary"; readonly revision: string; readonly exitCode: number; readonly reason: string }
  | { readonly kind: "process-failed"; readonly cause: ProcessError }
  | { readonly kind: "untrusted-run-failed"; readonly cause: UntrustedRunError };

export const describeTestError = (error: TestError): string => {
  switch (error.kind) {
    case "workspace-failed":
      return `no working folder for the tests (${error.detail})`;
    case "checkout-failed":
      return `git ${error.step} of ${error.revision} failed: ${error.stderr.trim()}`;
    case "no-test-summary":
      return `the tests of ${error.revision} ended with exit code ${error.exitCode} and no summary that can be read (${error.reason})`;
    case "process-failed":
      return describeProcessError(error.cause);
    case "untrusted-run-failed":
      return describeUntrustedRunError(error.cause);
    default:
      return unreachable(error, "describeTestError");
  }
};

export interface CommitTester {
  test(origin: RunFile, revision: string): Promise<Result<CheckConclusion, TestError>>;
}
