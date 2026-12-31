// A process runner that starts nothing: it answers from a function and keeps each command it was
// handed, for tests that need a program's answer and no program.

import type { Command, Exit, ProcessError, ProcessRunner } from "../../../application/ports/outbound/process.ts";
import type { Result } from "../../../kernel/result.ts";

export type ProcessScript = (command: Command) => Result<Exit, ProcessError>;

export class ScriptedProcessRunner implements ProcessRunner {
  /** Every command handed over, oldest first. */
  readonly started: Command[] = [];
  readonly #script: ProcessScript;

  constructor(script: ProcessScript) {
    this.#script = script;
  }

  async run(command: Command): Promise<Result<Exit, ProcessError>> {
    this.started.push(command);
    return this.#script(command);
  }
}
