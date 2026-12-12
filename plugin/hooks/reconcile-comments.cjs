// Keep one complete approved spec in an active run's thread. Only a delegated
// correction scan can replace the confirmed body itself with its local path.
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");

function regular(file) {
  const leaf = require("../skills/faff/bin/lib/leaf-read.js").readLeafNoFollow(file);
  if (leaf.kind !== "regular") throw new Error("missing evidence");
  return leaf.bytes;
}

function compactEarlierDraft(event, rows, marker, approved) {
  const text = approved.body;
  if (marker.spec_produced !== true || marker.disposition ||
      marker.reviewed_attachment?.staged_sha256 !== marker.spec_sha256 ||
      !/^> Spec: /m.test(text) || (text.match(/^spec-review:/gm) || []).length !== 1 ||
      Buffer.byteLength(text) < 1024) return;
  const lines = text.split("\n");
  const index = lines.findIndex(line => /^spec-review: approve\r?$/.test(line));
  const { fenceMask } = require("../skills/faff/bin/lib/prep-attach.js");
  if (index <= 0 || index === lines.length - 1 || fenceMask(lines)[index]) return;
  // The producer may insert approval before the readiness block. Preserve every
  // other byte, including the preceding line ending and any terminal newline.
  const original = lines.filter((_, i) => i !== index).join("\n");
  const matches = rows.filter(r => r?.body === original);
  if (matches.length !== 1) return;
  const draft = matches[0];
  if (typeof draft.id !== "string" || !draft.id.trim() || rows.filter(r => r?.id === draft.id).length !== 1 ||
      typeof draft.issueId !== "string" || !draft.issueId.trim() || draft.issueId !== approved.issueId ||
      typeof draft.author?.id !== "string" || !draft.author.id.trim() || draft.author.id !== approved.author?.id ||
      typeof draft.createdAt !== "string" || typeof approved.createdAt !== "string" ||
      (draft.updatedAt != null && draft.updatedAt !== draft.createdAt) ||
      (approved.updatedAt != null && approved.updatedAt !== approved.createdAt) ||
      !(Date.parse(draft.createdAt) < Date.parse(approved.createdAt))) return;

  // A marker can outlive both its producing session and run.
  const run = marker.owner?.run_dir;
  if (typeof event.session_id !== "string" || !event.session_id.trim() || typeof run !== "string" ||
      run !== path.resolve(run) || path.dirname(run) !== path.resolve(event.cwd, ".faff/runs") ||
      fs.realpathSync(run) !== path.join(fs.realpathSync(event.cwd), ".faff/runs", path.basename(run))) return;
  const ledger = JSON.parse(regular(path.join(run, "run-ledger.json")));
  if (ledger.run_id !== path.basename(run) || ledger.owner?.status !== "running" ||
      ledger.budget?.measure_session_id !== event.session_id) return;

  const where = index === lines.length - 2 && !lines.at(-1) ? "final " : "";
  draft.body = `[Earlier draft. Exact text of comment ${rows.indexOf(approved) + 1} on this page without its ${where}spec-review line and that line's newline.]`;
  return true;
}

function replacement(event) {
  const issue = event.tool_input?.issueId;
  if (event.hook_event_name !== "PostToolUse" || !/^mcp__.+__list_comments$/.test(event.tool_name) ||
      typeof issue !== "string" || !/^[A-Za-z][A-Za-z0-9_]*-[0-9]+$/.test(issue)) return;
  const scan = event.agent_type === "faff:check-corrections";
  const content = event.tool_response;
  if (!Array.isArray(content) || content.length !== 1 || content[0]?.type !== "text") return;
  if (!scan && (!event.session_id || !content[0].text.includes("spec-review: approve"))) return;
  const page = JSON.parse(content[0].text);
  const rows = !scan && Array.isArray(page) ? page :
    typeof page?.hasNextPage === "boolean" && page.comments;
  if (!Array.isArray(rows) || "error" in page || "errors" in page || page.isError || page.success === false) return;
  // Preserve ambiguous JSON and numbers that would change on round trip.
  const compact = content[0].text.replace(/"(?:[^"\\]|\\.)*"|\s+/g,
    token => token.startsWith('"') ? JSON.stringify(JSON.parse(token)) : "");
  if (JSON.stringify(page) !== compact) return;
  const { markerPath, confirmedSourcePath } = require("../skills/faff/bin/lib/prep-attach.js");
  const marker = JSON.parse(regular(markerPath(event.cwd, issue)));
  if (marker.issue !== issue || marker.mode !== "tracker" || marker.attached !== true || marker.confirmed_source !== true ||
      typeof marker.comment_id !== "string" || !marker.comment_id.trim()) return;
  const matches = rows.filter(row => row?.id === marker.comment_id);
  if (matches.length !== 1 || typeof matches[0].body !== "string") return;
  const file = confirmedSourcePath(event.cwd, issue);
  const body = regular(file);
  if (createHash("sha256").update(body).digest("hex") !== marker.spec_sha256 ||
      matches[0].body !== body.toString("utf8") ||
      !body.equals(Buffer.from(matches[0].body, "utf8"))) return;
  if (scan) {
    const receipt = `[Unchanged confirmed spec: ${path.relative(event.cwd, file)}]`;
    if (Buffer.byteLength(receipt) >= body.length) return;
    matches[0].body = receipt;
  } else {
    const compacted = compactEarlierDraft(event, rows, marker, matches[0]);
    const command = require("../skills/faff/bin/lib/spec-capture.js").captureHint(
      event.cwd, issue, event.session_id, marker.comment_id, matches[0].body);
    if (!command && !compacted) return;
    return {
      ...(command ? { additionalContext: `Graft only. If comment ${rows.indexOf(matches[0]) + 1} on this page is the selected live spec after checking all pages and corrections, use \`${command}\` in the main checkout to write captured-spec.md byte for byte. Chain the usual graft admit with &&. No manual copy on success.` } : {}),
      ...(compacted ? { updatedMCPToolOutput: [{ ...content[0], text: JSON.stringify(page) }] } : {}),
    };
  }
  return { updatedMCPToolOutput: [{ ...content[0], text: JSON.stringify(page) }] };
}

try {
  const result = replacement(JSON.parse(fs.readFileSync(0, "utf8")));
  if (result) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PostToolUse", ...result } }));
} catch {
  // Unavailable proof or unrecognized data leaves the original MCP result intact.
}
