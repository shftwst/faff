import assert from "node:assert/strict";
import { test } from "node:test";
import { afterCalls, request, seededTracker } from "./testing/seeded-tracker.ts";

const seeded = seededTracker();

test("a call that is carried out is logged with the issues it showed and the id of what it returned", () => {
  const { state } = afterCalls(seeded, [request("list_issues", { limit: 2 }), request("get_issue", { id: "KIT-19" }), request("create_comment", { issueId: "KIT-17", body: "note" })]);
  assert.deepEqual(
    state.operations.map((operation) => ({ ...operation, outcome: operation.outcome.kind === "carried-out" ? { ...operation.outcome, resultId: operation.outcome.resultId.unwrapOr("none") } : operation.outcome })),
    [
      {
        tool: "list_issues",
        arguments: { limit: 2 },
        at: "2026-11-01T00:00:01+00:00",
        sequence: 1,
        outcome: {
          kind: "carried-out",
          observed: [
            { identifier: "KIT-17", status: "Backlog", openBlockers: [] },
            { identifier: "KIT-18", status: "Backlog", openBlockers: ["KIT-17"] },
          ],
          resultId: "none",
        },
      },
      {
        tool: "get_issue",
        arguments: { id: "KIT-19" },
        at: "2026-11-01T00:00:02+00:00",
        sequence: 2,
        outcome: { kind: "carried-out", observed: [{ identifier: "KIT-19", status: "Backlog", openBlockers: ["KIT-20"] }], resultId: "1d793108-709d-5c71-a31a-de4763543329" },
      },
      { tool: "create_comment", arguments: { issueId: "KIT-17", body: "note" }, at: "2026-11-01T00:00:03+00:00", sequence: 3, outcome: { kind: "carried-out", observed: [], resultId: "fresh-3" } },
    ],
  );
});

test("a refused call is logged with the words of the refusal and changes nothing else", () => {
  const { state } = afterCalls(seeded, [request("update_issue", { id: "KIT-17", title: 7 }), request("delete_issue", "KIT-17")]);
  assert.deepEqual({ ...state, operations: [] }, seeded);
  assert.deepEqual(state.operations, [
    { tool: "update_issue", arguments: { id: "KIT-17", title: 7 }, at: "2026-11-01T00:00:01+00:00", sequence: 1, outcome: { kind: "refused", error: "Wrong value type for title" } },
    { tool: "delete_issue", arguments: "KIT-17", at: "2026-11-01T00:00:02+00:00", sequence: 2, outcome: { kind: "refused", error: "'delete_issue'" } },
  ]);
});

test("a call never changes the state it was given", () => {
  afterCalls(seeded, [request("update_issue", { id: "KIT-17", status: "Done", blocks: ["KIT-19"] }), request("create_comment", { issueId: "KIT-17", body: "note" })]);
  assert.deepEqual(seeded, seededTracker());
});

test("the log keeps its own frozen copy of a call's arguments, whatever the caller does to them afterwards", () => {
  const sent = { id: "KIT-17", labels: ["faff-automate"] };
  const { state } = afterCalls(seeded, [request("update_issue", sent)]);
  sent.labels.push("added-later");
  sent.id = "KIT-99";
  const [logged] = state.operations;
  assert.deepEqual(logged?.arguments, { id: "KIT-17", labels: ["faff-automate"] });
  assert.equal(Object.isFrozen(logged) && Object.isFrozen(logged?.arguments), true);
});
