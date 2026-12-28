// FAFF-820 — `faff bundle-recover`: the read-only Phase-0 recovery verb for a fresh
// executor with no local `.faff/runs/<run-id>/`. Discovers the most recent CLEAN bundle
// for an issue across runs, verifies it through the unforked FAFF-819 ladder
// (`verifyBundleIdentity`/`classifyBundle`), reconstructs exactly three targets, and
// computes a read-only resume-or-park preview via the unforked resume cores. Exercised
// via the real CLI seam (mirrors bundle.test.mjs/reconcile-recover.test.mjs) plus direct
// require of the pure cores. Per ADR 0002 (assert at the CLI/module seam).

import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, chmodSync, existsSync, cpSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { runCli } from "./helpers/run-cli.mjs";

const require = createRequire(import.meta.url);
const {
  selectMostRecent, idempotencyDecision, foldEscapesIntoPlan, refusedDisposition,
  discoverLocalCandidates, bundleRecover, bundleRecoverExitCode, reconstructProjection,
} = require("../plugin/skills/faff/bin/lib/bundle-recover.js");
const { publishBundle, localBundleStore, gitRemoteBundleStore } = require("../plugin/skills/faff/bin/lib/bundle.js");
const { mintIssueAnchor } = require("../plugin/skills/faff/bin/lib/events.js");
const { resolveFaffVersion } = require("../plugin/skills/faff/bin/lib/faff-version.js");
const { computeRecoveryDispositionVerdict } = require("../plugin/skills/faff/bin/lib/contract-defs.js");

// --- CLI arg validation (fail-loud before any store call) ---
test("bundle-recover: missing --issue -> exit 2", () => {
  const { code, stderr } = runCli(["bundle-recover"]);
  assert.equal(code, 2);
  assert.match(stderr, /--issue is required/);
});

test("bundle-recover: an invalid --issue id -> exit 2", () => {
  const { code, stderr } = runCli(["bundle-recover", "--issue", "not an id!"]);
  assert.equal(code, 2);
  assert.match(stderr, /not a valid issue id/);
});

// --- pure cores, exercised directly ---
test("selectMostRecent: an empty candidate list is not ambiguous and chooses nothing", () => {
  const r = selectMostRecent([]);
  assert.equal(r.ambiguous, false);
  assert.equal(r.chosen, null);
});

test("selectMostRecent: two distinct CLEAN candidates with identical ts and identical run_id sort-prefix refuse ambiguous", () => {
  const a = { run_id: "run-20260101-000000-aaa", run_segment_id: 0, boundary_kind: "issue-merge-floor", boundary_key: "FAFF-1", boundary_seq: 0 };
  const b = { run_id: "run-20260101-000000-bbb", run_segment_id: 0, boundary_kind: "issue-merge-floor", boundary_key: "FAFF-1", boundary_seq: 0 };
  const r = selectMostRecent([{ identity: a, ts: "2026-01-01T00:00:00.000Z" }, { identity: b, ts: "2026-01-01T00:00:00.000Z" }]);
  assert.equal(r.ambiguous, true);
  assert.equal(r.chosen, null);
});

test("selectMostRecent: a later last_safe_boundary.ts always wins regardless of run_id ordering", () => {
  const older = { run_id: "run-20260105-000000-z", run_segment_id: 0, boundary_kind: "issue-merge-floor", boundary_key: "FAFF-1", boundary_seq: 0 };
  const newer = { run_id: "run-20260101-000000-a", run_segment_id: 0, boundary_kind: "issue-merge-floor", boundary_key: "FAFF-1", boundary_seq: 0 };
  const r = selectMostRecent([{ identity: older, ts: "2026-01-05T00:00:00.000Z" }, { identity: newer, ts: "2026-01-09T00:00:00.000Z" }]);
  assert.equal(r.ambiguous, false);
  assert.equal(r.chosen.identity.run_id, newer.run_id);
});

test("idempotencyDecision: absent/match/conflict", () => {
  assert.equal(idempotencyDecision(null, Buffer.from("a")), "absent");
  assert.equal(idempotencyDecision(Buffer.from("a"), Buffer.from("a")), "match");
  assert.equal(idempotencyDecision(Buffer.from("a"), Buffer.from("b")), "conflict");
});

test("foldEscapesIntoPlan: an escaped issue is removed from skip/continue/redispatch and parked", () => {
  const plan = { skip: ["A"], continue_review: ["B"], continue_from_push: [], redispatch: [], park: [], terminal: [], drain_remainder: true };
  const folded = foldEscapesIntoPlan(plan, [{ issue: "A", step: "build", escaped: [{ kind: "git-push", target: "x" }] }]);
  assert.ok(!folded.skip.includes("A"));
  assert.ok(folded.park.some((p) => p.issue === "A" && p.divergence.class === "escaped-side-effect"));
  assert.ok(folded.continue_review.includes("B"), "an unaffected issue is untouched");
});

test("refusedDisposition: always carries a null run_dir and a null resume_preview", () => {
  const d = refusedDisposition({ bundle_verdict: "MISSING", bundle_identity: null, run_id: "", boundary_kind: "issue-merge-floor", reason: "x", candidates_considered: 0 });
  assert.equal(d.disposition, "refused");
  assert.equal(d.run_dir, null);
  assert.equal(d.resume_preview, null);
});

test("bundleRecoverExitCode: reconstructed/noop-already-present -> 0, refused -> 1", () => {
  assert.equal(bundleRecoverExitCode("reconstructed"), 0);
  assert.equal(bundleRecoverExitCode("noop-already-present"), 0);
  assert.equal(bundleRecoverExitCode("refused"), 1);
});

// ---------------------------------------------------------------------------
// End-to-end CLI round trip against a real local-store fixture (same-box scenario).
// ---------------------------------------------------------------------------
function fixtureRoot() {
  const root = mkdtempSync(path.join(tmpdir(), "faff-bundle-recover-cli-t-"));
  const run_id = "run-fixture-000000-recover";
  const runDir = path.join(root, ".faff", "runs", run_id);
  mkdirSync(runDir, { recursive: true });
  writeFileSync(path.join(runDir, "run-ledger.json"), JSON.stringify({ run_id, admitted: ["FAFF-1"], outcomes: { "FAFF-1": "shipped" }, owner: { epoch: 0, status: "done" } }));
  writeFileSync(path.join(runDir, "events.jsonl"), `{"schema":1,"run_id":"${run_id}","seq":0,"ts":"2026-01-01T00:00:00.000Z","phase":"run","type":"run-start"}\n`);
  mkdirSync(path.join(runDir, "FAFF-1"), { recursive: true });
  writeFileSync(path.join(runDir, "FAFF-1", "ac-checklist.json"), '{"all_verified":true}');
  const anchorDest = path.join(root, ".faff", "anchors", run_id, "FAFF-1");
  const mint = mintIssueAnchor(runDir, "FAFF-1", anchorDest);
  assert.equal(mint.ok, true, "fixture: anchor mint must succeed");
  const store = localBundleStore(root);
  const pub = publishBundle(runDir, "issue-merge-floor", "FAFF-1", { root, store, boundarySeq: 0 });
  assert.equal(pub.ok, true, "fixture: bundle publish must succeed");
  return { root, run_id, runDir };
}

test("bundle-recover (local store, same box): reconstructs a run directory that never existed on this root", () => {
  const { root, run_id } = fixtureRoot();
  const freshRoot = mkdtempSync(path.join(tmpdir(), "faff-bundle-recover-fresh-t-"));
  try {
    // Copy the published local-store bundle tree to a SEPARATE fresh root (simulating a
    // different box reading the same store) — freshRoot has no .faff/runs at all.
    mkdirSync(path.join(freshRoot, ".faff", "bundles"), { recursive: true });
    cpSync(path.join(root, ".faff", "bundles"), path.join(freshRoot, ".faff", "bundles"), { recursive: true });
    assert.ok(!existsSync(path.join(freshRoot, ".faff", "runs", run_id)));

    const r = runCli(["bundle-recover", "--issue", "FAFF-1", "--root", freshRoot, "--json"], { cwd: freshRoot });
    assert.equal(r.code, 0, r.stderr);
    const body = JSON.parse(r.stdout);
    assert.equal(body.disposition, "reconstructed");
    assert.equal(body.bundle_verdict, "CLEAN");
    assert.equal(body.run_id, run_id);
    assert.equal(body.dry_run, false, "a real (non-dry-run) reconstruction reads dry_run:false at the contract layer, distinguishable from a --dry-run preview");
    assert.ok(existsSync(path.join(freshRoot, ".faff", "runs", run_id, "run-ledger.json")));
    assert.ok(existsSync(path.join(freshRoot, ".faff", "anchors", run_id, "FAFF-1", "events.jsonl")));

    // Repeated recovery is idempotent.
    const r2 = runCli(["bundle-recover", "--issue", "FAFF-1", "--root", freshRoot, "--json"], { cwd: freshRoot });
    assert.equal(r2.code, 0);
    assert.equal(JSON.parse(r2.stdout).disposition, "noop-already-present");
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(freshRoot, { recursive: true, force: true });
  }
});

test("bundle-recover: no bundle at all for the issue -> refused/MISSING, exit 1", () => {
  const root = mkdtempSync(path.join(tmpdir(), "faff-bundle-recover-missing-t-"));
  try {
    const r = runCli(["bundle-recover", "--issue", "NO-SUCH-ISSUE", "--root", root, "--json"], { cwd: root });
    assert.equal(r.code, 1);
    const body = JSON.parse(r.stdout);
    assert.equal(body.disposition, "refused");
    assert.equal(body.bundle_verdict, "MISSING");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("bundle-recover --dry-run: reports reconstructed but writes nothing to the real root", () => {
  const { root, run_id } = fixtureRoot();
  const freshRoot = mkdtempSync(path.join(tmpdir(), "faff-bundle-recover-dry-t-"));
  try {
    mkdirSync(path.join(freshRoot, ".faff", "bundles"), { recursive: true });
    cpSync(path.join(root, ".faff", "bundles"), path.join(freshRoot, ".faff", "bundles"), { recursive: true });
    const r = runCli(["bundle-recover", "--issue", "FAFF-1", "--root", freshRoot, "--dry-run", "--json"], { cwd: freshRoot });
    assert.equal(r.code, 0, r.stderr);
    const body = JSON.parse(r.stdout);
    assert.equal(body.disposition, "reconstructed");
    assert.equal(body.dry_run, true);
    assert.ok(!existsSync(path.join(freshRoot, ".faff", "runs", run_id)), "dry-run must never write the real root");
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(freshRoot, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// The killed-executor fixture (spec §5/§7): a run driven to an issue-merge-floor
// boundary for FAFF-1 with a SECOND issue (FAFF-2) admitted and left in flight, never
// anchored. Publishes to a scratch bare git-remote, removes ALL local run/anchor state,
// and recovers against a genuinely fresh root that only knows the git remote.
// ---------------------------------------------------------------------------
function killedExecutorFixture() {
  const gitTmp = mkdtempSync(path.join(tmpdir(), "faff-bundle-recover-killed-"));
  const bareRemote = path.join(gitTmp, "remote.git");
  const workRoot = path.join(gitTmp, "work");
  mkdirSync(workRoot, { recursive: true });
  spawnSync("git", ["init", "--bare", "-q", bareRemote]);
  spawnSync("git", ["-C", workRoot, "init", "-q"]);
  spawnSync("git", ["-C", workRoot, "config", "user.email", "faff-selftest@example.com"]);
  spawnSync("git", ["-C", workRoot, "config", "user.name", "faff-selftest"]);
  spawnSync("git", ["-C", workRoot, "remote", "add", "origin", bareRemote]);

  const run_id = "run-20260101-120000-killed";
  const runDir = path.join(workRoot, ".faff", "runs", run_id);
  mkdirSync(runDir, { recursive: true });
  // FAFF-1 reached its issue-merge-floor boundary (shipped, no merge-record.json carried by
  // the bundle); FAFF-2 is admitted but the run died before it was ever anchored or checkpointed.
  writeFileSync(path.join(runDir, "run-ledger.json"), JSON.stringify({
    run_id, admitted: ["FAFF-1", "FAFF-2"], outcomes: { "FAFF-1": "shipped" },
    owner: { epoch: 0, status: "running", last_heartbeat: "2020-01-01T00:00:00.000Z" },
  }));
  writeFileSync(path.join(runDir, "events.jsonl"), `{"schema":1,"run_id":"${run_id}","seq":0,"ts":"2026-01-01T12:00:00.000Z","phase":"run","type":"run-start"}\n`);
  mkdirSync(path.join(runDir, "FAFF-1"), { recursive: true });
  writeFileSync(path.join(runDir, "FAFF-1", "ac-checklist.json"), '{"all_verified":true}');
  // FAFF-2 gets NO directory, NO build-progress.json, NO merge-record.json — pure in-flight loss.

  const anchorDest = path.join(workRoot, ".faff", "anchors", run_id, "FAFF-1");
  const mint = mintIssueAnchor(runDir, "FAFF-1", anchorDest);
  assert.equal(mint.ok, true, "killed-executor fixture: anchor mint must succeed");

  const store = gitRemoteBundleStore(workRoot, "origin");
  const pub = publishBundle(runDir, "issue-merge-floor", "FAFF-1", { root: workRoot, store, boundarySeq: 0 });
  assert.equal(pub.ok, true, `killed-executor fixture: bundle publish must succeed (got ${JSON.stringify(pub)})`);

  return { gitTmp, bareRemote, run_id };
}

function ghSpySetup() {
  const spyDir = mkdtempSync(path.join(tmpdir(), "faff-bundle-recover-ghspy-"));
  const logPath = path.join(spyDir, "gh-invocations.log");
  const script = `#!/bin/sh\necho "gh invoked: $*" >> "${logPath}"\nexit 1\n`;
  const ghPath = path.join(spyDir, "gh");
  writeFileSync(ghPath, script);
  chmodSync(ghPath, 0o755);
  // Prepend the spy dir so `gh` resolves to it FIRST — git/node still resolve via the rest
  // of the real PATH (the spy dir carries no git/node binary of its own).
  const env = { ...process.env, PATH: `${spyDir}:${process.env.PATH}` };
  return { spyDir, logPath, env, cleanup: () => rmSync(spyDir, { recursive: true, force: true }) };
}

test("killed-executor fixture: recovers off a fresh root via the git-remote store; the un-anchored in-flight issue never appears as skip/continue; a second recovery is idempotent; no gh process is ever invoked", () => {
  const { gitTmp, bareRemote, run_id } = killedExecutorFixture();
  const spy = ghSpySetup();
  try {
    // A GENUINELY fresh root: no .faff/runs, no .faff/anchors, no .faff/bundles — only a git
    // remote pointing at the same bare repo the executor published to before it died.
    const freshRoot = path.join(gitTmp, "fresh");
    mkdirSync(freshRoot, { recursive: true });
    spawnSync("git", ["-C", freshRoot, "init", "-q"]);
    spawnSync("git", ["-C", freshRoot, "remote", "add", "origin", bareRemote]);
    writeFileSync(path.join(freshRoot, ".faffrc.yaml"), "bundle_store: git-remote\n");

    const r = runCli(["bundle-recover", "--issue", "FAFF-1", "--root", freshRoot, "--json"], { cwd: freshRoot, env: spy.env });
    assert.equal(r.code, 0, `bundle-recover must reconstruct cleanly (stderr: ${r.stderr})`);
    const body = JSON.parse(r.stdout);
    assert.equal(body.disposition, "reconstructed");
    assert.equal(body.bundle_verdict, "CLEAN");
    assert.equal(body.run_id, run_id);
    assert.ok(existsSync(path.join(freshRoot, ".faff", "runs", run_id, "run-ledger.json")));

    // The un-anchored, in-flight FAFF-2 must never read as skip or continue — only
    // redispatch (coarse rebuild) or park are safe outcomes for unprovable partial work.
    const plan = body.resume_preview;
    assert.ok(plan, "a reconstructed disposition always carries a resume_preview");
    assert.ok(!plan.skip.includes("FAFF-2"));
    assert.ok(!plan.continue_review.includes("FAFF-2"));
    assert.ok(!plan.continue_from_push.includes("FAFF-2"));
    assert.ok(plan.redispatch.includes("FAFF-2"), `FAFF-2 (un-anchored, in-flight) must redispatch, got plan=${JSON.stringify(plan)}`);

    // The shipped FAFF-1 (no merge-record.json carried by the bundle) must park, never skip.
    assert.ok(!plan.skip.includes("FAFF-1"));
    assert.ok(plan.park.some((p) => p.issue === "FAFF-1"), "FAFF-1 (shipped, unprovable merge) must park");

    // A second recovery against the SAME fresh root is idempotent.
    const r2 = runCli(["bundle-recover", "--issue", "FAFF-1", "--root", freshRoot, "--json"], { cwd: freshRoot, env: spy.env });
    assert.equal(r2.code, 0);
    assert.equal(JSON.parse(r2.stdout).disposition, "noop-already-present");

    // The no-forge-call invariant: across BOTH recoveries, gh was never invoked. This is the
    // spawn-spy oracle (DoD: "a gh-less PATH, or a spawn spy that asserts no gh process is
    // started") — a real gh at the front of PATH would have logged every invocation.
    assert.ok(!existsSync(spy.logPath), "no gh process was ever started by bundle-recover");
  } finally {
    rmSync(gitTmp, { recursive: true, force: true });
    spy.cleanup();
  }
});

test("killed-executor fixture: local discoverLocalCandidates finds nothing for a git-remote-only publish (store isolation sanity check)", () => {
  // Belt-and-braces: a git-remote bundle is not visible to a LOCAL scan of the SAME root
  // (no .faff/bundles/ was ever written locally by a git-remote publish) — proves the two
  // occupants are genuinely isolated, not a shared fallback.
  const { gitTmp } = killedExecutorFixture();
  try {
    const found = discoverLocalCandidates(path.join(gitTmp, "work"), "FAFF-1");
    assert.equal(found.length, 0);
  } finally {
    rmSync(gitTmp, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// FAFF-845 (Option A) — landing-progress.json rides the anchor (events.js's optionalFloorFiles)
// and is copied back up into <run-dir>/<issue>/ by reconstructProjection, so the existing
// `faff landing-progress read` reader works unchanged after a Phase-0 recovery.
// ---------------------------------------------------------------------------
test("bundle-recover: landing-progress.json rides the anchor and is copied up into <run-dir>/<issue>/ after recovery; faff landing-progress read returns it", () => {
  const root = mkdtempSync(path.join(tmpdir(), "faff-bundle-recover-landing-t-"));
  const freshRoot = mkdtempSync(path.join(tmpdir(), "faff-bundle-recover-landing-fresh-t-"));
  try {
    const run_id = "run-fixture-000000-landing";
    const runDir = path.join(root, ".faff", "runs", run_id);
    mkdirSync(runDir, { recursive: true });
    writeFileSync(path.join(runDir, "run-ledger.json"), JSON.stringify({ run_id, admitted: ["FAFF-1"], outcomes: {}, owner: { epoch: 0, status: "running", last_heartbeat: "2020-01-01T00:00:00.000Z" } }));
    writeFileSync(path.join(runDir, "events.jsonl"), `{"schema":1,"run_id":"${run_id}","seq":0,"ts":"2026-01-01T00:00:00.000Z","phase":"run","type":"run-start"}\n`);
    mkdirSync(path.join(runDir, "FAFF-1"), { recursive: true });
    writeFileSync(path.join(runDir, "FAFF-1", "ac-checklist.json"), '{"all_verified":true}');
    // A landing-progress checkpoint recorded during the original run's landing loop (FAFF-846).
    const landingRecord = {
      issue: "FAFF-1", fix_cycles: 1, last_head_sha: "abc123",
      history: [{ cycle: 1, kind: "conflict", failing_checks: [], tried: ["rebase"], at: "2026-01-01T00:00:00.000Z" }],
      updated_at: "2026-01-01T00:00:00.000Z",
    };
    writeFileSync(path.join(runDir, "FAFF-1", "landing-progress.json"), JSON.stringify(landingRecord));

    const anchorDest = path.join(root, ".faff", "anchors", run_id, "FAFF-1");
    const mint = mintIssueAnchor(runDir, "FAFF-1", anchorDest);
    assert.equal(mint.ok, true);
    assert.ok(existsSync(path.join(anchorDest, "landing-progress.json")), "the anchor carries landing-progress.json (events.js optionalFloorFiles)");

    const store = localBundleStore(root);
    const pub = publishBundle(runDir, "issue-merge-floor", "FAFF-1", { root, store, boundarySeq: 0 });
    assert.equal(pub.ok, true);

    mkdirSync(path.join(freshRoot, ".faff", "bundles"), { recursive: true });
    cpSync(path.join(root, ".faff", "bundles"), path.join(freshRoot, ".faff", "bundles"), { recursive: true });

    const r = runCli(["bundle-recover", "--issue", "FAFF-1", "--root", freshRoot, "--json"], { cwd: freshRoot });
    assert.equal(r.code, 0, r.stderr);
    assert.equal(JSON.parse(r.stdout).disposition, "reconstructed");

    // Restored into the anchor dir...
    assert.ok(existsSync(path.join(freshRoot, ".faff", "anchors", run_id, "FAFF-1", "landing-progress.json")));
    // ...AND copied up into <run-dir>/<issue>/ (Option A, owned by FAFF-845).
    const landedPath = path.join(freshRoot, ".faff", "runs", run_id, "FAFF-1", "landing-progress.json");
    assert.ok(existsSync(landedPath));
    // FAFF-1258: the legacy record is stamped on restore (the anchor copy above stays immutable legacy).
    // FAFF-1395: the restore writer restamps faff_version with the current writer's release (second key).
    assert.deepEqual(JSON.parse(readFileSync(landedPath, "utf8")), { schema_version: 1, faff_version: resolveFaffVersion().version, ...landingRecord });

    // `faff landing-progress read <run-dir> <issue>` returns the record unchanged.
    const read = runCli(["landing-progress", "read", path.join(freshRoot, ".faff", "runs", run_id), "FAFF-1"], { cwd: freshRoot });
    assert.equal(read.code, 0, read.stderr);
    assert.deepEqual(JSON.parse(read.stdout), { schema_version: 1, faff_version: resolveFaffVersion().version, ...landingRecord });
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(freshRoot, { recursive: true, force: true });
  }
});

test("bundle-recover: reconstructProjection stays additive when the bundle carries no landing-progress.json — no <run-dir>/<issue>/ directory is created", () => {
  const { root, run_id } = fixtureRoot(); // the shared fixture never writes a landing-progress.json
  const freshRoot = mkdtempSync(path.join(tmpdir(), "faff-bundle-recover-noland-fresh-t-"));
  try {
    mkdirSync(path.join(freshRoot, ".faff", "bundles"), { recursive: true });
    cpSync(path.join(root, ".faff", "bundles"), path.join(freshRoot, ".faff", "bundles"), { recursive: true });

    const r = runCli(["bundle-recover", "--issue", "FAFF-1", "--root", freshRoot, "--json"], { cwd: freshRoot });
    assert.equal(r.code, 0, r.stderr);
    assert.equal(JSON.parse(r.stdout).disposition, "reconstructed");

    // The original three targets are present, exactly as before FAFF-845...
    assert.ok(existsSync(path.join(freshRoot, ".faff", "runs", run_id, "run-ledger.json")));
    assert.ok(existsSync(path.join(freshRoot, ".faff", "anchors", run_id, "FAFF-1", "events.jsonl")));
    assert.ok(existsSync(path.join(freshRoot, ".faff", "runs", run_id, "events.jsonl")));
    // ...and nothing extra: no <run-dir>/<issue>/ directory at all, since there was no
    // landing-progress.json in the anchor to copy up (the additive guard never fires).
    assert.ok(!existsSync(path.join(freshRoot, ".faff", "runs", run_id, "FAFF-1")), "no <run-dir>/<issue>/ directory is created when the bundle carries no landing-progress.json");
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(freshRoot, { recursive: true, force: true });
  }
});

test('scoped command evidence restores byte-for-byte without tool evidence and retains anchored run identity', () => {
  const root=mkdtempSync(path.join(tmpdir(),'faff-recover-scope-'));
  try {
    const git=(...args)=>execFileSync('git',['-C',root,...args],{encoding:'utf8'}).trim();
    git('init','-q');git('config','user.name','Fixture');git('config','user.email','fixture@example.invalid');git('config','commit.gpgSign','false');
    const issue='EX-3',run='run-scoped-recovery',specPath='docs/specs/2026-12-09-EX-3-delivery-design.md';
    const plan={schema_version:1,issue,approval_ref:'tracker-comment:approval-1',deliveries:[
      {id:'first',title:'First',reason:'Deliver first',ac_ids:['ex-3#ac-1'],depends_on:[]},
      {id:'second',title:'Second',reason:'Deliver later',ac_ids:['ex-3#ac-2'],depends_on:['first']}]};
    const source='# Source\n\n## DONE\n- [ ] [ac-1] First command exits zero.\n- [ ] [ac-2] Later command prints READY.\n\n## Partition\n```faff-contract:delivery-plan\n'+JSON.stringify(plan)+'\n```\n\nspec-review: approve\n';
    mkdirSync(path.dirname(path.join(root,specPath)),{recursive:true});writeFileSync(path.join(root,specPath),source);
    writeFileSync(path.join(root,'.gitignore'),'/.faff/\n');git('add','.');git('commit','-qm','Source');
    const {createHash}=require('node:crypto'),hash=bytes=>createHash('sha256').update(bytes).digest('hex');
    const {resolveDeliveryScope}=require('../plugin/skills/faff/bin/lib/delivery-scope.js');
    const {readDeliveryScopeAgainstSpec}=require('../plugin/skills/faff/bin/lib/delivery-scope-reader.js');
    const scope=resolveDeliveryScope({specText:source,issue,deliveryId:'first',runId:run,specPath,sourceSha256:hash(source),approval:{reference:plan.approval_ref,source_comment_id:'approval-1',source_sha256:hash(source)}}).scope;
    const scopeBytes=Buffer.from(JSON.stringify(scope)+'\n');
    const specBytes=Buffer.from(JSON.stringify({issue,path:specPath,committed_sha256:hash(source),source_sha256:hash(source),delivery_id:'first',delivery_scope_sha256:hash(scopeBytes)})+'\n');
    const checklist={schema_version:1,all_verified:true,delivery_id:'first',delivery_scope_sha256:hash(scopeBytes),criteria:[{ac_id:'ex-3#ac-1',ac:'First command exits zero.',human_only:false,passed:true,verified:'Command exited zero',verifications:[{kind:'command',locator:'true'}]}]};
    const blobs={'events.jsonl':Buffer.from(''), 'delivery-scope.json':scopeBytes,'spec-commit.json':specBytes,'ac-checklist.json':Buffer.from(JSON.stringify(checklist)),'review-verdict.json':Buffer.from('{"schema_version":1,"signal":"pass","findings":[]}')};
    const members={ledger_snapshot:Buffer.from(JSON.stringify({schema_version:1,run_id:run})),anchors:Buffer.from(JSON.stringify({files:Object.fromEntries(Object.entries(blobs).map(([name,bytes])=>[name,bytes.toString('base64')]))}))};
    const identity={run_id:run,boundary_kind:'issue-merge-floor',boundary_key:issue};
    const restored=reconstructProjection(root,identity,members),unit=path.join(restored.runDir,issue),context={cwd:root,headSha:git('rev-parse','HEAD')};
    assert.equal(existsSync(path.join(unit,'ac-tool-evidence.json')),false);
    for(const name of ['delivery-scope.json','spec-commit.json','ac-checklist.json','review-verdict.json'])assert.deepEqual(readFileSync(path.join(unit,name)),blobs[name],name);
    assert.deepEqual(readDeliveryScopeAgainstSpec(unit,checklist,issue,context),[]);
    const moved=reconstructProjection(root,{...identity,run_id:'run-different'},members);
    assert.deepEqual(readFileSync(path.join(moved.runDir,issue,'delivery-scope.json')),scopeBytes,'recovery never rewrites receipt run identity');
    assert.deepEqual(readDeliveryScopeAgainstSpec(path.join(moved.runDir,issue),checklist,issue,context),['delivery scope identity mismatch'],'another run cannot adopt the restored receipt');
  } finally {rmSync(root,{recursive:true,force:true});}
});

test('tool-only anchor recovery still copies the existing verification bundle', () => {
  const root=mkdtempSync(path.join(tmpdir(),'faff-recover-tools-'));
  try {
    const files=Object.fromEntries(['events.jsonl','ac-checklist.json','review-verdict.json','ac-tool-evidence.json','spec-commit.json'].map(name=>[name,Buffer.from('preserved '+name+'\n').toString('base64')]));
    const identity={run_id:'run-tools',boundary_kind:'issue-merge-floor',boundary_key:'EX-3'};
    const restored=reconstructProjection(root,identity,{ledger_snapshot:Buffer.from('{"run_id":"run-tools"}'),anchors:Buffer.from(JSON.stringify({files}))});
    for(const name of ['ac-checklist.json','review-verdict.json','ac-tool-evidence.json','spec-commit.json'])assert.equal(readFileSync(path.join(restored.runDir,'EX-3',name),'utf8'),'preserved '+name+'\n');
    assert.equal(existsSync(path.join(restored.runDir,'EX-3','delivery-scope.json')),false);
  } finally {rmSync(root,{recursive:true,force:true});}
});

// ---------------------------------------------------------------------------
// The cases of the former in-module self-test (FAFF-1419): the pure cores, then a full
// local-store discover/verify/reconstruct/preview round trip. Each test builds the roots it
// reads, so no test depends on another.
// ---------------------------------------------------------------------------
const idA = { run_id: "run-20260101-000000-a", run_segment_id: 0, boundary_kind: "issue-merge-floor", boundary_key: "FAFF-1", boundary_seq: 0 };
const idB = { run_id: "run-20260102-000000-b", run_segment_id: 0, boundary_kind: "issue-merge-floor", boundary_key: "FAFF-1", boundary_seq: 0 };
const idC = { run_id: "run-20260102-000000-c", run_segment_id: 0, boundary_kind: "issue-merge-floor", boundary_key: "FAFF-1", boundary_seq: 0 };
const basePlan = { skip: ["A"], continue_review: [], continue_from_push: ["B"], redispatch: ["C"], park: [], terminal: [], drain_remainder: true };

// --- selectMostRecent: ordering, tiebreak, ambiguity ---
test("selectMostRecent: later last_safe_boundary.ts wins", () => {
  const pickLatestTs = selectMostRecent([
    { identity: idA, ts: "2026-01-01T00:00:00.000Z" },
    { identity: idB, ts: "2026-01-02T00:00:00.000Z" },
  ]);
  assert.ok(!pickLatestTs.ambiguous);
  assert.equal(pickLatestTs.chosen.identity.run_id, idB.run_id);
});

test("selectMostRecent: exact ts tie breaks on the run_id sortable prefix", () => {
  const pickByRunIdPrefix = selectMostRecent([
    { identity: idA, ts: "2026-01-05T00:00:00.000Z" },
    { identity: idB, ts: "2026-01-05T00:00:00.000Z" },
  ]);
  assert.ok(!pickByRunIdPrefix.ambiguous);
  assert.equal(pickByRunIdPrefix.chosen.identity.run_id, idB.run_id);
});

test("selectMostRecent: an indistinguishable tie (same ts, same run_id prefix) refuses ambiguous", () => {
  const ambiguous = selectMostRecent([
    { identity: idB, ts: "2026-01-05T00:00:00.000Z" },
    { identity: idC, ts: "2026-01-05T00:00:00.000Z" },
  ]);
  assert.equal(ambiguous.ambiguous, true);
  assert.equal(ambiguous.chosen, null);
});

test("selectMostRecent: no candidates -> not ambiguous, nothing chosen", () => {
  assert.equal(selectMostRecent([]).ambiguous, false);
  assert.equal(selectMostRecent([]).chosen, null);
});

// --- idempotencyDecision ---
test("idempotencyDecision: nothing existing -> absent", () => {
  assert.equal(idempotencyDecision(null, Buffer.from("x")), "absent");
});

test("idempotencyDecision: byte-identical -> match", () => {
  assert.equal(idempotencyDecision(Buffer.from("x"), Buffer.from("x")), "match");
});

test("idempotencyDecision: diverging bytes -> conflict", () => {
  assert.equal(idempotencyDecision(Buffer.from("x"), Buffer.from("y")), "conflict");
});

// --- foldEscapesIntoPlan: an escape moves an issue out of every dispatch bucket into park ---
test("foldEscapesIntoPlan: an escaped issue is pulled out of continue_from_push and parked", () => {
  const folded = foldEscapesIntoPlan(basePlan, [{ issue: "B", step: "build", escaped: [{ kind: "git-push", target: "origin/x" }] }]);
  assert.ok(!folded.continue_from_push.includes("B"));
  assert.ok(folded.park.some((p) => p.issue === "B" && p.divergence.class === "escaped-side-effect"));
});

test("foldEscapesIntoPlan: unaffected issues are untouched", () => {
  const folded = foldEscapesIntoPlan(basePlan, [{ issue: "B", step: "build", escaped: [{ kind: "git-push", target: "origin/x" }] }]);
  assert.ok(folded.skip.includes("A"));
  assert.ok(folded.redispatch.includes("C"));
});

test("foldEscapesIntoPlan: an already-parked issue is never duplicated/overwritten", () => {
  const foldedNoDup = foldEscapesIntoPlan({ ...basePlan, park: [{ issue: "B", divergence: { class: "phantom-merge", issue: "B", detail: "x" } }] }, [{ issue: "B", step: "build", escaped: [{ kind: "git-push", target: "x" }] }]);
  assert.equal(foldedNoDup.park.length, 1);
  assert.equal(foldedNoDup.park[0].divergence.class, "phantom-merge");
});

// --- refusedDisposition shape ---
test("refusedDisposition: run_dir/resume_preview are always null on a refusal", () => {
  const refused = refusedDisposition({ bundle_verdict: "MISSING", bundle_identity: null, run_id: "", boundary_kind: "issue-merge-floor", reason: "x", candidates_considered: 0 });
  assert.equal(refused.disposition, "refused");
  assert.equal(refused.run_dir, null);
  assert.equal(refused.resume_preview, null);
});

// --- local-store round trip: publish (via bundle.js), discover, verify, select, reconstruct, preview ---
const scratch = (t, prefix) => {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

// Bundles are published to the local store under one root and discovered and verified against another root's own
// local store, so the bundle tree is copied across, as a git-remote publish and fetch pair moves bytes between two
// unrelated roots.
const copyBundles = (from, to) => {
  mkdirSync(path.join(to, ".faff", "bundles"), { recursive: true });
  cpSync(path.join(from, ".faff", "bundles"), path.join(to, ".faff", "bundles"), { recursive: true });
};

const recoverLocally = (root, { issue = "FAFF-1", runId = null, dryRun = false } = {}) =>
  bundleRecover({ issue, runId, root, dryRun, storeName: "local", store: localBundleStore(root) });

// A source root where FAFF-1 shipped and FAFF-2 was admitted but never anchored (the killed-executor shape, which the
// killed-executor test above proves end to end over a git remote); FAFF-1's boundary is published to the root's own
// local bundle store.
function publishedSource(t) {
  const srcRoot = scratch(t, "faff-bundle-recover-src-");
  const run_id = "run-20260101-090000-fx";
  const runDir = path.join(srcRoot, ".faff", "runs", run_id);
  mkdirSync(runDir, { recursive: true });
  const ledger = { run_id, admitted: ["FAFF-1", "FAFF-2"], outcomes: { "FAFF-1": "shipped" }, owner: { epoch: 0, status: "running", last_heartbeat: "2020-01-01T00:00:00.000Z" } };
  writeFileSync(path.join(runDir, "run-ledger.json"), JSON.stringify(ledger));
  writeFileSync(path.join(runDir, "events.jsonl"), `{"schema":1,"run_id":"${run_id}","seq":0,"ts":"2026-01-01T09:00:00.000Z","phase":"run","type":"run-start"}\n`);
  mkdirSync(path.join(runDir, "FAFF-1"), { recursive: true });
  writeFileSync(path.join(runDir, "FAFF-1", "ac-checklist.json"), '{"all_verified":true}');
  const anchorDest = path.join(srcRoot, ".faff", "anchors", run_id, "FAFF-1");
  const mint = mintIssueAnchor(runDir, "FAFF-1", anchorDest);
  const store = localBundleStore(srcRoot);
  const pub = publishBundle(runDir, "issue-merge-floor", "FAFF-1", { root: srcRoot, store, boundarySeq: 0 });
  return { srcRoot, run_id, runDir, ledger, mint, store, pub };
}

// A fresh root holding a copy of the published bundle and no run directory.
function freshCopy(t) {
  const { srcRoot, run_id } = publishedSource(t);
  const freshRoot = scratch(t, "faff-bundle-recover-fresh-");
  copyBundles(srcRoot, freshRoot);
  return { freshRoot, run_id };
}

function firstRecovery(t) {
  const { freshRoot, run_id } = freshCopy(t);
  return { freshRoot, run_id, disp1: recoverLocally(freshRoot) };
}

test("selftest fixture: anchor minted cleanly", (t) => {
  assert.ok(publishedSource(t).mint.ok);
});

test("selftest fixture: bundle published to the local store", (t) => {
  assert.equal(publishedSource(t).pub.ok, true);
});

// --- discover_by_issue: local scan finds the published boundary ---
test("discoverLocalCandidates: finds the published boundary under a fresh root", (t) => {
  const { freshRoot, run_id } = freshCopy(t);
  const discovered = discoverLocalCandidates(freshRoot, "FAFF-1");
  assert.equal(discovered.length, 1);
  assert.equal(discovered[0].run_id, run_id);
});

// --- reconstructed happy path: no prior .faff/runs/<run-id>/ on the fresh root ---
test("selftest fixture: freshRoot has no prior run directory", (t) => {
  const { freshRoot, run_id } = freshCopy(t);
  assert.ok(!existsSync(path.join(freshRoot, ".faff", "runs", run_id)));
});

test("bundleRecover: reconstructs from a CLEAN local-store bundle (got reconstructed/CLEAN)", (t) => {
  const { disp1 } = firstRecovery(t);
  assert.equal(disp1.disposition, "reconstructed");
  assert.equal(disp1.bundle_verdict, "CLEAN");
});

test("bundleRecover: run-ledger.json restored", (t) => {
  const { freshRoot, run_id } = firstRecovery(t);
  assert.ok(existsSync(path.join(freshRoot, ".faff", "runs", run_id, "run-ledger.json")));
});

test("bundleRecover: a legacy snapshot is upgraded and stamped schema_version 1", (t) => {
  const { freshRoot, run_id } = firstRecovery(t);
  assert.equal(JSON.parse(readFileSync(path.join(freshRoot, ".faff", "runs", run_id, "run-ledger.json"), "utf8")).schema_version, 1);
});

test("bundleRecover: anchor directory reconstructed", (t) => {
  const { freshRoot, run_id } = firstRecovery(t);
  assert.ok(existsSync(path.join(freshRoot, ".faff", "anchors", run_id, "FAFF-1", "events.jsonl")));
});

test("bundleRecover: events.jsonl copied to the run directory", (t) => {
  const { freshRoot, run_id } = firstRecovery(t);
  assert.ok(existsSync(path.join(freshRoot, ".faff", "runs", run_id, "events.jsonl")));
});

test("bundleRecover: a shipped issue with no bundle-carried merge-record.json parks (unproven-merge), never skips", (t) => {
  const { disp1 } = firstRecovery(t);
  assert.ok(disp1.resume_preview);
  assert.ok(disp1.resume_preview.park.some((p) => p.issue === "FAFF-1"));
  assert.ok(!disp1.resume_preview.skip.includes("FAFF-1"));
});

test("bundleRecover: the un-anchored in-flight issue redispatches, never skip/continue", (t) => {
  const { disp1 } = firstRecovery(t);
  assert.ok(disp1.resume_preview);
  assert.ok(disp1.resume_preview.redispatch.includes("FAFF-2"));
});

test("bundleRecover: FAFF-2 never appears in skip/continue_review/continue_from_push", (t) => {
  const { disp1 } = firstRecovery(t);
  assert.ok(!disp1.resume_preview.skip.includes("FAFF-2"));
  assert.ok(!disp1.resume_preview.continue_review.includes("FAFF-2"));
  assert.ok(!disp1.resume_preview.continue_from_push.includes("FAFF-2"));
});

// --- noop-already-present: a second recovery over the same target is idempotent ---
test("bundleRecover: a repeat recovery is idempotent (got noop-already-present)", (t) => {
  const { freshRoot } = firstRecovery(t);
  const disp2 = recoverLocally(freshRoot);
  assert.equal(disp2.disposition, "noop-already-present");
});

// --- refused conflict: a diverging ledger already on disk is never overwritten ---
function conflictRecovery(t) {
  const { srcRoot, run_id, ledger } = publishedSource(t);
  const conflictRoot = scratch(t, "faff-bundle-recover-conflict-");
  const conflictRunDir = path.join(conflictRoot, ".faff", "runs", run_id);
  mkdirSync(conflictRunDir, { recursive: true });
  writeFileSync(path.join(conflictRunDir, "run-ledger.json"), JSON.stringify({ ...ledger, owner: { ...ledger.owner, epoch: 999 } }));
  copyBundles(srcRoot, conflictRoot);
  return { conflictRunDir, dispConflict: recoverLocally(conflictRoot) };
}

// <run-dir> in the name below stands for the conflict root's run directory, whose path holds a random temp folder name.
test("bundleRecover: a diverging existing ledger refuses as a conflict (got refused/a different run-ledger.json already exists at <run-dir> (write-once; never overwritten))", (t) => {
  const { dispConflict } = conflictRecovery(t);
  assert.equal(dispConflict.disposition, "refused");
  assert.match(dispConflict.reason, /already exists/);
});

test("bundleRecover: the diverging ledger is never overwritten", (t) => {
  const { conflictRunDir } = conflictRecovery(t);
  assert.equal(JSON.parse(readFileSync(path.join(conflictRunDir, "run-ledger.json"), "utf8")).owner.epoch, 999);
});

// --- dry-run: writes nothing to the real root, still reports the disposition ---
function dryRunRecovery(t) {
  const { srcRoot, run_id } = publishedSource(t);
  const dryRoot = scratch(t, "faff-bundle-recover-dry-");
  copyBundles(srcRoot, dryRoot);
  return { dryRoot, run_id, dispDry: recoverLocally(dryRoot, { dryRun: true }) };
}

test("bundleRecover --dry-run: still reports reconstructed with a preview (got reconstructed)", (t) => {
  const { dispDry } = dryRunRecovery(t);
  assert.equal(dispDry.disposition, "reconstructed");
  assert.notEqual(dispDry.resume_preview, null);
});

test("bundleRecover --dry-run: the real root's run directory is never created", (t) => {
  const { dryRoot, run_id } = dryRunRecovery(t);
  assert.ok(!existsSync(path.join(dryRoot, ".faff", "runs", run_id)));
});

// --- refused on every non-CLEAN verdict, through the same verifyBundleIdentity seam bundleRecover calls ---
test("bundleRecover: no bundle at all -> refused/MISSING (got refused/MISSING)", (t) => {
  const missingRoot = scratch(t, "faff-bundle-recover-missing-");
  const dispMissing = recoverLocally(missingRoot, { issue: "NO-SUCH-ISSUE" });
  assert.equal(dispMissing.disposition, "refused");
  assert.equal(dispMissing.bundle_verdict, "MISSING");
});

// A TAMPERED bundle: the ledger snapshot member is rewritten after publish, before discovery.
function tamperedRecovery(t) {
  const { srcRoot, run_id } = publishedSource(t);
  const tamperedRoot = scratch(t, "faff-bundle-recover-tampered-");
  copyBundles(srcRoot, tamperedRoot);
  const memberPath = path.join(tamperedRoot, ".faff", "bundles", run_id, "seg-0", "FAFF-1", "ledger_snapshot.bin");
  const original = readFileSync(memberPath);
  writeFileSync(memberPath, Buffer.from(JSON.stringify({ ...JSON.parse(original.toString("utf8")), owner: { epoch: 999, status: "done" } })));
  return { tamperedRoot, run_id, dispTampered: recoverLocally(tamperedRoot) };
}

test("bundleRecover: a tampered bundle refuses (got refused/TAMPERED)", (t) => {
  const { dispTampered } = tamperedRecovery(t);
  assert.equal(dispTampered.disposition, "refused");
  assert.equal(dispTampered.bundle_verdict, "TAMPERED");
});

test("bundleRecover: a refused disposition writes no run directory", (t) => {
  const { tamperedRoot, run_id } = tamperedRecovery(t);
  assert.ok(!existsSync(path.join(tamperedRoot, ".faff", "runs", run_id)));
});

// STALE: a second, later per-issue boundary supersedes the first.
function staleRecovery(t) {
  const { srcRoot, run_id, runDir, store } = publishedSource(t);
  const staleRoot = scratch(t, "faff-bundle-recover-stale-");
  copyBundles(srcRoot, staleRoot);
  mkdirSync(path.join(runDir, "FAFF-2b"), { recursive: true });
  const anchorDest2 = path.join(srcRoot, ".faff", "anchors", run_id, "FAFF-2b");
  mintIssueAnchor(runDir, "FAFF-2b", anchorDest2);
  const pub2 = publishBundle(runDir, "issue-merge-floor", "FAFF-2b", { root: srcRoot, store, boundarySeq: 1 });
  rmSync(path.join(staleRoot, ".faff", "bundles"), { recursive: true, force: true });
  copyBundles(srcRoot, staleRoot);
  return { pub2, dispStale: recoverLocally(staleRoot) };
}

test("selftest fixture: a second, later boundary published in the same segment", (t) => {
  assert.equal(staleRecovery(t).pub2.ok, true);
});

test("bundleRecover: an earlier boundary superseded by a later one refuses STALE (got refused/STALE)", (t) => {
  const { dispStale } = staleRecovery(t);
  assert.equal(dispStale.disposition, "refused");
  assert.equal(dispStale.bundle_verdict, "STALE");
});

test("bundleRecover: the STALE refusal names the superseding boundary", (t) => {
  const { dispStale } = staleRecovery(t);
  assert.match(dispStale.reason, /superseded_by/);
});

// Unproven-merge park: a shipped issue with no merge-record.json (the bundle never carries one) parks rather than
// skips, on a fresh shipped-only fixture.
function shippedRecovery(t) {
  const shipRoot = scratch(t, "faff-bundle-recover-ship-");
  const shipFreshRoot = scratch(t, "faff-bundle-recover-ship-fresh-");
  const shipRunId = "run-20260101-100000-sh";
  const shipRunDir = path.join(shipRoot, ".faff", "runs", shipRunId);
  mkdirSync(shipRunDir, { recursive: true });
  // owner.status "running" with a stale heartbeat reads as dead-running (re-enterable). The unproven-merge park only
  // fires on the re-enterable branch of previewResume; a "done" owner previews nothing to resume (the run-close
  // fixture below covers that).
  writeFileSync(path.join(shipRunDir, "run-ledger.json"), JSON.stringify({ run_id: shipRunId, admitted: ["FAFF-9"], outcomes: { "FAFF-9": "shipped" }, owner: { epoch: 0, status: "running", last_heartbeat: "2020-01-01T00:00:00.000Z" } }));
  writeFileSync(path.join(shipRunDir, "events.jsonl"), `{"schema":1,"run_id":"${shipRunId}","seq":0,"ts":"2026-01-01T10:00:00.000Z","phase":"run","type":"run-start"}\n`);
  // Deliberately no merge-record.json under shipRunDir/FAFF-9/: the bundle never carries one.
  const shipAnchorDest = path.join(shipRoot, ".faff", "anchors", shipRunId, "FAFF-9");
  mintIssueAnchor(shipRunDir, "FAFF-9", shipAnchorDest);
  const shipStore = localBundleStore(shipRoot);
  const shipPub = publishBundle(shipRunDir, "issue-merge-floor", "FAFF-9", { root: shipRoot, store: shipStore, boundarySeq: 0 });
  copyBundles(shipRoot, shipFreshRoot);
  return { shipPub, dispShip: recoverLocally(shipFreshRoot, { issue: "FAFF-9" }) };
}

test("selftest fixture: shipped-issue bundle published", (t) => {
  assert.equal(shippedRecovery(t).shipPub.ok, true);
});

test("bundleRecover: shipped-issue bundle reconstructs (got reconstructed)", (t) => {
  const { dispShip } = shippedRecovery(t);
  assert.equal(dispShip.disposition, "reconstructed");
});

test("bundleRecover: an unprovable-merge shipped issue parks, never skips", (t) => {
  const { dispShip } = shippedRecovery(t);
  assert.ok(dispShip.resume_preview);
  assert.ok(dispShip.resume_preview.park.some((p) => p.issue === "FAFF-9"));
});

test("bundleRecover: FAFF-9 never appears in skip without merge proof", (t) => {
  const { dispShip } = shippedRecovery(t);
  assert.ok(dispShip.resume_preview);
  assert.ok(!dispShip.resume_preview.skip.includes("FAFF-9"));
});

// Run-close reached via --run-id: publish a run-close boundary, then recover with --run-id set. The per-issue boundary
// for FAFF-1 is now STALE (superseded by run-close), yet the direct run-close probe finds a CLEAN candidate and
// reconstructs it.
function runCloseRecovery(t) {
  const closeRoot = scratch(t, "faff-bundle-recover-close-");
  const closeFreshRoot = scratch(t, "faff-bundle-recover-close-fresh-");
  const closeRunId = "run-20260101-110000-cl";
  const closeRunDir = path.join(closeRoot, ".faff", "runs", closeRunId);
  mkdirSync(closeRunDir, { recursive: true });
  writeFileSync(path.join(closeRunDir, "run-ledger.json"), JSON.stringify({ run_id: closeRunId, admitted: ["FAFF-1"], outcomes: { "FAFF-1": "shipped" }, owner: { epoch: 0, status: "done" } }));
  writeFileSync(path.join(closeRunDir, "events.jsonl"), `{"schema":1,"run_id":"${closeRunId}","seq":0,"ts":"2026-01-01T11:00:00.000Z","phase":"run","type":"run-start"}\n`);
  const closeStore = localBundleStore(closeRoot);
  const closeAnchorDest = path.join(closeRoot, ".faff", "anchors", closeRunId, "FAFF-1");
  mintIssueAnchor(closeRunDir, "FAFF-1", closeAnchorDest);
  publishBundle(closeRunDir, "issue-merge-floor", "FAFF-1", { root: closeRoot, store: closeStore, boundarySeq: 0 });
  const closeAnchorDest2 = path.join(closeRoot, ".faff", "anchors", closeRunId, "run-close");
  mintIssueAnchor(closeRunDir, "run-close", closeAnchorDest2);
  const closePub = publishBundle(closeRunDir, "run-close", "run-close", { root: closeRoot, store: closeStore, boundarySeq: 1 });
  copyBundles(closeRoot, closeFreshRoot);
  return { closePub, dispClose: recoverLocally(closeFreshRoot, { runId: closeRunId }) };
}

test("selftest fixture: run-close bundle published", (t) => {
  assert.equal(runCloseRecovery(t).closePub.ok, true);
});

test("bundleRecover: --run-id reaches the run-close boundary (got reconstructed/run-close)", (t) => {
  const { dispClose } = runCloseRecovery(t);
  assert.equal(dispClose.disposition, "reconstructed");
  assert.equal(dispClose.boundary_kind, "run-close");
});

test(`bundleRecover: a run-close (done-clean) reconstruction previews nothing to resume; every bucket empty (got {"skip":[],"continue_review":[],"continue_from_push":[],"redispatch":[],"park":[],"terminal":[],"drain_remainder":false})`, (t) => {
  const closeRp = runCloseRecovery(t).dispClose.resume_preview;
  assert.ok(closeRp);
  assert.equal(closeRp.skip.length, 0);
  assert.equal(closeRp.continue_review.length, 0);
  assert.equal(closeRp.continue_from_push.length, 0);
  assert.equal(closeRp.redispatch.length, 0);
  assert.equal(closeRp.park.length, 0);
  assert.equal(closeRp.terminal.length, 0);
  assert.equal(closeRp.drain_remainder, false);
});

// --- reconstructProjection: a path-containment guard on the anchors member (defence in depth: a CLEAN verdict proves
// byte fidelity against the bundle's own recorded digest, never rel-path safety, so a malicious or malformed anchors
// map must never escape the anchor directory) ---
function escapeRefusal(t) {
  const escapeRoot = scratch(t, "faff-bundle-recover-escape-");
  const evilFiles = {
    "events.jsonl": Buffer.from("").toString("base64"),
    "../../escape.txt": Buffer.from("pwned").toString("base64"),
  };
  const evilAnchorsBytes = Buffer.from(JSON.stringify({ dir: "x", files: evilFiles }), "utf8");
  const evilMemberBytes = {
    ledger_snapshot: Buffer.from(JSON.stringify({ run_id: "run-escape", admitted: [], outcomes: {}, owner: { epoch: 0, status: "done" } })),
    anchors: evilAnchorsBytes,
  };
  let threw = null;
  try {
    reconstructProjection(escapeRoot, { run_id: "run-escape", boundary_key: "FAFF-1" }, evilMemberBytes);
  } catch (e) { threw = e; }
  return { escapeRoot, threw };
}

test(`reconstructProjection: a '..'-escaping anchors rel path refuses (got anchors member carries an unsafe path "../../escape.txt" (absolute or '..'-escaping); refusing to write outside the anchor directory)`, (t) => {
  const { threw } = escapeRefusal(t);
  assert.notEqual(threw, null);
  assert.match(threw.message, /unsafe path/);
});

test("reconstructProjection: the escape refusal happens before any write; nothing lands under the target root at all", (t) => {
  const { escapeRoot } = escapeRefusal(t);
  assert.ok(!existsSync(path.join(escapeRoot, ".faff")));
});

test("reconstructProjection: the '..'-escaping file was never written anywhere", (t) => {
  escapeRefusal(t);
  assert.ok(!existsSync(path.join(tmpdir(), "escape.txt")));
});

test(`reconstructProjection: an absolute anchors rel path refuses (got anchors member carries an unsafe path "/etc/escape.txt" (absolute or '..'-escaping); refusing to write outside the anchor directory)`, (t) => {
  const escapeAbsRoot = scratch(t, "faff-bundle-recover-escape-abs-");
  const evilAbsFiles = { "events.jsonl": Buffer.from("").toString("base64"), "/etc/escape.txt": Buffer.from("pwned").toString("base64") };
  const evilAbsAnchorsBytes = Buffer.from(JSON.stringify({ dir: "x", files: evilAbsFiles }), "utf8");
  const evilAbsMemberBytes = {
    ledger_snapshot: Buffer.from(JSON.stringify({ run_id: "run-escape-abs", admitted: [], outcomes: {}, owner: { epoch: 0, status: "done" } })),
    anchors: evilAbsAnchorsBytes,
  };
  let threwAbs = null;
  try {
    reconstructProjection(escapeAbsRoot, { run_id: "run-escape-abs", boundary_key: "FAFF-1" }, evilAbsMemberBytes);
  } catch (e) { threwAbs = e; }
  assert.notEqual(threwAbs, null);
  assert.match(threwAbs.message, /unsafe path/);
});

// --- contract round trip: computeRecoveryDispositionVerdict coercion ---
test("computeRecoveryDispositionVerdict: an out-of-enum disposition coerces to refused, never reconstructed", () => {
  const { contractData: coerced } = computeRecoveryDispositionVerdict({
    disposition: "MAYBE", bundle_verdict: "CLEAN", bundle_identity: null, run_id: "r", run_dir: null,
    boundary_kind: "issue-merge-floor", reason: "x", resume_preview: null, candidates_considered: 0,
  });
  assert.equal(coerced.disposition, "refused");
});

test("computeRecoveryDispositionVerdict: a non-CLEAN verdict paired with reconstructed is flagged non-conformant", () => {
  const { contractData: badPair } = computeRecoveryDispositionVerdict({
    disposition: "reconstructed", bundle_verdict: "STALE", bundle_identity: null, run_id: "r", run_dir: "/x",
    boundary_kind: "issue-merge-floor", reason: "x", resume_preview: { skip: [], continue_review: [], continue_from_push: [], redispatch: [], park: [], terminal: [], drain_remainder: true },
    candidates_considered: 1,
  });
  assert.equal(badPair.conformant, false);
});
