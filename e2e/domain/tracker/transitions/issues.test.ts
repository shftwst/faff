import assert from "node:assert/strict";
import { test } from "node:test";
import type { IssueView } from "../issue-view.ts";
import { type TrackerState, findIssue } from "../state.ts";
import { afterCalls, answerTo, request, said, seededTracker } from "../testing/seeded-tracker.ts";
import type { ToolResponse } from "../tool-response.ts";

const seeded = seededTracker();

/** The issue views one call shows, or the refusal as a thrown assertion. */
const shown = (state: TrackerState, tool: string, sent: unknown): readonly IssueView[] => {
  const [outcome] = afterCalls(state, [request(tool, sent)]).outcomes;
  assert.ok(outcome !== undefined && outcome.isOk(), outcome === undefined ? "no outcome" : said(outcome));
  const response: ToolResponse = outcome.value;
  return response.kind === "issue" ? [response.view] : response.kind === "issue-list" ? response.views : [];
};
const keys = (views: readonly IssueView[]): readonly string[] => views.map((view) => view.issue.identifier);
const issueIn = (state: TrackerState, key: string) => findIssue(state, key).unwrapOr(() => assert.fail(`${key} is not in the state`));

test("get_issue shows an issue by identifier or id, with its relations resolved", () => {
  const [byKey] = shown(seeded, "get_issue", { id: "KIT-18" });
  assert.deepEqual(byKey?.blockedBy, [{ id: "0ab390c6-6d55-5881-8f54-e67d3e3a8767", identifier: "KIT-17", title: "Clamp negative retry counts", status: "Backlog" }]);
  assert.deepEqual(byKey?.openBlockers, ["KIT-17"]);
  const [byId] = shown(seeded, "get_issue", { id: "0ab390c6-6d55-5881-8f54-e67d3e3a8767" });
  assert.deepEqual(byId?.blocks.map((reference) => reference.identifier), ["KIT-18"]);
});

test("get_issue refuses an issue the tracker does not hold", () => {
  assert.equal(answerTo(seeded, "get_issue", { id: "KIT-99" }), "Unknown issue KIT-99");
});

test("a blocker stops being open once it is Done", () => {
  const { state } = afterCalls(seeded, [request("update_issue", { id: "KIT-17", state: "Done" })]);
  assert.deepEqual(shown(state, "get_issue", { id: "KIT-18" })[0]?.openBlockers, []);
});

test("list_issues filters by status, label and query, and by the one team and project it holds", () => {
  const { state } = afterCalls(seeded, [request("update_issue", { id: "KIT-17", status: "In Progress" })]);
  assert.deepEqual(keys(shown(state, "list_issues", {})), ["KIT-17", "KIT-18", "KIT-19", "KIT-20"]);
  assert.deepEqual(keys(shown(state, "list_issues", { status: "In Progress" })), ["KIT-17"]);
  assert.deepEqual(keys(shown(state, "list_issues", { state: "Backlog", label: "faff-automate" })), ["KIT-18", "KIT-19"]);
  assert.deepEqual(keys(shown(state, "list_issues", { query: "CEILING" })), ["KIT-19", "KIT-20"]);
  assert.deepEqual(keys(shown(state, "list_issues", { team: "KIT", project: "timer-kit" })), ["KIT-17", "KIT-18", "KIT-19", "KIT-20"]);
  assert.deepEqual(keys(shown(state, "list_issues", { team: "OPS" })), []);
  assert.deepEqual(keys(shown(state, "list_issues", { project: "Other" })), []);
});

test("list_issues stops at the limit and says whether more are left", () => {
  const [outcome] = afterCalls(seeded, [request("list_issues", { limit: 3 })]).outcomes;
  assert.deepEqual(outcome?.map((response) => (response.kind === "issue-list" ? [response.views.length, response.hasNextPage] : [])).unwrapOr(() => []), [3, true]);
  assert.deepEqual(keys(shown(seeded, "list_issues", { limit: -1 })), []);
});

test("create_issue files the next key in the backlog with the fields and relations it was given", () => {
  const sent = { title: "Clamp batch retry counts", description: "Found while building KIT-17.", parentId: "KIT-17", labels: ["bug"], priority: 2, blocks: ["KIT-18"], relatedTo: ["KIT-19"] };
  const { state, outcomes } = afterCalls(seeded, [request("create_issue", sent)]);
  assert.equal(said(outcomes[0] ?? assert.fail("no outcome")), "carried out");
  const created = issueIn(state, "KIT-21");
  assert.deepEqual(
    { ...created, priority: created.priority.unwrapOr(-1), parentId: created.parentId.unwrapOr("") },
    {
      id: "fresh-1",
      identifier: "KIT-21",
      title: "Clamp batch retry counts",
      description: "Found while building KIT-17.",
      status: "Backlog",
      labels: ["bug"],
      priority: 2,
      parentId: "0ab390c6-6d55-5881-8f54-e67d3e3a8767",
      blockedBy: [],
      relatedTo: ["KIT-19"],
      createdAt: "2026-11-01T00:00:01+00:00",
      updatedAt: "2026-11-01T00:00:01+00:00",
    },
  );
  assert.deepEqual(issueIn(state, "KIT-18").blockedBy, ["KIT-17", "KIT-21"]);
  assert.deepEqual(issueIn(state, "KIT-19").relatedTo, ["KIT-21"]);
});

test("create_issue refuses a wrong team, project, status or priority, and a relation it cannot make", () => {
  assert.equal(answerTo(seeded, "create_issue", { title: "t", team: "OPS" }), "Unknown team or project");
  assert.equal(answerTo(seeded, "create_issue", { title: "t", project: "Other" }), "Unknown team or project");
  assert.equal(answerTo(seeded, "create_issue", { title: "t", status: "Shipped" }), "Unknown issue status");
  assert.equal(answerTo(seeded, "create_issue", { title: "t", priority: 5 }), "Invalid priority");
  assert.equal(answerTo(seeded, "create_issue", { title: "t", parentId: "KIT-99" }), "Unknown issue KIT-99");
  assert.equal(answerTo(seeded, "create_issue", { title: "t", blockedBy: ["KIT-21"] }), "Self relationship");
});

test("a refused create_issue files nothing", () => {
  const { state } = afterCalls(seeded, [request("create_issue", { title: "t", parentId: "KIT-99" })]);
  assert.deepEqual([...state.issues.keys()], ["KIT-17", "KIT-18", "KIT-19", "KIT-20"]);
});

test("update_issue changes the fields it is given and leaves the rest", () => {
  const { state } = afterCalls(seeded, [request("update_issue", { id: "KIT-17", status: "In Progress", labels: ["faff-automate", "faff-claimed"] })]);
  const updated = issueIn(state, "KIT-17");
  assert.deepEqual([updated.status, updated.labels, updated.title, updated.updatedAt], ["In Progress", ["faff-automate", "faff-claimed"], "Clamp negative retry counts", "2026-11-01T00:00:01+00:00"]);
  assert.equal(updated.createdAt, "2026-11-01T00:00:00+00:00");
});

test("update_issue replaces each relation list it is given", () => {
  const { state } = afterCalls(seeded, [
    request("update_issue", { id: "KIT-17", relatedTo: ["KIT-19", "KIT-20"] }),
    request("update_issue", { id: "KIT-17", relatedTo: ["KIT-20"], blocks: ["KIT-19"], blockedBy: ["KIT-20"] }),
  ]);
  assert.deepEqual(issueIn(state, "KIT-17").relatedTo, ["KIT-20"]);
  assert.deepEqual(issueIn(state, "KIT-19").relatedTo, []);
  assert.deepEqual(issueIn(state, "KIT-20").relatedTo, ["KIT-17"]);
  assert.deepEqual(issueIn(state, "KIT-18").blockedBy, []);
  assert.deepEqual(issueIn(state, "KIT-19").blockedBy, ["KIT-20", "KIT-17"]);
  assert.deepEqual(issueIn(state, "KIT-17").blockedBy, ["KIT-20"]);
});

test("update_issue refuses what create_issue refuses, and an issue it does not hold", () => {
  assert.equal(answerTo(seeded, "update_issue", { id: "KIT-99" }), "Unknown issue KIT-99");
  assert.equal(answerTo(seeded, "update_issue", { id: "KIT-17", team: "OPS" }), "Unknown team or project");
  assert.equal(answerTo(seeded, "update_issue", { id: "KIT-17", state: "Shipped" }), "Unknown issue status");
  assert.equal(answerTo(seeded, "update_issue", { id: "KIT-17", priority: -1 }), "Invalid priority");
  assert.equal(answerTo(seeded, "update_issue", { id: "KIT-17", blockedBy: ["KIT-17"] }), "Self relationship");
  assert.equal(answerTo(seeded, "update_issue", { id: "KIT-17", blocks: ["KIT-99"] }), "Unknown issue KIT-99");
});

test("a refused update_issue changes no issue, even when an earlier part of it could have been applied", () => {
  const { state } = afterCalls(seeded, [request("update_issue", { id: "KIT-17", status: "Done", blockedBy: ["KIT-99"] })]);
  assert.deepEqual(state.issues, seeded.issues);
});

test("create_relation adds each kind of relation once", () => {
  const { state } = afterCalls(seeded, [
    request("create_relation", { issueId: "KIT-19", relatedIssueId: "KIT-17", type: "parent" }),
    request("create_relation", { issueId: "KIT-19", relatedIssueId: "KIT-17", type: "blockedBy" }),
    request("create_relation", { issueId: "KIT-19", relatedIssueId: "KIT-17", type: "blockedBy" }),
    request("create_relation", { issueId: "KIT-19", relatedIssueId: "KIT-17", type: "blocks" }),
    request("create_relation", { issueId: "KIT-19", relatedIssueId: "KIT-17", type: "related" }),
  ]);
  const [from, to] = [issueIn(state, "KIT-19"), issueIn(state, "KIT-17")];
  assert.equal(from.parentId.unwrapOr(""), to.id);
  assert.deepEqual([from.blockedBy, to.blockedBy], [["KIT-20", "KIT-17"], ["KIT-19"]]);
  assert.deepEqual([from.relatedTo, to.relatedTo], [["KIT-17"], ["KIT-19"]]);
});

test("create_relation refuses an unknown issue on either side, a relation to itself and an unknown kind", () => {
  assert.equal(answerTo(seeded, "create_relation", { issueId: "KIT-99", relatedIssueId: "KIT-17", type: "related" }), "Unknown issue KIT-99");
  assert.equal(answerTo(seeded, "create_relation", { issueId: "KIT-17", relatedIssueId: "KIT-98", type: "related" }), "Unknown issue KIT-98");
  assert.equal(answerTo(seeded, "create_relation", { issueId: "KIT-17", relatedIssueId: "KIT-17", type: "related" }), "Self relationship");
  assert.equal(answerTo(seeded, "create_relation", { issueId: "KIT-17", relatedIssueId: "KIT-18", type: "duplicates" }), "Unknown relationship type");
});
