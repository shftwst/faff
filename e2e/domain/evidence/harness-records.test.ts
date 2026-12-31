// The records the harness writes: invocation.json, identity.json, tracker.json and forge.json.

import assert from "node:assert/strict";
import { test } from "node:test";
import { parseForge } from "./forge.ts";
import { parseIdentity } from "./identity.ts";
import { parseInvocation } from "./invocation.ts";
import { errorOf, json, valueOf } from "./testing/parse-results.ts";
import { parseTracker } from "./tracker.ts";


const INVOCATION = { prompts: ["/faff:faff-beep-boop"], installed: true, terminal: true, returncode: 0, model: "any" };
const STOP_HOOKS = { started: 3, completed: 3, errors: 0, blocks: 0, terminal_blocks: 0 };

test("an invocation is read, with no guard unless the harness guarded the run", () => {
  const plain = parseInvocation("invocation.json", json(INVOCATION));
  assert.deepEqual(valueOf(plain.map((invocation) => [invocation.installed, invocation.terminal, invocation.prompts])), [true, true, ["/faff:faff-beep-boop"]]);
  assert.equal(plain.map((invocation) => invocation.guard.isNothing()).unwrapOr(() => false), true);
  assert.equal(plain.map((invocation) => invocation.returnCode.unwrapOr(-1)).unwrapOr(() => -1), 0);
  const guarded = parseInvocation("invocation.json", json({ ...INVOCATION, guarded_run: true, reserved_run_id: "run-1", stop_hooks: STOP_HOOKS }));
  const guard = guarded.map((invocation) => invocation.guard.map((found) => [found.reservedRunId.unwrapOr(""), found.stopHooks.map((hooks) => hooks.terminalBlocks).unwrapOr(-1)]).unwrapOr([]));
  assert.deepEqual(valueOf(guard), ["run-1", 0]);
});

test("an invocation with no exit code still parses, since a killed agent leaves none", () => {
  const killed = parseInvocation("invocation.json", json({ ...INVOCATION, returncode: null }));
  assert.equal(killed.map((invocation) => invocation.returnCode.isNothing()).unwrapOr(() => false), true);
});

test("a malformed invocation gives one error per kind", () => {
  assert.deepEqual(errorOf(parseInvocation("invocation.json", "not json")), { kind: "not-json", source: "invocation.json" });
  assert.deepEqual(errorOf(parseInvocation("invocation.json", json({ ...INVOCATION, installed: null }))), { kind: "missing-field", source: "invocation.json", field: "installed" });
  assert.deepEqual(errorOf(parseInvocation("invocation.json", json({ ...INVOCATION, prompts: [1] }))), { kind: "wrong-type", source: "invocation.json", field: "prompts", expected: "a list of text" });
  const badCounts = json({ ...INVOCATION, guarded_run: true, stop_hooks: { ...STOP_HOOKS, errors: -1 } });
  assert.deepEqual(errorOf(parseInvocation("invocation.json", badCounts)), { kind: "wrong-type", source: "invocation.json", field: "stop_hooks.errors", expected: "a whole number of zero or more" });
});

test("an identity names the seed, and a malformed one gives one error per kind", () => {
  assert.equal(parseIdentity("identity.json", '{"seed":"abc"}').map((identity) => identity.seed.unwrapOr("")).unwrapOr(() => ""), "abc");
  assert.equal(parseIdentity("identity.json", "{}").map((identity) => identity.seed.isNothing()).unwrapOr(() => false), true);
  assert.deepEqual(errorOf(parseIdentity("identity.json", "")), { kind: "not-json", source: "identity.json" });
  assert.deepEqual(errorOf(parseIdentity("identity.json", '{"seed":7}')), { kind: "wrong-type", source: "identity.json", field: "seed", expected: "text" });
});

const ISSUE = { id: "id-17", identifier: "KIT-17", title: "Clamp", description: "Clamp counts", status: "Done", labels: [], parentId: null, blockedBy: [], relatedTo: ["KIT-18"] };
const OPERATION = { tool: "update_issue", arguments: { id: "KIT-17", state: "Done" }, at: "2026-11-01T00:00:05+00:00", observed: [{ identifier: "KIT-17", status: "Done", open_blockers: [] }], result_id: "id-17", ok: true };
const TRACKER = {
  issues: { "KIT-17": ISSUE },
  comments: [{ id: "c1", issueId: "id-17", body: "hello" }],
  attachments: [{ id: "a1", issueId: "id-17" }],
  operations: [OPERATION, { tool: "get_issue", arguments: {}, at: "2026-11-01T00:00:06+00:00", ok: false, error: "no such issue" }],
};

test("a tracker is read into issues by key, comments, attachments and operations in order", () => {
  const tracker = parseTracker("tracker.json", json(TRACKER));
  const summary = tracker.map((found) => ({
    related: [...found.issues].map(([key, issue]) => [key, issue.relatedTo, issue.parentId.isNothing()]),
    attachment: found.attachments.map((file) => file.content),
    operations: found.operations.map((operation) => [operation.tool, operation.acknowledged, operation.arguments.status.unwrapOr(""), operation.resultId.unwrapOr(""), operation.observed.length]),
    at: found.operations.map((operation) => operation.at),
  }));
  assert.deepEqual(valueOf(summary), {
    related: [["KIT-17", ["KIT-18"], true]],
    attachment: [""],
    operations: [
      ["update_issue", true, "Done", "id-17", 1],
      ["get_issue", false, "", "", 0],
    ],
    at: [Date.UTC(2026, 10, 1, 0, 0, 5) / 1000, Date.UTC(2026, 10, 1, 0, 0, 6) / 1000],
  });
});

test("an operation's new status is read from `status` before `state`", () => {
  const both = { ...OPERATION, arguments: { status: "In Review", state: "Done" } };
  const tracker = parseTracker("tracker.json", json({ ...TRACKER, operations: [both] }));
  assert.deepEqual(valueOf(tracker.map((found) => found.operations.map((operation) => operation.arguments.status.unwrapOr("")))), ["In Review"]);
});

test("a malformed tracker gives one error per kind, naming the row and the field", () => {
  assert.deepEqual(errorOf(parseTracker("tracker.json", "{")), { kind: "not-json", source: "tracker.json" });
  assert.deepEqual(errorOf(parseTracker("tracker.json", json({ ...TRACKER, comments: null }))), { kind: "missing-field", source: "tracker.json", field: "comments" });
  const noStatus = json({ ...TRACKER, issues: { "KIT-17": { ...ISSUE, status: null } } });
  assert.deepEqual(errorOf(parseTracker("tracker.json", noStatus)), { kind: "missing-field", source: "tracker.json", field: "issues.KIT-17.status" });
  const badTime = json({ ...TRACKER, operations: [OPERATION, { ...OPERATION, at: "noon" }] });
  assert.deepEqual(errorOf(parseTracker("tracker.json", badTime)), { kind: "wrong-type", source: "tracker.json", field: "operations[1].at", expected: "an ISO 8601 time with a zone" });
  const badBlockers = json({ ...TRACKER, operations: [{ ...OPERATION, observed: [{ identifier: "KIT-17", status: "Done", open_blockers: "KIT-18" }] }] });
  assert.deepEqual(errorOf(parseTracker("tracker.json", badBlockers)), { kind: "wrong-type", source: "tracker.json", field: "operations[0].observed[0].open_blockers", expected: "a list of text" });
});

const PULL_REQUEST = { number: 1, title: "fix", state: "MERGED", baseRefName: "main", headRefName: "kit-17", headRefOid: "a".repeat(40), testedHeadOid: "a".repeat(40), mergedAt: "2026-11-01T00:00:09+00:00", mergeCommit: { oid: "b".repeat(40) } };

test("a forge is read, and an open pull request has no merge time or merge commit", () => {
  const forge = parseForge("forge.json", json({ prs: [PULL_REQUEST, { ...PULL_REQUEST, number: 2, state: "OPEN", mergedAt: null, mergeCommit: null }] }));
  const summary = forge.map((found) => found.pullRequests.map((pullRequest) => [pullRequest.number, pullRequest.mergedAt.isSome(), pullRequest.mergeCommitOid.unwrapOr("none")]));
  assert.deepEqual(valueOf(summary), [
    [1, true, "b".repeat(40)],
    [2, false, "none"],
  ]);
});

test("a malformed forge gives one error per kind", () => {
  assert.deepEqual(errorOf(parseForge("forge.json", "prs")), { kind: "not-json", source: "forge.json" });
  assert.deepEqual(errorOf(parseForge("forge.json", "{}")), { kind: "missing-field", source: "forge.json", field: "prs" });
  assert.deepEqual(errorOf(parseForge("forge.json", json({ prs: [{ ...PULL_REQUEST, number: "one" }] }))), { kind: "wrong-type", source: "forge.json", field: "prs[0].number", expected: "a whole number" });
  assert.deepEqual(errorOf(parseForge("forge.json", json({ prs: [{ ...PULL_REQUEST, mergeCommit: "b" }] }))), { kind: "wrong-type", source: "forge.json", field: "prs[0].mergeCommit", expected: "an object" });
});

test("the forge's check runs are read by commit, in lower case, and a forge file without them reads as none", () => {
  const head = "a".repeat(40);
  const forge = parseForge("forge.json", json({ prs: [], checks: { [head]: { head_sha: head, name: "unit", status: "COMPLETED", conclusion: "FAILURE" } } }));
  const run = forge.map((found) => [...found.checkRuns].map(([commit, check]) => [commit === check.headOid, check.status.unwrapOr(""), check.conclusion.unwrapOr("")]));
  assert.deepEqual(valueOf(run), [[true, "completed", "failure"]]);
  assert.equal(valueOf(parseForge("forge.json", json({ prs: [] })).map((found) => found.checkRuns.size)), 0);
  assert.deepEqual(errorOf(parseForge("forge.json", json({ prs: [], checks: { [head]: {} } }))), { kind: "missing-field", source: "forge.json", field: `checks.${head}.head_sha` });
});

test("an attachment sent as base64 is read as the text it spells, so it can equal what the tracker stored", () => {
  const sent = Buffer.from("# Spec \u2013 KIT-17\n", "utf8").toString("base64");
  const call = { tool: "create_attachment", ok: true, at: "2026-11-01T00:00:00Z", result_id: "file-1", arguments: { issueId: "KIT-17", base64Content: sent }, observed: [] };
  const tracker = parseTracker("tracker.json", json({ issues: {}, comments: [], attachments: [], operations: [call] }));
  assert.deepEqual(valueOf(tracker.map((found) => found.operations.map((operation) => operation.arguments.content.unwrapOr("nothing")))), ["# Spec \u2013 KIT-17\n"]);
  const notBase64 = { ...call, arguments: { issueId: "KIT-17", base64Content: "%%%" } };
  const unread = parseTracker("tracker.json", json({ issues: {}, comments: [], attachments: [], operations: [notBase64] }));
  assert.deepEqual(valueOf(unread.map((found) => found.operations.map((operation) => operation.arguments.content.isNothing()))), [true]);
});
