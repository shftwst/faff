// Replace an exact confirmed copy only in the delegated correction scan.
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");

function replacement(event) {
  const issue = event.tool_input?.issueId;
  if (event.agent_type !== "faff:check-corrections" || event.hook_event_name !== "PostToolUse" || !/^mcp__.+__list_comments$/.test(event.tool_name) ||
      typeof issue !== "string" || !/^[A-Za-z][A-Za-z0-9_]*-[0-9]+$/.test(issue)) return;
  const content = event.tool_response;
  if (!Array.isArray(content) || content.length !== 1 || content[0]?.type !== "text") return;
  const page = JSON.parse(content[0].text);
  if (!Array.isArray(page?.comments) || typeof page.hasNextPage !== "boolean") return;
  const { markerPath, confirmedSourcePath } = require("../skills/faff/bin/lib/prep-attach.js");
  const marker = JSON.parse(fs.readFileSync(markerPath(event.cwd, issue), "utf8"));
  if (marker.issue !== issue || marker.mode !== "tracker" || marker.attached !== true || marker.confirmed_source !== true ||
      typeof marker.comment_id !== "string" || !marker.comment_id) return;
  const matches = page.comments.filter(row => row?.id === marker.comment_id);
  if (matches.length !== 1 || typeof matches[0].body !== "string") return;
  const file = confirmedSourcePath(event.cwd, issue);
  const body = fs.readFileSync(file);
  if (createHash("sha256").update(body).digest("hex") !== marker.spec_sha256 ||
      !body.equals(Buffer.from(matches[0].body, "utf8"))) return;
  const receipt = `[Unchanged confirmed spec: ${path.relative(event.cwd, file)}]`;
  if (Buffer.byteLength(receipt) >= body.length) return;
  matches[0].body = receipt;
  return [{ ...content[0], text: JSON.stringify(page) }];
}

try {
  const result = replacement(JSON.parse(fs.readFileSync(0, "utf8")));
  if (result) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PostToolUse", updatedMCPToolOutput: result } }));
} catch {
  // Unavailable proof or unrecognized data leaves the original MCP result intact.
}
