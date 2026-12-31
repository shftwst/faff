// The daily suite's files on the local disk.

import { appendFile, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { FilesError, FolderItem, SuiteFiles } from "../../../application/ports/outbound/suite-files.ts";
import { Result } from "../../../kernel/result.ts";
import { messageOf } from "../../../kernel/thrown.ts";
import { replaceFile } from "./replace-file.ts";
import { codeOf } from "./system-error.ts";

const ABSENT: ReadonlySet<string> = new Set(["ENOENT", "ENOTDIR"]);

const readError = (where: string, thrown: unknown): FilesError => (ABSENT.has(codeOf(thrown)) ? { kind: "not-found", path: where } : { kind: "unreadable", path: where, detail: messageOf(thrown) });
const writeError = (where: string) => (thrown: unknown): FilesError => ({ kind: "unwritable", path: where, detail: messageOf(thrown) });

const byName = (left: string, right: string): number => (left < right ? -1 : left > right ? 1 : 0);

export class NodeSuiteFiles implements SuiteFiles {
  constructor() {
    Object.freeze(this);
  }

  async readText(file: string): Promise<Result<string, FilesError>> {
    return (await Result.attemptAsync(() => readFile(file, "utf8"))).mapErr((thrown) => readError(file, thrown));
  }

  async writeText(file: string, text: string): Promise<Result<string, FilesError>> {
    const folder = await Result.attemptAsync(() => mkdir(path.dirname(file), { recursive: true }));
    return (await folder.andThenAsync(() => replaceFile(file, text))).map(() => file).mapErr(writeError(file));
  }

  async appendText(file: string, text: string): Promise<Result<string, FilesError>> {
    const appended = await Result.attemptAsync(async () => {
      await mkdir(path.dirname(file), { recursive: true });
      await appendFile(file, text);
    });
    return appended.map(() => file).mapErr(writeError(file));
  }

  async list(folder: string): Promise<Result<readonly FolderItem[], FilesError>> {
    const read = await Result.attemptAsync(() => readdir(folder, { withFileTypes: true }));
    return read
      .map((entries) => entries.map((entry): FolderItem => ({ name: entry.name, isFolder: entry.isDirectory() })).toSorted((left, right) => byName(left.name, right.name)))
      .mapErr((thrown) => readError(folder, thrown));
  }

  async filesBelow(folder: string): Promise<Result<readonly string[], FilesError>> {
    const read = await Result.attemptAsync(() => readdir(folder, { withFileTypes: true, recursive: true }));
    return read
      .map((entries) => entries.filter((entry) => entry.isFile()).map((entry) => path.relative(folder, path.join(entry.parentPath, entry.name)).split(path.sep).join("/")).toSorted(byName))
      .orElse((thrown) => (ABSENT.has(codeOf(thrown)) ? Result.ok([]) : Result.err(readError(folder, thrown))));
  }

  async makeFolder(folder: string): Promise<Result<string, FilesError>> {
    return (await Result.attemptAsync(() => mkdir(folder, { recursive: true }))).map(() => folder).mapErr(writeError(folder));
  }

  async makeScratchFolder(prefix: string): Promise<Result<string, FilesError>> {
    // The real path, because programs print resolved paths and a temporary folder can sit behind a link.
    return (await Result.attemptAsync(async () => realpath(await mkdtemp(path.join(tmpdir(), prefix))))).mapErr(writeError(tmpdir()));
  }

  async remove(target: string): Promise<Result<string, FilesError>> {
    return (await Result.attemptAsync(() => rm(target, { recursive: true, force: true }))).map(() => target).mapErr(writeError(target));
  }

  async rename(from: string, to: string): Promise<Result<string, FilesError>> {
    return (await Result.attemptAsync(() => rename(from, to))).map(() => to).mapErr(writeError(to));
  }

  async pointLink(link: string, target: string): Promise<Result<string, FilesError>> {
    const pointed = await Result.attemptAsync(async () => {
      await rm(link, { force: true });
      await symlink(target, link);
    });
    return pointed.map(() => link).mapErr(writeError(link));
  }
}
