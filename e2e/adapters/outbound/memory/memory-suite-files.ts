// The daily suite's files held in memory, for tests of the use cases that read and write them.

import type { FilesError, FolderItem, SuiteFiles } from "../../../application/ports/outbound/suite-files.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";

export class MemorySuiteFiles implements SuiteFiles {
  /** Every file by its whole path. */
  readonly files: Map<string, string>;
  /** Each symbolic link and what it points to. */
  readonly links = new Map<string, string>();
  /** Paths that cannot be written, to play a full disk. */
  readonly unwritable = new Set<string>();
  #scratch = 0;

  constructor(files: Readonly<Record<string, string>> = {}) {
    this.files = new Map(Object.entries(files));
  }

  text(path: string): string {
    return this.files.get(path) ?? "";
  }

  async readText(path: string): Promise<Result<string, FilesError>> {
    return Maybe.fromNullable(this.files.get(path)).toResult((): FilesError => ({ kind: "not-found", path }));
  }

  async writeText(path: string, text: string): Promise<Result<string, FilesError>> {
    if (this.unwritable.has(path)) return Result.err({ kind: "unwritable", path, detail: "no space left" });
    this.files.set(path, text);
    return Result.ok(path);
  }

  async appendText(path: string, text: string): Promise<Result<string, FilesError>> {
    return this.writeText(path, this.text(path) + text);
  }

  async list(folder: string): Promise<Result<readonly FolderItem[], FilesError>> {
    const below = [...this.files.keys()].filter((path) => path.startsWith(`${folder}/`)).map((path) => path.slice(folder.length + 1));
    if (below.length === 0) return Result.err({ kind: "not-found", path: folder });
    const items = new Map<string, boolean>();
    for (const rest of below) {
      const name = rest.split("/")[0] ?? rest;
      items.set(name, (items.get(name) ?? false) || rest.includes("/"));
    }
    return Result.ok([...items].map(([name, isFolder]) => ({ name, isFolder })).toSorted((left, right) => (left.name < right.name ? -1 : 1)));
  }

  async filesBelow(folder: string): Promise<Result<readonly string[], FilesError>> {
    return Result.ok([...this.files.keys()].filter((path) => path.startsWith(`${folder}/`)).map((path) => path.slice(folder.length + 1)).toSorted());
  }

  async makeFolder(path: string): Promise<Result<string, FilesError>> {
    return Result.ok(path);
  }

  async makeScratchFolder(prefix: string): Promise<Result<string, FilesError>> {
    this.#scratch += 1;
    return Result.ok(`/scratch/${prefix}${this.#scratch}`);
  }

  async remove(path: string): Promise<Result<string, FilesError>> {
    for (const file of [...this.files.keys()]) if (file === path || file.startsWith(`${path}/`)) this.files.delete(file);
    return Result.ok(path);
  }

  async rename(from: string, to: string): Promise<Result<string, FilesError>> {
    const text = this.files.get(from);
    if (text === undefined) return Result.err({ kind: "unwritable", path: to, detail: `${from} does not exist` });
    this.files.delete(from);
    this.files.set(to, text);
    return Result.ok(to);
  }

  async pointLink(link: string, target: string): Promise<Result<string, FilesError>> {
    this.links.set(link, target);
    return Result.ok(link);
  }
}
