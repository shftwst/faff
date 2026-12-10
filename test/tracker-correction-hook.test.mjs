import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const hook = fileURLToPath(new URL("../plugin/hooks/reconcile-comments.cjs", import.meta.url));
test("only a correction worker can elide the exact confirmed body", t => {
  const cwd = mkdtempSync(join(tmpdir(), "faff-comments-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const dir = join(cwd, ".faff", "prep");
  mkdirSync(dir, { recursive: true });
  const body = "Invoice settlement date.\n".repeat(40);
  const file = join(dir, "QA-12.confirmed.md");
  writeFileSync(file, body);
  const marker = { issue: "QA-12", attached: true, mode: "tracker", confirmed_source: true,
    spec_sha256: createHash("sha256").update(body).digest("hex"), comment_id: "spec" };
  writeFileSync(join(dir, "QA-12.json"), JSON.stringify(marker));
  const correction = { id: "human", body: "Hold this.", onBehalfOf: "owner", quotedText: "net" };
  const original = { id: "spec", body, updatedAt: "today" };
  const page = { comments: [original, correction], cursor: "page-two", hasNextPage: true };
  const blocks = page => [{ type: "text", text: JSON.stringify(page) }];
  const event = { cwd, agent_type: "faff:check-corrections", hook_event_name: "PostToolUse",
    tool_name: "mcp__fixture__list_comments", tool_input: { issueId: "QA-12" }, tool_response: blocks(page) };
  function run(overrides = {}) {
    const r = spawnSync(process.execPath, [hook], { input: JSON.stringify({ ...event, ...overrides }), encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  }
  const output = JSON.parse(run()).hookSpecificOutput.updatedMCPToolOutput;
  const compact = JSON.parse(output[0].text);
  assert.match(compact.comments[0].body, /QA-12\.confirmed\.md/);
  compact.comments[0].body = body;
  assert.deepEqual(compact, page);
  for (const override of [
    { agent_type: undefined }, { agent_type: "other:check-corrections" },
    { tool_input: { issueId: "../QA-12" } }, { tool_response: [...blocks(page), ...blocks(page)] },
    { tool_response: blocks({ ...page, comments: [{ ...original, body: body.trimEnd() }] }) },
    { tool_response: blocks({ ...page, comments: [correction] }) },
    { tool_response: blocks({ ...page, comments: [original, original] }) },
    { tool_response: [{ type: "text", text: "Result saved to file" }] },
  ]) assert.equal(run(override), "");
  writeFileSync(file, body + "edit");
  assert.equal(run(), "");
  rmSync(file);
  assert.equal(run(), "");
});
