// A run folder's records held in memory, for tests of the code that writes them. It can also be read
// as a run store, so a test sees what a later reader of the folder would.

import type { RecordError, RunRecorder } from "../../../application/ports/outbound/run-recorder.ts";
import type { RunFile } from "../../../application/ports/outbound/run-store.ts";
import type { Document } from "../../../domain/json/document.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import { jsonFile, jsonLine } from "../../../domain/json/json-text.ts";

export class MemoryRunRecorder implements RunRecorder {
  readonly #root: string;
  readonly #files = new Map<string, string>();
  readonly #unwritable: ReadonlySet<string>;
  #opened = false;

  /** `unwritable` names the files, by path inside the run folder, that refuse every write. */
  constructor(root: string, unwritable: readonly string[] = []) {
    this.#root = root;
    this.#unwritable = new Set(unwritable);
  }

  /** The text a file holds now, or Nothing when it was never written. */
  text(path: string): Maybe<string> {
    return Maybe.fromNullable(this.#files.get(path));
  }

  files(): ReadonlyMap<string, string> {
    return new Map(this.#files);
  }

  locate(file: RunFile): string {
    return file.path === "" ? this.#root : `${this.#root}/${file.path}`;
  }

  async open(runFolder: RunFile): Promise<Result<RunFile, RecordError>> {
    if (this.#opened) return Result.err({ kind: "already-exists", path: runFolder.path });
    this.#opened = true;
    return Result.ok(runFolder);
  }

  async save(file: RunFile, document: Document): Promise<Result<RunFile, RecordError>> {
    return this.#write(file, () => jsonFile(document));
  }

  async begin(file: RunFile): Promise<Result<RunFile, RecordError>> {
    if (this.#files.has(file.path)) return Result.err({ kind: "already-exists", path: file.path });
    return this.#write(file, () => "");
  }

  async append(file: RunFile, document: Document): Promise<Result<RunFile, RecordError>> {
    return this.#write(file, (before) => before + jsonLine(document));
  }

  #write(file: RunFile, content: (before: string) => string): Result<RunFile, RecordError> {
    if (this.#unwritable.has(file.path)) return Result.err({ kind: "unwritable", path: file.path, detail: "the test made it so" });
    this.#files.set(file.path, content(this.text(file.path).unwrapOr("")));
    return Result.ok(file);
  }
}
