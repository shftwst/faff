// Writes the driver's records into a run folder on the local disk.

import { appendFile, mkdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { RecordError, RunRecorder } from "../../../application/ports/outbound/run-recorder.ts";
import type { RunFile } from "../../../application/ports/outbound/run-store.ts";
import type { Document } from "../../../domain/wire/document.ts";
import { Result } from "../../../kernel/result.ts";
import { jsonLine, jsonText } from "./json-text.ts";
import { pathOf } from "./run-file-path.ts";
import { codeOf, messageOf } from "./system-error.ts";

const PRIVATE_TO_THIS_USER = 0o700;

const recordError = (file: RunFile, thrown: unknown): RecordError =>
  codeOf(thrown) === "EEXIST" ? { kind: "already-exists", path: file.path } : { kind: "unwritable", path: file.path, detail: messageOf(thrown) };

export class NodeRunRecorder implements RunRecorder {
  constructor() {
    Object.freeze(this);
  }

  locate(file: RunFile): string {
    return path.resolve(pathOf(file));
  }

  async open(runFolder: RunFile): Promise<Result<RunFile, RecordError>> {
    const made = await Result.attemptAsync(async () => {
      await mkdir(path.dirname(path.resolve(pathOf(runFolder))), { recursive: true });
      await mkdir(pathOf(runFolder), { mode: PRIVATE_TO_THIS_USER });
    });
    return made.map(() => runFolder).mapErr((thrown) => recordError(runFolder, thrown));
  }

  /** Written beside the record and then moved over it, which replaces the record in one step. */
  async save(file: RunFile, document: Document): Promise<Result<RunFile, RecordError>> {
    const target = pathOf(file);
    const saved = await Result.attemptAsync(async () => {
      await writeFile(`${target}.tmp`, jsonText(document));
      await rename(`${target}.tmp`, target);
    });
    return saved.map(() => file).mapErr((thrown) => recordError(file, thrown));
  }

  async begin(file: RunFile): Promise<Result<RunFile, RecordError>> {
    const begun = await Result.attemptAsync(() => writeFile(pathOf(file), "", { flag: "wx" }));
    return begun.map(() => file).mapErr((thrown) => recordError(file, thrown));
  }

  async append(file: RunFile, document: Document): Promise<Result<RunFile, RecordError>> {
    const added = await Result.attemptAsync(() => appendFile(pathOf(file), jsonLine(document)));
    return added.map(() => file).mapErr((thrown) => recordError(file, thrown));
  }
}
