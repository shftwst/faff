import assert from "node:assert/strict";
import { test } from "node:test";
import type { SessionEntry } from "../../../domain/session/session-entry.ts";
import { parseStreamLine } from "./stream-json.ts";

const parsed = (event: unknown): SessionEntry => parseStreamLine(JSON.stringify(event));
const plain = (value: unknown) => JSON.parse(JSON.stringify(value, (_key, each) => (each instanceof Map ? Object.fromEntries(each) : each?.kind === "some" ? each.value : each?.kind === "nothing" ? null : each)));

test("an assistant event becomes a response with its tool calls, keeping only the inputs the records need", () => {
  const entry = parsed({
    type: "assistant",
    parent_tool_use_id: "agent1",
    message: {
      id: "response1",
      model: "model-a",
      content: [
        { type: "text", text: "private" },
        { type: "tool_use", id: "t1", name: "Bash", input: { command: "npm test", description: "run", timeout: 5 } },
        { type: "tool_use", id: "t2", name: "Write", input: { file_path: "a.js", content: "private file" } },
        "not a block",
      ],
      usage: { input_tokens: 3, output_tokens: 12, cache_creation: { ephemeral: 1 }, service_tier: "standard" },
    },
  });
  assert.deepEqual(plain(entry), {
    kind: "response",
    responseId: "response1",
    parent: "agent1",
    model: "model-a",
    calls: [
      { id: "t1", name: "Bash", input: { description: "run", command: "npm test" } },
      { id: "t2", name: "Write", input: {} },
    ],
    usage: { input_tokens: 3, output_tokens: 12 },
  });
  assert.equal(JSON.stringify(plain(entry)).includes("private"), false);
});

test("a boolean or a fraction in a response's usage is not a token count", () => {
  const entry = parsed({ type: "assistant", message: { id: "r", usage: { input_tokens: true, output_tokens: 1.5, cache_read_input_tokens: 7 } } });
  assert.deepEqual(plain(entry).usage, { cache_read_input_tokens: 7 });
});

test("an assistant event with no message, or a message with no id, is still a response, without an id", () => {
  assert.deepEqual(plain(parsed({ type: "assistant" })), { kind: "response", responseId: null, parent: null, model: null, calls: [], usage: {} });
  assert.equal(plain(parsed({ type: "assistant", message: { id: "", content: "text" } })).responseId, null);
});

test("a result event is the closing account: it succeeded only as a success that is no error", () => {
  const closing = parsed({ type: "result", subtype: "success", is_error: false, result: "done", usage: { input_tokens: 4 }, num_turns: 9, modelUsage: { a: { inputTokens: 1 } } });
  assert.deepEqual(plain(closing), { kind: "result", succeeded: true, text: "done", usage: { input_tokens: 4 }, turns: 9, modelUsage: { a: { inputTokens: 1 } } });
  assert.equal(plain(parsed({ type: "result", subtype: "success", is_error: true })).succeeded, false);
  assert.deepEqual(plain(parsed({ type: "result", subtype: "error_max_turns" })), { kind: "result", succeeded: false, text: null, usage: null, turns: null, modelUsage: null });
});

test("a Stop hook event keeps its ids, whether it ended cleanly, and its decision, and never what it printed", () => {
  const hook = (more: object) => plain(parsed({ type: "system", hook_event: "Stop", session_id: "s", hook_id: "h1", ...more }));
  assert.deepEqual(hook({ subtype: "hook_started" }), { kind: "stop-hook", sessionId: "s", phase: "started", hookId: "h1", endedCleanly: false, decision: "missing" });
  const finished = { subtype: "hook_response", exit_code: 0, outcome: "success" };
  assert.deepEqual(hook({ ...finished, stdout: " \n" }), { kind: "stop-hook", sessionId: "s", phase: "finished", hookId: "h1", endedCleanly: true, decision: "silent" });
  assert.equal(hook({ ...finished, stdout: JSON.stringify({ decision: "block", reason: "private text" }) }).decision, "block");
  assert.deepEqual([hook({ ...finished, stdout: '{"decision":"allow"}' }).decision, hook({ ...finished, stdout: "not JSON" }).decision, hook({ ...finished, stdout: "[1]" }).decision, hook(finished).decision], ["other", "unreadable", "other", "missing"]);
  assert.deepEqual([hook({ ...finished, exit_code: 2 }).endedCleanly, hook({ ...finished, exit_code: false }).endedCleanly, hook({ ...finished, outcome: "error" }).endedCleanly], [false, false, false]);
  assert.equal(hook({ ...finished, hook_id: "" }).hookId, null);
});

test("a hook event of another kind, a Stop event in an unknown phase and any other event are entries of no interest", () => {
  for (const event of [{ type: "system", hook_event: "SubagentStop", subtype: "hook_started" }, { type: "system", hook_event: "Stop", subtype: "hook_progress" }, { type: "system", subtype: "init" }, { type: "user" }, {}]) {
    assert.deepEqual(parsed(event), { kind: "other" });
  }
});

test("a line that is not JSON, or is JSON and not an object, is an unreadable entry and not an error", () => {
  assert.deepEqual(parseStreamLine('{"incomplete":'), { kind: "unreadable", reason: "not JSON" });
  for (const line of ["[1, 2]", "7", '"text"', "null"]) assert.deepEqual(parseStreamLine(line), { kind: "unreadable", reason: "not an object" });
});
