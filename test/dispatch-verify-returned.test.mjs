// FAFF-1556; `faff dispatch verify-member --record` writes `returned.<issue>` on verdict agree:
// one ISO timestamp the Sentry stall check reads with the ledger's evidence_persisted entry.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCli } from "./helpers/run-cli.mjs";

const require = createRequire(import.meta.url);
const ISSUE = "ISSUE-1";
const sha = (text) => createHash("sha256").update(text).digest("hex");
const BODIES = { "ac-checklist.json": '{"all_verified":true}\n', "review-verdict.json": '{"signal":"pass"}\n', "human-only-acs.json": '{"schema_version":1,"issue":"ISSUE-1","level":"L3","unattended":true,"human_only":[]}\n' };
const NONE = { present: false, sha256: null };
const digest = (body) => ({ present: true, sha256: sha(body) });
const goodClaim = () => JSON.stringify({ issue: ISSUE, ac_checklist: digest(BODIES["ac-checklist.json"]), review_verdict: digest(BODIES["review-verdict.json"]), human_only_acs: digest(BODIES["human-only-acs.json"]), ac_tool_evidence: NONE });

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "faff-verify-returned-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const runDir = join(root, ".faff", "runs", "run-20991231-000000-graft-ISSUE-1");
  const issueDir = join(runDir, ISSUE);
  mkdirSync(issueDir, { recursive: true });
  for (const [name, body] of Object.entries(BODIES)) writeFileSync(join(issueDir, name), body);
  writeFileSync(join(runDir, "run-ledger.json"), JSON.stringify({ run_id: "run-20991231-000000-graft-ISSUE-1", admitted: [ISSUE], outcomes: {}, owner: { status: "running" } }));
  require("../plugin/skills/faff/bin/lib/events").emitGenesisRunStart(runDir, { level: "L3" });
  const held = JSON.parse(runCli(["integrity-digest", "snapshot", "--run-dir", runDir, "--events"], { cwd: root }).stdout);
  const record = (input = goodClaim(), manifest = held) => runCli(["dispatch", "verify-member", "--record", "--run-dir", runDir, "--issue", ISSUE, "--return", input], { cwd: root, input: JSON.stringify(manifest) });
  return { root, runDir, issueDir, held, record, file: join(runDir, `returned.${ISSUE}`) };
}

test("agree with --record writes returned.<issue> holding one ISO timestamp and a newline", (t) => {
  const f = fixture(t);
  const before = Date.now();
  const r = f.record();
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(Object.keys(JSON.parse(r.stdout)), ["scope", "issue", "verdict", "park_cause", "tampered_paths", "evidence_persisted", "baseline"]);
  const text = readFileSync(f.file, "utf8");
  assert.match(text, /^\d{4}-\d{2}-\d{2}T[\d:.]+Z\n$/);
  assert.ok(Date.parse(text.trim()) >= before - 1000);
});

test("a mismatch exits 1 and writes no return file", (t) => {
  const f = fixture(t);
  writeFileSync(join(f.issueDir, "ac-checklist.json"), "{}");
  const r = f.record();
  assert.equal(r.code, 1);
  assert.equal(existsSync(f.file), false);
});

test("a call without --record writes no return file", (t) => {
  const f = fixture(t);
  const r = runCli(["dispatch", "verify-member", "--run-dir", f.runDir, "--issue", ISSUE, "--return", goodClaim()], { cwd: f.root, input: JSON.stringify(f.held) });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(existsSync(f.file), false);
});

test("a failed return-file write leaves stdout and the exit code unchanged and prints one stderr line", (t) => {
  const ok = fixture(t);
  const good = ok.record();
  const f = fixture(t);
  mkdirSync(f.file); // a directory in the way makes the rename fail
  const r = f.record();
  assert.equal(r.code, good.code);
  assert.deepEqual(Object.keys(JSON.parse(r.stdout)), Object.keys(JSON.parse(good.stdout)));
  assert.equal(JSON.parse(r.stdout).verdict, "agree");
  const lines = r.stderr.trim().split("\n");
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^faff dispatch verify-member:/);
});

test("an identical replay keeps an existing return file byte for byte", (t) => {
  const f = fixture(t);
  assert.equal(f.record().code, 0);
  const first = readFileSync(f.file, "utf8");
  const until = Date.now() + 1100;
  while (Date.now() < until) { /* let the clock move on a whole second */ }
  const replay = f.record();
  assert.equal(replay.code, 0, replay.stderr);
  assert.equal(readFileSync(f.file, "utf8"), first);
});

test("a replay that appends nothing still writes the file when none exists", (t) => {
  const f = fixture(t);
  assert.equal(f.record().code, 0);
  rmSync(f.file);
  assert.equal(f.record().code, 0);
  assert.equal(existsSync(f.file), true);
});

test("after a second dispatch, an identical replay leaves Sentry reading the member as running", (t) => {
  const f = fixture(t);
  assert.equal(f.record().code, 0);
  const returnedAt = Date.parse(readFileSync(f.file, "utf8").trim());
  const secondRow = new Date(returnedAt + 5000).toISOString();
  const until = Date.now() + 1100;
  while (Date.now() < until) { /* move the clock */ }
  assert.equal(f.record().code, 0);
  const { sentryMemberStates } = require("../plugin/skills/faff/bin/lib/sentry.js");
  const ledger = JSON.parse(readFileSync(join(f.runDir, "run-ledger.json"), "utf8"));
  const returnIso = readFileSync(f.file, "utf8").trim();
  const states = sentryMemberStates([{ issue: ISSUE, last_build_start_ts: secondRow, chain: null }], ledger, {}, { [ISSUE]: returnIso }, Date.parse(secondRow) + 1_000_000);
  assert.equal(states[0].state, "running");
});
