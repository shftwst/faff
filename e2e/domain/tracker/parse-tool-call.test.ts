import assert from "node:assert/strict";
import { test } from "node:test";
import { parseToolCall } from "./parse-tool-call.ts";
import { TOOL_CATALOGUE } from "./tool-catalogue.ts";
import { describeToolError } from "./tool-error.ts";

const refusal = (tool: string, sent: unknown): string => parseToolCall(tool, sent).match({ ok: () => "accepted", err: describeToolError });

test("a tool the tracker does not have is refused by name, in the quotes the Python tracker used", () => {
  assert.equal(refusal("delete_issue", {}), "'delete_issue'");
  assert.equal(refusal("it's", {}), '"it\'s"');
});

test("arguments that are not an object, name an unknown argument or lack a required one are invalid", () => {
  assert.equal(refusal("get_issue", "KIT-17"), "Invalid arguments for get_issue");
  assert.equal(refusal("get_issue", ["KIT-17"]), "Invalid arguments for get_issue");
  assert.equal(refusal("get_issue", { id: "KIT-17", verbose: true }), "Invalid arguments for get_issue");
  assert.equal(refusal("get_issue", {}), "Invalid arguments for get_issue");
  assert.equal(refusal("create_comment", { issueId: "KIT-17" }), "Invalid arguments for create_comment");
});

test("an argument of the wrong type is refused by name, for every kind of argument", () => {
  assert.equal(refusal("create_issue", { title: 7 }), "Wrong value type for title");
  assert.equal(refusal("get_issue", { id: "KIT-17", includeRelations: "yes" }), "Wrong value type for includeRelations");
  assert.equal(refusal("list_issues", { limit: 2.5 }), "Wrong value type for limit");
  assert.equal(refusal("update_issue", { id: "KIT-17", labels: "faff-automate" }), "Wrong value type for labels");
  assert.equal(refusal("update_issue", { id: "KIT-17", labels: ["a", 1] }), "Wrong value type for labels");
  assert.equal(refusal("update_issue", { id: "KIT-17", priority: "high" }), "Wrong value type for priority");
  assert.equal(refusal("create_attachment", { issueId: "KIT-17", filename: "spec.md", contentType: 3 }), "Wrong value type for contentType");
});

test("an argument sent as null counts as not sent", () => {
  assert.equal(refusal("update_issue", { id: "KIT-17", parentId: null, labels: null }), "accepted");
  assert.equal(refusal("get_issue", { id: null }), "Invalid arguments for get_issue");
});

test("an update takes the new status from status before state, and a listing from state before status", () => {
  const update = parseToolCall("update_issue", { id: "KIT-17", status: "Done", state: "Todo" });
  assert.equal(update.match({ ok: (call) => (call.tool === "update_issue" ? call.changes.status.unwrapOr("") : ""), err: describeToolError }), "Done");
  const listing = parseToolCall("list_issues", { status: "Done", state: "Todo" });
  assert.equal(listing.match({ ok: (call) => (call.tool === "list_issues" ? call.filter.status.unwrapOr("") : ""), err: describeToolError }), "Todo");
});

test("every tool in the catalogue accepts a call that sends exactly its required arguments", () => {
  const sample = (kind: string): unknown => (kind === "text" ? "x" : kind === "text-list" ? ["x"] : kind === "flag" ? true : 1);
  for (const definition of TOOL_CATALOGUE) {
    const sent = Object.fromEntries(definition.parameters.filter((parameter) => definition.required.includes(parameter.name)).map((parameter) => [parameter.name, sample(parameter.kind)]));
    const parsed = parseToolCall(definition.name, sent);
    assert.equal(parsed.match({ ok: (call) => call.tool, err: describeToolError }), definition.name);
  }
});
