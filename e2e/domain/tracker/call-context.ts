// What a call is given from outside the tracker, so that a transition asks no clock and draws no
// random number itself.

import type { Timestamp } from "../time/timestamp.ts";
import type { TrackerState } from "./state.ts";
import type { ToolResponse } from "./tool-response.ts";

export interface CallContext {
  readonly at: Timestamp;
  /** An id no record has yet, for the issue, comment or attachment the call may create. */
  readonly freshId: string;
  /** The SHA-256 digest of a text's UTF-8 bytes, in hex. */
  readonly sha256Of: (text: string) => string;
}

/** What a call that was carried out leaves behind: the new state and the answer. */
export interface Transition {
  readonly state: TrackerState;
  readonly response: ToolResponse;
}
