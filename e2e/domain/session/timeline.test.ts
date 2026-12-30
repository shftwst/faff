import assert from "node:assert/strict";
import { test } from "node:test";
import { Maybe } from "../../kernel/maybe.ts";
import { parseRecordedRow } from "./recorded-row.ts";
import { RULES, assistantResponse, toolCall } from "./testing/sessions.ts";
import { markersOf, rowDocument, timelineRow } from "./timeline.ts";

const AT = "2026-01-02T00:00:00.250000+00:00";
const shell = Maybe.some("Shell");

test("a direct faff call is marked: build verification with the ticket it names, and the wave checkpoint", () => {
  const verify = markersOf(RULES, shell, "timeout 590 faff graft verify-build --issue KIT-2 --json");
  assert.deepEqual(verify.verifyBuild.map((found) => found.issue.unwrapOr("none")).unwrapOr("not marked"), "KIT-2");
  assert.equal(verify.waveCheckpoint, false);
  assert.equal(markersOf(RULES, shell, 'cd repo && "$faff" run checkpoint --run x --phase wave').waveCheckpoint, true);
  assert.equal(markersOf(RULES, shell, "faff graft verify-build --json").verifyBuild.map((found) => found.issue.isNothing()).unwrapOr(false), true);
});

test("a mention in a log line, a ticket of another team and a tool that is not the shell are not marked", () => {
  assert.equal(markersOf(RULES, shell, 'echo "faff graft verify-build --issue KIT-1"').verifyBuild.isNothing(), true);
  assert.equal(markersOf(RULES, shell, "faff graft verify-build --issue OPS-1").verifyBuild.map((found) => found.issue.isNothing()).unwrapOr(false), true);
  assert.equal(markersOf(RULES, Maybe.some("ReadFile"), "faff graft verify-build --issue KIT-1").verifyBuild.isNothing(), true);
  assert.equal(markersOf(RULES, Maybe.nothing(), "faff run checkpoint --phase wave").waveCheckpoint, false);
});

test("a row keeps ticket keys and kinds of command, and none of the text they came from", () => {
  const response = assistantResponse("response1", {
    parent: Maybe.some("agent1"),
    calls: [toolCall("t", "Shell", { command: "private KIT-17 heartbeat; git status KIT-3", description: "for KIT-17", id: "KIT-9" })],
    usage: new Map([["output_tokens", 12]]),
  });
  const row = timelineRow(RULES, response, AT).map(rowDocument);
  assert.deepEqual(JSON.parse(JSON.stringify(row.unwrapOr({}), (_key, value) => (value?.kind === "some" ? value.value : value?.kind === "nothing" ? null : value))), {
    at: AT,
    response: "response1",
    parent: "agent1",
    model: null,
    tools: [{ id: "t", name: "Shell", issues: ["KIT-17", "KIT-3", "KIT-9"], categories: ["heartbeat", "git "] }],
    usage: { output_tokens: 12 },
  });
});

test("a response the harness gave no id has no row", () => {
  assert.equal(timelineRow(RULES, assistantResponse("x", { responseId: Maybe.nothing() }), AT).isNothing(), true);
});

test("a row written is the row read back, markers included", () => {
  const response = assistantResponse("r", { calls: [toolCall("v", "Shell", { command: "faff graft verify-build --issue KIT-2" }), toolCall("c", "Shell", { command: "faff run checkpoint --phase wave" })] });
  const written = timelineRow(RULES, response, AT).map(rowDocument).unwrapOr({});
  const text = JSON.stringify(written, (_key, value) => (value?.kind === "some" ? value.value : value?.kind === "nothing" ? null : value));
  const read = parseRecordedRow("responses.jsonl line 1", text);
  assert.ok(read.isOk());
  const [verify, checkpoint] = read.value.calls;
  assert.equal(verify?.verifyBuild.andThen((found) => found.issue).unwrapOr(""), "KIT-2");
  assert.deepEqual([verify?.waveCheckpoint, checkpoint?.waveCheckpoint, checkpoint?.verifyBuild.isNothing()], [false, true, true]);
  assert.equal(read.value.at, Date.UTC(2026, 0, 2) / 1000 + 0.25);
});

test("a stored row whose usage holds a boolean, or whose time has no zone, is unreadable and says where", () => {
  const row = { at: AT, response: "r", parent: null, tools: [], usage: { input_tokens: true } };
  assert.deepEqual(parseRecordedRow("line 3", JSON.stringify(row)).match({ ok: () => "read", err: (error) => `${error.kind} ${error.source}` }), "wrong-type line 3");
  assert.equal(parseRecordedRow("line 4", JSON.stringify({ ...row, usage: {}, at: "2026-01-02T00:00:00" })).isErr(), true);
  assert.equal(parseRecordedRow("line 5", "[1]").isErr(), true);
});
