// The one place a program is started: spawn it, hand on what it writes, hold it to its time limit,
// and stop it. Every runner and the agent harness's session go through here, so a time limit, an
// interruption and an output limit mean the same thing wherever a program is started.

import { spawn } from "node:child_process";
import { statSync } from "node:fs";
import type { Command, ProcessError } from "../../../application/ports/outbound/process.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import { messageOf } from "../../../kernel/thrown.ts";
import { whileLive } from "./live-groups.ts";
import { codeOf } from "./system-error.ts";

export interface Supervision {
  /**
   * `own`: the program leads a new process group, and stopping it stops the whole group, so nothing
   * it started outlives it. The group is detached from the terminal, so it is also stopped when this
   * program is interrupted (through `interrupted`, or through live-groups.ts when there is none).
   * `shared`: the program stays in this program's group, where the terminal's Ctrl-C reaches it, and
   * stopping it stops that one process only. For short commands of programs the harness trusts.
   */
  readonly group: "own" | "shared";
  /** How long a stopped program has to end after SIGTERM before SIGKILL. 0 sends SIGKILL at once. */
  readonly graceMs: number;
  /** The operator's request to stop, where the caller listens for one. */
  readonly interrupted: Maybe<AbortSignal>;
  /** With `own`: kill what is left of the group as soon as its leader has ended. */
  readonly reapGroup: boolean;
}

/** Called with each piece a stream gives. `enough` asks for the program to be stopped. */
export type Tap = (chunk: Buffer) => "more" | "enough";

export interface Taps {
  readonly stdout: Tap;
  /** Nothing: standard error is not read at all. */
  readonly stderr: Maybe<Tap>;
}

export type ChildEnding =
  | { readonly kind: "exited"; readonly code: number }
  | { readonly kind: "signalled"; readonly signal: string }
  | { readonly kind: "timed-out" }
  | { readonly kind: "interrupted" }
  | { readonly kind: "output-over-limit"; readonly stream: "stdout" | "stderr" };

export type StartError = Extract<ProcessError, { readonly kind: "program-not-found" | "working-folder-missing" | "could-not-start" }>;

const isFolder = (folder: string): boolean => Result.attempt(() => statSync(folder).isDirectory()).unwrapOr(() => false);

// Node reports a working folder that is not there with the code of a program that is not there.
const startError = (command: Command, thrown: unknown): StartError => {
  const { program } = command;
  const missingFolder = command.cwd.filter((folder) => !isFolder(folder));
  if (missingFolder.isSome()) return { kind: "working-folder-missing", program, folder: missingFolder.value };
  return codeOf(thrown) === "ENOENT" ? { kind: "program-not-found", program } : { kind: "could-not-start", program, detail: messageOf(thrown) };
};

export const superviseChild = (command: Command, supervision: Supervision, taps: Taps): Promise<Result<ChildEnding, StartError>> => {
  const { program } = command;
  const ownGroup = supervision.group === "own";
  if (supervision.interrupted.map((signal) => signal.aborted).unwrapOr(false)) return Promise.resolve(Result.ok({ kind: "interrupted" }));
  return new Promise((resolve) => {
    // spawn throws, before it starts anything, at an argument it cannot pass on, such as one that holds a NUL.
    const spawned = Result.attempt(() =>
      spawn(program, [...command.args], {
        cwd: command.cwd.unwrapOr(process.cwd()),
        env: command.env.match({ some: (env) => ({ ...env }), nothing: () => process.env }),
        stdio: ["pipe", "pipe", taps.stderr.isSome() ? "pipe" : "ignore"],
        detached: ownGroup,
      }),
    );
    if (spawned.isErr()) {
      resolve(Result.err({ kind: "could-not-start", program, detail: messageOf(spawned.error) }));
      return;
    }
    const child = spawned.value;
    let stoppedAs: ChildEnding | undefined;
    let escalation: NodeJS.Timeout | undefined;

    // A group that is already gone answers with an error, which is the outcome wanted.
    const signal = (name: NodeJS.Signals): void => {
      const { pid } = child;
      if (!ownGroup) child.kill(name);
      else if (pid !== undefined) Result.attempt(() => process.kill(-pid, name));
    };
    const stop = (ending: ChildEnding): void => {
      if (stoppedAs !== undefined) return;
      stoppedAs = ending;
      if (supervision.graceMs === 0) {
        signal("SIGKILL");
        return;
      }
      signal("SIGTERM");
      escalation = setTimeout(() => signal("SIGKILL"), supervision.graceMs);
    };
    const onInterrupted = (): void => stop({ kind: "interrupted" });
    const timer = setTimeout(() => stop({ kind: "timed-out" }), command.timeoutMs);
    supervision.interrupted.map((asked) => asked.addEventListener("abort", onInterrupted));
    const delist = ownGroup && supervision.interrupted.isNothing() ? whileLive(() => signal("SIGKILL")) : (): void => {};
    const settle = (): void => {
      clearTimeout(timer);
      clearTimeout(escalation);
      supervision.interrupted.map((asked) => asked.removeEventListener("abort", onInterrupted));
      delist();
    };

    const wire = (stream: NodeJS.ReadableStream | null, tap: Tap, name: "stdout" | "stderr"): void => {
      stream?.on("data", (chunk: Buffer) => {
        if (tap(chunk) === "enough") stop({ kind: "output-over-limit", stream: name });
      });
    };
    wire(child.stdout, taps.stdout, "stdout");
    taps.stderr.map((tap) => wire(child.stderr, tap, "stderr"));

    child.on("error", (error) => {
      settle();
      resolve(Result.err(startError(command, error)));
    });
    // Something the program started may ignore SIGTERM, or may simply have been left running.
    child.on("exit", () => {
      if (ownGroup && (stoppedAs !== undefined || supervision.reapGroup)) signal("SIGKILL");
    });
    child.on("close", (code, killedBy) => {
      settle();
      resolve(Result.ok(stoppedAs ?? (code === null ? { kind: "signalled", signal: killedBy ?? "an unknown signal" } : { kind: "exited", code })));
    });
    child.stdin?.on("error", () => {});
    child.stdin?.end(command.stdin.unwrapOr(""));
  });
};
