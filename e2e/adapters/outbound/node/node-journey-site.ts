// A journey's folder on the local disk, and the writes and reads a journey makes in it.

import { chmod, mkdir, mkdtemp, readFile, realpath, rm, stat, utimes, writeFile } from "node:fs/promises";
import path from "node:path";
import type { JourneySite, SiteError } from "../../../application/ports/outbound/journey-site.ts";
import type { Entry } from "../../../domain/journey/judgement.ts";
import { Result } from "../../../kernel/result.ts";
import { messageOf } from "../../../kernel/thrown.ts";
import { codeOf } from "./system-error.ts";

const unwritable = (target: string) => (thrown: unknown): SiteError => ({ kind: "unwritable", path: target, detail: messageOf(thrown) });

export class NodeJourneySite implements JourneySite {
  readonly #base: string;

  /** `base` is the folder every journey's own folder is made in. It is made when the first journey opens. */
  constructor(base: string) {
    this.#base = base;
    Object.freeze(this);
  }

  async open(journey: string): Promise<Result<string, SiteError>> {
    const made = await Result.attemptAsync(async () => {
      await mkdir(this.#base, { recursive: true });
      // Links are followed, because faff and git print paths that way and a journey compares them.
      const folder = await realpath(await mkdtemp(path.join(this.#base, `${journey}-`)));
      await mkdir(path.join(folder, "home"));
      await mkdir(path.join(folder, "tmp"));
      return folder;
    });
    return made.mapErr((thrown): SiteError => ({ kind: "not-made", path: path.join(this.#base, journey), detail: messageOf(thrown) }));
  }

  async close(folder: string): Promise<Result<string, SiteError>> {
    const removed = await Result.attemptAsync(async () => {
      // A file a journey made unreadable sits in a folder that can still be emptied; a folder made unreadable would not be.
      await rm(folder, { recursive: true, force: true });
    });
    return removed.map(() => folder).mapErr(unwritable(folder));
  }

  async entry(target: string): Promise<Result<Entry, SiteError>> {
    const read = await Result.attemptAsync(async (): Promise<Entry> => ((await stat(target)).isDirectory() ? { kind: "folder" } : { kind: "file", text: await readFile(target, "utf8") }));
    return read.orElse((thrown) =>
      codeOf(thrown) === "ENOENT" || codeOf(thrown) === "ENOTDIR" ? Result.ok<Entry, SiteError>({ kind: "absent" }) : Result.err({ kind: "unreadable", path: target, detail: messageOf(thrown) }),
    );
  }

  async writeText(target: string, text: string): Promise<Result<string, SiteError>> {
    const written = await Result.attemptAsync(async () => {
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, text);
    });
    return written.map(() => target).mapErr(unwritable(target));
  }

  async remove(target: string): Promise<Result<string, SiteError>> {
    const removed = await Result.attemptAsync(() => rm(target, { recursive: true, force: true }));
    return removed.map(() => target).mapErr(unwritable(target));
  }

  async setModifiedTime(target: string, at: number): Promise<Result<string, SiteError>> {
    const set = await Result.attemptAsync(() => utimes(target, at / 1000, at / 1000));
    return set.map(() => target).mapErr(unwritable(target));
  }

  async replaceWithFolder(target: string): Promise<Result<string, SiteError>> {
    const replaced = await Result.attemptAsync(async () => {
      await rm(target, { recursive: true, force: true });
      await mkdir(target, { recursive: true });
    });
    return replaced.map(() => target).mapErr(unwritable(target));
  }

  async makeUnreadable(target: string): Promise<Result<string, SiteError>> {
    const closed = await Result.attemptAsync(() => chmod(target, 0));
    if (closed.isErr()) return Result.err(unwritable(target)(closed.error));
    const stillRead = await Result.attemptAsync(() => readFile(target));
    return stillRead.isOk() ? Result.err({ kind: "still-readable", path: target }) : Result.ok(target);
  }
}
