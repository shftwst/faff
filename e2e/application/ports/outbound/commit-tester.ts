// Runs the repository's own tests at a commit: the forge's one check. The answer is how the tests
// ended; every way of not getting an answer is an error.

import { unreachable } from "../../../kernel/defect.ts";
import type { Result } from "../../../kernel/result.ts";
import type { CheckConclusion } from "../../../domain/forge/check-run.ts";
import { type ProcessError, describeProcessError } from "./process.ts";
import type { RunFile } from "./run-store.ts";

export type TestError =
  | { readonly kind: "workspace-failed"; readonly detail: string }
  | { readonly kind: "checkout-failed"; readonly revision: string; readonly step: "clone" | "fetch" | "checkout"; readonly stderr: string }
  | { readonly kind: "process-failed"; readonly cause: ProcessError };

export const describeTestError = (error: TestError): string => {
  switch (error.kind) {
    case "workspace-failed":
      return `no working folder for the tests (${error.detail})`;
    case "checkout-failed":
      return `git ${error.step} of ${error.revision} failed: ${error.stderr.trim()}`;
    case "process-failed":
      return describeProcessError(error.cause);
    default:
      return unreachable(error, "describeTestError");
  }
};

export interface CommitTester {
  test(origin: RunFile, revision: string): Promise<Result<CheckConclusion, TestError>>;
}
