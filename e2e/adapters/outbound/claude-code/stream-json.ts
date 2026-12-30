// One line of Claude Code's `--output-format stream-json` as a session entry. A line that is not a
// JSON object becomes an "unreadable" entry and never an error: the lines after it are still read.

import { type JsonObject, aList, aText, anObject } from "../../../domain/evidence/shapes.ts";
import { documentValueOf } from "../../../domain/session/json-value.ts";
import { type AssistantResponse, KEPT_INPUTS, type SessionEntry, type SessionResult, type StopDecision, type StopHookEvent, type ToolCall } from "../../../domain/session/session-entry.ts";
import type { Document } from "../../../domain/wire/document.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";

const field = (object: JsonObject, name: string): Maybe<unknown> => Maybe.fromNullable(object[name]);
const text = (object: JsonObject, name: string): Maybe<string> => field(object, name).andThen(aText.narrow);
const nonEmptyText = (object: JsonObject, name: string): Maybe<string> => text(object, name).filter((value) => value !== "");
const child = (object: JsonObject, name: string): JsonObject => field(object, name).andThen(anObject.narrow).unwrapOr({});

const keptInput = (input: JsonObject): Document =>
  Object.fromEntries(Maybe.values(KEPT_INPUTS.map((name) => (name in input ? Maybe.some([name, documentValueOf(input[name])] as const) : Maybe.nothing()))));

const toolCalls = (message: JsonObject): readonly ToolCall[] =>
  field(message, "content")
    .andThen(aList.narrow)
    .unwrapOr([])
    .flatMap((block) => anObject.narrow(block).match({ some: (present) => [present], nothing: () => [] }))
    .filter((block) => block["type"] === "tool_use")
    .map((block) => ({ id: text(block, "id"), name: text(block, "name"), input: keptInput(child(block, "input")) }));

// A boolean is not a count. The Python timeline tested `isinstance(value, int)`, which is true of True and False.
const wholeNumbers = (usage: JsonObject): ReadonlyMap<string, number> =>
  new Map(Object.entries(usage).flatMap(([name, value]) => (typeof value === "number" && Number.isInteger(value) ? [[name, value] as const] : [])));

const response = (event: JsonObject): AssistantResponse => {
  const message = child(event, "message");
  return {
    kind: "response",
    responseId: nonEmptyText(message, "id"),
    parent: text(event, "parent_tool_use_id"),
    model: text(message, "model"),
    calls: toolCalls(message),
    usage: wholeNumbers(child(message, "usage")),
  };
};

const result = (event: JsonObject): SessionResult => ({
  kind: "result",
  succeeded: event["subtype"] === "success" && !event["is_error"],
  text: text(event, "result"),
  usage: documentValueOf(event["usage"]),
  turns: documentValueOf(event["num_turns"]),
  modelUsage: documentValueOf(event["modelUsage"]),
});

/** A Stop hook lets the stop through by printing nothing, and blocks it by printing a JSON object whose decision is "block". */
const decisionIn = (event: JsonObject): StopDecision => {
  const printed = text(event, "stdout");
  if (printed.isNothing()) return "missing";
  if (printed.value.trim() === "") return "silent";
  const parsed = Result.attempt<unknown>(() => JSON.parse(printed.value));
  if (parsed.isErr()) return "unreadable";
  return anObject.narrow(parsed.value).filter((decision) => decision["decision"] === "block").isSome() ? "block" : "other";
};

const HOOK_PHASES: ReadonlyMap<string, StopHookEvent["phase"]> = new Map([
  ["hook_started", "started"],
  ["hook_response", "finished"],
]);

const stopHook = (event: JsonObject): Maybe<StopHookEvent> =>
  text(event, "subtype")
    .andThen((subtype) => Maybe.fromNullable(HOOK_PHASES.get(subtype)))
    .map((phase) => ({
      kind: "stop-hook",
      sessionId: text(event, "session_id"),
      phase,
      hookId: nonEmptyText(event, "hook_id"),
      endedCleanly: event["exit_code"] === 0 && event["outcome"] === "success",
      decision: decisionIn(event),
    }));

const OTHER: SessionEntry = { kind: "other" };

const entryOf = (event: JsonObject): SessionEntry => {
  if (event["type"] === "assistant") return response(event);
  if (event["type"] === "result") return result(event);
  if (event["type"] === "system" && event["hook_event"] === "Stop") return stopHook(event).match<SessionEntry>({ some: (hook) => hook, nothing: () => OTHER });
  return OTHER;
};

export const parseStreamLine = (line: string): SessionEntry => {
  const parsed = Result.attempt<unknown>(() => JSON.parse(line));
  if (parsed.isErr()) return { kind: "unreadable", reason: "not JSON" };
  return anObject.narrow(parsed.value).match<SessionEntry>({ some: entryOf, nothing: () => ({ kind: "unreadable", reason: "not an object" }) });
};
