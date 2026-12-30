// Starts other programs with Node's child_process and reports how each ended as a value.

import { spawn } from "node:child_process";
import type { Command, Exit, ProcessError, ProcessRunner } from "../../../application/ports/outbound/process.ts";
import { Result } from "../../../kernel/result.ts";
import { messageOf } from "../../../kernel/thrown.ts";
import { collect } from "./collected-output.ts";

export class NodeProcessRunner implements ProcessRunner {
  constructor() {
    Object.freeze(this);
  }

  run(command: Command): Promise<Result<Exit, ProcessError>> {
    const { program } = command;
    return new Promise((resolve) => {
      // spawn throws, before it starts anything, at an argument it cannot pass on, such as one that holds a NUL.
      const spawned = Result.attempt(() =>
        spawn(program, [...command.args], {
          cwd: command.cwd.match({ some: (cwd) => cwd, nothing: () => process.cwd() }),
          env: command.env.match({ some: (env) => ({ ...env }), nothing: () => process.env }),
          stdio: ["pipe", "pipe", "pipe"],
        }),
      );
      if (spawned.isErr()) {
        resolve(Result.err({ kind: "could-not-start", program, detail: messageOf(spawned.error) }));
        return;
      }
      const child = spawned.value;
      const stdout = collect(child.stdout);
      const stderr = collect(child.stderr);
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        child.kill("SIGKILL");
      }, command.timeoutMs);

      child.on("error", (error: NodeJS.ErrnoException) => {
        clearTimeout(timer);
        resolve(Result.err(error.code === "ENOENT" ? { kind: "program-not-found", program } : { kind: "could-not-start", program, detail: error.message }));
      });
      child.on("close", (code, signal) => {
        clearTimeout(timer);
        if (timedOut) resolve(Result.err({ kind: "timed-out", program, afterMs: command.timeoutMs, stdout: stdout.text(), stderr: stderr.text() }));
        else if (code === null) resolve(Result.err({ kind: "killed", program, signal: signal ?? "an unknown signal" }));
        else resolve(Result.ok({ code, stdout: stdout.text(), stderr: stderr.text() }));
      });
      child.stdin.on("error", () => {});
      child.stdin.end(command.stdin.unwrapOr(""));
    });
  }
}
