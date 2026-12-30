// Starts a program the harness trusts (git, jq, the agent harness's own administration) in this
// program's process group and reports how it ended as a value. Past its time limit the program
// alone is killed, at once. For a program that starts others, or one that must be stopped when the
// operator interrupts a long run, use NodeProcessGroupRunner; for code the harness did not write,
// the untrusted-code port.

import type { Command, Exit, ProcessError, ProcessRunner } from "../../../application/ports/outbound/process.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import type { Result } from "../../../kernel/result.ts";
import { runCollected } from "./collected-run.ts";
import type { Supervision } from "./supervise-child.ts";

const IN_THIS_GROUP: Supervision = { group: "shared", graceMs: 0, interrupted: Maybe.nothing(), reapGroup: false };

export class NodeProcessRunner implements ProcessRunner {
  constructor() {
    Object.freeze(this);
  }

  run(command: Command): Promise<Result<Exit, ProcessError>> {
    return runCollected(command, IN_THIS_GROUP);
  }
}
