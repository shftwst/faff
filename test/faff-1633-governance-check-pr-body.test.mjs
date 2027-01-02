// FAFF-1633: governance-check reads the published pull request body for criteria about the
// description. The fixture grades a narrative-bound criterion with `graft record-criteria --pr-body`,
// copies the issue files into an anchor and a run dir, and drives the real CLI.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync, execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, cpSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { repoRoot } from "./helpers/evidence-anchor-fixtures.mjs";
import { runCli } from "./helpers/run-cli.mjs";
import { createRequire } from "node:module";

const { renderGovernanceCheckSummaryMd } = createRequire(import.meta.url)("../plugin/skills/faff/bin/lib/governance-check.js");

const CLI = path.join(repoRoot, "plugin", "skills", "faff", "bin", "faff");
const ISSUE = "EX-3";
const NARRATIVE = "Dump version: pg_dump 17\nSource SHA: " + "a".repeat(40) + "\n";
const SPEC = [
  "# EX: a fixture spec", "", "## Scenarios", "",
  "```", "Given a visible scenario", "When it runs", "Then it passes", "```", "",
  "## 7. DONE", "", "- [ ] The PR description records the dump version and source commit SHA.", "",
].join("\n");

const git = (cwd, ...args) => execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8" });
const published = (body) => body.trimEnd() + "\n\n## Acceptance Criteria\n\nGenerated checklist\n\nCloses " + ISSUE + "\n";

const TOOL_SPEC = SPEC.replace("The PR description records the dump version and source commit SHA.", "needs-human: Checkout controls are usable on a mobile viewport");

function buildFixture({ toolEvidence = false } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), "faff-1633-"));
  const main = path.join(root, "main");
  mkdirSync(main);
  git(main, "init", "-q", "-b", "main");
  git(main, "config", "user.email", "t@example.com");
  git(main, "config", "user.name", "T");
  mkdirSync(path.join(main, ".faff"));
  writeFileSync(path.join(main, ".faff", "config.yaml"), "tracking:\n  tracker: none\n");
  writeFileSync(path.join(main, ".faff", ".gitignore"), "*\n!.gitignore\n");
  writeFileSync(path.join(main, "a.txt"), "hi\n");
  git(main, "add", "-A");
  git(main, "commit", "-qm", "init");
  const wt = path.join(root, "wt");
  git(main, "worktree", "add", "-q", wt, "-b", "feat");
  mkdirSync(path.join(wt, ".faff"), { recursive: true });
  writeFileSync(path.join(wt, ".faff", "config.yaml"), "tracking:\n  tracker: none\n");
  const specFile = path.join(root, "s.md");
  writeFileSync(specFile, toolEvidence ? TOOL_SPEC : SPEC);
  const runDir = path.join(main, ".faff", "runs", "example");
  const run = (args) => spawnSync("node", [CLI, ...args], { cwd: main, encoding: "utf8" });
  const committed = run(["spec", "commit", "--issue", ISSUE, "--title", "Add a thing", "--spec", specFile, "--worktree", wt, "--run-dir", runDir, "--json"]);
  assert.equal(committed.status, 0, committed.stderr);
  git(main, "merge", "-q", "--ff-only", "feat");
  const checked = JSON.parse(run(["spec", "verify", "--issue", ISSUE, "--spec", specFile, "--worktree", wt, "--run-dir", runDir, "--criteria", "--json"]).stdout);
  const proof = toolEvidence
    ? { verified: "Browser observed the submit button visible and clickable on mobile", verifications: [{ kind: "tool", tool: "browser", artifact: "browser-check.json", media_type: "application/json" }] }
    : { verified: "Dump version and SHA were checked", verifications: [{ kind: "command", locator: "git show HEAD" }] };
  const rows = checked.criteria.map((row) => ({ ac_id: row.ac_id, passed: true, ...proof }));
  const bodyFile = path.join(root, "pr-body.md");
  writeFileSync(bodyFile, NARRATIVE);
  if (toolEvidence) {
    mkdirSync(path.join(runDir, ISSUE), { recursive: true });
    writeFileSync(path.join(runDir, ISSUE, "browser-check.json"), JSON.stringify({ page: "/checkout", viewport: "mobile", result: "pass" }));
  }
  const recorded = spawnSync("node", [CLI, "graft", "record-criteria", "--worktree", wt, "--spec", specFile, "--issue", ISSUE, "--run-dir", runDir, "--builder-sha", checked.builder_sha256, ...(toolEvidence ? [] : ["--pr-body", bodyFile])],
    { cwd: main, encoding: "utf8", input: JSON.stringify(rows) });
  assert.equal(recorded.status, 0, recorded.stderr);
  writeFileSync(path.join(runDir, ISSUE, "review-verdict.json"), JSON.stringify({ signal: "pass", findings: [] }));
  const anchor = path.join(main, ".faff", "anchors", "example", ISSUE);
  mkdirSync(path.dirname(anchor), { recursive: true });
  cpSync(path.join(runDir, ISSUE), anchor, { recursive: true });
  writeFileSync(path.join(runDir, "run-ledger.json"), JSON.stringify({
    run_id: "example", admitted: [ISSUE], outcomes: { [ISSUE]: "shipped" },
    owner: { status: "done", last_heartbeat: new Date().toISOString() },
  }));
  writeFileSync(path.join(runDir, "events.jsonl"), JSON.stringify({
    schema: 1, run_id: "example", seq: 0, ts: new Date().toISOString(), phase: "run", type: "budget-checkpoint",
    data: { spent: { attempts: 1, tokens: 1000 }, tokens_source: "transcript", breached: [], outcome: "none" },
  }) + "\n");
  const file = (name, text) => { const p = path.join(root, name); writeFileSync(p, text); return p; };
  return { root, main, anchor, runDir, file };
}

const govern = (f, args) => runCli(["governance-check", "--json", ...args], { cwd: f.main });
const floor = (r) => JSON.parse(r.stdout).runs[0].legs.merge_floor;

test("a matching body file passes the merge floor for an anchor", () => {
  const f = buildFixture();
  const body = f.file("published.md", published(NARRATIVE));
  const r = govern(f, ["--anchor-dir", f.anchor, "--pr-body-file", body]);
  assert.equal(floor(r).pass, true, r.stdout + r.stderr);
  assert.equal(r.code, 0, r.stdout + r.stderr);
});

test("without a body file the merge floor names the missing narrative", () => {
  const f = buildFixture();
  const r = govern(f, ["--anchor-dir", f.anchor]);
  assert.equal(r.code, 1);
  assert.deepEqual(floor(r).issues[0].reasons, ["ac-checklist.json incomplete: PR narrative is unavailable for its passing content criteria"]);
});

test("a body that differs by one word names the criterion", () => {
  const f = buildFixture();
  const body = f.file("published.md", published(NARRATIVE.replace("pg_dump 17", "pg_dump 18")));
  const r = govern(f, ["--anchor-dir", f.anchor, "--pr-body-file", body]);
  assert.equal(r.code, 1);
  const [reason] = floor(r).issues[0].reasons;
  assert.match(reason, /^ac-checklist\.json incomplete: PR narrative differs from the evidence for \S+; reverify its content$/);
});

test("a run dir passes the merge floor with the matching body file", () => {
  const f = buildFixture();
  const body = f.file("published.md", published(NARRATIVE));
  const r = govern(f, ["--run-dir", f.runDir, "--issue", ISSUE, "--pr-body-file", body]);
  assert.equal(floor(r).pass, true, r.stdout + r.stderr);
  const without = govern(f, ["--run-dir", f.runDir, "--issue", ISSUE]);
  assert.equal(floor(without).pass, false);
});

test("an unreadable body file exits 2 before any leg result is printed", () => {
  const f = buildFixture();
  const r = govern(f, ["--anchor-dir", f.anchor, "--pr-body-file", path.join(f.root, "missing.md")]);
  assert.equal(r.code, 2);
  assert.match(r.stderr, /--pr-body-file unreadable/);
  assert.equal(r.stdout, "");
});

test("a checklist with tool evidence and no narrative-bound criterion gets the same verdict with and without a body file", () => {
  const f = buildFixture({ toolEvidence: true });
  const doc = JSON.parse(readFileSync(path.join(f.anchor, "ac-checklist.json"), "utf8"));
  assert.equal(doc.criteria[0].verifications[0].kind, "tool");
  assert.ok(existsSync(path.join(f.anchor, "ac-tool-evidence.json")));
  const bare = govern(f, ["--anchor-dir", f.anchor]);
  const body = f.file("published.md", published("Unrelated text\n"));
  const withBody = govern(f, ["--anchor-dir", f.anchor, "--pr-body-file", body]);
  assert.equal(bare.code, 0, bare.stdout + bare.stderr);
  assert.equal(withBody.code, bare.code);
  assert.deepEqual(floor(withBody), floor(bare));
});

test("no run block in the governance-check action pastes the pull request body", () => {
  const text = readFileSync(path.join(repoRoot, ".github/actions/governance-check/action.yml"), "utf8");
  const lines = text.split("\n");
  const runBodies = [];
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^(\s*)run:\s*(.*)$/);
    if (!m) continue;
    const body = [m[2]];
    for (let j = i + 1; j < lines.length && (lines[j].trim() === "" || lines[j].search(/\S/) > m[1].length); j++) body.push(lines[j]);
    runBodies.push(body.join("\n"));
  }
  assert.ok(runBodies.length > 3);
  for (const body of runBodies) assert.ok(!body.includes("github.event.pull_request.body"));
  assert.match(text, /PR_BODY: \$\{\{ github\.event\.pull_request\.body \}\}/);
  const step = runBodies.find((body) => body.includes("governance-check \"${ARGS[@]}\""));
  assert.match(step, /if \[ -n "\$HEAD_SHA" \]; then\n\s+printf '%s' "\$PR_BODY" > "\$RUNNER_TEMP\/faff-pr-body"\n\s+ARGS\+=\(--pr-body-file "\$RUNNER_TEMP\/faff-pr-body"\)\n\s+fi/);
  assert.equal(step.match(/--pr-body-file/g).length, 1);
});

test("an empty body file reads as an unavailable narrative", () => {
  const f = buildFixture();
  const r = govern(f, ["--anchor-dir", f.anchor, "--pr-body-file", f.file("empty.md", "")]);
  assert.equal(r.code, 1);
  assert.deepEqual(floor(r).issues[0].reasons, ["ac-checklist.json incomplete: PR narrative is unavailable for its passing content criteria"]);
});

test("the summary table escapes a pipe in a merge floor reason", () => {
  const leg = (detail) => ({ pass: true, detail });
  const md = renderGovernanceCheckSummaryMd({ pass: false, reasons: [], runs: [{
    run_id: "example", run_dir: "example", pass: false, kind: "run",
    legs: {
      completeness: leg("ok"), budget: leg("ok"), liveness: leg("ok"), integrity: leg("ok"),
      merge_floor: { pass: false, issues: [{ issue: "EX-3", pass: false, reasons: ["ac-checklist.json incomplete: PR narrative differs from the evidence for a|b; reverify its content"] }] },
      coherence: { clean: true },
    },
  }] });
  assert.ok(md.includes("evidence for a\\|b;"), md);
});

test("the governance workflow and the guide snippet rerun the check when the description is edited", () => {
  const types = "  pull_request:\n    types: [opened, synchronize, reopened, edited]\n";
  for (const file of [".github/workflows/governance.yml", "docs/guide/governance-check.md"]) {
    assert.ok(readFileSync(path.join(repoRoot, file), "utf8").includes(types), file);
  }
});
