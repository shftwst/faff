// Test support: a process runner that starts nothing. It records each command it is handed and answers from a script.

import { existsSync, readdirSync } from "node:fs";
import type { Command, Exit, ProcessError, ProcessRunner } from "../../../../application/ports/outbound/process.ts";
import type { Result } from "../../../../kernel/result.ts";

export interface Started {
  readonly command: Command;
  /** What the working folder held when the command was handed over, or "missing". */
  readonly workingFolder: readonly string[] | "missing";
}

export class RecordingProcessRunner implements ProcessRunner {
  readonly #answer: (command: Command) => Result<Exit, ProcessError>;
  readonly #started: Started[] = [];

  constructor(answer: (command: Command) => Result<Exit, ProcessError>) {
    this.#answer = answer;
  }

  started(): readonly Started[] {
    return [...this.#started];
  }

  async run(command: Command): Promise<Result<Exit, ProcessError>> {
    const folder = command.cwd.unwrapOr("");
    this.#started.push({ command, workingFolder: existsSync(folder) ? readdirSync(folder) : "missing" });
    return this.#answer(command);
  }
}
