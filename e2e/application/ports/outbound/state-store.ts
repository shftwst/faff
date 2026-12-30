// Where a fake keeps its state between calls. Several programs share one state file (every `gh`
// call is its own process), so a change is one read-modify-write that no other writer can interleave.

import { unreachable } from "../../../kernel/defect.ts";
import type { Result } from "../../../kernel/result.ts";
import { type ParseError, describeParseError } from "../../../domain/json/parse-error.ts";
import type { RunFile } from "./run-store.ts";

export type StateStoreError =
  /** Nothing has been stored yet: the fixture did not create the state. */
  | { readonly kind: "state-missing"; readonly path: string }
  | { readonly kind: "state-exists"; readonly path: string }
  | { readonly kind: "state-malformed"; readonly error: ParseError }
  | { readonly kind: "state-unreadable"; readonly path: string; readonly detail: string }
  | { readonly kind: "state-unwritable"; readonly path: string; readonly detail: string }
  | { readonly kind: "lock-unavailable"; readonly path: string; readonly detail: string };

export const describeStateStoreError = (error: StateStoreError): string => {
  switch (error.kind) {
    case "state-missing":
      return `${error.path} does not exist`;
    case "state-exists":
      return `${error.path} already exists`;
    case "state-malformed":
      return describeParseError(error.error);
    case "state-unreadable":
      return `${error.path} could not be read (${error.detail})`;
    case "state-unwritable":
      return `${error.path} could not be written (${error.detail})`;
    case "lock-unavailable":
      return `${error.path} could not be locked (${error.detail})`;
    default:
      return unreachable(error, "describeStateStoreError");
  }
};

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
