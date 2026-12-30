// Test support: the tracker as the Timer Kit scenario seeds it, and a way to make calls against it
// with a known time and known ids.

import type { Result } from "../../../kernel/result.ts";
import type { Mode } from "../../scenario/mode.ts";
import { WAVE_SCENARIO } from "../../scenario/wave-scenario.ts";
import { waveTickets } from "../../scenario/wave-tickets.ts";
import { timestampOf } from "../../time/timestamp.ts";
import type { CallContext } from "../call-context.ts";
import { type CallRequest, handleCall } from "../handle-call.ts";
import { startingTrackerState } from "../starting-state.ts";
import type { TrackerState } from "../state.ts";
import { type ToolError, describeToolError } from "../tool-error.ts";
import type { ToolResponse } from "../tool-response.ts";

const SEEDED_AT_MS = Date.UTC(2026, 10, 1);

export const seededTracker = (mode: Mode = "sequential"): TrackerState => startingTrackerState(waveTickets(mode), WAVE_SCENARIO.automationLabel, timestampOf(SEEDED_AT_MS));

/** The context of the call with this sequence number: it happens that many seconds after seeding and may create the record `fresh-<sequence>`. */
export const contextOf = (sequence: number): CallContext => ({
  at: timestampOf(SEEDED_AT_MS + sequence * 1000),
  freshId: `fresh-${sequence}`,
  sha256Of: (text) => `digest of ${text.length} characters`,
});

export const request = (tool: string, sent: unknown = {}): CallRequest => ({ tool, arguments: sent });

export interface Called {
  readonly state: TrackerState;
  /** The outcome of each call, in order. */
  readonly outcomes: readonly Result<ToolResponse, ToolError>[];
}

/** Makes the calls in turn against the state. */
export const afterCalls = (state: TrackerState, requests: readonly CallRequest[]): Called =>
  requests.reduce(
    (soFar: Called, each) => {
      const handled = handleCall(soFar.state, each, contextOf(soFar.state.operations.length + 1));
      return { state: handled.state, outcomes: [...soFar.outcomes, handled.outcome] };
    },
    { state, outcomes: [] },
  );

/** The words of a refusal, or "carried out". */
export const said = (outcome: Result<ToolResponse, ToolError>): string => outcome.match({ ok: () => "carried out", err: describeToolError });

/** What the tracker says to one call against the state. */
export const answerTo = (state: TrackerState, tool: string, sent: unknown = {}): string => said(handleCall(state, request(tool, sent), contextOf(state.operations.length + 1)).outcome);
