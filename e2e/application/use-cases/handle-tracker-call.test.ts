// The tracker use case, driven through in-memory adapters.

import assert from "node:assert/strict";
import { test } from "node:test";
import { CountingIdSource } from "../../adapters/outbound/memory/counting-id-source.ts";
import { FixedClock } from "../../adapters/outbound/memory/fixed-clock.ts";
import { MemoryStateStore } from "../../adapters/outbound/memory/memory-state-store.ts";
import { NodeTextDigest } from "../../adapters/outbound/node/node-text-digest.ts";
import type { TrackerState } from "../../domain/tracker/state.ts";
import { seededTracker } from "../../domain/tracker/testing/seeded-tracker.ts";
import type { ToolResponse } from "../../domain/tracker/tool-response.ts";
import { describeTrackerCallError } from "../ports/inbound/call-tracker.ts";
import { HandleTrackerCall } from "./handle-tracker-call.ts";

const STATE_FILE = { runFolder: "/run", path: "tracker.json" };

const tracker = async (seeded = true) => {
  const store = new MemoryStateStore<TrackerState>();
  if (seeded) await store.create(STATE_FILE, seededTracker());
  const useCase = new HandleTrackerCall({ store, stateFile: STATE_FILE, clock: new FixedClock(Date.UTC(2026, 10, 2) + 0.5), ids: new CountingIdSource("id"), digest: new NodeTextDigest() });
  const call = async (tool: string, sent: unknown = {}): Promise<ToolResponse | string> => (await useCase.execute({ tool, arguments: sent })).match({ ok: (response): ToolResponse | string => response, err: describeTrackerCallError });
  const state = (): TrackerState => store.stateOf(STATE_FILE).unwrapOr(seededTracker());
  return { call, state };
};

test("a call is carried out with the clock's time, a fresh id and a real digest, and the state is stored", async () => {
  const { call, state } = await tracker();
  const attached = await call("create_attachment", { issueId: "KIT-17", filename: "spec.md", content: "# Spec" });
  assert.deepEqual(attached, {
    kind: "attachment-summary",
    attachment: {
      id: "id-1",
      issueId: "0ab390c6-6d55-5881-8f54-e67d3e3a8767",
      createdAt: "2026-11-02T00:00:00.000500+00:00",
      filename: "spec.md",
      title: "spec.md",
      content: "# Spec",
      sha256: "6bb50a17e2dc2fc14caea95a15cd8572018b6d22d74fb7b9ad015b5a0a8a935e",
    },
  });
  assert.equal(state().operations.length, 1);
});

test("each call draws its own id, and calls are logged in the order they were made", async () => {
  const { call, state } = await tracker();
  await Promise.all([call("create_comment", { issueId: "KIT-17", body: "one" }), call("create_comment", { issueId: "KIT-17", body: "two" }), call("get_issue", { id: "KIT-99" })]);
  assert.deepEqual(state().comments.map((comment) => [comment.id, comment.body]), [["id-1", "one"], ["id-2", "two"]]);
  assert.deepEqual(state().operations.map((operation) => [operation.sequence, operation.tool, operation.outcome.kind]), [[1, "create_comment", "carried-out"], [2, "create_comment", "carried-out"], [3, "get_issue", "refused"]]);
});

test("a refused call gives the tracker's words and is still stored in the log", async () => {
  const { call, state } = await tracker();
  assert.equal(await call("update_issue", { id: "KIT-17", status: "Shipped" }), "Unknown issue status");
  assert.equal(state().operations.length, 1);
});

test("a tracker whose state the fixture never created says so", async () => {
  const { call } = await tracker(false);
  assert.equal(await call("list_issues"), "Tracker not initialized");
});
