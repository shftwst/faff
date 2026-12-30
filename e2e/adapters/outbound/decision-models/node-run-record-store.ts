// Run files on the local disk. While a run file is held, a lock beside it names the process that
// holds it (../node/file-lock.ts has the lock's rules). A second collector is refused at once.

import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import type { HeldRunFile, RunRecordStore, RunRecordStoreError } from "../../../application/ports/outbound/run-record-store.ts";
import { jsonFile } from "../../../domain/json/json-text.ts";
import { type RunRecord, parseRunRecord, runRecordDocument } from "../../../domain/decision-models/run-record.ts";
import { parseJson } from "../../../domain/json/parse.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import { describeLockError, takeLock } from "../node/file-lock.ts";
import { codeOf } from "../node/system-error.ts";
import { replaceFile } from "../node/replace-file.ts";
import { messageOf } from "../../../kernel/thrown.ts";

export const lockPathFor = (runPath: string): string => `${runPath}.lock`;

class NodeHeldRunFile implements HeldRunFile {
  readonly #path: string;

  constructor(runPath: string) {
    this.#path = runPath;
    Object.freeze(this);
  }

  async read(): Promise<Result<Maybe<RunRecord>, RunRecordStoreError>> {
    const read = await Result.attemptAsync(() => readFile(this.#path, "utf8"));
    if (read.isErr()) return codeOf(read.error) === "ENOENT" ? Result.ok(Maybe.nothing()) : Result.err({ kind: "run-file-unreadable", path: this.#path, detail: messageOf(read.error) });
    return parseJson(this.#path, read.value)
      .mapErr((error): RunRecordStoreError => ({ kind: "run-file-malformed", error: { kind: "run-record-malformed", source: this.#path, detail: `it is not JSON (${error.kind === "not-json" ? error.detail : error.kind})` } }))
      .andThen((json) => parseRunRecord(this.#path, json).mapErr((error): RunRecordStoreError => ({ kind: "run-file-malformed", error })))
      .map((record) => Maybe.some(record));
  }

  async write(record: RunRecord): Promise<Result<RunRecord, RunRecordStoreError>> {
    const written = await replaceFile(this.#path, jsonFile(runRecordDocument(record)));
    return written.map(() => record).mapErr((thrown): RunRecordStoreError => ({ kind: "run-file-unwritable", path: this.#path, detail: messageOf(thrown) }));
  }
}

export class NodeRunRecordStore implements RunRecordStore {
  constructor() {
    Object.freeze(this);
  }

  async holding<T>(runPath: string, session: (file: HeldRunFile) => Promise<T>): Promise<Result<T, RunRecordStoreError>> {
    const lockPath = lockPathFor(runPath);
    const unavailable = (detail: string): RunRecordStoreError => ({ kind: "lock-unavailable", path: lockPath, detail });
    const folder = await Result.attemptAsync(() => mkdir(path.dirname(runPath), { recursive: true }));
    if (folder.isErr()) return Result.err(unavailable(messageOf(folder.error)));
    const taken = await takeLock(lockPath, { kind: "refuse" });
    if (taken.isErr()) return Result.err(taken.error.kind === "held" ? { kind: "held-by-another-process", path: runPath } : unavailable(describeLockError(taken.error)));
    try {
      return Result.ok(await session(new NodeHeldRunFile(runPath)));
    } finally {
      await taken.value.release();
    }
  }
}
