// States held in memory, for tests of the code that changes one. Changes to the same store take
// turns, as they do on disk.

import type { RunFile } from "../../../application/ports/outbound/run-store.ts";
import type { Change, SaveNow, StateStore, StateStoreError } from "../../../application/ports/outbound/state-store.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";

const keyOf = (file: RunFile): string => `${file.runFolder}/${file.path}`;

export class MemoryStateStore<State> implements StateStore<State> {
  readonly #states = new Map<string, State>();
  #lastChange: Promise<unknown> = Promise.resolve();

  /** The state now held for a file, for a test to look at. */
  stateOf(file: RunFile): Maybe<State> {
    return Maybe.fromNullable(this.#states.get(keyOf(file)));
  }

  async create(file: RunFile, state: State): Promise<Result<State, StateStoreError>> {
    if (this.#states.has(keyOf(file))) return Result.err({ kind: "state-exists", path: keyOf(file) });
    this.#states.set(keyOf(file), state);
    return Result.ok(state);
  }

  update<Value>(file: RunFile, change: (state: State, save: SaveNow<State>) => Promise<Change<State, Value>>): Promise<Result<Value, StateStoreError>> {
    const takeTurn = (): Promise<Result<Value, StateStoreError>> => this.#change(file, change);
    // The next change runs whether the one before it finished or failed.
    const turn = this.#lastChange.then(takeTurn, takeTurn);
    this.#lastChange = turn;
    return turn;
  }

  async #change<Value>(file: RunFile, change: (state: State, save: SaveNow<State>) => Promise<Change<State, Value>>): Promise<Result<Value, StateStoreError>> {
    const held = this.stateOf(file);
    if (held.isNothing()) return Result.err({ kind: "state-missing", path: keyOf(file) });
    const changed = await change(held.value, async (state) => {
      this.#states.set(keyOf(file), state);
      return Result.ok(state);
    });
    this.#states.set(keyOf(file), changed.state);
    return Result.ok(changed.value);
  }
}
