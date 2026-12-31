// Comments, attachments, spec reviews and the reference lists.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { TrackerState } from "../state.ts";
import { afterCalls, answerTo, request, said, seededTracker } from "../testing/seeded-tracker.ts";
import type { ToolResponse } from "../tool-response.ts";

const seeded = seededTracker();
const FIRST_ID = "0ab390c6-6d55-5881-8f54-e67d3e3a8767";

/** The response to one call, which the test expects to be carried out. */
const responseTo = (state: TrackerState, tool: string, sent: unknown = {}): ToolResponse => {
  const [outcome] = afterCalls(state, [request(tool, sent)]).outcomes;
  assert.ok(outcome !== undefined && outcome.isOk(), outcome === undefined ? "no outcome" : said(outcome));
  return outcome.value;
};

test("the reference lists answer without reading the state, except the labels", () => {
  assert.deepEqual(responseTo(seeded, "list_teams"), { kind: "teams" });
  assert.deepEqual(responseTo(seeded, "list_projects", { team: "KIT" }), { kind: "projects" });
  assert.deepEqual(responseTo(seeded, "list_issue_statuses"), { kind: "statuses" });
  assert.deepEqual(responseTo(seeded, "list_issue_labels"), { kind: "labels", names: ["faff-automate", "faff-claimed"] });
});

test("create_issue_label adds a team label once, and the label list includes labels only an issue carries", () => {
  const { state } = afterCalls(seeded, [request("create_issue_label", { name: "bug" }), request("create_issue_label", { name: "bug" }), request("update_issue", { id: "KIT-17", labels: ["Urgent"] })]);
  assert.deepEqual(state.labels, ["faff-automate", "faff-claimed", "bug"]);
  assert.deepEqual(responseTo(state, "list_issue_labels"), { kind: "labels", names: ["Urgent", "bug", "faff-automate", "faff-claimed"] });
});

test("create_comment appends to the issue's thread and update_comment edits in place", () => {
  const { state } = afterCalls(seeded, [
    request("create_comment", { issueId: "KIT-17", body: "first" }),
    request("create_comment", { issueId: "KIT-18", body: "elsewhere" }),
    request("create_comment", { issueId: FIRST_ID, body: "second" }),
    request("update_comment", { id: "fresh-1", body: "first, edited" }),
  ]);
  assert.deepEqual(responseTo(state, "list_comments", { issueId: "KIT-17" }), {
    kind: "comments",
    comments: [
      { id: "fresh-1", issueId: FIRST_ID, createdAt: "2026-11-01T00:00:01+00:00", body: "first, edited" },
      { id: "fresh-3", issueId: FIRST_ID, createdAt: "2026-11-01T00:00:03+00:00", body: "second" },
    ],
  });
});

test("the comment tools refuse an issue or a comment the tracker does not hold", () => {
  assert.equal(answerTo(seeded, "list_comments", { issueId: "KIT-99" }), "Unknown issue KIT-99");
  assert.equal(answerTo(seeded, "create_comment", { issueId: "KIT-99", body: "x" }), "Unknown issue KIT-99");
  assert.equal(answerTo(seeded, "update_comment", { id: "no-such-comment", body: "x" }), "Unknown fixture record: no-such-comment");
});

test("create_attachment stores the body with its digest, sent as text or as base64", () => {
  const { state } = afterCalls(seeded, [
    request("create_attachment", { issueId: "KIT-17", filename: "spec.md", content: "# Spec" }),
    request("create_attachment", { issueId: "KIT-17", filename: "spec.md", title: "Spec v2", base64Content: Buffer.from("# Spécification").toString("base64") }),
  ]);
  assert.deepEqual(state.attachments, [
    { id: "fresh-1", issueId: FIRST_ID, createdAt: "2026-11-01T00:00:01+00:00", filename: "spec.md", title: "spec.md", content: "# Spec", sha256: "digest of 6 characters" },
    { id: "fresh-2", issueId: FIRST_ID, createdAt: "2026-11-01T00:00:02+00:00", filename: "spec.md", title: "Spec v2", content: "# Spécification", sha256: "digest of 15 characters" },
  ]);
  assert.equal(responseTo(state, "list_attachments", { issueId: "KIT-17" }).kind, "attachment-summaries");
  assert.deepEqual(responseTo(state, "get_attachment", { id: "fresh-2" }), { kind: "attachment", attachment: state.attachments[1] });
});

test("create_attachment refuses a body sent twice or not at all, and base64 that is malformed or not UTF-8", () => {
  const attach = (more: object): string => answerTo(seeded, "create_attachment", { issueId: "KIT-17", filename: "spec.md", ...more });
  assert.equal(attach({}), "Specify exactly one attachment body");
  assert.equal(attach({ content: "a", base64Content: "YQ==" }), "Specify exactly one attachment body");
  assert.equal(attach({ base64Content: "not base64!" }), "Only base64 data is allowed");
  assert.equal(attach({ base64Content: "YWJj=" }), "Incorrect padding");
  assert.equal(attach({ base64Content: Buffer.from([0xff, 0xfe, 0xfd]).toString("base64") }), "Attachment body is not UTF-8");
});

test("the attachment tools refuse an issue or an attachment the tracker does not hold", () => {
  assert.equal(answerTo(seeded, "create_attachment", { issueId: "KIT-99", filename: "spec.md", content: "x" }), "Unknown issue KIT-99");
  assert.equal(answerTo(seeded, "list_attachments", { issueId: "KIT-99" }), "Unknown issue KIT-99");
  assert.equal(answerTo(seeded, "get_attachment", { id: "no-such-attachment" }), "Unknown fixture record: no-such-attachment");
});

test("submit_spec_review approves a spec with content and asks for a revision of an empty one", () => {
  const { state } = afterCalls(seeded, [
    request("create_attachment", { issueId: "KIT-17", filename: "spec.md", content: "  \n" }),
    request("create_attachment", { issueId: "KIT-17", filename: "spec.md", content: "# Spec" }),
    request("submit_spec_review", { attachmentId: "fresh-1" }),
    request("submit_spec_review", { attachmentId: "fresh-2" }),
  ]);
  assert.deepEqual(state.reviews, [
    { issueId: FIRST_ID, attachmentId: "fresh-1", sha256: "digest of 3 characters", verdict: "revise", objections: ["Supply a nonempty spec."], round: 1 },
    { issueId: FIRST_ID, attachmentId: "fresh-2", sha256: "digest of 6 characters", verdict: "approve", objections: [], round: 2 },
  ]);
});

test("submit_spec_review gives the earlier review again for content it has already reviewed", () => {
  const { state } = afterCalls(seeded, [
    request("create_attachment", { issueId: "KIT-17", filename: "spec.md", content: "# Spec" }),
    request("submit_spec_review", { attachmentId: "fresh-1" }),
    request("submit_spec_review", { attachmentId: "fresh-1" }),
  ]);
  assert.equal(state.reviews.length, 1);
  assert.equal(answerTo(state, "submit_spec_review", { attachmentId: "no-such-attachment" }), "Unknown fixture record: no-such-attachment");
});
