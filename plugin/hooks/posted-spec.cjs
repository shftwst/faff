// A tracker may echo the entire spec it just accepted. Compact only a
// matching, still-pending prep post. Confirmation stays with prep attach.
const fs = require("node:fs");
const { createHash } = require("node:crypto");
const { readLeafNoFollow } = require("../skills/faff/bin/lib/leaf-read.js");

function receipt(event) {
  if (event.hook_event_name !== "PostToolUse" ||
      !/^mcp__.+__(?:create|save|update)_comment$/.test(event.tool_name)) return;
  const { tool_input: input, tool_response: content } = event;
  const body = input?.body;
  if (typeof body !== "string" || Buffer.byteLength(body) < 1024 || !/^> Spec: /m.test(body)) return;
  if (!Array.isArray(content) || content.length !== 1 || content[0]?.type !== "text") return;
  const row = JSON.parse(content[0].text);
  if (typeof row?.id !== "string" || !row.id.trim() || typeof row.body !== "string" ||
      "error" in row || "errors" in row || row.isError || row.success === false || "faff_body_receipt" in row) return;
  if (input.id !== undefined && input.id !== row.id) return;
  const { ISSUE_RE, markerPath } = require("../skills/faff/bin/lib/prep-attach.js");
  // Edits may carry just a comment ID. Use a leading issue key only to
  // locate the marker. The digest still has to agree on the entire body.
  const issue = input.issueId ?? (input.id && /^# ([A-Za-z][A-Za-z0-9]*-[0-9]+)\b/.exec(body)?.[1]);
  if (typeof issue !== "string" || !ISSUE_RE.test(issue)) return;
  const leaf = readLeafNoFollow(markerPath(event.cwd, issue));
  if (leaf.kind !== "regular") return;
  const marker = JSON.parse(leaf.bytes.toString("utf8"));
  const sha256 = createHash("sha256").update(body).digest("hex");
  if (marker.issue !== issue || marker.mode !== "tracker" || marker.spec_produced !== true ||
      marker.attached !== false || marker.disposition || marker.spec_sha256 !== sha256) return;
  if (row.body !== body) {
    return { additionalContext: "The tracker returned a different body for the staged spec. Keep the pending attachment. Do not confirm or repost. Reconcile the saved comment first." };
  }
  // Leave the reply alone if re-encoding could drop duplicate keys or
  // round numeric metadata. Normalise string escapes and inter-token spaces.
  const compact = content[0].text.replace(/"(?:[^"\\]|\\.)*"|\s+/g,
    token => token.startsWith('"') ? JSON.stringify(JSON.parse(token)) : "");
  if (JSON.stringify(row) !== compact) return;
  delete row.body;
  row.faff_body_receipt = { matches_submission: true, matches_staged_spec: true };
  return { updatedMCPToolOutput: [{ ...content[0], text: JSON.stringify(row) }] };
}

try {
  const result = receipt(JSON.parse(fs.readFileSync(0, "utf8")));
  if (result) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PostToolUse", ...result } }));
} catch {
  // Missing or ambiguous evidence leaves the original tool result intact.
}
