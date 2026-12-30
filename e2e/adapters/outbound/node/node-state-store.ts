// Keeps a state in a file on the local disk. A change holds a lock file beside the state for as long
// as it runs, so two programs changing the same state take turns.
//
// Node has no advisory file lock, so the lock is a file that holds its owner's process id, put in
// place with a hard link, which either succeeds whole or fails. A lock whose owner is no longer
// running is removed and taken.

import { link, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { RunFile } from "../../../application/ports/outbound/run-store.ts";
import type { Change, StateStore, StateStoreError } from "../../../application/ports/outbound/state-store.ts";
import { Result } from "../../../kernel/result.ts";
import { pathOf } from "./run-file-path.ts";
import type { StateFileFormat } from "./state-file-format.ts";
import { codeOf, messageOf } from "./system-error.ts";

const RETRY_AFTER_MS = 20;
/** Longer than any one change: a forge change can run the fixture's tests twice. */
const GIVE_UP_AFTER_MS = 10 * 60_000;

/** forge.json is locked by forge.lock in the same folder. */
const lockPathFor = (statePath: string): string => path.join(path.dirname(statePath), `${path.basename(statePath, path.extname(statePath))}.lock`);

const isRunning = (processId: number): boolean => {
  const signalled = Result.attempt(() => process.kill(processId, 0));
  return signalled.isOk() || codeOf(signalled.error) === "EPERM";
};

/** Whether the lock's owner is still running. A lock that vanished while being read is treated as held, so the caller tries again. */
const isHeld = async (lockPath: string): Promise<boolean> => {
  const owner = await Result.attemptAsync(() => readFile(lockPath, "utf8"));
  return owner.match({ ok: (text) => Number.isInteger(Number(text)) && isRunning(Number(text)), err: () => true });
};

export class NodeStateStore<State> implements StateStore<State> {
  readonly #format: StateFileFormat<State>;

  constructor(format: StateFileFormat<State>) {
    this.#format = format;
    Object.freeze(this);
  }

  async create(file: RunFile, state: State): Promise<Result<State, StateStoreError>> {
    const statePath = pathOf(file);
    const written = await Result.attemptAsync(async () => {
      await mkdir(path.dirname(statePath), { recursive: true });
      await writeFile(statePath, this.#format.render(state), { flag: "wx" });
    });
    return written
      .map(() => state)
      .mapErr((thrown): StateStoreError => (codeOf(thrown) === "EEXIST" ? { kind: "state-exists", path: statePath } : { kind: "state-unwritable", path: statePath, detail: messageOf(thrown) }));
  }

  async update<Value>(file: RunFile, change: (state: State) => Promise<Change<State, Value>>): Promise<Result<Value, StateStoreError>> {
    const statePath = pathOf(file);
    const lockPath = lockPathFor(statePath);
    const taken = await this.#take(lockPath, statePath);
    if (taken.isErr()) return Result.err(taken.error);
    try {
      return await this.#readChangeWrite(statePath, change);
    } finally {
      await rm(lockPath, { force: true });
    }
  }

  async #readChangeWrite<Value>(statePath: string, change: (state: State) => Promise<Change<State, Value>>): Promise<Result<Value, StateStoreError>> {
    const read = await Result.attemptAsync(() => readFile(statePath, "utf8"));
    const loaded = read
      .mapErr((thrown): StateStoreError => (codeOf(thrown) === "ENOENT" ? { kind: "state-missing", path: statePath } : { kind: "state-unreadable", path: statePath, detail: messageOf(thrown) }))
      .andThen((text) => this.#format.parse(path.basename(statePath), text).mapErr((error): StateStoreError => ({ kind: "state-malformed", error })));
    return loaded.andThenAsync(async (state) => {
      const changed = await change(state);
      const written = await this.#replace(statePath, this.#format.render(changed.state));
      return written.map(() => changed.value);
    });
  }

  /** Writes beside the file and renames over it, so a reader never sees half a state. */
  async #replace(statePath: string, text: string): Promise<Result<string, StateStoreError>> {
    const partial = `${statePath}.partial`;
    const replaced = await Result.attemptAsync(async () => {
      await writeFile(partial, text);
      await rename(partial, statePath);
    });
    return replaced.map(() => statePath).mapErr((thrown): StateStoreError => ({ kind: "state-unwritable", path: statePath, detail: messageOf(thrown) }));
  }

  /** Takes the lock, waiting while a running process holds it. A state whose folder is not there has no lock to take: it is missing. */
  async #take(lockPath: string, statePath: string): Promise<Result<string, StateStoreError>> {
    const unavailable = (detail: string): StateStoreError => ({ kind: "lock-unavailable", path: lockPath, detail });
    const claim = `${lockPath}.${process.pid}.${crypto.randomUUID()}`;
    const claimed = await Result.attemptAsync(() => writeFile(claim, String(process.pid)));
    if (claimed.isErr()) return Result.err(codeOf(claimed.error) === "ENOENT" ? { kind: "state-missing", path: statePath } : unavailable(messageOf(claimed.error)));
    try {
      const deadline = Date.now() + GIVE_UP_AFTER_MS;
      for (;;) {
        const linked = await Result.attemptAsync(() => link(claim, lockPath));
        if (linked.isOk()) return Result.ok(lockPath);
        if (codeOf(linked.error) !== "EEXIST") return Result.err(unavailable(messageOf(linked.error)));
        if (Date.now() > deadline) return Result.err(unavailable(`still held after ${GIVE_UP_AFTER_MS} ms`));
        if (await isHeld(lockPath)) await sleep(RETRY_AFTER_MS);
        else await rm(lockPath, { force: true });
      }
    } finally {
      await rm(claim, { force: true });
    }
  }
}
