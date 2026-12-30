// An untrusted-code runner that starts nothing: it answers from a function and keeps each run it
// was handed, for tests that need an answer and no process.

import type { Exit } from "../../../application/ports/outbound/process.ts";
import type { UntrustedCode, UntrustedNodeRun, UntrustedRunError } from "../../../application/ports/outbound/untrusted-code.ts";
import type { Result } from "../../../kernel/result.ts";

export type UntrustedScript = (run: UntrustedNodeRun) => Result<Exit, UntrustedRunError>;

export class ScriptedUntrustedCode implements UntrustedCode {
  /** Every run handed over, oldest first. */
  readonly asked: UntrustedNodeRun[] = [];
  readonly #script: UntrustedScript;

  constructor(script: UntrustedScript) {
    this.#script = script;
  }

  async runNode(run: UntrustedNodeRun): Promise<Result<Exit, UntrustedRunError>> {
    this.asked.push(run);
    return this.#script(run);
  }
}
