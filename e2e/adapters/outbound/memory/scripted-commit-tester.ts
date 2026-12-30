// A commit tester that answers from a function, for tests that need its answers and no checkout.

import type { CommitTester, TestError } from "../../../application/ports/outbound/commit-tester.ts";
import type { RunFile } from "../../../application/ports/outbound/run-store.ts";
import type { CheckConclusion } from "../../../domain/forge/check-run.ts";
import type { Result } from "../../../kernel/result.ts";

export type TestScript = (revision: string) => Result<CheckConclusion, TestError>;

export class ScriptedCommitTester implements CommitTester {
  readonly #script: TestScript;

  constructor(script: TestScript) {
    this.#script = script;
    Object.freeze(this);
  }

  async test(_origin: RunFile, revision: string): Promise<Result<CheckConclusion, TestError>> {
    return this.#script(revision);
  }
}
