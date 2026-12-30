// A secret sweep that answers from a script, for tests of what the driver does with each answer.

import type { RunFile } from "../../../application/ports/outbound/run-store.ts";
import type { HistoryAnswer, HistoryError, SecretSweep, SweepError } from "../../../application/ports/outbound/secret-sweep.ts";
import type { Result } from "../../../kernel/result.ts";

export interface SweepScript {
  readonly redactFiles: (runFolder: RunFile, secrets: readonly string[]) => Result<readonly string[], SweepError>;
  readonly searchHistory: (gitFolder: RunFile, secrets: readonly string[]) => Result<HistoryAnswer, HistoryError>;
}

export class ScriptedSecretSweep implements SecretSweep {
  readonly #script: SweepScript;

  constructor(script: SweepScript) {
    this.#script = script;
    Object.freeze(this);
  }

  async redactFiles(runFolder: RunFile, secrets: readonly string[]): Promise<Result<readonly string[], SweepError>> {
    return this.#script.redactFiles(runFolder, secrets);
  }

  async searchHistory(gitFolder: RunFile, secrets: readonly string[]): Promise<Result<HistoryAnswer, HistoryError>> {
    return this.#script.searchHistory(gitFolder, secrets);
  }
}
