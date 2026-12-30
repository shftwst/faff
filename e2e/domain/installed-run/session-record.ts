// session.json as the driver writes it: the tools the agent called, the end of its closing message,
// and the harness's usage figures. No prompt and no tool output is kept.

import { Maybe } from "../../kernel/maybe.ts";
import { type ObservedEntry, type SessionResult, type ToolCall, responsesIn } from "../session/session-entry.ts";
import { modelUsageDocument, modelUsageOf } from "../session/usage.ts";
import type { Document, DocumentValue } from "../wire/document.ts";
import { redactDocument, redactText } from "./secret-scrub.ts";

/** The inputs of a tool call that session.json keeps. */
const RECORDED_INPUTS = ["skill", "description", "command"] as const;

const RESULT_CHARACTERS_KEPT = 4000;

const recordedInput = (call: ToolCall): Document =>
  Object.fromEntries(Maybe.values(RECORDED_INPUTS.map((name) => Maybe.fromNullable(call.input[name]).map((value) => [name, value] as const))));

const toolDocuments = (entries: readonly ObservedEntry[]): readonly Document[] =>
  responsesIn(entries).flatMap((response) => response.calls.map((call): Document => ({ tool: call.name, parent_tool_use_id: response.parent, input: recordedInput(call) })));

/** The harness's last closing account. A stream cut short has none. */
export const closingResult = (entries: readonly ObservedEntry[]): Maybe<SessionResult> =>
  Maybe.fromNullable(entries.flatMap(({ entry }) => (entry.kind === "result" ? [entry] : [])).at(-1));

/** A secret is removed before the cut, so one that straddles the cut cannot leave half of itself behind. */
const endOf = (text: string, secrets: readonly string[]): string => [...redactText(text, secrets)].slice(-RESULT_CHARACTERS_KEPT).join("");

const unreadableLines = (entries: readonly ObservedEntry[]): readonly Document[] =>
  entries.flatMap(({ line, entry }) => (entry.kind === "unreadable" ? [{ line, reason: entry.reason }] : []));

const absent: DocumentValue = Maybe.nothing<DocumentValue>();

export const sessionDocument = (entries: readonly ObservedEntry[], secrets: readonly string[]): Document => {
  const closing = closingResult(entries);
  return redactDocument(
    {
      tools: toolDocuments(entries),
      result: endOf(closing.andThen((result) => result.text).unwrapOr(""), secrets),
      usage: closing.map((result) => result.usage).unwrapOr(absent),
      turns: closing.map((result) => result.turns).unwrapOr(absent),
      model_usage: closing.andThen((result) => modelUsageOf(result.modelUsage)).map(modelUsageDocument),
      unreadable_lines: unreadableLines(entries),
    },
    secrets,
  );
};
