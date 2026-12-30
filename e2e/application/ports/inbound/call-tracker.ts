// What the application offers an agent's tracker client: make one call to the fake tracker.

import type { Result } from "../../../kernel/result.ts";
import type { CallRequest } from "../../../domain/tracker/handle-call.ts";
import { type ToolError, describeToolError } from "../../../domain/tracker/tool-error.ts";
import type { ToolResponse } from "../../../domain/tracker/tool-response.ts";

/** The tracker refused the call (a ToolError, which it logs), or could not serve it at all. */
export type TrackerCallError =
  | ToolError
  /** The fixture has not created the tracker's state. */
  | { readonly kind: "tracker-not-initialised" }
  | { readonly kind: "tracker-state-failed"; readonly detail: string };

export const describeTrackerCallError = (error: TrackerCallError): string => {
  switch (error.kind) {
    case "tracker-not-initialised":
      // The Python tracker's words, in its spelling.
      return "Tracker not initialized";
    case "tracker-state-failed":
      return `The tracker's state could not be used: ${error.detail}`;
    default:
      return describeToolError(error);
  }
};

export interface CallTracker {
  execute(request: CallRequest): Promise<Result<ToolResponse, TrackerCallError>>;
}
