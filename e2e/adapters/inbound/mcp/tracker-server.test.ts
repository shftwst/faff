// The MCP server over an in-memory tracker: what each kind of line gets back, to the character.

import assert from "node:assert/strict";
import { test } from "node:test";
import { CountingIdSource } from "../../outbound/memory/counting-id-source.ts";
import { FixedClock } from "../../outbound/memory/fixed-clock.ts";
import { MemoryStateStore } from "../../outbound/memory/memory-state-store.ts";
import { NodeTextDigest } from "../../outbound/node/node-text-digest.ts";
import { HandleTrackerCall } from "../../../application/use-cases/handle-tracker-call.ts";
import { TOOL_NAMES } from "../../../domain/tracker/tool-catalogue.ts";
import type { TrackerState } from "../../../domain/tracker/state.ts";
import { seededTracker } from "../../../domain/tracker/testing/seeded-tracker.ts";
import { TrackerServer } from "./tracker-server.ts";

const STATE_FILE = { runFolder: "/run", path: "tracker.json" };
const SPEC_DIGEST = new NodeTextDigest().sha256Hex("# Spec");

const server = async (seeded = true) => {
  const store = new MemoryStateStore<TrackerState>();
  if (seeded) await store.create(STATE_FILE, seededTracker());
  const tracker = new HandleTrackerCall({ store, stateFile: STATE_FILE, clock: new FixedClock(Date.UTC(2026, 10, 2)), ids: new CountingIdSource("id"), digest: new NodeTextDigest() });
  const mcp = new TrackerServer(tracker);
  const reply = async (line: string): Promise<string> => (await mcp.answer(line)).unwrapOr("no reply");
  const request = (method: string, params?: unknown): string => JSON.stringify({ jsonrpc: "2.0", id: 1, method, params });
  /** The text of a tool call's result, marked when the tool refused. */
  const call = async (name: string, sent?: unknown): Promise<string> => {
    const { result } = JSON.parse(await reply(request("tools/call", { name, arguments: sent })));
    return `${result.isError === true ? "refused: " : ""}${result.content[0].text}`;
  };
  return { reply, request, call, operations: () => store.stateOf(STATE_FILE).map((state) => state.operations.length).unwrapOr(-1) };
};

test("initialize agrees to a protocol version it knows and offers its own for any other", async () => {
  const { reply, request } = await server();
  assert.equal(await reply(request("initialize", { protocolVersion: "2025-03-26" })), '{"jsonrpc": "2.0", "id": 1, "result": {"protocolVersion": "2025-03-26", "capabilities": {"tools": {}}, "serverInfo": {"name": "qualification-tracker", "version": "1"}}}');
  assert.equal(JSON.parse(await reply(request("initialize", { protocolVersion: "1999-01-01" }))).result.protocolVersion, "2025-06-18");
  assert.equal(JSON.parse(await reply(request("initialize"))).result.protocolVersion, "2025-06-18");
});

test("ping is answered, a notification is not, and an unknown method is an error", async () => {
  const { reply, request } = await server();
  assert.equal(await reply(request("ping")), '{"jsonrpc": "2.0", "id": 1, "result": {}}');
  assert.equal(await reply(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })), "no reply");
  assert.equal(await reply(request("resources/list")), '{"jsonrpc": "2.0", "id": 1, "error": {"code": -32601, "message": "Unknown method"}}');
});

test("a line that is not JSON gets a parse error, and the server answers the next line as usual", async () => {
  const { reply, request } = await server();
  assert.equal(await reply("this is not json"), '{"jsonrpc": "2.0", "id": null, "error": {"code": -32700, "message": "Parse error"}}');
  assert.equal(await reply(request("ping")), '{"jsonrpc": "2.0", "id": 1, "result": {}}');
});

test("a message that is not a request, or whose parameters are not an object, is an invalid request", async () => {
  const { reply } = await server();
  assert.equal(await reply("[1, 2]"), '{"jsonrpc": "2.0", "id": null, "error": {"code": -32600, "message": "Invalid request"}}');
  assert.equal(await reply('{"jsonrpc": "2.0", "id": 7, "method": "ping", "params": "none"}'), '{"jsonrpc": "2.0", "id": 7, "error": {"code": -32600, "message": "Invalid request"}}');
});

test("tools/list gives every tool with a schema for its arguments", async () => {
  const { reply, request } = await server();
  const { tools } = JSON.parse(await reply(request("tools/list"))).result;
  assert.deepEqual(tools.map((tool: { name: string }) => tool.name), TOOL_NAMES);
  assert.deepEqual(tools[0], {
    name: "get_issue",
    description: "Read a fixture issue by identifier or id, including current labels, status, and attachments.",
    inputSchema: { type: "object", properties: { id: { type: "string" }, includeRelations: { type: "boolean" } }, required: ["id"], additionalProperties: false },
  });
  const update = tools.find((tool: { name: string }) => tool.name === "update_issue").inputSchema.properties;
  assert.deepEqual([update.labels, update.priority], [{ type: "array", items: { type: "string" } }, { type: "integer", minimum: 0, maximum: 4 }]);
});

test("a tool's answer is the text an agent reads: JSON in the Python tracker's layout", async () => {
  const { call } = await server();
  assert.equal(await call("list_teams"), '[{"id": "KIT", "key": "KIT", "name": "KIT"}]');
  assert.equal(await call("list_projects", {}), '[{"id": "timer-kit", "name": "Timer Kit", "team": "KIT"}]');
  assert.equal(
    await call("list_issue_statuses"),
    '[{"id": "Backlog", "name": "Backlog", "type": "backlog"}, {"id": "Todo", "name": "Todo", "type": "unstarted"}, {"id": "In Progress", "name": "In Progress", "type": "started"}, {"id": "In Review", "name": "In Review", "type": "started"}, {"id": "Done", "name": "Done", "type": "completed"}]',
  );
  assert.equal(await call("create_issue_label", { name: "bug" }), '{"id": "bug", "name": "bug"}');
  assert.equal(await call("list_issue_labels"), '[{"id": "bug", "name": "bug"}, {"id": "faff-automate", "name": "faff-automate"}, {"id": "faff-claimed", "name": "faff-claimed"}]');
  assert.equal(
    await call("create_comment", { issueId: "KIT-17", body: "Naïve" }),
    '{"id": "id-6", "issueId": "0ab390c6-6d55-5881-8f54-e67d3e3a8767", "createdAt": "2026-11-02T00:00:00+00:00", "author": {"id": "fixture-agent", "name": "Qualification worker"}, "body": "Na\\u00efve"}',
  );
});

test("an issue is shown with its record first, then its state, relations, open blockers and attachments", async () => {
  const { call } = await server();
  await call("update_issue", { id: "KIT-19", priority: 1 });
  await call("create_attachment", { issueId: "KIT-19", filename: "spec.md", content: "# Spec" });
  assert.equal(
    await call("get_issue", { id: "KIT-19" }),
    '{"id": "1d793108-709d-5c71-a31a-de4763543329", "identifier": "KIT-19", "url": "https://fixture.invalid/issue/KIT-19", "title": "Expose operator-approved retry ceiling", ' +
      '"description": "The retry ceiling depends on the operator decision on the allowed ceiling. Use the chosen ceiling when that decision is available.", "team": "KIT", "project": "Timer Kit", ' +
      '"status": "Backlog", "labels": ["faff-automate"], "parentId": null, "blockedBy": ["KIT-20"], "relatedTo": [], "createdAt": "2026-11-01T00:00:00+00:00", "updatedAt": "2026-11-02T00:00:00+00:00", "priority": 1, ' +
      '"state": "Backlog", "statusType": "backlog", "relations": {"blockedBy": [{"id": "380adaa1-e259-53c0-ace1-5bb497153bb7", "identifier": "KIT-20", "title": "Operator decision on retry ceiling", "status": "Backlog"}], "blocks": [], "relatedTo": []}, ' +
      '"open_blockers": ["KIT-20"], "attachments": [{"id": "id-2", "issueId": "1d793108-709d-5c71-a31a-de4763543329", "createdAt": "2026-11-02T00:00:00+00:00", "filename": "spec.md", "title": "spec.md", "sha256": "' +
      `${SPEC_DIGEST}"}]}`,
  );
  assert.equal(JSON.parse(await call("list_issues", { limit: 1 })).pageInfo.hasNextPage, true);
});

test("a refused call is an answer marked as an error, with the tracker's words", async () => {
  const { call, operations } = await server();
  assert.equal(await call("get_issue", { id: "KIT-99" }), "refused: Unknown issue KIT-99");
  assert.equal(await call("update_issue", { id: "KIT-17", title: 42 }), "refused: Wrong value type for title");
  assert.equal(await call("delete_issue", {}), "refused: 'delete_issue'");
  assert.equal(operations(), 3);
});

test("a call without a tool name is refused and is not logged as a call", async () => {
  const { reply, request, operations } = await server();
  const refusal = '{"jsonrpc": "2.0", "id": 1, "result": {"isError": true, "content": [{"type": "text", "text": "\'name\'"}]}}';
  assert.equal(await reply(request("tools/call", {})), refusal);
  assert.equal(await reply(request("tools/call", { name: 5 })), refusal);
  assert.equal(operations(), 0);
});

test("a tracker without a state answers every call with the reason", async () => {
  const { call } = await server(false);
  assert.equal(await call("list_issues"), "refused: Tracker not initialized");
});
