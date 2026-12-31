// Claude Code's stream-json output reduced to what a paired trial keeps: the closing result and
// one entry for each of the model's messages, with the tools it called and what it said and thought.

import { Maybe } from "../../kernel/maybe.ts";
import type { JsonObject } from "../json/shapes.ts";
import { aNumber, at, objectAt, objectIn, objectsAt, textAt } from "../daily-suite/loose.ts";

export const TOKEN_COUNTERS = ["input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens", "output_tokens"] as const;

export interface Message {
  readonly model: Maybe<string>;
  /** The tools called, without the server's prefix. */
  readonly ops: readonly string[];
  /** The largest value seen of each token counter. */
  readonly usage: ReadonlyMap<string, number>;
  readonly said: string;
  readonly thought: string;
}

export interface Stream {
  /** The stream's result entry. Nothing when the session ended without one. */
  readonly final: Maybe<JsonObject>;
  readonly messages: readonly Message[];
}

const TOOL_PREFIX = "mcp__lab__";

const blocksOf = (message: JsonObject, type: string): readonly JsonObject[] => objectsAt(message, "content").filter((block) => block["type"] === type);

const grown = (seen: Maybe<Message>, message: JsonObject): Message => {
  const before = seen.unwrapOr({ model: textAt(message, "model"), ops: [], usage: new Map(), said: "", thought: "" });
  const usage = objectAt(message, "usage");
  return {
    model: before.model,
    ops: [...before.ops, ...blocksOf(message, "tool_use").flatMap((block) => textAt(block, "name").match({ some: (name) => [name.replace(TOOL_PREFIX, "")], nothing: () => [] }))],
    usage: new Map(TOKEN_COUNTERS.map((counter) => [counter, Math.max(Maybe.fromNullable(before.usage.get(counter)).unwrapOr(0), at(usage, counter, aNumber).unwrapOr(0))] as const)),
    said: before.said + blocksOf(message, "text").map((block) => textAt(block, "text").unwrapOr("")).join(""),
    thought: before.thought + blocksOf(message, "thinking").map((block) => textAt(block, "thinking").unwrapOr("")).join(""),
  };
};

/** A line that is not a JSON object is passed over: the harness prints warnings among its entries. */
export const parseStream = (stdout: string): Stream => {
  const events = Maybe.values(stdout.split(/\r?\n/).filter((line) => line.startsWith("{")).map(objectIn));
  const messages = new Map<string, Message>();
  for (const event of events.filter((each) => each["type"] === "assistant")) {
    const message = objectAt(event, "message");
    const id = textAt(message, "id");
    if (id.isSome()) messages.set(id.value, grown(Maybe.fromNullable(messages.get(id.value)), message));
  }
  return { final: Maybe.fromNullable(events.find((event) => event["type"] === "result")), messages: [...messages.values()] };
};
