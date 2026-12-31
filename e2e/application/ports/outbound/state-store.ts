// Where a fake keeps its state between calls. Several programs share one state file (every `gh`
// call is its own process), so a change is one read-modify-write that no other writer can interleave.

import type { Result } from "../../../kernel/result.ts";
import type { RunFile } from "./run-store.ts";
import type { StateStoreError } from "../../../domain/failure/state-store.ts";

export { type StateStoreError, describeStateStoreError } from "../../../domain/failure/state-store.ts";

/** What one change leaves: the state to store, and a value for the caller. */
export interface Change<State, Value> {
  readonly state: State;
  readonly value: Value;
}

/**
 * Stores a state part-way through a change, while the change still holds the store to itself. A
 * change that is about to act outside the store saves what it intends first, so that a later change
 * can tell an act that was interrupted from one that never began.
 */
export type SaveNow<State> = (state: State) => Promise<Result<State, StateStoreError>>;

export interface StateStore<State> {
  /** Stores a first state. Fails when the file already holds one. */
  create(file: RunFile, state: State): Promise<Result<State, StateStoreError>>;
  /** Loads the state, hands it to `change` and stores the state `change` gives back, with no other writer in between. */
  update<Value>(file: RunFile, change: (state: State, save: SaveNow<State>) => Promise<Change<State, Value>>): Promise<Result<Value, StateStoreError>>;
}
