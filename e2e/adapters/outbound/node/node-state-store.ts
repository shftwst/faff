// Keeps a state in a file on the local disk. A change holds a lock beside the state for as long as
// it runs, so two programs changing the same state take turns (file-lock.ts has the lock's rules).

import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { RunFile } from "../../../application/ports/outbound/run-store.ts";
import type { Change, SaveNow, StateStore, StateStoreError } from "../../../application/ports/outbound/state-store.ts";
import { Result } from "../../../kernel/result.ts";
import { type LockError, type LockPolicy, describeLockError, takeLock } from "./file-lock.ts";
import { replaceFile } from "./replace-file.ts";
import { pathOf } from "./run-file-path.ts";
import type { StateFileFormat } from "./state-file-format.ts";
import { codeOf } from "./system-error.ts";
import { messageOf } from "../../../kernel/thrown.ts";

/** Longer than any one change: a forge change can run the fixture's tests twice. */
const TAKE_TURNS: LockPolicy = { kind: "wait", retryAfterMs: 20, giveUpAfterMs: 10 * 60_000 };

/** forge.json is locked by forge.lock in the same folder. */
export const lockPathFor = (statePath: string): string => path.join(path.dirname(statePath), `${path.basename(statePath, path.extname(statePath))}.lock`);

/** A state whose folder is not there has no lock to take: it is missing. */
const lockFailure = (error: LockError, statePath: string): StateStoreError =>
  error.kind === "folder-missing" ? { kind: "state-missing", path: statePath } : { kind: "lock-unavailable", path: error.path, detail: describeLockError(error) };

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

  async update<Value>(file: RunFile, change: (state: State, save: SaveNow<State>) => Promise<Change<State, Value>>): Promise<Result<Value, StateStoreError>> {
    const statePath = pathOf(file);
    const lockPath = lockPathFor(statePath);
    const taken = await takeLock(lockPath, TAKE_TURNS);
    if (taken.isErr()) return Result.err(lockFailure(taken.error, statePath));
    try {
      return await this.#readChangeWrite(statePath, change);
    } finally {
      await taken.value.release();
    }
  }

  async #readChangeWrite<Value>(statePath: string, change: (state: State, save: SaveNow<State>) => Promise<Change<State, Value>>): Promise<Result<Value, StateStoreError>> {
    const read = await Result.attemptAsync(() => readFile(statePath, "utf8"));
    const loaded = read
      .mapErr((thrown): StateStoreError => (codeOf(thrown) === "ENOENT" ? { kind: "state-missing", path: statePath } : { kind: "state-unreadable", path: statePath, detail: messageOf(thrown) }))
      .andThen((text) => this.#format.parse(path.basename(statePath), text).mapErr((error): StateStoreError => ({ kind: "state-malformed", error })));
    return loaded.andThenAsync(async (state) => {
      const changed = await change(state, async (now) => (await this.#replace(statePath, this.#format.render(now))).map(() => now));
      const written = await this.#replace(statePath, this.#format.render(changed.state));
      return written.map(() => changed.value);
    });
  }

  async #replace(statePath: string, text: string): Promise<Result<string, StateStoreError>> {
    const replaced = await replaceFile(statePath, text);
    return replaced.mapErr((thrown): StateStoreError => ({ kind: "state-unwritable", path: statePath, detail: messageOf(thrown) }));
  }
}
