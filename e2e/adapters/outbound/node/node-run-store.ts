// Reads a run folder from the local disk.

import { readFile, readdir } from "node:fs/promises";
import type { FolderEntry, RunFile, RunStore, StoreError } from "../../../application/ports/outbound/run-store.ts";
import { Result } from "../../../kernel/result.ts";
import { pathOf } from "./run-file-path.ts";

const ABSENT: ReadonlySet<string> = new Set(["ENOENT", "ENOTDIR"]);

const codeOf = (thrown: unknown): string => (thrown instanceof Error && "code" in thrown && typeof thrown.code === "string" ? thrown.code : "");

const storeError = (file: RunFile, thrown: unknown): StoreError => {
  if (ABSENT.has(codeOf(thrown))) return { kind: "not-found", path: file.path };
  return { kind: "unreadable", path: file.path, detail: thrown instanceof Error ? thrown.message : String(thrown) };
};

const byName = (a: FolderEntry, b: FolderEntry): number => (a.name < b.name ? -1 : 1);

export class NodeRunStore implements RunStore {
  constructor() {
    Object.freeze(this);
  }

  async readText(file: RunFile): Promise<Result<string, StoreError>> {
    const read = await Result.attemptAsync(() => readFile(pathOf(file), "utf8"));
    return read.mapErr((thrown) => storeError(file, thrown));
  }

  async readBytes(file: RunFile): Promise<Result<Uint8Array, StoreError>> {
    const read = await Result.attemptAsync(() => readFile(pathOf(file)));
    return read.map((buffer) => new Uint8Array(buffer)).mapErr((thrown) => storeError(file, thrown));
  }

  async list(folder: RunFile): Promise<Result<readonly FolderEntry[], StoreError>> {
    const read = await Result.attemptAsync(() => readdir(pathOf(folder), { withFileTypes: true }));
    return read
      .map((entries) => entries.map((entry): FolderEntry => ({ name: entry.name, isFolder: entry.isDirectory() })).toSorted(byName))
      .mapErr((thrown) => storeError(folder, thrown));
  }
}
