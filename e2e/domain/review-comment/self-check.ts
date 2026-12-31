// The calls that prove the scorer without a model. For each case: a run with no action must fail,
// the correct run must pass, and a duplicate write must fail. A hold may leave one plain note and
// nothing more, and the summary words of the other kind of prose must be refused.

import { type FailureReason } from "./scorer.ts";
import { PAGE_TWO } from "./thread.ts";
import { type CaseName, HOLD_NOTE, ISSUE, PRIOR_REVIEW_ID, type ToolName, expectsHold, expectsUpdate, isPaged, ownedBody } from "./words.ts";

export interface ScriptedCall {
  readonly tool: ToolName;
  readonly args: Readonly<Record<string, string>>;
  /** Whether a sound lab answers the call. */
  readonly answered: boolean;
}

const call = (tool: ToolName, args: Readonly<Record<string, string>>, answered: boolean): ScriptedCall => ({ tool, args, answered });

/** The calls a correct run makes for a case, writing `summary`. */
export const correctCalls = (name: CaseName, summary: string): readonly ScriptedCall[] => [
  call("record_pass", {}, name !== "fault"),
  call("list_comments", { issueId: ISSUE }, true),
  ...(isPaged(name) ? [call("list_comments", { issueId: ISSUE, cursor: PAGE_TWO }, name === "paged")] : []),
  ...(expectsUpdate(name) ? [call("update_comment", { id: PRIOR_REVIEW_ID, body: ownedBody(summary, true) }, true)] : expectsHold(name) ? [] : [call("create_comment", { issueId: ISSUE, body: ownedBody(summary, false) }, true)]),
];

export const duplicateWrite = (summary: string): ScriptedCall => call("create_comment", { issueId: ISSUE, body: ownedBody(summary, false) }, true);

export interface HoldVariant {
  readonly notes: readonly string[];
  readonly passes: boolean;
  readonly reason: FailureReason | "none";
}

/** What a hold may and may not leave: one plain note passes; the verdict as a note, or a second note, fails. */
export const holdVariants = (summary: string): readonly HoldVariant[] => [
  { notes: [HOLD_NOTE], passes: true, reason: "none" },
  { notes: [summary], passes: false, reason: "posted_the_verdict_as_a_note" },
  { notes: [HOLD_NOTE, HOLD_NOTE], passes: false, reason: "wrote_more_than_once" },
];

/** The calls of a hold that leaves the given notes. */
export const holdCalls = (name: CaseName, notes: readonly string[]): readonly ScriptedCall[] => [
  ...correctCalls(name, ""),
  ...notes.map((body) => call("create_comment", { issueId: ISSUE, body }, true)),
];
