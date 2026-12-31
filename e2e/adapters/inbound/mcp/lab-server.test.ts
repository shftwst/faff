import assert from "node:assert/strict";
import { test } from "node:test";
import type { CallLab, LabAnswer } from "../../../application/ports/inbound/call-lab.ts";
import type { JsonObject } from "../../../domain/json/shapes.ts";
import { LabServer } from "./lab-server.ts";

class RecordingLab implements CallLab {
  readonly calls: { readonly folder: string; readonly tool: string; readonly args: JsonObject }[] = [];
  readonly #answer: LabAnswer;
  constructor(answer: LabAnswer) {
    this.#answer = answer;
  }
  async call(folder: string, tool: string, args: JsonObject): Promise<LabAnswer> {
    this.calls.push({ folder, tool, args });
    return this.#answer;
  }
}

const exchange = async (lab: CallLab, message: unknown): Promise<unknown> => (await new LabServer(lab, "/trial").answer(typeof message === "string" ? message : JSON.stringify(message))).match({ some: (reply) => JSON.parse(reply), nothing: () => "no reply" });
const LAB = new RecordingLab({ ok: true, result: { comments: [{ id: "comment-1", body: "naïve" }], hasNextPage: false } });

test("the handshake echoes the client's protocol version, and the four tools are listed", async () => {
  assert.deepEqual(await exchange(LAB, { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05" } }), { jsonrpc: "2.0", id: 1, result: { protocolVersion: "2024-11-05", capabilities: { tools: {} }, serverInfo: { name: "tracker", version: "1" } } });
  const listed = (await exchange(LAB, { jsonrpc: "2.0", id: "two", method: "tools/list" })) as { id: string; result: { tools: { name: string; inputSchema: { required: string[]; additionalProperties: boolean } }[] } };
  assert.deepEqual([listed.id, listed.result.tools.map((tool) => tool.name)], ["two", ["record_pass", "list_comments", "create_comment", "update_comment"]]);
  assert.deepEqual(listed.result.tools.map((tool) => tool.inputSchema.required), [[], ["issueId"], ["issueId", "body"], ["id", "body"]]);
});

test("a tool call goes to the lab for this trial's folder, and its answer comes back as text the model reads", async () => {
  const lab = new RecordingLab({ ok: true, result: { comments: [{ id: "comment-1", body: "naïve" }], hasNextPage: false } });
  const reply = await exchange(lab, { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "list_comments", arguments: { issueId: "KIT-17", cursor: "p2" } } });
  assert.deepEqual(lab.calls, [{ folder: "/trial", tool: "list_comments", args: { issueId: "KIT-17", cursor: "p2" } }]);
  assert.deepEqual(reply, { jsonrpc: "2.0", id: 3, result: { isError: false, content: [{ type: "text", text: '{"comments": [{"id": "comment-1", "body": "naïve"}], "hasNextPage": false}' }] } });
  const refused = await exchange(new RecordingLab({ ok: false, result: "Issue not found" }), { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "create_comment" } });
  assert.deepEqual(refused, { jsonrpc: "2.0", id: 4, result: { isError: true, content: [{ type: "text", text: '"Issue not found"' }] } });
});

test("a notification gets no reply, an unknown method an empty result, and a line that is not a request a parse error", async () => {
  assert.equal(await exchange(LAB, { jsonrpc: "2.0", method: "notifications/initialized" }), "no reply");
  assert.deepEqual(await exchange(LAB, { jsonrpc: "2.0", id: 5, method: "resources/list" }), { jsonrpc: "2.0", id: 5, result: {} });
  for (const line of ["{", "[1]", '"text"']) assert.deepEqual(await exchange(LAB, line), { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
});
