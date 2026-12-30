// Writes the fixture's own files into a run folder on the local disk.

import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { FixtureFolder, FolderError } from "../../../application/ports/outbound/fixture-folder.ts";
import type { RunFile } from "../../../application/ports/outbound/run-store.ts";
import type { Document } from "../../../domain/json/document.ts";
import { Result } from "../../../kernel/result.ts";
import { jsonFile } from "../../../domain/json/json-text.ts";
import { pathOf } from "./run-file-path.ts";
import { shellQuoted, writeScript } from "./shell-script.ts";
import { codeOf } from "./system-error.ts";
import { messageOf } from "../../../kernel/thrown.ts";

const folderError = (file: RunFile, thrown: unknown): FolderError =>
  codeOf(thrown) === "EEXIST" ? { kind: "already-exists", path: file.path } : { kind: "unwritable", path: file.path, detail: messageOf(thrown) };

export class NodeFixtureFolder implements FixtureFolder {
  constructor() {
    Object.freeze(this);
  }

  locate(file: RunFile): string {
    return path.resolve(pathOf(file));
  }

  async makeFolder(folder: RunFile): Promise<Result<RunFile, FolderError>> {
    const made = await Result.attemptAsync(async () => {
      await mkdir(path.dirname(pathOf(folder)), { recursive: true });
      await mkdir(pathOf(folder));
    });
    return made.map(() => folder).mapErr((thrown) => folderError(folder, thrown));
  }

  async writeJson(file: RunFile, document: Document): Promise<Result<RunFile, FolderError>> {
    const written = await Result.attemptAsync(() => writeFile(pathOf(file), jsonFile(document), { flag: "wx" }));
    return written.map(() => file).mapErr((thrown) => folderError(file, thrown));
  }

  async writeLauncher(file: RunFile, command: readonly string[]): Promise<Result<RunFile, FolderError>> {
    const written = await Result.attemptAsync(() => writeScript(pathOf(file), `exec ${command.map(shellQuoted).join(" ")} "$@"`));
    return written.map(() => file).mapErr((thrown) => folderError(file, thrown));
  }
}
