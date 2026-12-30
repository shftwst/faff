// The fake tracker, run as the program an agent harness starts: requests in on standard input, replies out.

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TRACKER_TS = path.join(HERE, "fake-tracker.ts");

const scratch = mkdtempSync(path.join(tmpdir(), "faff-e2e-tracker-"));
test.after(() => rmSync(scratch, { recursive: true, force: true }));

/** A run folder with a freshly seeded tracker.json. */
const seeded = (name: string): string => {
  const runFolder = path.join(scratch, name);
  const built = spawnSync(process.execPath, [path.join(HERE, "run.ts"), "fixture", "sequential", runFolder, "--faff", "faff", "--review-host", "h", "--review-model", "m", "--judge-model", "j"], { encoding: "utf8" });
  assert.equal(built.status, 0, built.stderr);
  return runFolder;
};

const call = (id: number, name: string, sent: object): string => JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: sent } });

/** Starts the tracker, sends the lines, closes its input and gives every reply once it has ended. */
const converse = (runFolder: string, lines: readonly string[]): Promise<{ readonly code: number; readonly replies: readonly { id: unknown; result?: { isError?: boolean; content: { text: string }[] }; error?: { code: number } }[] }> =>
  new Promise((resolve) => {
    const tracker = spawn(process.execPath, [TRACKER_TS, "--state", path.join(runFolder, "tracker.json")], { stdio: ["pipe", "pipe", "inherit"] });
    const chunks: Buffer[] = [];
    tracker.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
    tracker.on("close", (code) => resolve({ code: code ?? -1, replies: Buffer.concat(chunks).toString("utf8").split("\n").filter((line) => line !== "").map((line) => JSON.parse(line)) }));
    tracker.stdin.end(lines.map((line) => `${line}\n`).join(""));
  });

test("a session is answered line by line, in order, and the tracker ends when its input does", async () => {
  const runFolder = seeded("session");
  const { code, replies } = await converse(runFolder, [
    JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } }),
    JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
    JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
    call(3, "update_issue", { id: "KIT-17", status: "In Progress" }),
    call(4, "create_comment", { issueId: "KIT-17", body: "Claimed." }),
    call(5, "get_issue", { id: "KIT-99" }),
  ]);
  assert.equal(code, 0);
  assert.deepEqual(replies.map((reply) => reply.id), [1, 2, 3, 4, 5]);
  assert.equal(JSON.parse(replies[2]?.result?.content[0]?.text ?? "{}").status, "In Progress");
  assert.deepEqual([replies[4]?.result?.isError, replies[4]?.result?.content[0]?.text], [true, "Unknown issue KIT-99"]);
  const state = JSON.parse(readFileSync(path.join(runFolder, "tracker.json"), "utf8"));
  assert.deepEqual([state.issues["KIT-17"].status, state.comments.map((comment: { body: string }) => comment.body)], ["In Progress", ["Claimed."]]);
  assert.deepEqual(state.operations.map((operation: { tool: string; ok: boolean; sequence: number }) => [operation.sequence, operation.tool, operation.ok]), [[1, "update_issue", true], [2, "create_comment", true], [3, "get_issue", false]]);
});

test("a line that is not JSON is answered with a protocol error, and the tracker keeps serving", async () => {
  const { code, replies } = await converse(seeded("bad-line"), ["{ this is not json", JSON.stringify({ jsonrpc: "2.0", id: 2, method: "ping" }), call(3, "list_teams", {})]);
  assert.equal(code, 0);
  assert.deepEqual([replies[0]?.id, replies[0]?.error?.code, replies[1]?.id, replies[2]?.result?.content[0]?.text], [null, -32700, 2, '[{"id": "KIT", "key": "KIT", "name": "KIT"}]']);
});

test("a wrongly typed argument is refused at the door, so a later listing still works", async () => {
  const { replies } = await converse(seeded("typed"), [call(1, "update_issue", { id: "KIT-18", title: 42 }), call(2, "list_issues", { query: "retry" })]);
  assert.deepEqual([replies[0]?.result?.isError, replies[0]?.result?.content[0]?.text], [true, "Wrong value type for title"]);
  assert.deepEqual(JSON.parse(replies[1]?.result?.content[0]?.text ?? "{}").issues.map((issue: { identifier: string }) => issue.identifier), ["KIT-17", "KIT-18", "KIT-19", "KIT-20"]);
});

test("two trackers on one state at once lose no call and leave no lock behind", async () => {
  const runFolder = seeded("shared");
  const comments = (from: string): readonly string[] => Array.from({ length: 12 }, (_, index) => call(index + 1, "create_comment", { issueId: "KIT-17", body: `${from} ${index + 1}` }));
  const [first, second] = await Promise.all([converse(runFolder, comments("first")), converse(runFolder, comments("second"))]);
  assert.deepEqual([first.code, second.code, first.replies.length, second.replies.length], [0, 0, 12, 12]);
  const state = JSON.parse(readFileSync(path.join(runFolder, "tracker.json"), "utf8"));
  assert.equal(state.comments.length, 24);
  assert.deepEqual(state.operations.map((operation: { sequence: number }) => operation.sequence), Array.from({ length: 24 }, (_, index) => index + 1));
  assert.deepEqual(readdirSync(runFolder).filter((name) => name.startsWith("tracker")), ["tracker.json"]);
});

test("a tracker pointed at a state that was never created answers each call with the reason", async () => {
  const { replies } = await converse(path.join(scratch, "nowhere"), [call(1, "list_issues", {})]);
  assert.deepEqual([replies[0]?.result?.isError, replies[0]?.result?.content[0]?.text], [true, "Tracker not initialized"]);
});

test("without --state the tracker prints its usage and exits 2", () => {
  const ended = spawnSync(process.execPath, [TRACKER_TS], { encoding: "utf8" });
  assert.equal(ended.status, 2);
  assert.match(ended.stderr, /^usage: fake-tracker --state <tracker.json>/);
});
