// Runs the repository's own tests at a commit: the forge's one check. The answer is how the tests
// ended; every way of not getting an answer is an error.

import type { Result } from "../../../kernel/result.ts";
import type { CheckConclusion } from "../../../domain/forge/check-run.ts";
import type { RunFile } from "./run-store.ts";
import type { TestError } from "../../../domain/failure/commit-tester.ts";

export { type TestError, describeTestError } from "../../../domain/failure/commit-tester.ts";

export interface CommitTester {
  test(origin: RunFile, revision: string): Promise<Result<CheckConclusion, TestError>>;
}
