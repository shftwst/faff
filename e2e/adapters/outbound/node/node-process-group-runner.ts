// Starts a program as the leader of its own process group and stops the whole group when the time
// limit passes or the operator interrupts, so nothing the program started (a test's child, a model
// client) outlives it. It differs from NodeProcessRunner in its supervision alone: the group, the
// grace a stopped group is given, and the interruption it listens for.

import type { Command, Exit, ProcessError, ProcessRunner } from "../../../application/ports/outbound/process.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import type { Result } from "../../../kernel/result.ts";
import { runCollected } from "./collected-run.ts";
import type { Supervision } from "./supervise-child.ts";

/** How long the group has to end after SIGTERM before it is sent SIGKILL. */
export const GRACE_MS = 5000;

export class NodeProcessGroupRunner implements ProcessRunner {
  readonly #supervision: Supervision;

  constructor(interrupted: AbortSignal) {
    this.#supervision = { group: "own", graceMs: GRACE_MS, interrupted: Maybe.some(interrupted), reapGroup: false };
    Object.freeze(this);
  }

  run(command: Command): Promise<Result<Exit, ProcessError>> {
    return runCollected(command, this.#supervision);
  }
}
