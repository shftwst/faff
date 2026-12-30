// Test support for the workflow suite: every outbound port held in memory, so a whole run can be
// played without a disk, a process or git.

import { jsonText } from "../../../adapters/outbound/node/json-text.ts";
import type { Document } from "../../../domain/wire/document.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import type { FinishedInstalledRun, InstalledRunError, InstalledRunRequest, InstalledRunStarter } from "../../ports/outbound/installed-run-starter.ts";
import type { Interruption } from "../../ports/outbound/interruption.ts";
import type { Command, Exit, ProcessError, ProcessRunner } from "../../ports/outbound/process.ts";
import type { Progress } from "../../ports/outbound/progress.ts";
import type { RevisionSnapshots, SnapshotError } from "../../ports/outbound/revision-snapshots.ts";
import type { FolderEntry, RunFile, RunStore, StoreError } from "../../ports/outbound/run-store.ts";
import type { SuiteWorkspace, WorkspaceError } from "../../ports/outbound/suite-workspace.ts";

const pathOf = (file: RunFile): string => (file.path === "" ? file.runFolder : `${file.runFolder}/${file.path}`);

/** Files by their whole path. The store reads it; the workspace and the snapshots write to it. */
export class MemoryDisk implements RunStore, SuiteWorkspace {
  readonly files = new Map<string, string>();
  readonly #folders = new Set<string>();
  readonly #unwritable: (path: string) => boolean;

  constructor(files: Readonly<Record<string, string>> = {}, unwritable: (path: string) => boolean = () => false) {
    for (const [path, text] of Object.entries(files)) this.files.set(path, text);
    this.#unwritable = unwritable;
  }

  text(path: string): string {
    return this.files.get(path) ?? `(no file at ${path})`;
  }

  json(path: string): unknown {
    return JSON.parse(this.text(path));
  }

  async readText(file: RunFile): Promise<Result<string, StoreError>> {
    return Maybe.fromNullable(this.files.get(pathOf(file))).toResult((): StoreError => ({ kind: "not-found", path: file.path }));
  }

  async readBytes(file: RunFile): Promise<Result<Uint8Array, StoreError>> {
    return (await this.readText(file)).map((text) => new TextEncoder().encode(text));
  }

  async list(folder: RunFile): Promise<Result<readonly FolderEntry[], StoreError>> {
    const prefix = `${pathOf(folder)}/`;
    const below = [...this.files.keys()].filter((path) => path.startsWith(prefix)).map((path) => path.slice(prefix.length));
    if (below.length === 0) return Result.err({ kind: "not-found", path: folder.path });
    const entries = new Map(below.map((rest) => [rest.split("/")[0] ?? rest, rest.includes("/")] as const));
    return Result.ok([...entries].map(([name, isFolder]) => ({ name, isFolder })));
  }

  async create(runFolder: string): Promise<Result<string, WorkspaceError>> {
    if (this.#folders.has(runFolder)) return Result.err({ kind: "already-exists", path: runFolder });
    this.#folders.add(runFolder);
    return Result.ok(runFolder);
  }

  async writeText(file: RunFile, text: string): Promise<Result<RunFile, WorkspaceError>> {
    if (this.#unwritable(file.path)) return Result.err({ kind: "unwritable", path: file.path, detail: "the disk is full" });
    this.files.set(pathOf(file), text);
    return Result.ok(file);
  }

  writeJson(file: RunFile, document: Document): Promise<Result<RunFile, WorkspaceError>> {
    return this.writeText(file, jsonText(document));
  }

  async copyFolder(from: RunFile, to: RunFile): Promise<Result<RunFile, WorkspaceError>> {
    const prefix = `${pathOf(from)}/`;
    for (const [path, text] of [...this.files]) if (path.startsWith(prefix)) this.files.set(`${pathOf(to)}/${path.slice(prefix.length)}`, text);
    return Result.ok(to);
  }

  async makeScratchFolder(): Promise<Result<string, WorkspaceError>> {
    return Result.ok("/scratch/case");
  }

  async removeScratchFolder(folder: string): Promise<Result<string, WorkspaceError>> {
    return Result.ok(folder);
  }
}

/** A checkout whose revisions name commits, each with the files a snapshot of it holds. */
export interface ScriptedCheckout {
  readonly revisions: Readonly<Record<string, string>>;
  readonly files: Readonly<Record<string, Readonly<Record<string, string>>>>;
  readonly uncommittedPaths: number;
  readonly main: string;
  /** An error git gives for every question, when there is one. */
  readonly failure: Maybe<SnapshotError>;
  /** Commits that cannot be snapshotted. */
  readonly unfetchable: readonly string[];
}

export class ScriptedSnapshots implements RevisionSnapshots {
  readonly asked: string[] = [];
  readonly #checkout: ScriptedCheckout;
  readonly #disk: MemoryDisk;

  constructor(checkout: ScriptedCheckout, disk: MemoryDisk) {
    this.#checkout = checkout;
    this.#disk = disk;
  }

  async resolveCommit(_checkout: string, revision: string): Promise<Result<Maybe<string>, SnapshotError>> {
    this.asked.push(revision);
    return this.#answer(Maybe.fromNullable(this.#checkout.revisions[revision]));
  }

  async uncommittedPaths(): Promise<Result<number, SnapshotError>> {
    return this.#answer(this.#checkout.uncommittedPaths);
  }

  async mainCheckout(): Promise<Result<string, SnapshotError>> {
    return this.#answer(this.#checkout.main);
  }

  async snapshot(_checkout: string, commit: string, into: RunFile): Promise<Result<RunFile, SnapshotError>> {
    if (this.#checkout.unfetchable.includes(commit)) return Result.err({ kind: "git-failed", step: `fetching the snapshot of ${commit} in ${into.path}`, exitCode: 128, stderr: "fatal: remote error" });
    for (const [path, text] of Object.entries(this.#checkout.files[commit] ?? {})) this.#disk.files.set(`${pathOf(into)}/${path}`, text);
    return Result.ok(into);
  }

  #answer<T>(value: T): Result<T, SnapshotError> {
    return this.#checkout.failure.match({ some: (error) => Result.err(error), nothing: () => Result.ok(value) });
  }
}

export class ScriptedProcesses implements ProcessRunner {
  readonly started: Command[] = [];
  readonly #answer: (command: Command) => Result<Exit, ProcessError>;

  constructor(answer: (command: Command) => Result<Exit, ProcessError>) {
    this.#answer = answer;
  }

  async run(command: Command): Promise<Result<Exit, ProcessError>> {
    this.started.push(command);
    return this.#answer(command);
  }
}

export class ScriptedInstalledRuns implements InstalledRunStarter {
  readonly started: InstalledRunRequest[] = [];
  readonly #answer: (request: InstalledRunRequest) => Result<FinishedInstalledRun, InstalledRunError>;

  constructor(answer: (request: InstalledRunRequest) => Result<FinishedInstalledRun, InstalledRunError>) {
    this.#answer = answer;
  }

  async start(request: InstalledRunRequest): Promise<Result<FinishedInstalledRun, InstalledRunError>> {
    this.started.push(request);
    return this.#answer(request);
  }
}

/** Asks to stop once it has been asked `after` times. */
export class InterruptionAfter implements Interruption {
  #asked = 0;
  readonly #after: number;

  constructor(after: number) {
    this.#after = after;
  }

  requested(): boolean {
    this.#asked += 1;
    return this.#asked > this.#after;
  }
}

export class RecordedProgress implements Progress {
  readonly lines: string[] = [];

  say(line: string): void {
    this.lines.push(line);
  }
}

/** A clock that moves on by the same step each time it is read. */
export class SteppingClock {
  #now: number;
  readonly #stepMs: number;

  constructor(startMs: number, stepMs: number) {
    this.#now = startMs;
    this.#stepMs = stepMs;
  }

  now(): number {
    this.#now += this.#stepMs;
    return this.#now;
  }
}
