// A run folder held in memory, for tests of the code that reads one.

import type { FolderEntry, RunFile, RunStore, StoreError } from "../../../application/ports/outbound/run-store.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";

/** The files of one run folder by path relative to it, with "/" between the parts. */
export type MemoryFiles = ReadonlyMap<string, string>;

export class MemoryRunStore implements RunStore {
  readonly #runFolder: string;
  readonly #files: MemoryFiles;

  constructor(runFolder: string, files: MemoryFiles) {
    this.#runFolder = runFolder;
    this.#files = files;
    Object.freeze(this);
  }

  async readText(file: RunFile): Promise<Result<string, StoreError>> {
    return this.#contentOf(file).toResult((): StoreError => ({ kind: "not-found", path: file.path }));
  }

  async readBytes(file: RunFile): Promise<Result<Uint8Array, StoreError>> {
    return (await this.readText(file)).map((text) => new TextEncoder().encode(text));
  }

  async list(folder: RunFile): Promise<Result<readonly FolderEntry[], StoreError>> {
    const prefix = folder.path === "" ? "" : `${folder.path}/`;
    const below = folder.runFolder === this.#runFolder ? [...this.#files.keys()].filter((path) => path.startsWith(prefix)).map((path) => path.slice(prefix.length)) : [];
    if (below.length === 0) return Result.err({ kind: "not-found", path: folder.path });
    const entries = new Map(below.map((rest) => [rest.split("/")[0] ?? rest, rest.includes("/")] as const));
    return Result.ok([...entries].map(([name, isFolder]) => ({ name, isFolder })).toSorted((a, b) => (a.name < b.name ? -1 : 1)));
  }

  #contentOf(file: RunFile): Maybe<string> {
    return file.runFolder === this.#runFolder ? Maybe.fromNullable(this.#files.get(file.path)) : Maybe.nothing();
  }
}
