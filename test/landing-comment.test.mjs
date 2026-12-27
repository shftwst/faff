// FAFF-860: the ready-to-land PR comment (bin/lib/landing-comment.js). The cases moved here from the
// module's in-file self-test (FAFF-1419) call resolveAnchor and renderBody directly, with no
// filesystem, git or network. The last test runs the command through the CLI.

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { renderBody, resolveAnchor } from "../plugin/skills/faff/bin/lib/landing-comment.js";
import { runCli } from "./helpers/run-cli.mjs";

// The fixtures that several cases share. Each test calls its builder, so no state passes between tests.
function graftAnchor() {
  const files = [
    ".faff/anchors/run-abc/FAFF-42/ac-checklist.json",
    "src/foo.js",
    ".faff/anchors/run-abc/FAFF-42/review-verdict.json",
  ];
  return resolveAnchor(files, "feature/FAFF-42-thing");
}

const nonGraftAnchor = () => resolveAnchor(["src/foo.js", "docs/x.md"], "faff-99-spike");

const mergeOkBody = () => renderBody({ pr: 12, kind: "graft", issue: "FAFF-42", run: "run-abc", level: "L3", verdict: "merge-ok", blockers: [] });

function refuseBody() {
  const blockers = ["review verdict is fail", "ac-checklist.json missing/incomplete"];
  return renderBody({ pr: 12, kind: "graft", issue: "FAFF-42", run: "run-abc", level: "L3", verdict: "refuse", blockers });
}

const nonGraftBody = () => renderBody({ pr: 7, kind: "non-graft", issue: "FAFF-99" });

// resolveAnchor: graft
test("resolveAnchor graft → kind graft", () => {
  const m = graftAnchor();
  assert.equal(m.kind, "graft");
});

test("resolveAnchor graft → anchorRunDir .faff/anchors/run-abc", () => {
  const m = graftAnchor();
  assert.equal(m.anchorRunDir, ".faff/anchors/run-abc");
});

test("resolveAnchor graft → run run-abc", () => {
  const m = graftAnchor();
  assert.equal(m.run, "run-abc");
});

test("resolveAnchor graft → issue FAFF-42 (upcased from branch)", () => {
  const m = graftAnchor();
  assert.equal(m.issue, "FAFF-42");
});

// resolveAnchor: non-graft (no anchor leaf)
test("resolveAnchor non-graft → kind non-graft", () => {
  const m = nonGraftAnchor();
  assert.equal(m.kind, "non-graft");
});

test("resolveAnchor non-graft → issue FAFF-99 from branch", () => {
  const m = nonGraftAnchor();
  assert.equal(m.issue, "FAFF-99");
});

// resolveAnchor: fails loud when only other-issue leaves are present
test("resolveAnchor throws when only other-issue leaves ride the diff", () => {
  assert.throws(() => resolveAnchor([".faff/anchors/run-x/FAFF-7/ac-checklist.json"], "feature/FAFF-42-thing"));
});

// resolveAnchor: fails loud when the matching leaves disagree on <run>
test("resolveAnchor throws when the branch issue's leaves disagree on run", () => {
  assert.throws(() => resolveAnchor([
    ".faff/anchors/run-a/FAFF-42/ac-checklist.json",
    ".faff/anchors/run-b/FAFF-42/review-verdict.json",
  ], "feature/FAFF-42-thing"));
});

// renderBody: graft merge-ok
test("renderBody merge-ok contains --execute", () => {
  const body = mergeOkBody();
  assert.ok(body.includes("--execute"));
});

test("renderBody merge-ok contains faff effects declare", () => {
  const body = mergeOkBody();
  assert.ok(body.includes("faff effects declare"));
});

test("renderBody merge-ok contains --run-dir .faff/anchors/run-abc", () => {
  const body = mergeOkBody();
  assert.ok(body.includes("--run-dir .faff/anchors/run-abc"));
});

// FAFF-864: the declare line must point at the anchor dir merge-gate reads (--run-dir),
// never `--run run-abc` (the live run dir), so declare + merge-gate share one ledger.
test("renderBody merge-ok declare uses --run-dir, not bare --run", () => {
  const body = mergeOkBody();
  assert.ok(!body.includes("--run run-abc"));
});

test("renderBody merge-ok wraps in the open+close markers", () => {
  const body = mergeOkBody();
  assert.ok(body.startsWith("<!-- faff-landing:12 -->"));
  assert.ok(body.trimEnd().endsWith("<!-- /faff-landing:12 -->"));
});

// renderBody: graft refuse
test("renderBody refuse contains blocker 1 verbatim", () => {
  const body = refuseBody();
  assert.ok(body.includes("review verdict is fail"));
});

test("renderBody refuse contains blocker 2 verbatim", () => {
  const body = refuseBody();
  assert.ok(body.includes("ac-checklist.json missing/incomplete"));
});

test("renderBody refuse has NO --execute", () => {
  const body = refuseBody();
  assert.ok(!body.includes("--execute"));
});

test("renderBody refuse wraps in markers", () => {
  const body = refuseBody();
  assert.ok(body.includes("<!-- faff-landing:12 -->"));
  assert.ok(body.includes("<!-- /faff-landing:12 -->"));
});

// renderBody: non-graft human-override
test("renderBody non-graft contains --human-override", () => {
  const body = nonGraftBody();
  assert.ok(body.includes("--human-override"));
});

test("renderBody non-graft contains the branch issue FAFF-99", () => {
  const body = nonGraftBody();
  assert.ok(body.includes("FAFF-99"));
});

test("renderBody non-graft has NO --run-dir", () => {
  const body = nonGraftBody();
  assert.ok(!body.includes("--run-dir"));
});

test("renderBody non-graft wraps in markers", () => {
  const body = nonGraftBody();
  assert.ok(body.includes("<!-- faff-landing:7 -->"));
  assert.ok(body.includes("<!-- /faff-landing:7 -->"));
});

// The CLI seam, in a temporary folder with its own .faff/config.yaml.
test("a single unknown flag → exit 2 with the unknown-flag message", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "faff-landing-comment-cli-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, ".faff"));
  fs.writeFileSync(path.join(root, ".faff", "config.yaml"), "");
  const r = runCli(["landing-comment", "--no-such-flag"], { cwd: root });
  assert.equal(r.code, 2);
  assert.match(r.stderr, /unknown flag --no-such-flag/);
});
