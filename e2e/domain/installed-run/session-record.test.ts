import assert from "node:assert/strict";
import { test } from "node:test";
import { Maybe } from "../../kernel/maybe.ts";
import { documentValueOf } from "../json/document-value.ts";
import type { ObservedEntry, SessionEntry } from "../session/session-entry.ts";
import { assistantResponse, toolCall } from "../session/testing/sessions.ts";
import { sessionDocument } from "./session-record.ts";

const KEY = "gateway-key-that-must-not-be-kept";
const MODEL = { inputTokens: 6, cacheCreationInputTokens: 859, cacheReadInputTokens: 12661, outputTokens: 320 };

const observed = (...entries: readonly SessionEntry[]): readonly ObservedEntry[] => entries.map((entry, index) => ({ line: index + 1, at: 0, entry }));
const closing = (text: string, more: object = {}): SessionEntry => ({ kind: "result", succeeded: true, text: Maybe.some(text), usage: documentValueOf({ input_tokens: 4, cache: { tier: "standard" } }), turns: 7, modelUsage: documentValueOf({}), ...more });
const plain = (value: unknown) => JSON.parse(JSON.stringify(value, (_key, each) => (each?.kind === "some" ? each.value : each?.kind === "nothing" ? null : each)));

test("the record keeps each tool call's name, parent and three inputs, the closing figures, and no other input", () => {
  const response = assistantResponse("r", { parent: Maybe.some("d"), calls: [toolCall("1", "Shell", { command: "npm test", description: "run the tests", id: "KIT-17" }), toolCall("2", "Skill", { skill: "faff-prep" })] });
  const record = plain(sessionDocument(observed(response, closing("done", { modelUsage: documentValueOf({ a: { ...MODEL, extra: "private metadata" } }) })), []));
  assert.deepEqual(record, {
    tools: [
      { tool: "Shell", parent_tool_use_id: "d", input: { description: "run the tests", command: "npm test" } },
      { tool: "Skill", parent_tool_use_id: "d", input: { skill: "faff-prep" } },
    ],
    result: "done",
    usage: { input_tokens: 4, cache: { tier: "standard" } },
    turns: 7,
    model_usage: { a: MODEL },
    unreadable_lines: [],
  });
});

test("a secret is removed from the closing message before it is cut to its last 4000 characters, and from every tool input", () => {
  const response = assistantResponse("r", { calls: [toolCall("1", "Shell", { command: `curl -H "x-key: ${KEY}"` })] });
  const record = plain(sessionDocument(observed(response, closing(KEY + "b".repeat(3990))), [KEY]));
  assert.equal(record.result, `[redacted]${"b".repeat(3990)}`);
  assert.equal(record.tools[0].input.command, 'curl -H "x-key: [redacted]"');
  assert.equal(JSON.stringify(record).includes(KEY.slice(-10)), false);
});

test("a session with no closing account is still recorded, and each unreadable line is named", () => {
  const record = plain(sessionDocument(observed(assistantResponse("r", { calls: [toolCall("1", "Shell")] }), { kind: "unreadable", reason: "not JSON" }, { kind: "other" }, { kind: "unreadable", reason: "not an object" }), []));
  assert.deepEqual(record, { tools: [{ tool: "Shell", parent_tool_use_id: null, input: {} }], result: "", usage: null, turns: null, model_usage: null, unreadable_lines: [{ line: 2, reason: "not JSON" }, { line: 4, reason: "not an object" }] });
});

test("when a harness reports twice, the last closing account is the one kept", () => {
  assert.equal(plain(sessionDocument(observed(closing("first"), closing("last")), [])).result, "last");
});
