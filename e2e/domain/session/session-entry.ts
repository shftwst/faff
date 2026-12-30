// What an agent harness reports while a session runs, in terms no one harness owns. A harness
// adapter reads its own stream format into these entries, one for each line.

import type { Maybe } from "../../kernel/maybe.ts";
import type { Document, DocumentValue } from "../wire/document.ts";

export interface ToolCall {
  readonly id: Maybe<string>;
  readonly name: Maybe<string>;
  /** Only the inputs named in KEPT_INPUTS, so a file's contents or a prompt never reach a record. */
  readonly input: Document;
}

/** The inputs of a tool call the harness keeps: which skill, what a dispatch is for, the tracker issue, and the shell command. */
export const KEPT_INPUTS = ["skill", "description", "command", "id"] as const;

/** One response from the model, or one part of it: a harness may report a response in several entries that share an id. */
export interface AssistantResponse {
  readonly kind: "response";
  readonly responseId: Maybe<string>;
  /** The dispatch this response was made under, when a worker made it. */
  readonly parent: Maybe<string>;
  readonly model: Maybe<string>;
  readonly calls: readonly ToolCall[];
  /** Token counters by name. Whole numbers only. */
  readonly usage: ReadonlyMap<string, number>;
}

/** The harness's own closing account of the session. */
export interface SessionResult {
  readonly kind: "result";
  readonly succeeded: boolean;
  readonly text: Maybe<string>;
  readonly usage: DocumentValue;
  readonly turns: DocumentValue;
  /** Token counters for each model the session used. */
  readonly modelUsage: DocumentValue;
}

/** What a hook that ran when the agent tried to stop said. Its output can quote a ticket, so only the decision is kept. */
export type StopDecision = "silent" | "block" | "other" | "unreadable" | "missing";

export interface StopHookEvent {
  readonly kind: "stop-hook";
  readonly sessionId: Maybe<string>;
  readonly phase: "started" | "finished";
  readonly hookId: Maybe<string>;
  /** The hook exited with 0 and the harness counted it a success. Read only when the hook finished. */
  readonly endedCleanly: boolean;
  readonly decision: StopDecision;
}

export interface OtherEntry {
  readonly kind: "other";
}

/** A line that is not a JSON object. It is kept, so a damaged stream shows as damaged. */
export interface UnreadableLine {
  readonly kind: "unreadable";
  readonly reason: "not JSON" | "not an object";
}

export type SessionEntry = AssistantResponse | SessionResult | StopHookEvent | OtherEntry | UnreadableLine;

export interface ObservedEntry {
  /** Where the line sat in the stream, counted from 1. */
  readonly line: number;
  /** When the harness adapter read the line, in milliseconds since the Unix epoch. */
  readonly at: number;
  readonly entry: SessionEntry;
}

export const responsesIn = (entries: readonly ObservedEntry[]): readonly AssistantResponse[] =>
  entries.flatMap(({ entry }) => (entry.kind === "response" ? [entry] : []));
