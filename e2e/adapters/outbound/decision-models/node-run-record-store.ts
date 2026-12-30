// Run files on the local disk. While a run file is held, a lock file beside it names the process
// that holds it. A lock whose owner is no longer running is taken over; a lock whose owner is
// running is a refusal, at once.

import { mkdir, open, readFile, rm } from "node:fs/promises";
import path from "node:path";
import type { HeldRunFile, RunRecordStore, RunRecordStoreError } from "../../../application/ports/outbound/run-record-store.ts";
import { FILE, jsonText } from "../../../domain/decision-models/json-text.ts";
import { type RunRecord, parseRunRecord, runRecordDocument } from "../../../domain/decision-models/run-record.ts";
import { parseJson } from "../../../domain/evidence/json.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import { codeOf, messageOf } from "../node/system-error.ts";
import { replaceFile } from "./replace-file.ts";

export const lockPathFor = (runPath: string): string => `${runPath}.lock`;

const isRunning = (processId: number): boolean => {
  const signalled = Result.attempt(() => process.kill(processId, 0));
  return signalled.isOk() || codeOf(signalled.error) === "EPERM";
};

/** Whether the lock names a process that is running. A lock that cannot be read is taken to be held. */
const isHeld = async (lockPath: string): Promise<boolean> => {
  const owner = await Result.attemptAsync(() => readFile(lockPath, "utf8"));
  return owner.match({ ok: (text) => !(Number.isInteger(Number(text)) && Number(text) > 0) || isRunning(Number(text)), err: (thrown) => codeOf(thrown) !== "ENOENT" });
};

const claim = async (lockPath: string): Promise<Result<string, unknown>> =>
  Result.attemptAsync(async () => {
    const handle = await open(lockPath, "wx");
    try {
      await handle.writeFile(String(process.pid));
    } finally {
      await handle.close();
    }
    return lockPath;
  });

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
    const written = await replaceFile(this.#path, `${jsonText(runRecordDocument(record), FILE)}\n`);
    return written.map(() => record).mapErr((thrown): RunRecordStoreError => ({ kind: "run-file-unwritable", path: this.#path, detail: messageOf(thrown) }));
  }
}

export class NodeRunRecordStore implements RunRecordStore {
  constructor() {
    Object.freeze(this);
  }

  async holding<T>(runPath: string, session: (file: HeldRunFile) => Promise<T>): Promise<Result<T, RunRecordStoreError>> {
    const taken = await this.#take(runPath);
    if (taken.isErr()) return Result.err(taken.error);
    try {
      return Result.ok(await session(new NodeHeldRunFile(runPath)));
    } finally {
      await rm(taken.value, { force: true });
    }
  }

  async #take(runPath: string): Promise<Result<string, RunRecordStoreError>> {
    const lockPath = lockPathFor(runPath);
    const unavailable = (thrown: unknown): RunRecordStoreError => ({ kind: "lock-unavailable", path: lockPath, detail: messageOf(thrown) });
    const folder = await Result.attemptAsync(() => mkdir(path.dirname(runPath), { recursive: true }));
    if (folder.isErr()) return Result.err(unavailable(folder.error));
    const first = await claim(lockPath);
    if (first.isOk() || codeOf(first.error) !== "EEXIST") return first.mapErr(unavailable);
    if (await isHeld(lockPath)) return Result.err({ kind: "held-by-another-process", path: runPath });
    // The owner is gone. Its lock is removed and the claim is made once more; losing that race to another collector is a refusal.
    await rm(lockPath, { force: true });
    const second = await claim(lockPath);
    return second.mapErr((thrown): RunRecordStoreError => (codeOf(thrown) === "EEXIST" ? { kind: "held-by-another-process", path: runPath } : unavailable(thrown)));
  }
}
