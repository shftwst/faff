import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { runCli } from "./helpers/run-cli.mjs";

const hook = fileURLToPath(new URL("../plugin/hooks/posted-spec.cjs", import.meta.url));
const config = JSON.parse(readFileSync(new URL("../plugin/hooks/hooks.json", import.meta.url)));
const sha = body => createHash("sha256").update(body).digest("hex");
const blocks = row => [{ type: "text", text: JSON.stringify(row), annotations: { priority: 0.75 } }];
const call = event => {
  const run = spawnSync(process.execPath, [hook], { input: JSON.stringify(event), encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stderr, "");
  return run.stdout;
};

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), "faff-posted-spec-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  mkdirSync(join(cwd, ".faff"));
  writeFileSync(join(cwd, ".faff/config.yaml"), "tracking:\n  tracker: linear\nslots:\n  spec: faffter-noon-spec\n");
  const spec = [
    "# QA-12: Calculate elapsed time", "", "**Chosen:** work in UTC.", "",
    "Retain the original zone, accents (é), quotes and trailing newline.\n".repeat(24),
    "## DONE", "- [ ] Returns 60 seconds for one minute", "", "confidence: high",
    "```faff-contract:spec-readiness", '{"confidence":"high","decisions":[{"marker":"chosen"}],"self_review":[]}', "```", "",
  ].join("\n");
  writeFileSync(join(cwd, "draft.md"), spec);
  const stage = runCli(["prep", "attach", "--issue", "QA-12", "--spec", "draft.md",
    "--mode", "autonomous", "--fresh", "--include-body", "--json"], { cwd });
  assert.equal(stage.code, 0, stage.stderr);
  const staged = JSON.parse(stage.stdout);
  assert.equal(staged.token, "ready-to-post");
  const body = staged.post_body;
  const row = { id: "comment-17", issueId: "opaque-id", body, author: { name: "Reviewer" }, updatedAt: "now" };
  const event = { hook_event_name: "PostToolUse", cwd, tool_name: "mcp__tracker__save_comment",
    tool_input: { issueId: "QA-12", body }, tool_response: blocks(row) };
  const file = join(cwd, ".faff/prep/QA-12.json");
  return { event, staged, row, file, marker: JSON.parse(readFileSync(file)) };
}

test("only exact staged echoes become receipts, with IDs and metadata intact through confirmation", t => {
  const { event, staged, row, file } = fixture(t);
  const before = readFileSync(file);
  const match = config.hooks.PostToolUse.find(entry => entry.hooks.some(h => h.command.endsWith('/posted-spec.cjs"')));
  for (const verb of ["create_comment", "save_comment", "update_comment"]) {
    const tool_name = "mcp__work_tracker__" + verb;
    assert.match(tool_name, new RegExp(match.matcher));
    const tool_input = verb === "update_comment" ? { id: row.id, body: row.body } : event.tool_input;
    const output = JSON.parse(call({ ...event, tool_name, tool_input })).hookSpecificOutput;
    assert.equal(output.hookEventName, "PostToolUse");
    const [block] = output.updatedMCPToolOutput;
    assert.deepEqual(block.annotations, event.tool_response[0].annotations);
    const { faff_body_receipt, ...metadata } = JSON.parse(block.text);
    assert.deepEqual({ ...metadata, body: row.body }, row);
    assert.deepEqual(faff_body_receipt, { matches_submission: true, matches_staged_spec: true });
    assert.ok(block.text.length < row.body.length);
  }
  const text = JSON.stringify(row, null, 2).replaceAll("é", "\\u00e9");
  const escaped = JSON.parse(call({ ...event, tool_response: [{ type: "text", text }] })).hookSpecificOutput;
  assert.ok(JSON.parse(escaped.updatedMCPToolOutput[0].text).faff_body_receipt.matches_submission);
  assert.deepEqual(readFileSync(file), before);
  const confirm = runCli(["prep", "attach", "--issue", "QA-12", "--confirm", "--comment-id", row.id, "--json"], { cwd: event.cwd });
  assert.equal(JSON.parse(confirm.stdout).token, "attached", confirm.stderr);
  assert.equal(sha(readFileSync(join(event.cwd, ".faff/prep/QA-12.confirmed.md"))), staged.spec_sha256);
  assert.equal(call(event), "", "completed attachments pass through");
});

test("edited, ambiguous or unrelated connector responses remain visible", t => {
  const { event, row } = fixture(t);
  const changed = row.body.trimEnd();
  assert.notEqual(changed, row.body);
  const warning = JSON.parse(call({ ...event, tool_response: blocks({ ...row, body: changed }) })).hookSpecificOutput;
  assert.match(warning.additionalContext, /different body.*Do not confirm or repost/);
  assert.equal(warning.updatedMCPToolOutput, undefined);
  for (const override of [
    { hook_event_name: "PreToolUse" }, { tool_name: "mcp__tracker__list_comments" },
    { tool_name: "mcp__tracker__create_issue" }, { tool_input: { issueId: "QA-13", body: row.body } },
    { tool_input: { id: "wrong", body: row.body } }, { tool_input: { issueId: "../QA-12", body: row.body } },
    { tool_input: { issueId: "QA-12", body: changed } }, { tool_response: blocks({ ...row, body: null }) },
    { tool_response: blocks({ ...row, id: "" }) }, { tool_response: blocks({ ...row, error: "post rejected" }) },
    { tool_response: blocks({ ...row, faff_body_receipt: {} }) }, { tool_response: blocks([row]) },
    { tool_response: [...blocks(row), ...blocks(row)] }, { tool_response: [{ type: "text", text: "truncated" }] },
    { tool_response: { isError: true, content: blocks(row) } },
    { tool_response: [{ type: "text", text: JSON.stringify(row).replace("{", '{"revision":9007199254740993,') }] },
    { tool_response: [{ type: "text", text: JSON.stringify(row).replace("{", '{"id":"conflicting",') }] },
  ]) assert.equal(call({ ...event, ...override }), "", JSON.stringify(Object.keys(override)));
});

test("a pending tracker stage must independently bind the exact submitted bytes", t => {
  const { event, marker, file } = fixture(t);
  for (const override of [
    { mode: "git-only" }, { issue: "QA-13" }, { spec_produced: false }, { attached: true },
    { disposition: "parked" }, { spec_sha256: sha("different") }, { spec_sha256: undefined },
  ]) {
    writeFileSync(file, JSON.stringify({ ...marker, ...override }));
    assert.equal(call(event), "", JSON.stringify(override));
  }
  writeFileSync(file, "invalid");
  assert.equal(call(event), "");
  rmSync(file);
  assert.equal(call(event), "");
  writeFileSync(file + ".old", JSON.stringify(marker));
  symlinkSync(file + ".old", file);
  assert.equal(call(event), "");
});
