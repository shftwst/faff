// Makes one call to the fake tracker: loads its state, applies the pure transition with the time and
// a fresh id, and stores the state the call leaves, all as one exclusive change.

import type { Result } from "../../kernel/result.ts";
import { timestampOf } from "../../domain/time/timestamp.ts";
import type { CallContext } from "../../domain/tracker/call-context.ts";
import { type CallRequest, handleCall } from "../../domain/tracker/handle-call.ts";
import type { TrackerState } from "../../domain/tracker/state.ts";
import type { ToolResponse } from "../../domain/tracker/tool-response.ts";
import type { CallTracker, TrackerCallError } from "../ports/inbound/call-tracker.ts";
import type { Clock } from "../ports/outbound/clock.ts";
import type { IdSource } from "../ports/outbound/id-source.ts";
import type { RunFile } from "../ports/outbound/run-store.ts";
import { type StateStore, type StateStoreError, describeStateStoreError } from "../ports/outbound/state-store.ts";
import type { TextDigest } from "../ports/outbound/text-digest.ts";

export interface HandleTrackerCallDependencies {
  readonly store: StateStore<TrackerState>;
  /** The file that holds the tracker's state. */
  readonly stateFile: RunFile;
  readonly clock: Clock;
  readonly ids: IdSource;
  readonly digest: TextDigest;
}

const storeFailure = (error: StateStoreError): TrackerCallError =>
  error.kind === "state-missing" ? { kind: "tracker-not-initialised" } : { kind: "tracker-state-failed", detail: describeStateStoreError(error) };

export class HandleTrackerCall implements CallTracker {
  readonly #store: StateStore<TrackerState>;
  readonly #stateFile: RunFile;
  readonly #clock: Clock;
  readonly #ids: IdSource;
  readonly #digest: TextDigest;

  constructor(dependencies: HandleTrackerCallDependencies) {
    this.#store = dependencies.store;
    this.#stateFile = dependencies.stateFile;
    this.#clock = dependencies.clock;
    this.#ids = dependencies.ids;
    this.#digest = dependencies.digest;
    Object.freeze(this);
  }

  async execute(request: CallRequest): Promise<Result<ToolResponse, TrackerCallError>> {
    const handled = await this.#store.update(this.#stateFile, async (state) => {
      const { state: next, outcome } = handleCall(state, request, this.#context());
      return { state: next, value: outcome };
    });
    return handled.mapErr(storeFailure).andThen((outcome) => outcome);
  }

  /** Read inside the exclusive change, so calls are logged in the order of their times. */
  #context(): CallContext {
    return { at: timestampOf(this.#clock.now()), freshId: this.#ids.fresh(), sha256Of: (text) => this.#digest.sha256Hex(text) };
  }
}
