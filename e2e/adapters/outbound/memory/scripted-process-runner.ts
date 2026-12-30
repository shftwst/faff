// A process runner that answers from a function, for tests that need a program's answer and no program.

import type { Command, Exit, ProcessError, ProcessRunner } from "../../../application/ports/outbound/process.ts";
import type { Result } from "../../../kernel/result.ts";

export type ProcessScript = (command: Command) => Result<Exit, ProcessError>;

export class ScriptedProcessRunner implements ProcessRunner {
  readonly #script: ProcessScript;

  constructor(script: ProcessScript) {
    this.#script = script;
    Object.freeze(this);
  }

  async run(command: Command): Promise<Result<Exit, ProcessError>> {
    return this.#script(command);
  }
}
