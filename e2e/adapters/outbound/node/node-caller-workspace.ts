// The folder a command was run in and the input it was given, on this machine.

import { readFile } from "node:fs/promises";
import path from "node:path";
import { text } from "node:stream/consumers";
import type { CallerWorkspace, WorkspaceError } from "../../../application/ports/outbound/caller-workspace.ts";
import type { ProcessRunner } from "../../../application/ports/outbound/process.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import { messageOf } from "../../../kernel/thrown.ts";

const TIMEOUT_MS = 30_000;

export class NodeCallerWorkspace implements CallerWorkspace {
  readonly #processes: ProcessRunner;
  readonly #folder: string;
  readonly #input: NodeJS.ReadableStream;

  constructor(processes: ProcessRunner, folder: string, input: NodeJS.ReadableStream) {
    this.#processes = processes;
    this.#folder = folder;
    this.#input = input;
    Object.freeze(this);
  }

  async currentBranch(): Promise<Result<Maybe<string>, WorkspaceError>> {
    const query = ["branch", "--show-current"];
    const ran = await this.#processes.run({ program: "git", args: query, cwd: Maybe.some(this.#folder), env: Maybe.nothing(), stdin: Maybe.nothing(), timeoutMs: TIMEOUT_MS });
    return ran
      .mapErr((cause): WorkspaceError => ({ kind: "git", cause: { kind: "git-not-run", cause } }))
      .andThen((exit) => {
        if (exit.code !== 0) return Result.err<WorkspaceError>({ kind: "git", cause: { kind: "git-failed", query: query.join(" "), exitCode: exit.code, stderr: exit.stderr } });
        return Result.ok(Maybe.some(exit.stdout.trim()).filter((branch) => branch !== ""));
      });
  }

  async readText(file: string): Promise<Result<string, WorkspaceError>> {
    const read = await Result.attemptAsync(() => readFile(path.resolve(this.#folder, file), "utf8"));
    return read.mapErr((thrown): WorkspaceError => ({ kind: "unreadable", what: file, detail: messageOf(thrown) }));
  }

  async readStandardInput(): Promise<Result<string, WorkspaceError>> {
    const read = await Result.attemptAsync(() => text(this.#input));
    return read.mapErr((thrown): WorkspaceError => ({ kind: "unreadable", what: "standard input", detail: messageOf(thrown) }));
  }
}
