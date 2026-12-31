// Runs untrusted code in a container, through the `docker` or `podman` on this machine.
// container-command.ts says what the container is given. The runtime's client is a program the
// harness trusts; the code runs behind it.
//
// Ending the client does not end the container, so a run that did not end by itself (a time limit,
// an output limit, an interruption) is followed by a forced removal of the container by name.

import { randomBytes } from "node:crypto";
import { realpath } from "node:fs/promises";
import type { Exit, ProcessRunner } from "../../../application/ports/outbound/process.ts";
import type { UntrustedCode, UntrustedNodeRun, UntrustedRunError } from "../../../application/ports/outbound/untrusted-code.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import { messageOf } from "../../../kernel/thrown.ts";
import { runCollected } from "./collected-run.ts";
import { type ContainerSettings, containerArguments, removalArguments } from "./container-command.ts";
import { UNTRUSTED_OUTPUT_LIMIT_BYTES, UNTRUSTED_SUPERVISION } from "./host-untrusted-code.ts";

/** The exit code `docker run` and `podman run` keep for their own failures: the container was never started. */
const RUNTIME_FAILED = 125;

/** Starting a container takes time the code under test should not be charged for. */
const START_ALLOWANCE_MS = 15_000;
const REMOVAL_TIMEOUT_MS = 30_000;

export class ContainerUntrustedCode implements UntrustedCode {
  readonly #settings: ContainerSettings;
  readonly #processes: ProcessRunner;

  /** `processes` runs the removal of a container that had to be stopped. */
  constructor(settings: ContainerSettings, processes: ProcessRunner) {
    this.#settings = settings;
    this.#processes = processes;
    Object.freeze(this);
  }

  async runNode(run: UntrustedNodeRun): Promise<Result<Exit, UntrustedRunError>> {
    const { runtime } = this.#settings;
    // The runtime mounts the path it is given; a link in it may not exist where the runtime's daemon looks.
    const checkout = await Result.attemptAsync(() => realpath(run.checkout));
    if (checkout.isErr()) return Result.err({ kind: "sandbox-failed", sandbox: runtime, detail: messageOf(checkout.error) });
    const name = `faff-e2e-untrusted-${randomBytes(8).toString("hex")}`;
    const ran = await runCollected(
      { program: runtime, args: containerArguments(this.#settings, { ...run, checkout: checkout.value }, name), cwd: Maybe.nothing(), env: Maybe.nothing(), stdin: run.stdin, timeoutMs: run.timeoutMs + START_ALLOWANCE_MS },
      UNTRUSTED_SUPERVISION,
      Maybe.some(UNTRUSTED_OUTPUT_LIMIT_BYTES),
    );
    if (ran.isErr()) {
      await this.#processes.run({ program: runtime, args: removalArguments(name), cwd: Maybe.nothing(), env: Maybe.nothing(), stdin: Maybe.nothing(), timeoutMs: REMOVAL_TIMEOUT_MS });
      return Result.err({ kind: "process-failed", cause: ran.error });
    }
    // The code under test can also exit with this code; the runtime's own failure says so on standard error.
    if (ran.value.code === RUNTIME_FAILED && ran.value.stdout === "") return Result.err({ kind: "sandbox-failed", sandbox: runtime, detail: ran.value.stderr.trim() });
    return Result.ok(ran.value);
  }
}
