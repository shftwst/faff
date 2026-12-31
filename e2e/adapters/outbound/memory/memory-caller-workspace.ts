// Where a command was run, described by what it holds, for tests.

import type { CallerWorkspace, WorkspaceError } from "../../../application/ports/outbound/caller-workspace.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";

export interface MemoryWorkspace {
  readonly branch: Maybe<string>;
  /** File content by the path the caller would name. */
  readonly files: ReadonlyMap<string, string>;
  readonly standardInput: string;
}

export class MemoryCallerWorkspace implements CallerWorkspace {
  readonly #workspace: MemoryWorkspace;

  constructor(workspace: MemoryWorkspace) {
    this.#workspace = workspace;
    Object.freeze(this);
  }

  async currentBranch(): Promise<Result<Maybe<string>, WorkspaceError>> {
    return Result.ok(this.#workspace.branch);
  }

  async readText(path: string): Promise<Result<string, WorkspaceError>> {
    return Maybe.fromNullable(this.#workspace.files.get(path)).toResult((): WorkspaceError => ({ kind: "unreadable", what: path, detail: "no such file" }));
  }

  async readStandardInput(): Promise<Result<string, WorkspaceError>> {
    return Result.ok(this.#workspace.standardInput);
  }
}
