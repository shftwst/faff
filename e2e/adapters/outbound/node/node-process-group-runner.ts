// Starts a program as the leader of its own process group and stops the whole group when the time
// limit passes or the operator interrupts, so nothing the program started (a test's child, a model
// client) outlives it.

import { spawn } from "node:child_process";
import type { Command, Exit, ProcessError, ProcessRunner } from "../../../application/ports/outbound/process.ts";
import { Result } from "../../../kernel/result.ts";
import { messageOf } from "../../../kernel/thrown.ts";
import { collect } from "./collected-output.ts";

/** How long the group has to end after SIGTERM before it is sent SIGKILL. */
const GRACE_MS = 5000;
const INTERRUPTION = "the operator's interruption";

export class NodeProcessGroupRunner implements ProcessRunner {
  readonly #interrupted: AbortSignal;

  constructor(interrupted: AbortSignal) {
    this.#interrupted = interrupted;
    Object.freeze(this);
  }

  run(command: Command): Promise<Result<Exit, ProcessError>> {
    const { program } = command;
    if (this.#interrupted.aborted) return Promise.resolve(Result.err({ kind: "killed", program, signal: INTERRUPTION }));
    return new Promise((resolve) => {
      // spawn throws, before it starts anything, at an argument it cannot pass on, such as one that holds a NUL.
      const spawned = Result.attempt(() =>
        spawn(program, [...command.args], {
          cwd: command.cwd.match({ some: (cwd) => cwd, nothing: () => process.cwd() }),
          env: command.env.match({ some: (env) => ({ ...env }), nothing: () => process.env }),
          stdio: ["ignore", "pipe", "pipe"],
          detached: true,
        }),
      );
      if (spawned.isErr()) {
        resolve(Result.err({ kind: "could-not-start", program, detail: messageOf(spawned.error) }));
        return;
      }
      const child = spawned.value;
      const stdout = collect(child.stdout);
      const stderr = collect(child.stderr);
      let stoppedBy: "time limit" | "interruption" | undefined;
      let escalation: NodeJS.Timeout | undefined;

      // A group that is already gone answers with an error, which is the outcome wanted.
      const signalGroup = (signal: NodeJS.Signals): void => {
        const { pid } = child;
        if (pid !== undefined) Result.attempt(() => process.kill(-pid, signal));
      };
      const stop = (why: "time limit" | "interruption"): void => {
        if (stoppedBy !== undefined) return;
        stoppedBy = why;
        signalGroup("SIGTERM");
        escalation = setTimeout(() => signalGroup("SIGKILL"), GRACE_MS);
      };
      const onInterrupted = (): void => stop("interruption");
      const timer = setTimeout(() => stop("time limit"), command.timeoutMs);
      this.#interrupted.addEventListener("abort", onInterrupted);
      const settle = (): void => {
        clearTimeout(timer);
        clearTimeout(escalation);
        this.#interrupted.removeEventListener("abort", onInterrupted);
      };

      child.on("error", (error: NodeJS.ErrnoException) => {
        settle();
        resolve(Result.err(error.code === "ENOENT" ? { kind: "program-not-found", program } : { kind: "could-not-start", program, detail: error.message }));
      });
      // Something the program started may ignore SIGTERM and outlive it.
      child.on("exit", () => {
        if (stoppedBy !== undefined) signalGroup("SIGKILL");
      });
      child.on("close", (code, signal) => {
        settle();
        if (stoppedBy === "time limit") resolve(Result.err({ kind: "timed-out", program, afterMs: command.timeoutMs, stdout: stdout.text(), stderr: stderr.text() }));
        else if (stoppedBy === "interruption") resolve(Result.err({ kind: "killed", program, signal: INTERRUPTION }));
        else if (code === null) resolve(Result.err({ kind: "killed", program, signal: signal ?? "an unknown signal" }));
        else resolve(Result.ok({ code, stdout: stdout.text(), stderr: stderr.text() }));
      });
    });
  }
}
