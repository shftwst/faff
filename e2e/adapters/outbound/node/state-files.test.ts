// The state files the fakes write, read back two ways: by the fakes' own parsers, which must give
// the same state, and by the scorer's parsers, which must accept every such file and agree on its facts.

import assert from "node:assert/strict";
import { test } from "node:test";
import { parseForge } from "../../../domain/evidence/forge.ts";
import { parseInstant } from "../../../domain/evidence/instant.ts";
import { describeParseError } from "../../../domain/json/parse-error.ts";
import { parseTracker } from "../../../domain/evidence/tracker.ts";
import type { ForgeState } from "../../../domain/forge/state.ts";
import { AT, check, commit, forgeWith, pullRequest, mergedInto } from "../../../domain/forge/testing/forge-states.ts";
import { afterCalls, request, seededTracker } from "../../../domain/tracker/testing/seeded-tracker.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { FORGE_STATE_FILE } from "./forge-state-file.ts";
import { TRACKER_STATE_FILE } from "./tracker-state-file.ts";

/** A tracker after every tool has been called, carried out and refused, including calls no schema allows. */
const usedTracker = () =>
  afterCalls(seededTracker("parallel"), [
    request("list_issues", { limit: 3 }),
    request("get_issue", { id: "KIT-18" }),
    request("update_issue", { id: "KIT-17", status: "In Progress", labels: ["faff-automate", "faff-claimed"], priority: 2 }),
    request("create_issue", { title: "Clamp batch retry counts, naïve", parentId: "KIT-17", relatedTo: ["KIT-17"], blocks: ["KIT-19"] }),
    request("create_relation", { issueId: "KIT-21", relatedIssueId: "KIT-18", type: "blockedBy" }),
    request("create_comment", { issueId: "KIT-17", body: "# Spec\n\n> Spec: faffter-noon-spec" }),
    request("update_comment", { id: "fresh-6", body: "# Spec, revised" }),
    request("list_comments", { issueId: "KIT-17" }),
    request("create_attachment", { issueId: "KIT-17", filename: "spec.md", content: "# Spec" }),
    request("create_attachment", { issueId: "KIT-17", filename: "empty.md", content: "" }),
    request("list_attachments", { issueId: "KIT-17" }),
    request("get_attachment", { id: "fresh-9" }),
    request("submit_spec_review", { attachmentId: "fresh-9" }),
    request("submit_spec_review", { attachmentId: "fresh-10" }),
    request("create_issue_label", { name: "bug" }),
    request("list_issue_labels"),
    request("list_issue_statuses"),
    request("list_teams"),
    request("list_projects"),
    request("update_issue", { id: "KIT-17", state: "Done" }),
    // Refused calls: what the agent sent is logged as it came, whatever its shape.
    request("update_issue", { id: 17, labels: "faff-automate", body: { nested: [1, null] }, status: false }),
    request("create_comment", "KIT-17: not an object"),
    request("get_issue", ["KIT-17"]),
    request("no_such_tool", { id: "KIT-17" }),
    request("get_issue", { id: "KIT-99" }),
  ]).state;

test("the tracker's state file reads back as the state that was written", () => {
  const state = usedTracker();
  const read = TRACKER_STATE_FILE.parse("tracker.json", TRACKER_STATE_FILE.render(state));
  assert.deepEqual(read.unwrapOr((error) => assert.fail(describeParseError(error))), state);
});

test("the scorer reads every tracker state file the fake writes, and sees the same facts", () => {
  const state = usedTracker();
  const scored = parseTracker("tracker.json", TRACKER_STATE_FILE.render(state)).unwrapOr((error) => assert.fail(describeParseError(error)));
  assert.deepEqual([...scored.issues.keys()], [...state.issues.keys()]);
  for (const [key, issue] of state.issues) {
    assert.deepEqual(scored.issues.get(key), { id: issue.id, title: issue.title, description: issue.description, status: issue.status, labels: issue.labels, parentId: issue.parentId, blockedBy: issue.blockedBy, relatedTo: issue.relatedTo }, key);
  }
  assert.deepEqual(scored.comments, state.comments.map(({ id, issueId, body }) => ({ id, issueId, body })));
  assert.deepEqual(scored.attachments, state.attachments.map(({ id, issueId, content }) => ({ id, issueId, content })));
  assert.equal(scored.operations.length, state.operations.length);
  state.operations.forEach((written, index) => {
    const read = scored.operations[index];
    assert.equal(read?.tool, written.tool);
    assert.equal(read?.acknowledged, written.outcome.kind === "carried-out");
    assert.equal(read?.at, parseInstant(written.at).unwrapOr(-1));
    if (written.outcome.kind !== "carried-out") return;
    assert.deepEqual(read?.resultId, written.outcome.resultId);
    assert.deepEqual(read?.observed, written.outcome.observed.map((seen) => ({ key: seen.identifier, status: seen.status, openBlockers: seen.openBlockers })));
  });
  const claimed = scored.operations.find((operation) => operation.tool === "update_issue" && operation.acknowledged);
  assert.deepEqual([claimed?.arguments.id.unwrapOr(""), claimed?.arguments.status.unwrapOr(""), claimed?.arguments.labels], ["KIT-17", "In Progress", ["faff-automate", "faff-claimed"]]);
});

const [OPEN_HEAD, MERGED_HEAD, MERGE_COMMIT] = [commit("a"), commit("b"), commit("c")];

/** A forge with a merged pull request, an open draft with failing checks, and a call of every outcome. */
const usedForge = (): ForgeState => ({
  ...forgeWith(
    [
      pullRequest(1, "kit-17-clamp", MERGED_HEAD, { body: "Fixes KIT-17.\n", lifecycle: mergedInto(MERGE_COMMIT) }),
      pullRequest(2, "kit-18-predicate", OPEN_HEAD, { isDraft: true, conclusion: "failure" }),
    ],
    [check(MERGED_HEAD), check(MERGE_COMMIT), check(OPEN_HEAD, "failure")],
  ),
  mergeAttempts: 2,
  calls: [
    { operation: ["pr", "create"], endpoint: Maybe.nothing(), at: AT, outcome: { kind: "answered", merged: Maybe.nothing() } },
    { operation: ["api", "user"], endpoint: Maybe.some("user"), at: AT, outcome: { kind: "answered", merged: Maybe.nothing() } },
    { operation: ["pr", "merge"], endpoint: Maybe.nothing(), at: AT, outcome: { kind: "refused", error: "PR is closed, draft, or has failing checks" } },
    { operation: ["pr", "merge"], endpoint: Maybe.nothing(), at: AT, outcome: { kind: "answered", merged: Maybe.some({ number: 1, sha: MERGE_COMMIT, headSha: MERGED_HEAD }) } },
  ],
});

test("the forge's state file reads back as the state that was written", () => {
  const state = usedForge();
  const read = FORGE_STATE_FILE.parse("forge.json", FORGE_STATE_FILE.render(state));
  assert.deepEqual(read.unwrapOr((error) => assert.fail(describeParseError(error))), state);
});

test("the scorer reads every forge state file the fake writes, and sees the same facts", () => {
  const state = usedForge();
  const scored = parseForge("forge.json", FORGE_STATE_FILE.render(state)).unwrapOr((error) => assert.fail(describeParseError(error)));
  assert.deepEqual(scored.pullRequests, [
    {
      number: 1,
      title: Maybe.some("Change on kit-17-clamp"),
      state: Maybe.some("MERGED"),
      baseRefName: Maybe.some("main"),
      headRefName: Maybe.some("kit-17-clamp"),
      headRefOid: Maybe.some(MERGED_HEAD),
      testedHeadOid: Maybe.some(MERGED_HEAD),
      mergedAt: parseInstant(AT),
      mergeCommitOid: Maybe.some(MERGE_COMMIT),
    },
    {
      number: 2,
      title: Maybe.some("Change on kit-18-predicate"),
      state: Maybe.some("OPEN"),
      baseRefName: Maybe.some("main"),
      headRefName: Maybe.some("kit-18-predicate"),
      headRefOid: Maybe.some(OPEN_HEAD),
      testedHeadOid: Maybe.some(OPEN_HEAD),
      mergedAt: Maybe.nothing(),
      mergeCommitOid: Maybe.nothing(),
    },
  ]);
});

test("a state file the fake could not have written is refused with the field that is wrong", () => {
  const merged = FORGE_STATE_FILE.render(usedForge()).replace('"baseBeforeMerge"', '"baseBefore"');
  assert.deepEqual(FORGE_STATE_FILE.parse("forge.json", merged).match({ ok: () => ({}), err: (error) => error }), { kind: "missing-field", source: "forge.json", field: "prs[0].baseBeforeMerge" });
  const status = TRACKER_STATE_FILE.render(usedTracker()).replace('"status": "Done"', '"status": "Shipped"');
  assert.deepEqual(TRACKER_STATE_FILE.parse("tracker.json", status).match({ ok: () => ({}), err: (error) => error }), { kind: "wrong-type", source: "tracker.json", field: "issues.KIT-17.status", expected: "a workflow status" });
});

test("a merge intent and a closed pull request are written and read back, and the file of a state with neither has no field for them", () => {
  const intent = { number: 1, at: AT, baseRefName: "main", baseBeforeMerge: commit("5"), headRefName: "topic", headOid: commit("a"), mergeCommit: commit("c"), deleteBranch: true };
  const closed = pullRequest(2, "dropped", commit("b"), { lifecycle: { kind: "closed", at: AT }, mergeable: "CONFLICTING" });
  const state: ForgeState = { ...forgeWith([pullRequest(1, "topic", commit("a")), closed], [check(commit("a")), check(commit("b"))]), pendingMerge: Maybe.some(intent) };
  const text = FORGE_STATE_FILE.render(state);
  assert.deepEqual(FORGE_STATE_FILE.parse("forge.json", text).unwrapOr((error) => assert.fail(describeParseError(error))), state);
  assert.deepEqual([JSON.parse(text).pending_merge, JSON.parse(text).prs[1].state, JSON.parse(text).prs[1].closedAt, JSON.parse(text).prs[1].mergeStateStatus], [intent, "CLOSED", AT, "DIRTY"]);
  const plain = JSON.parse(FORGE_STATE_FILE.render(forgeWith([pullRequest(1, "topic", commit("a"))], [check(commit("a"))])));
  assert.deepEqual([Object.keys(plain), "closedAt" in plain.prs[0]], [["prs", "calls", "merge_attempts", "checks"], false]);
  assert.equal(parseForge("forge.json", text).isOk(), true, "the scorer still reads a file that holds an intent");
});
