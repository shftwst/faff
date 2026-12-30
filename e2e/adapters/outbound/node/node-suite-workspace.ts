// Writes a workflow suite run's folder on the local disk.

import { cp, mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { RunFile } from "../../../application/ports/outbound/run-store.ts";
import type { SuiteWorkspace, WorkspaceError } from "../../../application/ports/outbound/suite-workspace.ts";
import type { Document } from "../../../domain/json/document.ts";
import { Result } from "../../../kernel/result.ts";
import { jsonFile } from "../../../domain/json/json-text.ts";
import { replaceFile } from "./replace-file.ts";
import { pathOf } from "./run-file-path.ts";
import { codeOf } from "./system-error.ts";
import { messageOf } from "../../../kernel/thrown.ts";

const PRIVATE_TO_USER = 0o700;

const unwritable = (where: string, thrown: unknown): WorkspaceError => ({ kind: "unwritable", path: where, detail: messageOf(thrown) });

export class NodeSuiteWorkspace implements SuiteWorkspace {
  constructor() {
    Object.freeze(this);
  }

  async create(runFolder: string): Promise<Result<string, WorkspaceError>> {
    const made = await Result.attemptAsync(async () => {
      await mkdir(path.dirname(runFolder), { recursive: true });
      await mkdir(runFolder, { mode: PRIVATE_TO_USER });
      return realpath(runFolder);
    });
    return made.mapErr((thrown): WorkspaceError => (codeOf(thrown) === "EEXIST" ? { kind: "already-exists", path: runFolder } : unwritable(runFolder, thrown)));
  }

  async writeText(file: RunFile, text: string): Promise<Result<RunFile, WorkspaceError>> {
    const target = pathOf(file);
    const folder = await Result.attemptAsync(() => mkdir(path.dirname(target), { recursive: true }));
    const written = await folder.andThenAsync(() => replaceFile(target, text));
    return written.map(() => file).mapErr((thrown) => unwritable(file.path, thrown));
  }

  writeJson(file: RunFile, document: Document): Promise<Result<RunFile, WorkspaceError>> {
    return this.writeText(file, jsonFile(document));
  }

  async copyFolder(from: RunFile, to: RunFile): Promise<Result<RunFile, WorkspaceError>> {
    const copied = await Result.attemptAsync(() => cp(pathOf(from), pathOf(to), { recursive: true, dereference: true }));
    return copied.map(() => to).mapErr((thrown) => unwritable(to.path, thrown));
  }

  async makeScratchFolder(): Promise<Result<string, WorkspaceError>> {
    const made = await Result.attemptAsync(() => mkdtemp(path.join(tmpdir(), "faff-suite-case-")));
    return made.mapErr((thrown) => unwritable(tmpdir(), thrown));
  }

  async removeScratchFolder(folder: string): Promise<Result<string, WorkspaceError>> {
    const removed = await Result.attemptAsync(() => rm(folder, { recursive: true, force: true }));
    return removed.map(() => folder).mapErr((thrown) => unwritable(folder, thrown));
  }
}
