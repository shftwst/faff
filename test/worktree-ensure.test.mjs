// FAFF-1415 — `faff worktree ensure`: graft's Step 3 worktree provisioning as one command.
// The git steps run against real temporary repositories (a bare origin with a symbolic HEAD, a main
// checkout, and a worktree root that FAFF_WORKTREE_ROOT points at). Store and restore exit codes the
// real primitives cannot be made to produce on demand are injected through `Deps`. Every child call is
// recorded, so a test can assert what never ran. Case names are the ones the spec's rule inventory cites.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, realpathSync, rmSync, chmodSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.join(HERE, "..", "plugin", "skills", "faff", "bin", "faff");
const BUNDLED = path.resolve(HERE, "..", "plugin", "skills", "faff-graft");
const we = require("../plugin/skills/faff/bin/lib/worktree-ensure.js");

const ISSUE = "FAFF-9";
const KEYS = ["issue", "disposition", "mode", "cause", "resume_at", "wt", "branch", "base_ref", "behind", "setup_script", "graft_skill_dir", "resume", "detail", "warnings"].sort();

// --- Fixtures ---

function git(cwd, ...args) {
  const r = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.stderr}`);
  return r.stdout.trim();
}

function faffCli(args, cwd, env) {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd, env, encoding: "utf8" });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

// A main checkout with a bare origin (unless gitOnly) and a worktree root outside the repo.
function fixture({ gitOnly = false } = {}) {
  const parent = realpathSync(mkdtempSync(path.join(tmpdir(), "faff-wt-ensure-")));
  const repo = path.join(parent, "repo");
  const wtroot = path.join(parent, "wtroot");
  const origin = path.join(parent, "origin.git");
  mkdirSync(repo);
  mkdirSync(wtroot);
  git(repo, "init", "-q", "-b", "main");
  git(repo, "config", "user.email", "t@t.test");
  git(repo, "config", "user.name", "t");
  writeFileSync(path.join(repo, "a.txt"), "one\ntwo\nthree\n");
  git(repo, "add", "a.txt");
  git(repo, "commit", "-q", "-m", "init");
  if (!gitOnly) {
    git(parent, "init", "-q", "--bare", origin);
    git(parent, "--git-dir", origin, "symbolic-ref", "HEAD", "refs/heads/main");
    git(repo, "remote", "add", "origin", origin);
    git(repo, "push", "-q", "origin", "main");
  }
  const runDir = path.join(repo, ".faff", "runs", "run-20261101-000000-graft-FAFF-9");
  mkdirSync(runDir, { recursive: true });
  // HOME points inside the fixture, so nothing a run writes can land in the operator's real HOME.
  const home = path.join(parent, "home");
  mkdirSync(home);
  const env = { ...process.env, HOME: home, FAFF_WORKTREE_ROOT: wtroot, SKIP_NPM_PACKAGES_INSTALL: "1" };
  delete env.FAFF_RUN_DIR;
  return { parent, repo, wtroot, origin, runDir, env };
}

function cleanup(fx) {
  rmSync(fx.parent, { recursive: true, force: true });
}

// Real deps for the fixture, with per-call overrides and a call log. An override returns a spawn
// result to replace the real call, or undefined to let it run.
function deps(fx, over = {}, extraEnv = {}) {
  const real = we.realDeps({ ...fx.env, ...extraEnv });
  const calls = [];
  const wrap = (kind) => (...a) => {
    calls.push({ kind, args: a[0], extra: a[1] });
    const o = over[kind] && over[kind](...a);
    return o === undefined ? real[kind](...a) : o;
  };
  return { calls, d: { ...real, faff: wrap("faff"), git: wrap("git"), gitNet: wrap("gitNet"), gitDiffHash: wrap("gitDiffHash"), bash: wrap("bash"), ...(over.graftSkillDir ? { graftSkillDir: over.graftSkillDir } : {}) } };
}

function run(fx, opts = {}, over = {}, extraEnv = {}) {
  const { calls, d } = deps(fx, over, extraEnv);
  const out = we.ensure({
    issue: ISSUE,
    mode: opts.mode ?? "interactive",
    slug: opts.slug ?? "demo",
    trackerBranch: opts.trackerBranch ?? null,
    labels: opts.labels === undefined ? (opts.mode === "autonomous" ? "[]" : null) : opts.labels,
    runDir: opts.runDir === undefined ? (opts.mode === "autonomous" ? fx.runDir : null) : opts.runDir,
    root: fx.repo,
  }, d);
  return { out, calls };
}

const faffCalls = (calls, sub) => calls.filter((c) => c.kind === "faff" && c.args[0] === sub);
const bashCalls = (calls, name) => calls.filter((c) => c.kind === "bash" && path.basename(c.args) === name);
const reply = (status, stdout = "", stderr = "") => ({ status, stdout, stderr });

// A fresh worktree for FAFF-9 made by the command itself.
function freshWorktree(fx) {
  const { out } = run(fx);
  assert.equal(out.disposition, "ready", JSON.stringify(out));
  return out.wt;
}

function rebaseInProgress(wt) {
  return ["rebase-merge", "rebase-apply"].some((d) => existsSync(git(wt, "rev-parse", "--path-format=absolute", "--git-path", d)));
}

// A pushed feature branch with one commit, and its checkpoint hash over the three-dot diff.
function pushedBranch(fx, branch = "FAFF-9-demo", { keepLocal = false } = {}) {
  git(fx.repo, "checkout", "-q", "-b", branch);
  writeFileSync(path.join(fx.repo, "feature.txt"), "built\n");
  git(fx.repo, "add", "feature.txt");
  git(fx.repo, "commit", "-q", "-m", "build");
  const tip = git(fx.repo, "rev-parse", "HEAD");
  git(fx.repo, "push", "-q", "origin", branch);
  git(fx.repo, "checkout", "-q", "main");
  if (!keepLocal) git(fx.repo, "branch", "-q", "-D", branch);
  const diff = spawnSync("git", ["diff", `origin/main...origin/${branch}`], { cwd: fx.repo });
  return { tip, hash: createHash("sha256").update(diff.stdout).digest("hex") };
}

function writeCheckpoint(fx, dir, branch, hash) {
  const r = faffCli(["build-progress", "write", dir, ISSUE, "--build-complete", "--diff-hash", hash, "--branch", branch], fx.repo, fx.env);
  assert.equal(r.status, 0, r.stderr);
  return path.join(dir, ISSUE, "build-progress.json");
}

// A resume store for FAFF-9 stashed by the real CLI, with dialogue rounds when the cause needs them.
function stash(fx, cause, branch, hash) {
  const src = path.join(fx.parent, "stash-run");
  mkdirSync(path.join(src, ISSUE, "build-review"), { recursive: true });
  writeCheckpoint(fx, src, branch, hash);
  const args = ["resume-store", "stash", "--run-dir", src, "--issue", ISSUE, "--cause", cause, "--store-root", path.join(fx.repo, ".faff", "resume")];
  if (cause === "build-review-dialogue") {
    writeFileSync(path.join(src, ISSUE, "build-review", "round-1.json"), "{}");
    writeFileSync(path.join(src, ISSUE, "build-review", "round-2.json"), "{}");
    args.push("--fix-rounds-used", "1", "--rebuttal-rounds-used", "1");
  }
  const r = faffCli(args, fx.repo, fx.env);
  assert.equal(r.status, 0, r.stderr);
  return path.join(fx.repo, ".faff", "resume", ISSUE);
}

function snapshot(dir) {
  const out = {};
  const walk = (d) => {
    for (const name of readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, name.name);
      if (name.isDirectory()) walk(p);
      else out[path.relative(dir, p)] = readFileSync(p, "utf8");
    }
  };
  walk(dir);
  return out;
}

// --- Reuse (rows 1-15) ---

test("existing fresh worktree is reused", () => {
  const fx = fixture();
  try {
    const wt = freshWorktree(fx);
    const { out, calls } = run(fx);
    assert.equal(out.disposition, "ready");
    assert.equal(out.mode, "reused");
    assert.equal(out.cause, "worktree-fresh");
    assert.equal(out.resume_at, "existing");
    assert.equal(out.wt, wt);
    assert.equal(out.base_ref, "origin/main");
    assert.equal(out.behind, 0);
    assert.equal(faffCalls(calls, "worktree-check").length, 1);
    assert.equal(bashCalls(calls, "setup-worktree.sh").length, 0);
  } finally { cleanup(fx); }
});

test("reused branch mismatch warns", () => {
  const fx = fixture();
  try {
    git(fx.repo, "worktree", "add", "-q", "-b", "FAFF-9-other", path.join(fx.wtroot, "FAFF-9-other"), "origin/main");
    const { out } = run(fx);
    assert.equal(out.mode, "reused");
    assert.equal(out.branch, "FAFF-9-other");
    assert.ok(out.warnings.some((w) => w.includes("FAFF-9-other") && w.includes("FAFF-9-demo")), JSON.stringify(out.warnings));
  } finally { cleanup(fx); }
});

test("stale worktree rebases cleanly", () => {
  const fx = fixture();
  try {
    const wt = freshWorktree(fx);
    writeFileSync(path.join(fx.repo, "b.txt"), "new\n");
    git(fx.repo, "add", "b.txt");
    git(fx.repo, "commit", "-q", "-m", "main moves");
    git(fx.repo, "push", "-q", "origin", "main");
    const mainTip = git(fx.repo, "rev-parse", "HEAD");
    const { out } = run(fx, { mode: "autonomous" });
    assert.equal(out.disposition, "ready");
    assert.equal(out.mode, "rebased");
    assert.equal(out.cause, "stale-rebased");
    assert.equal(out.resume_at, "existing");
    assert.equal(out.behind, 1);
    assert.equal(spawnSync("git", ["-C", wt, "merge-base", "--is-ancestor", mainTip, "HEAD"]).status, 0);
  } finally { cleanup(fx); }
});

function conflicted(fx) {
  const wt = freshWorktree(fx);
  writeFileSync(path.join(wt, "a.txt"), "one\nBRANCH\nthree\n");
  git(wt, "commit", "-q", "-am", "branch edit");
  writeFileSync(path.join(fx.repo, "a.txt"), "one\nMAIN\nthree\n");
  git(fx.repo, "commit", "-q", "-am", "main edit");
  git(fx.repo, "push", "-q", "origin", "main");
  return wt;
}

test("autonomous rebase conflict aborts and parks", () => {
  const fx = fixture();
  try {
    const wt = conflicted(fx);
    const { out } = run(fx, { mode: "autonomous" });
    assert.equal(out.disposition, "parked");
    assert.equal(out.cause, "rebase-conflict");
    assert.equal(out.wt, wt);
    assert.deepEqual(Object.keys(out.detail).sort(), ["base_ref", "behind", "worktree_path"]);
    assert.equal(rebaseInProgress(wt), false);
  } finally { cleanup(fx); }
});

test("interactive rebase conflict hands over", () => {
  const fx = fixture();
  try {
    const wt = conflicted(fx);
    const { out } = run(fx);
    assert.equal(out.disposition, "hand-over");
    assert.equal(out.cause, "rebase-conflict");
    assert.equal(rebaseInProgress(wt), true);
  } finally { cleanup(fx); }
});

test("no worktree creates fresh", () => {
  const fx = fixture();
  try {
    const { out } = run(fx);
    assert.equal(out.disposition, "ready");
    assert.equal(out.mode, "fresh");
    assert.equal(out.cause, "no-worktree");
    assert.equal(out.resume_at, "start");
    assert.equal(out.branch, "FAFF-9-demo");
    assert.equal(out.wt, path.join(fx.wtroot, "FAFF-9-demo"));
    assert.equal(git(out.wt, "branch", "--show-current"), "FAFF-9-demo");
  } finally { cleanup(fx); }
});

test("clobbered worktree heals and is reused", () => {
  const fx = fixture();
  try {
    const wt = freshWorktree(fx);
    const admin = path.join(fx.repo, ".git", "worktrees");
    for (const id of readdirSync(admin)) rmSync(path.join(admin, id), { recursive: true, force: true });
    const { out, calls } = run(fx);
    assert.equal(out.disposition, "ready", JSON.stringify(out));
    assert.equal(out.mode, "healed");
    assert.equal(out.cause, "clobbered-healed");
    assert.equal(out.resume_at, "existing");
    assert.equal(out.wt, wt);
    assert.equal(faffCalls(calls, "worktree-heal").length, 1);
    assert.equal(faffCalls(calls, "worktree-check").length, 2);
  } finally { cleanup(fx); }
});

test("heal failure parks or hands over", () => {
  const fx = fixture();
  try {
    const clob = JSON.stringify({ issue: ISSUE, reason: "clobbered-recoverable", worktree_path: "/x/FAFF-9-demo" });
    const over = { faff: (a) => (a[0] === "worktree-check" ? reply(2, clob) : a[0] === "worktree-heal" ? reply(1, "{}") : undefined) };
    const auto = run(fx, { mode: "autonomous" }, over).out;
    assert.equal(auto.disposition, "parked");
    assert.equal(auto.cause, "heal-failed");
    assert.equal(auto.detail.worktree_path, "/x/FAFF-9-demo");
    assert.equal(run(fx, {}, over).out.disposition, "hand-over");
    // A heal that succeeds but whose re-check is exit 2 again is heal-failed, never a loop.
    let checks = 0;
    const again = { faff: (a) => (a[0] === "worktree-check" ? (checks++, reply(2, clob)) : a[0] === "worktree-heal" ? reply(0, JSON.stringify({ worktree_path: "/x/FAFF-9-demo" })) : undefined) };
    const r = run(fx, { mode: "autonomous" }, again);
    assert.equal(r.out.cause, "heal-failed");
    assert.equal(checks, 2);
    assert.equal(bashCalls(r.calls, "setup-worktree.sh").length, 0);
  } finally { cleanup(fx); }
});

test("uncertifiable never fresh-creates", () => {
  const fx = fixture();
  try {
    for (const reason of ["ambiguous-match", "no-branch", "base-unresolvable", "unreadable-behind", "git-unavailable"]) {
      const over = { faff: (a) => (a[0] === "worktree-check" ? reply(2, JSON.stringify({ issue: ISSUE, error: "x", reason })) : undefined) };
      for (const mode of ["autonomous", "interactive"]) {
        const { out, calls } = run(fx, { mode }, over);
        assert.equal(out.disposition, mode === "autonomous" ? "parked" : "hand-over", reason);
        assert.equal(out.cause, `uncertifiable:${reason}`);
        assert.equal(out.wt, null);
        assert.deepEqual(out.detail, { reason });
        assert.equal(bashCalls(calls, "setup-worktree.sh").length, 0, reason);
        assert.equal(faffCalls(calls, "build-progress").length, 0, reason);
      }
    }
    assert.deepEqual(readdirSync(fx.wtroot), []);
  } finally { cleanup(fx); }
});

// --- Resume from a checkpoint (rows 16-23) ---

test("interactive never resumes", () => {
  const fx = fixture();
  try {
    // The checkpoint and store name a pushed branch other than the one a fresh create makes, so the
    // FAFF-1454 remote-branch refusal does not fire and the fresh create is observable.
    const { hash } = pushedBranch(fx, "FAFF-9-other");
    writeCheckpoint(fx, fx.runDir, "FAFF-9-other", hash);
    stash(fx, "review-outage", "FAFF-9-other", hash);
    const { out, calls } = run(fx, { mode: "interactive", runDir: fx.runDir, labels: JSON.stringify(["faff-awaiting-review"]) });
    assert.equal(out.mode, "fresh");
    assert.equal(out.cause, "no-worktree");
    assert.equal(faffCalls(calls, "build-progress").length, 0);
    assert.equal(faffCalls(calls, "resume-store").length, 0);
  } finally { cleanup(fx); }
});

test("no checkpoint, no hold creates fresh", () => {
  const fx = fixture();
  try {
    const { out, calls } = run(fx, { mode: "autonomous" });
    assert.equal(out.mode, "fresh");
    assert.equal(out.cause, "no-worktree");
    assert.equal(faffCalls(calls, "build-progress").length, 1);
    assert.equal(faffCalls(calls, "resume-store").length, 0);
    assert.deepEqual(out.warnings, []);
  } finally { cleanup(fx); }
});

test("checkpoint match resumes", () => {
  const fx = fixture();
  try {
    const { tip, hash } = pushedBranch(fx);
    writeCheckpoint(fx, fx.runDir, "FAFF-9-demo", hash);
    const { out } = run(fx, { mode: "autonomous" });
    assert.equal(out.disposition, "ready", JSON.stringify(out));
    assert.equal(out.mode, "resumed");
    assert.equal(out.cause, "checkpoint-match");
    assert.equal(out.resume_at, "gate");
    assert.equal(out.wt, path.join(fx.wtroot, "FAFF-9-demo"));
    assert.equal(out.branch, "FAFF-9-demo");
    assert.equal(git(out.wt, "rev-parse", "HEAD"), tip);
  } finally { cleanup(fx); }
});

test("recreate path flattens slashes under the resolved root", () => {
  const fx = fixture();
  try {
    const { tip, hash } = pushedBranch(fx, "team/FAFF-9-demo");
    writeCheckpoint(fx, fx.runDir, "team/FAFF-9-demo", hash);
    const { out } = run(fx, { mode: "autonomous" });
    assert.equal(out.mode, "resumed", JSON.stringify(out));
    assert.equal(out.wt, path.join(fx.wtroot, "team-FAFF-9-demo"));
    assert.equal(out.branch, "team/FAFF-9-demo");
    assert.equal(git(out.wt, "rev-parse", "HEAD"), tip);
  } finally { cleanup(fx); }
});

test("git-only checkpoint match resumes", () => {
  const fx = fixture({ gitOnly: true });
  try {
    git(fx.repo, "checkout", "-q", "-b", "FAFF-9-demo");
    writeFileSync(path.join(fx.repo, "feature.txt"), "built\n");
    git(fx.repo, "add", "feature.txt");
    git(fx.repo, "commit", "-q", "-m", "build");
    const tip = git(fx.repo, "rev-parse", "HEAD");
    git(fx.repo, "checkout", "-q", "main");
    const diff = spawnSync("git", ["diff", "main...FAFF-9-demo"], { cwd: fx.repo });
    writeCheckpoint(fx, fx.runDir, "FAFF-9-demo", createHash("sha256").update(diff.stdout).digest("hex"));
    const { out } = run(fx, { mode: "autonomous" });
    assert.equal(out.mode, "resumed", JSON.stringify(out));
    assert.equal(out.base_ref, "main");
    assert.equal(git(out.wt, "rev-parse", "HEAD"), tip);
  } finally { cleanup(fx); }
});

test("resume base failure parks", () => {
  const fx = fixture();
  try {
    const { hash } = pushedBranch(fx);
    writeCheckpoint(fx, fx.runDir, "FAFF-9-demo", hash);
    const over = { bash: (script) => (path.basename(script) === "remote-diff-base.sh" ? reply(1, "", "no base\n") : undefined) };
    const { out, calls } = run(fx, { mode: "autonomous" }, over);
    assert.equal(out.disposition, "parked");
    assert.equal(out.cause, "resume-base-unresolvable");
    assert.equal(bashCalls(calls, "setup-worktree.sh").length, 0);
  } finally { cleanup(fx); }
});

test("diverged local branch parks", () => {
  const fx = fixture();
  try {
    const { hash } = pushedBranch(fx, "FAFF-9-demo", { keepLocal: true });
    git(fx.repo, "checkout", "-q", "FAFF-9-demo");
    writeFileSync(path.join(fx.repo, "local.txt"), "unpushed\n");
    git(fx.repo, "add", "local.txt");
    git(fx.repo, "commit", "-q", "-m", "local only");
    const localTip = git(fx.repo, "rev-parse", "HEAD");
    git(fx.repo, "checkout", "-q", "main");
    writeCheckpoint(fx, fx.runDir, "FAFF-9-demo", hash);
    const { out } = run(fx, { mode: "autonomous" });
    assert.equal(out.disposition, "parked");
    assert.equal(out.cause, "resume-branch-diverged");
    assert.equal(git(fx.repo, "rev-parse", "FAFF-9-demo"), localTip, "the local branch is never reset");
  } finally { cleanup(fx); }
});

test("failed recreate parks", () => {
  const fx = fixture();
  try {
    const { hash } = pushedBranch(fx);
    writeCheckpoint(fx, fx.runDir, "FAFF-9-demo", hash);
    mkdirSync(path.join(fx.wtroot, "FAFF-9-demo"));
    writeFileSync(path.join(fx.wtroot, "FAFF-9-demo", "squatter.txt"), "x\n");
    const { out } = run(fx, { mode: "autonomous" });
    assert.equal(out.disposition, "parked");
    assert.equal(out.cause, "resume-recreate-failed");
    assert.equal(out.wt, path.join(fx.wtroot, "FAFF-9-demo"));
  } finally { cleanup(fx); }
});

test("recreate reuses its own earlier worktree", () => {
  const fx = fixture();
  try {
    // A recorded branch without the issue-id token: worktree-check cannot match the recreated worktree.
    const { tip, hash } = pushedBranch(fx, "legacy-demo");
    writeCheckpoint(fx, fx.runDir, "legacy-demo", hash);
    const first = run(fx, { mode: "autonomous" }).out;
    assert.equal(first.mode, "resumed", JSON.stringify(first));
    const second = run(fx, { mode: "autonomous" });
    assert.equal(second.out.mode, "resumed", JSON.stringify(second.out));
    assert.equal(second.out.wt, first.wt);
    assert.equal(git(second.out.wt, "rev-parse", "HEAD"), tip);
    assert.equal(second.calls.filter((c) => c.kind === "git" && c.args[0] === "worktree" && c.args[1] === "add").length, 0);
  } finally { cleanup(fx); }
});

test("checkpoint mismatch creates fresh", () => {
  const fx = fixture();
  try {
    pushedBranch(fx, "FAFF-9-other");
    const file = writeCheckpoint(fx, fx.runDir, "FAFF-9-other", "0".repeat(64));
    const before = readFileSync(file, "utf8");
    const { out } = run(fx, { mode: "autonomous" });
    assert.equal(out.mode, "fresh");
    assert.equal(out.cause, "checkpoint-mismatch");
    assert.equal(out.resume_at, "start");
    assert.equal(readFileSync(file, "utf8"), before, "the checkpoint is never modified");
  } finally { cleanup(fx); }
});

// --- Resume from the store (rows 24-36) ---

test("unlabelled store warns", () => {
  const fx = fixture();
  try {
    const store = stash(fx, "review-outage", "FAFF-9-demo", "0".repeat(64));
    const { out, calls } = run(fx, { mode: "autonomous", labels: "[]" });
    assert.equal(out.mode, "fresh");
    assert.equal(out.cause, "no-worktree");
    assert.equal(out.detail.store_path, store);
    assert.ok(out.warnings.some((w) => w.includes(store)), JSON.stringify(out.warnings));
    assert.equal(faffCalls(calls, "resume-store").length, 0);
  } finally { cleanup(fx); }
});

test("custom prefix hold label", () => {
  const fx = fixture();
  try {
    mkdirSync(path.join(fx.repo, ".faff"), { recursive: true });
    writeFileSync(path.join(fx.repo, ".faff", "config.yaml"), "tracking:\n  label_prefix: sd\n");
    // The adjudication role under the configured prefix is a hold: with no store it needs a human.
    const held = run(fx, { mode: "autonomous", labels: JSON.stringify(["sd-awaiting-adjudication"]) }).out;
    assert.equal(held.disposition, "needs-human", JSON.stringify(held));
    assert.equal(held.cause, "store-missing");
    // The review role too, by role rather than the literal default name.
    assert.equal(run(fx, { mode: "autonomous", labels: JSON.stringify(["sd-awaiting-review"]) }).out.cause, "store-missing");
    // The default-prefix name is not a hold under the sd prefix.
    assert.equal(run(fx, { mode: "autonomous", labels: JSON.stringify(["faff-awaiting-review"]) }).out.mode, "fresh");
  } finally { cleanup(fx); }
});

test("hold with missing store needs human", () => {
  const fx = fixture();
  try {
    const { out, calls } = run(fx, { mode: "autonomous", labels: JSON.stringify(["faff-awaiting-review"]) });
    assert.equal(out.disposition, "needs-human");
    assert.equal(out.cause, "store-missing");
    assert.equal(out.mode, null);
    assert.equal(bashCalls(calls, "setup-worktree.sh").length, 0);
    assert.deepEqual(readdirSync(fx.wtroot), [], "no worktree was created");
  } finally { cleanup(fx); }
});

test("store mismatch creates fresh, store kept", () => {
  const fx = fixture();
  try {
    pushedBranch(fx, "FAFF-9-other");
    const store = stash(fx, "review-outage", "FAFF-9-other", "0".repeat(64));
    const before = snapshot(store);
    const { out, calls } = run(fx, { mode: "autonomous", labels: JSON.stringify(["faff-awaiting-review"]) });
    assert.equal(out.mode, "fresh");
    assert.equal(out.cause, "store-mismatch");
    assert.deepEqual(snapshot(store), before, "the store is left in place, unmodified");
    assert.equal(faffCalls(calls, "resume-store").length, 0);
  } finally { cleanup(fx); }
});

test("store restore resumes", () => {
  const fx = fixture();
  try {
    const { tip, hash } = pushedBranch(fx);
    stash(fx, "review-outage", "FAFF-9-demo", hash);
    const { out } = run(fx, { mode: "autonomous", labels: JSON.stringify(["faff-awaiting-review"]) });
    assert.equal(out.disposition, "ready", JSON.stringify(out));
    assert.equal(out.mode, "resumed-from-store");
    assert.equal(out.cause, "store-restored");
    assert.equal(out.resume_at, "gate");
    assert.equal(out.resume.cause, "review-outage");
    assert.equal(git(out.wt, "rev-parse", "HEAD"), tip);
    assert.ok(existsSync(path.join(fx.runDir, ISSUE, "build-progress.json")), "restore copied the store into the run dir");
  } finally { cleanup(fx); }
});

test("dialogue-cause store resumes at review", () => {
  const fx = fixture();
  try {
    const { hash } = pushedBranch(fx);
    stash(fx, "build-review-dialogue", "FAFF-9-demo", hash);
    const read = faffCli(["resume-store", "read", "--issue", ISSUE, "--store-root", path.join(fx.repo, ".faff", "resume")], fx.repo, fx.env);
    const { out } = run(fx, { mode: "autonomous", labels: JSON.stringify(["faff-awaiting-adjudication"]) });
    assert.equal(out.mode, "resumed-from-store", JSON.stringify(out));
    assert.equal(out.resume_at, "review");
    assert.equal(out.resume.cause, "build-review-dialogue");
    assert.deepEqual(out.resume.dialogue, JSON.parse(read.stdout).dialogue);
  } finally { cleanup(fx); }
});

test("judge-stage store resumes at review", () => {
  const fx = fixture();
  try {
    const { hash } = pushedBranch(fx);
    stash(fx, "review-outage", "FAFF-9-demo", hash);
    const dialogue = { hold_count: 2, next_round: 3, fix_rounds_used: 1, rebuttal_rounds_used: 1, stage: "judge" };
    const over = { faff: (a) => (a[0] === "resume-store" ? reply(0, JSON.stringify({ cause: "build-review-dialogue", dialogue })) : undefined) };
    const { out } = run(fx, { mode: "autonomous", labels: JSON.stringify(["faff-awaiting-adjudication"]) }, over);
    assert.equal(out.resume_at, "review");
    assert.deepEqual(out.resume.dialogue, dialogue, "the dialogue object is carried verbatim");
  } finally { cleanup(fx); }
});

test("store restore failure needs human", () => {
  const fx = fixture();
  try {
    const { hash } = pushedBranch(fx);
    stash(fx, "review-outage", "FAFF-9-demo", hash);
    for (const code of [1, 2, 3]) {
      const over = { faff: (a) => (a[0] === "resume-store" ? reply(code, "", `faff resume-store restore: broken ${code}\nmore\n`) : undefined) };
      const { out, calls } = run(fx, { mode: "autonomous", labels: JSON.stringify(["faff-awaiting-review"]) }, over);
      assert.equal(out.disposition, "needs-human");
      assert.equal(out.cause, `store-restore-failed:${code}`);
      assert.deepEqual(out.detail, { exit: code, stderr: `faff resume-store restore: broken ${code}` });
      assert.equal(bashCalls(calls, "setup-worktree.sh").length, 0);
    }
  } finally { cleanup(fx); }
});

test("store busy is claimed-by-peer", () => {
  const fx = fixture();
  try {
    const { hash } = pushedBranch(fx);
    stash(fx, "review-outage", "FAFF-9-demo", hash);
    const over = { faff: (a) => (a[0] === "resume-store" ? reply(4, "", "busy\n") : undefined) };
    const { out } = run(fx, { mode: "autonomous", labels: JSON.stringify(["faff-awaiting-review"]) }, over);
    assert.equal(out.disposition, "claimed-by-peer");
    assert.equal(out.cause, "store-busy");
  } finally { cleanup(fx); }
});

test("a failed or overrun fetch parks the recreate and warns on the stale path", () => {
  const fx = fixture();
  try {
    const { hash } = pushedBranch(fx);
    writeCheckpoint(fx, fx.runDir, "FAFF-9-demo", hash);
    const over = { gitNet: (a) => (a[0] === "fetch" ? reply(null, "", "killed after the network bound\n") : undefined) };
    const { out } = run(fx, { mode: "autonomous" }, over);
    assert.equal(out.disposition, "parked");
    assert.equal(out.cause, "resume-recreate-failed");
    assert.equal(out.detail.stage, "fetch");
    assert.deepEqual(readdirSync(fx.wtroot), [], "no worktree was added after the failed fetch");
  } finally { cleanup(fx); }
  const fx2 = fixture();
  try {
    freshWorktree(fx2);
    writeFileSync(path.join(fx2.repo, "b.txt"), "new\n");
    git(fx2.repo, "add", "b.txt");
    git(fx2.repo, "commit", "-q", "-m", "main moves");
    git(fx2.repo, "push", "-q", "origin", "main");
    const over = { gitNet: (a) => (a[0] === "-C" && a[2] === "fetch" ? reply(128, "", "unreachable\n") : undefined) };
    const { out } = run(fx2, { mode: "autonomous" }, over);
    assert.equal(out.mode, "rebased", JSON.stringify(out));
    assert.ok(out.warnings.some((w) => w.includes("git fetch") && w.includes("failed")), JSON.stringify(out.warnings));
  } finally { cleanup(fx2); }
});

test("fetches run under the network bound", () => {
  const fx = fixture();
  try {
    const d = we.realDeps({ ...fx.env, FAFF_GIT_NET_TIMEOUT: "1", GIT_SSH_COMMAND: "" });
    git(fx.repo, "remote", "set-url", "origin", "ssh://git@192.0.2.1/x.git");
    const t0 = Date.now();
    const r = d.gitNet(["fetch", "origin"], fx.repo);
    assert.notEqual(r.status, 0);
    assert.ok(Date.now() - t0 < 15000, "a black-holed origin fails within the bound, never hangs");
  } finally { cleanup(fx); }
});

test("an unparseable restore record needs a human, never a silent gate", () => {
  const fx = fixture();
  try {
    const { hash } = pushedBranch(fx);
    stash(fx, "build-review-dialogue", "FAFF-9-demo", hash);
    const over = { faff: (a) => (a[0] === "resume-store" ? reply(0, "not json\n") : undefined) };
    const { out, calls } = run(fx, { mode: "autonomous", labels: JSON.stringify(["faff-awaiting-adjudication"]) }, over);
    assert.equal(out.disposition, "needs-human");
    assert.equal(out.cause, "store-restore-failed:0");
    assert.equal(calls.filter((c) => c.kind === "git" && c.args[0] === "worktree" && c.args[1] === "add").length, 0);
  } finally { cleanup(fx); }
});

// --- Branch naming and provisioning (rows 37-46, 52) ---

test("conventions cache written", () => {
  const fx = fixture();
  try {
    run(fx);
    assert.ok(existsSync(path.join(fx.repo, ".faff", "conventions.json")));
  } finally { cleanup(fx); }
});

test("branch naming per scheme", () => {
  const scheme = (s) => ({ faff: (a) => (a[0] === "conventions" && a[1] === "get" ? reply(0, `${s}\n`) : undefined) });
  for (const [s, hint, want, wantDir] of [
    ["issue-slug", "faff-9-ignored", "FAFF-9-demo", "FAFF-9-demo"],
    ["slash-scoped", null, "feature/FAFF-9-demo", "feature-FAFF-9-demo"],
    ["tracker-hint", "alec/faff-9-from-linear", "alec/faff-9-from-linear", "alec-faff-9-from-linear"],
    ["tracker-hint", null, "FAFF-9-demo", "FAFF-9-demo"],
  ]) {
    const fx = fixture();
    try {
      const { out } = run(fx, { trackerBranch: hint }, scheme(s));
      assert.equal(out.disposition, "ready", `${s}: ${JSON.stringify(out)}`);
      assert.equal(out.branch, want, s);
      assert.equal(out.wt, path.join(fx.wtroot, wantDir), s);
      assert.deepEqual(out.warnings, [], s);
    } finally { cleanup(fx); }
  }
});

test("tracker hint without issue id falls back", () => {
  const fx = fixture();
  try {
    const over = { faff: (a) => (a[0] === "conventions" && a[1] === "get" ? reply(0, "tracker-hint\n") : undefined) };
    const { out } = run(fx, { trackerBranch: "some-feature" }, over);
    assert.equal(out.branch, "FAFF-9-demo");
    assert.ok(out.warnings.some((w) => w.includes("does not carry the issue id")), JSON.stringify(out.warnings));
    // A token embedded in a longer number is not the issue id.
    assert.equal(run(fx, { trackerBranch: "faff-90-other" }, over).out.branch, "FAFF-9-demo");
  } finally { cleanup(fx); }
});

test("invalid tracker hint falls back", () => {
  const fx = fixture();
  try {
    const over = { faff: (a) => (a[0] === "conventions" && a[1] === "get" ? reply(0, "tracker-hint\n") : undefined) };
    const { out } = run(fx, { trackerBranch: "faff-9..bad" }, over);
    assert.equal(out.branch, "FAFF-9-demo");
    assert.ok(out.warnings.some((w) => w.includes("not a valid branch name")), JSON.stringify(out.warnings));
  } finally { cleanup(fx); }
});

test("non-kebab slug exits 2", () => {
  const fx = fixture();
  try {
    for (const slug of ["Demo", "demo_x", "a/b", "-demo", "demo-"]) {
      const r = faffCli(["worktree", "ensure", "--issue", ISSUE, "--mode", "interactive", "--slug", slug, "--root", fx.repo, "--json"], fx.repo, fx.env);
      assert.equal(r.status, 2, slug);
    }
    assert.deepEqual(readdirSync(fx.wtroot), []);
  } finally { cleanup(fx); }
});

test("bundled script used", () => {
  const fx = fixture();
  try {
    const { out, calls } = run(fx);
    assert.equal(out.setup_script, "bundled");
    assert.equal(bashCalls(calls, "setup-worktree.sh")[0].args, path.join(BUNDLED, "setup-worktree.sh"));
  } finally { cleanup(fx); }
});

test("project wrapper preferred", () => {
  const fx = fixture();
  try {
    mkdirSync(path.join(fx.repo, "scripts"));
    const wrapper = path.join(fx.repo, "scripts", "setup-worktree.sh");
    writeFileSync(wrapper, `#!/usr/bin/env bash\nexec bash ${JSON.stringify(path.join(BUNDLED, "setup-worktree.sh"))} "$@"\n`);
    const { out, calls } = run(fx);
    assert.equal(out.disposition, "ready", JSON.stringify(out));
    assert.equal(out.setup_script, "project");
    assert.equal(bashCalls(calls, "setup-worktree.sh")[0].args, wrapper);
    assert.equal(out.graft_skill_dir, BUNDLED, "graft_skill_dir stays the bundled dir");
  } finally { cleanup(fx); }
});

test("missing script parks or hands over", () => {
  const fx = fixture();
  try {
    const empty = mkdtempSync(path.join(fx.parent, "no-graft-"));
    const auto = run(fx, { mode: "autonomous" }, { graftSkillDir: empty }).out;
    assert.equal(auto.disposition, "parked");
    assert.equal(auto.cause, "setup-script-unresolvable");
    assert.equal(run(fx, {}, { graftSkillDir: empty }).out.disposition, "hand-over");
  } finally { cleanup(fx); }
});

test("failed provision parks or hands over", () => {
  const fx = fixture();
  try {
    for (const [status, stdout] of [[1, "/some/path\n"], [0, ""], [0, "\n\n"]]) {
      const over = { bash: (script) => (path.basename(script) === "setup-worktree.sh" ? reply(status, stdout) : undefined) };
      const auto = run(fx, { mode: "autonomous" }, over).out;
      assert.equal(auto.disposition, "parked");
      assert.equal(auto.cause, "setup-failed");
      assert.equal(auto.detail.exit, status);
      assert.equal(auto.detail.setup_log, path.join(fx.wtroot, "setup.log"));
      assert.equal(run(fx, {}, over).out.disposition, "hand-over");
    }
  } finally { cleanup(fx); }
});

test("the provisioner resolves the same worktree root with no faff on PATH", () => {
  const fx = fixture();
  try {
    // Only git, bash and node stay reachable, so setup-worktree.sh can find faff only through the
    // command's own bin dir.
    const keep = new Set(["git", "bash", "node", "sh", "date", "tr", "basename", "dirname", "mkdir", "cat", "sed", "head", "tail", "grep", "env", "timeout", "gtimeout", "ssh", "cp", "rm", "find", "ls", "printf", "awk", "cut", "wc", "sleep", "mktemp", "uname"]);
    const bin = mkdtempSync(path.join(fx.parent, "bin-"));
    for (const name of keep) {
      const r = spawnSync("sh", ["-c", `command -v ${name}`], { encoding: "utf8" });
      const target = r.stdout.trim();
      if (r.status === 0 && target.startsWith("/")) spawnSync("ln", ["-s", target, path.join(bin, name)]);
    }
    const env = { ...fx.env, PATH: bin };
    delete env.CLAUDE_PLUGIN_ROOT;
    assert.notEqual(spawnSync("sh", ["-c", "command -v faff"], { env, encoding: "utf8" }).status, 0, "fixture invariant: faff is not on PATH");
    const d = { ...we.realDeps(env) };
    const out = we.ensure({ issue: ISSUE, mode: "autonomous", slug: "demo", trackerBranch: null, labels: "[]", runDir: fx.runDir, root: fx.repo }, d);
    assert.equal(out.disposition, "ready", JSON.stringify(out));
    assert.equal(out.wt, path.join(fx.wtroot, "FAFF-9-demo"));
  } finally { cleanup(fx); }
});

test("a symlink at the recreate path never registers a worktree outside the root", () => {
  for (const dangling of [false, true]) {
    const fx = fixture();
    try {
      const { hash } = pushedBranch(fx);
      writeCheckpoint(fx, fx.runDir, "FAFF-9-demo", hash);
      const outside = path.join(fx.parent, "outside-target");
      if (!dangling) mkdirSync(outside);
      symlinkSync(outside, path.join(fx.wtroot, "FAFF-9-demo"));
      const { out, calls } = run(fx, { mode: "autonomous" });
      assert.equal(out.disposition, "parked", JSON.stringify(out));
      assert.equal(out.cause, "resume-recreate-failed");
      assert.equal(out.detail.reason, "path is a symlink");
      assert.equal(calls.filter((c) => c.kind === "git" && c.args[0] === "worktree" && c.args[1] === "add").length, 0, `dangling=${dangling}`);
      const registered = git(fx.repo, "worktree", "list", "--porcelain").split("\n").filter((l) => l.startsWith("worktree ")).length;
      assert.equal(registered, 1, "only the main checkout is registered");
    } finally { cleanup(fx); }
  }
});

test("a failed rebase --abort is never a clean park", () => {
  const fx = fixture();
  try {
    const wt = conflicted(fx);
    const over = { git: (a) => (a[0] === "-C" && a[2] === "rebase" && a[3] === "--abort" ? reply(1, "", "fatal: could not abort\n") : undefined) };
    const { out } = run(fx, { mode: "autonomous" }, over);
    assert.equal(out.disposition, "needs-human");
    assert.equal(out.cause, "rebase-abort-failed");
    assert.equal(out.wt, wt);
    assert.equal(out.detail.abort_exit, 1);
    assert.equal(out.detail.abort_stderr, "fatal: could not abort");
  } finally { cleanup(fx); }
});

test("base_ref is populated on every fresh create", () => {
  const fx = fixture();
  try {
    assert.equal(run(fx).out.base_ref, "origin/main", "plain fresh create");
  } finally { cleanup(fx); }
  const fx2 = fixture();
  try {
    pushedBranch(fx2, "FAFF-9-other");
    writeCheckpoint(fx2, fx2.runDir, "FAFF-9-other", "0".repeat(64));
    const out = run(fx2, { mode: "autonomous" }).out;
    assert.equal(out.cause, "checkpoint-mismatch");
    assert.equal(out.base_ref, "origin/main", "fresh create after a mismatch");
  } finally { cleanup(fx2); }
  const fx3 = fixture();
  try {
    const tip = git(fx3.repo, "rev-parse", "origin/main");
    const out = run(fx3, {}, {}, { FAFF_WORKTREE_BASE_REF: tip }).out;
    assert.equal(out.base_ref, tip, "a pinned stack base is reported as given");
  } finally { cleanup(fx3); }
  const fx4 = fixture();
  try {
    pushedBranch(fx4, "FAFF-9-other");
    writeCheckpoint(fx4, fx4.runDir, "FAFF-9-other", "0".repeat(64));
    const tip = git(fx4.repo, "rev-parse", "origin/main");
    const out = run(fx4, { mode: "autonomous" }, {}, { FAFF_WORKTREE_BASE_REF: tip }).out;
    assert.equal(out.cause, "checkpoint-mismatch");
    assert.equal(out.base_ref, tip, "after a mismatch, the pinned base the script branched from is reported");
  } finally { cleanup(fx4); }
});

test("the provisioner PATH never gains an empty entry", () => {
  const bin = path.dirname(CLI);
  assert.equal(we.provisionerPath(undefined), bin);
  assert.equal(we.provisionerPath(""), bin);
  assert.equal(we.provisionerPath("/usr/bin::/bin:"), [bin, "/usr/bin", "/bin"].join(path.delimiter));
});

test("graft_skill_dir is the bundled dir", () => {
  const fx = fixture();
  try {
    assert.equal(we.GRAFT_SKILL_DIR, BUNDLED);
    assert.ok(existsSync(path.join(we.GRAFT_SKILL_DIR, "remote-diff-base.sh")));
    const over = { faff: (a) => (a[0] === "worktree-check" ? reply(2, JSON.stringify({ reason: "no-branch" })) : undefined) };
    assert.equal(run(fx, {}, over).out.graft_skill_dir, BUNDLED, "set on a non-ready result too");
    assert.equal(run(fx).out.graft_skill_dir, BUNDLED);
  } finally { cleanup(fx); }
});

// --- Existence and the root assert (rows 47-51) ---

function outsideWorktree(fx) {
  const elsewhere = path.join(fx.parent, "elsewhere", "FAFF-9-demo");
  git(fx.repo, "worktree", "add", "-q", "-b", "FAFF-9-demo", elsewhere, "origin/main");
  return elsewhere;
}

test("worktree outside root parks", () => {
  const fx = fixture();
  try {
    const elsewhere = outsideWorktree(fx);
    const { out } = run(fx, { mode: "autonomous" });
    assert.equal(out.disposition, "parked");
    assert.equal(out.cause, "root-outside");
    assert.equal(out.wt, elsewhere);
    assert.equal(out.detail.resolved_root, fx.wtroot);
    assert.equal(out.detail.actual, elsewhere);
  } finally { cleanup(fx); }
});

test("interactive outside root warns", () => {
  const fx = fixture();
  try {
    const elsewhere = outsideWorktree(fx);
    const { out } = run(fx);
    assert.equal(out.disposition, "ready");
    assert.equal(out.mode, "reused");
    assert.equal(out.cause, "worktree-fresh");
    assert.equal(out.resume_at, "existing");
    assert.equal(out.detail.actual, elsewhere);
    assert.ok(out.warnings.some((w) => w.includes("not under the resolved root")), JSON.stringify(out.warnings));
  } finally { cleanup(fx); }
});

test("root assert tooling failure warns", () => {
  const fx = fixture();
  try {
    const over = { git: (a) => (a[0] === "-C" && a[2] === "rev-parse" && a[3] === "--show-toplevel" && a[1] !== fx.repo ? reply(128, "", "boom") : undefined) };
    const { out } = run(fx, { mode: "autonomous" }, over);
    assert.equal(out.disposition, "ready", JSON.stringify(out));
    assert.ok(out.warnings.some((w) => w.startsWith("root assert skipped")), JSON.stringify(out.warnings));
  } finally { cleanup(fx); }
});

test("missing worktree path refuses", () => {
  const fx = fixture();
  try {
    const ghost = path.join(fx.wtroot, "ghost");
    const over = { bash: (script) => (path.basename(script) === "setup-worktree.sh" ? reply(0, `log line\n${ghost}\n`) : undefined) };
    const auto = run(fx, { mode: "autonomous" }, over).out;
    assert.equal(auto.disposition, "parked");
    assert.equal(auto.cause, "worktree-missing");
    assert.equal(auto.wt, ghost);
    assert.equal(run(fx, {}, over).out.disposition, "hand-over");
  } finally { cleanup(fx); }
});

// --- Invocation, output shape and scope ---

test("bad invocations exit 2 before anything runs", () => {
  const fx = fixture();
  try {
    const cli = (...a) => faffCli(["worktree", "ensure", "--root", fx.repo, "--json", ...a], fx.repo, fx.env);
    assert.equal(cli("--mode", "interactive", "--slug", "demo").status, 2, "missing --issue");
    assert.equal(cli("--issue", ISSUE, "--slug", "demo").status, 2, "missing --mode");
    assert.equal(cli("--issue", ISSUE, "--mode", "interactive").status, 2, "missing --slug");
    assert.equal(cli("--issue", ISSUE, "--mode", "autonomous", "--slug", "demo", "--labels", "[]").status, 2, "autonomous without a run dir");
    assert.equal(cli("--issue", ISSUE, "--mode", "autonomous", "--slug", "demo", "--run-dir", fx.runDir).status, 2, "--labels missing at the hold check");
    assert.equal(cli("--issue", ISSUE, "--mode", "autonomous", "--slug", "demo", "--run-dir", fx.runDir, "--labels", "not json").status, 2, "--labels unparseable");
    assert.equal(faffCli(["worktree", "nope"], fx.repo, fx.env).status, 2, "unknown verb");
    assert.deepEqual(readdirSync(fx.wtroot), [], "nothing was created");
    // A reused worktree in autonomous mode never reaches the hold check, so --labels is not required.
    freshWorktree(fx);
    const reused = cli("--issue", ISSUE, "--mode", "autonomous", "--slug", "demo", "--run-dir", fx.runDir);
    assert.equal(reused.status, 0, reused.stderr);
    assert.equal(JSON.parse(reused.stdout).mode, "reused");
    // $FAFF_RUN_DIR stands in for --run-dir.
    const viaEnv = faffCli(["worktree", "ensure", "--issue", ISSUE, "--mode", "autonomous", "--slug", "demo", "--root", fx.repo, "--json"], fx.repo, { ...fx.env, FAFF_RUN_DIR: fx.runDir });
    assert.equal(viaEnv.status, 0, viaEnv.stderr);
  } finally { cleanup(fx); }
});

test("every result carries every key, nulls on a non-ready result", () => {
  const fx = fixture();
  try {
    const ready = run(fx).out;
    assert.equal(ready.mode, "fresh");
    assert.deepEqual(Object.keys(ready).sort(), [...KEYS, "base_sha"].sort(), "a fresh result adds base_sha");
    const parked = run(fx, { mode: "autonomous" }, { faff: (a) => (a[0] === "worktree-check" ? reply(2, JSON.stringify({ reason: "ambiguous-match" })) : undefined) }).out;
    assert.deepEqual(Object.keys(parked).sort(), KEYS);
    for (const k of ["mode", "resume_at", "setup_script", "resume"]) assert.equal(parked[k], null, k);
    assert.equal(typeof parked.detail, "object");
    const text = faffCli(["worktree", "ensure", "--issue", ISSUE, "--mode", "interactive", "--slug", "demo", "--root", fx.repo], fx.repo, fx.env);
    assert.equal(text.status, 0);
    assert.match(text.stdout, /^FAFF-9: ready — reused \(worktree-fresh\), resume at existing — /);
  } finally { cleanup(fx); }
});

test("the command makes no tracker call and spawns only the composed primitives", () => {
  const fx = fixture();
  try {
    const { hash } = pushedBranch(fx);
    stash(fx, "review-outage", "FAFF-9-demo", hash);
    const { calls } = run(fx, { mode: "autonomous", labels: JSON.stringify(["faff-awaiting-review"]) });
    const subs = new Set(calls.filter((c) => c.kind === "faff").map((c) => c.args[0]));
    for (const s of subs) assert.ok(["conventions", "worktree-check", "worktree-heal", "build-progress", "resume-store"].includes(s), s);
    const src = readFileSync(path.join(HERE, "..", "plugin", "skills", "faff", "bin", "lib", "worktree-ensure.ts"), "utf8");
    assert.doesNotMatch(src, /linear|get_issue|tracker probe/i);
    assert.doesNotMatch(src.split("function cmdWorktreeCheckpoint(")[0], /commissaire/i);
  } finally { cleanup(fx); }
});

// --- FAFF-1454: fresh-create refusals, recreate's existing-entry refusal, base_ref and base_sha ---

const setupCalls = (calls) => bashCalls(calls, "setup-worktree.sh");
const worktreeAdds = (calls) => calls.filter((c) => c.kind === "git" && c.args[0] === "worktree" && c.args[1] === "add");
const registeredCount = (fx) => git(fx.repo, "worktree", "list", "--porcelain").split("\n").filter((l) => l.startsWith("worktree ")).length;
const localBranch = (fx, b) => spawnSync("git", ["rev-parse", "--verify", "--quiet", `refs/heads/${b}`], { cwd: fx.repo }).status === 0;
const slashScoped = { faff: (a) => (a[0] === "conventions" && a[1] === "get" ? reply(0, "slash-scoped\n") : undefined) };
const lsRemote = (calls) => calls.filter((c) => c.kind === "gitNet" && c.args[0] === "ls-remote");

test("a symlink at the fresh path is refused before any script runs", () => {
  for (const dangling of [false, true]) {
    for (const mode of ["interactive", "autonomous"]) {
      const fx = fixture();
      try {
        const outside = path.join(fx.parent, "outside-target");
        if (!dangling) mkdirSync(outside);
        const at = path.join(fx.wtroot, "FAFF-9-demo");
        symlinkSync(outside, at);
        const { out, calls } = run(fx, { mode });
        const tag = `dangling=${dangling} mode=${mode}`;
        assert.equal(out.disposition, mode === "autonomous" ? "parked" : "hand-over", `${tag}: ${JSON.stringify(out)}`);
        assert.equal(out.cause, "setup-refused", tag);
        assert.equal(out.detail.reason, "path is a symlink", tag);
        assert.equal(out.detail.path, at, tag);
        assert.equal(setupCalls(calls).length, 0, `${tag}: the script never runs`);
        assert.equal(registeredCount(fx), 1, `${tag}: only the main checkout is registered`);
      } finally { cleanup(fx); }
    }
  }
});

test("an existing entry at the fresh path is refused before any script runs", () => {
  const fx = fixture();
  try {
    const at = path.join(fx.wtroot, "FAFF-9-demo");
    mkdirSync(at);
    const { out, calls } = run(fx);
    assert.equal(out.disposition, "hand-over", JSON.stringify(out));
    assert.equal(out.cause, "setup-refused");
    assert.equal(out.detail.reason, "path already exists");
    assert.equal(out.detail.path, at);
    assert.equal(setupCalls(calls).length, 0);
    assert.deepEqual(readdirSync(at), [], "the entry is left as it was");
  } finally { cleanup(fx); }
});

test("a fresh create refuses a branch that already exists on origin", () => {
  const fx = fixture();
  try {
    pushedBranch(fx);
    const { out, calls } = run(fx);
    assert.equal(out.disposition, "hand-over", JSON.stringify(out));
    assert.equal(out.cause, "setup-refused");
    assert.equal(out.detail.reason, "remote branch exists");
    assert.equal(out.detail.branch, "FAFF-9-demo");
    assert.equal(setupCalls(calls).length, 0);
    assert.equal(localBranch(fx, "FAFF-9-demo"), false, "no local branch is created");
    assert.deepEqual(lsRemote(calls).map((c) => c.args), [["ls-remote", "--exit-code", "--heads", "origin", "refs/heads/FAFF-9-demo"]]);
    assert.equal(run(fx, { mode: "autonomous" }).out.disposition, "parked");
  } finally { cleanup(fx); }
});

test("the remote branch check routes on the ls-remote exit and fails closed", () => {
  const fx = fixture();
  try {
    const exitWith = (status) => ({ gitNet: (a) => (a[0] === "ls-remote" ? reply(status) : undefined) });
    const two = run(fx, {}, exitWith(2));
    assert.equal(two.out.disposition, "ready", `exit 2 continues: ${JSON.stringify(two.out)}`);
    assert.equal(setupCalls(two.calls).length, 1);
  } finally { cleanup(fx); }
  const fx2 = fixture();
  try {
    const { out, calls } = run(fx2, {}, { gitNet: (a) => (a[0] === "ls-remote" ? reply(128, "", "fatal: unreachable") : undefined) });
    assert.equal(out.cause, "setup-refused", JSON.stringify(out));
    assert.equal(out.detail.reason, "remote branch check failed");
    assert.equal(out.detail.exit, 128);
    assert.equal(setupCalls(calls).length, 0);
    const zero = run(fx2, {}, { gitNet: (a) => (a[0] === "ls-remote" ? reply(0, "abc\trefs/heads/FAFF-9-demo\n") : undefined) });
    assert.equal(zero.out.detail.reason, "remote branch exists");
  } finally { cleanup(fx2); }
});

test("a pinned stack base does not bypass the remote branch check", () => {
  const fx = fixture();
  try {
    pushedBranch(fx);
    const tip = git(fx.repo, "rev-parse", "origin/main");
    const { out, calls } = run(fx, {}, {}, { FAFF_WORKTREE_BASE_REF: tip });
    assert.equal(out.cause, "setup-refused", JSON.stringify(out));
    assert.equal(out.detail.reason, "remote branch exists");
    assert.equal(setupCalls(calls).length, 0);
  } finally { cleanup(fx); }
});

test("a slash-scoped branch is checked by its flattened name, and by the real name too", () => {
  const fx = fixture();
  try {
    const at = path.join(fx.wtroot, "feature-FAFF-9-demo");
    symlinkSync(path.join(fx.parent, "nowhere"), at);
    const { out, calls } = run(fx, {}, slashScoped);
    assert.equal(out.detail.reason, "path is a symlink", JSON.stringify(out));
    assert.equal(out.detail.path, at);
    assert.equal(setupCalls(calls).length, 0);
  } finally { cleanup(fx); }
  for (const [pushed, want] of [
    [["feature-FAFF-9-demo"], "feature-FAFF-9-demo"],
    [["feature/FAFF-9-demo"], "feature/FAFF-9-demo"],
    [["feature-FAFF-9-demo", "feature/FAFF-9-demo"], ["feature-FAFF-9-demo", "feature/FAFF-9-demo"]],
  ]) {
    const fx2 = fixture();
    try {
      for (const b of pushed) pushedBranch(fx2, b);
      const { out, calls } = run(fx2, {}, slashScoped);
      assert.equal(out.cause, "setup-refused", `${pushed}: ${JSON.stringify(out)}`);
      assert.equal(out.detail.reason, "remote branch exists");
      assert.deepEqual(out.detail.branch, want, String(pushed));
      assert.deepEqual(lsRemote(calls).map((c) => c.args[4]), ["refs/heads/feature-FAFF-9-demo", "refs/heads/feature/FAFF-9-demo"]);
      assert.equal(setupCalls(calls).length, 0);
    } finally { cleanup(fx2); }
  }
});

test("recreate refuses an existing empty directory at the path", () => {
  const fx = fixture();
  try {
    const { hash } = pushedBranch(fx);
    writeCheckpoint(fx, fx.runDir, "FAFF-9-demo", hash);
    mkdirSync(path.join(fx.wtroot, "FAFF-9-demo"));
    const { out, calls } = run(fx, { mode: "autonomous" });
    assert.equal(out.disposition, "parked", JSON.stringify(out));
    assert.equal(out.cause, "resume-recreate-failed");
    assert.equal(out.detail.reason, "path already exists");
    assert.equal(worktreeAdds(calls).length, 0, "no git worktree add runs");
  } finally { cleanup(fx); }
});

test("recreate's realpath check is gone and its comment names the checks that hold", () => {
  const src = readFileSync(path.join(HERE, "..", "plugin", "skills", "faff", "bin", "lib", "worktree-ensure.ts"), "utf8");
  const body = src.slice(src.indexOf("function recreate("), src.indexOf("function holdLabelNames("));
  assert.ok(body.length > 0);
  assert.doesNotMatch(body, /realCandidate/);
  assert.doesNotMatch(body, /real parent must sit under the real root/);
  assert.match(body, /What keeps the worktree inside the root: the strictly-under-root assert on the path above, and\n\s*\/\/ the symlink refusal/);
});

test("a fresh create reports base_sha as the worktree's HEAD, and base_ref from before the script", () => {
  const fx = fixture();
  try {
    const { out, calls } = run(fx);
    assert.equal(out.mode, "fresh", JSON.stringify(out));
    assert.equal(out.base_ref, "origin/main");
    assert.equal(out.base_sha, git(out.wt, "rev-parse", "HEAD"));
    assert.equal(out.base_sha, git(fx.repo, "rev-parse", "origin/main"));
    assert.equal(bashCalls(calls, "remote-diff-base.sh").length, 1, "remote-diff-base.sh runs once");
    const rdb = calls.findIndex((c) => c.kind === "bash" && path.basename(c.args) === "remote-diff-base.sh");
    const setup = calls.findIndex((c) => c.kind === "bash" && path.basename(c.args) === "setup-worktree.sh");
    assert.ok(rdb >= 0 && rdb < setup, "the base is resolved before the script runs");
  } finally { cleanup(fx); }
  const fx2 = fixture();
  try {
    pushedBranch(fx2, "FAFF-9-other");
    writeCheckpoint(fx2, fx2.runDir, "FAFF-9-other", "0".repeat(64));
    const { out, calls } = run(fx2, { mode: "autonomous" });
    assert.equal(out.cause, "checkpoint-mismatch", JSON.stringify(out));
    assert.equal(bashCalls(calls, "remote-diff-base.sh").length, 1, "the resume check's base is reused, never fetched again");
    assert.equal(out.base_sha, git(out.wt, "rev-parse", "HEAD"));
  } finally { cleanup(fx2); }
});

test("git-only base_ref is the root checkout's branch, or HEAD when detached", () => {
  const fx = fixture({ gitOnly: true });
  try {
    git(fx.repo, "checkout", "-q", "-b", "dev");
    writeFileSync(path.join(fx.repo, "dev.txt"), "dev\n");
    git(fx.repo, "add", "dev.txt");
    git(fx.repo, "commit", "-q", "-m", "dev");
    const { out } = run(fx);
    assert.equal(out.mode, "fresh", JSON.stringify(out));
    assert.equal(out.base_ref, "dev");
    assert.equal(out.base_sha, git(fx.repo, "rev-parse", "dev"));
    assert.notEqual(out.base_sha, git(fx.repo, "rev-parse", "main"));
  } finally { cleanup(fx); }
  const fx2 = fixture({ gitOnly: true });
  try {
    git(fx2.repo, "checkout", "-q", "--detach", "HEAD");
    const { out } = run(fx2);
    assert.equal(out.mode, "fresh", JSON.stringify(out));
    assert.equal(out.base_ref, "HEAD");
    assert.equal(out.base_sha, git(fx2.repo, "rev-parse", "HEAD"));
  } finally { cleanup(fx2); }
});

test("a project setup script reports base_ref null with a warning, and base_sha", () => {
  const fx = fixture();
  try {
    mkdirSync(path.join(fx.repo, "scripts"));
    writeFileSync(path.join(fx.repo, "scripts", "setup-worktree.sh"), `#!/usr/bin/env bash\nexec bash ${JSON.stringify(path.join(BUNDLED, "setup-worktree.sh"))} "$@"\n`);
    const { out, calls } = run(fx);
    assert.equal(out.setup_script, "project", JSON.stringify(out));
    assert.equal(out.base_ref, null);
    assert.ok(out.warnings.includes("base_ref unknown for a project setup script; see base_sha"), JSON.stringify(out.warnings));
    assert.equal(out.base_sha, git(out.wt, "rev-parse", "HEAD"));
    assert.equal(bashCalls(calls, "remote-diff-base.sh").length, 0);
  } finally { cleanup(fx); }
});

test("a failed base_sha read is null with a warning and leaves the disposition", () => {
  const fx = fixture();
  try {
    const over = { git: (a) => (a[0] === "-C" && a[2] === "rev-parse" && a[3] === "HEAD" ? reply(128, "", "fatal: no HEAD") : undefined) };
    const { out } = run(fx, {}, over);
    assert.equal(out.disposition, "ready", JSON.stringify(out));
    assert.equal(out.base_sha, null);
    assert.ok(out.warnings.some((w) => w.startsWith("base_sha unresolved")), JSON.stringify(out.warnings));
  } finally { cleanup(fx); }
});

test("graft Step 3 names the branch on a remote-branch-exists refusal, and cli.md names the new cause and field", () => {
  const skill = readFileSync(path.join(HERE, "..", "plugin", "skills", "faff-graft", "SKILL.md"), "utf8");
  const step3 = skill.slice(skill.indexOf("**Step 3: Check for Existing Worktree**"), skill.indexOf("**Step 4: Commit spec"));
  assert.ok(step3.length > 0);
  const line = step3.split("\n").find((l) => l.includes("`setup-refused`"));
  assert.ok(line !== undefined, "Step 3 names setup-refused");
  assert.ok(line.includes("`remote branch exists`") && line.includes("names `detail.branch`"), line);
  const doc = readFileSync(path.join(HERE, "..", "docs", "guide", "cli.md"), "utf8");
  const row = doc.split("\n").find((l) => l.startsWith("| `worktree ensure "));
  assert.ok(row !== undefined);
  for (const want of ["`setup-refused`", "`base_sha`", "`remote branch exists`", "`path is a symlink`", "`path already exists`", "`remote branch check failed`"]) assert.ok(row.includes(want), want);
});

const checkpointArgs = (fx, branch, head, issue = ISSUE) =>
  ["worktree", "checkpoint", "--run-dir", fx.runDir, "--issue", issue, "--branch", branch, "--head", head];

for (const gitOnly of [false, true]) {
  test(`checkpoint captures ${gitOnly ? "local master" : "the advertised remote default"} bytes and resumes from a pruned worktree`, () => {
    const fx = fixture({ gitOnly });
    try {
      const base = gitOnly ? "master" : "trunk";
      const branch = "team/FAFF-9-demo";
      git(fx.repo, "branch", "-m", base);
      if (!gitOnly) {
        git(fx.repo, "push", "-q", "origin", base);
        git(fx.repo, "--git-dir", fx.origin, "symbolic-ref", "HEAD", `refs/heads/${base}`);
      }
      const wt = path.join(fx.wtroot, "build");
      git(fx.repo, "worktree", "add", "-q", "-b", branch, wt);
      writeFileSync(path.join(wt, "feature.txt"), Buffer.from([0x74, 0xf0, 0x0a]));
      git(wt, "add", "feature.txt");
      git(wt, "commit", "-qm", "build");
      const head = git(wt, "rev-parse", "HEAD");
      if (!gitOnly) git(wt, "push", "-q", "origin", branch);
      const result = faffCli(checkpointArgs(fx, branch, head), wt, fx.env);
      assert.equal(result.status, 0, result.stderr);
      assert.deepEqual(JSON.parse(result.stdout), { checkpoint: "written" });
      const prefix = gitOnly ? "" : "origin/";
      const diff = spawnSync("git", ["diff", `${prefix}${base}...${prefix}${branch}`], { cwd: wt });
      assert.equal(diff.status, 0);
      const record = JSON.parse(readFileSync(path.join(fx.runDir, ISSUE, "build-progress.json"), "utf8"));
      assert.equal(record.schema_version, 1);
      assert.equal(record.build.status, "complete");
      assert.equal(record.build.branch, branch);
      assert.equal(record.build.diff_hash, createHash("sha256").update(diff.stdout).digest("hex"));
      git(fx.repo, "worktree", "remove", wt);
      const { out } = run(fx, { mode: "autonomous" });
      assert.equal(out.resume_at, "gate", JSON.stringify(out));
      assert.equal(git(out.wt, "rev-parse", "HEAD"), head);
    } finally { cleanup(fx); }
  });
}

function buildComplete(fx, branch, mode = "push", cwd = fx.repo) {
  return faffCli(["worktree", "checkpoint", "--build-complete", mode, "--run-dir", fx.runDir, "--issue", ISSUE, "--branch", branch], cwd, fx.env);
}

for (const governed of [false, true]) {
  test(`build completion publishes the checked-out tip and seals the same diff (governed: ${governed})`, () => {
    const fx = fixture();
    try {
      const branch = "team/build";
      git(fx.repo, "checkout", "-qb", branch);
      writeFileSync(path.join(fx.repo, "built"), "evidence\n");
      git(fx.repo, "add", "built");
      git(fx.repo, "commit", "-qm", "feature");
      const ledger = path.join(fx.runDir, "declared-effects.jsonl");
      if (governed) {
        const admit = faffCli(["commissaire", "contract", "admit", "--run-dir", fx.runDir, "--producer", "builder", "--contract-revision", "r1", "--scope", "push"], fx.repo, fx.env);
        assert.equal(admit.status, 0, admit.stderr);
        // The remote must see the declaration before accepting the update.
        const hook = path.join(fx.origin, "hooks", "pre-receive");
        writeFileSync(hook, `#!${process.execPath}\nconst rows = require("node:fs").readFileSync(${JSON.stringify(ledger)}, "utf8").trim().split("\\n").map(JSON.parse); process.exit(rows.at(-1).kind_of_entry === "declare" ? 0 : 1);\n`, { mode: 0o755 });
      }
      const published = buildComplete(fx, branch);
      assert.equal(published.status, 0, published.stderr);
      assert.deepEqual(JSON.parse(published.stdout), { checkpoint: "written" });
      assert.equal(git(fx.repo, "--git-dir", fx.origin, "rev-parse", branch), git(fx.repo, "rev-parse", "HEAD"));
      const diff = spawnSync("git", ["diff", `origin/main...origin/${branch}`], { cwd: fx.repo }).stdout;
      const file = path.join(fx.runDir, ISSUE, "build-progress.json");
      const previous = readFileSync(file);
      assert.equal(JSON.parse(previous).build.diff_hash, createHash("sha256").update(diff).digest("hex"));
      if (governed) {
        const rows = readFileSync(ledger, "utf8").trim().split("\n").map(JSON.parse).filter(record => record.step === "push");
        assert.deepEqual(rows.map(r => [r.kind_of_entry, r.issue, r.step, r.effect]), ["declare", "observe"].map(kind => [kind, ISSUE, "push", { kind: "push", target: branch, reversible: true }]));
      } else assert.equal(existsSync(ledger), false);

      git(fx.repo, "commit", "-qm", "next build", "--allow-empty");
      writeFileSync(path.join(fx.origin, "hooks", "pre-receive"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
      const refused = buildComplete(fx, branch);
      assert.notEqual(refused.status, 0);
      assert.match(refused.stderr, /push failed/);
      assert.deepEqual(readFileSync(file), previous);
      if (governed) assert.deepEqual(readFileSync(ledger, "utf8").trim().split("\n").map(JSON.parse).filter(row => row.step === "push").map(row => row.kind_of_entry), ["declare", "observe", "declare"]);
    } finally { cleanup(fx); }
  });
}

test("a remote that moves after accepting the push cannot replace the previous checkpoint", () => {
  const fx = fixture();
  try {
    const branch = "moved";
    git(fx.repo, "checkout", "-qb", branch);
    const start = buildComplete(fx, branch);
    assert.equal(start.status, 0, start.stderr);
    const file = path.join(fx.runDir, ISSUE, "build-progress.json");
    const previous = readFileSync(file);
    git(fx.repo, "commit", "--allow-empty", "-qm", "built");
    writeFileSync(path.join(fx.origin, "hooks", "post-receive"), "#!/bin/sh\ngit update-ref refs/heads/moved refs/heads/main\n", { mode: 0o755 });
    const moved = buildComplete(fx, branch);
    assert.notEqual(moved.status, 0);
    assert.match(moved.stderr, /durable branch differs/);
    assert.deepEqual(readFileSync(file), previous);
  } finally { cleanup(fx); }
});

test("build completion honours an opt-out in either checkout from a linked worktree", () => {
  const fx = fixture();
  try {
    const branch = "team/build";
    const wt = path.join(fx.wtroot, "build");
    git(fx.repo, "worktree", "add", "-qb", branch, wt);
    for (const [disabled, enabled] of [[fx.repo, wt], [wt, fx.repo]]) {
      writeFileSync(path.join(disabled, ".faffrc.yaml"), "graft:\n  push_at_build_complete: false\n");
      writeFileSync(path.join(enabled, ".faffrc.yaml"), "graft:\n  push_at_build_complete: true\n");
      for (const mode of ["push", "git-only"]) {
        const deferred = buildComplete(fx, branch, mode, wt);
        assert.equal(deferred.status, 0, deferred.stderr);
        assert.deepEqual(JSON.parse(deferred.stdout), { checkpoint: "deferred" });
      }
    }
    assert.equal(git(wt, "ls-remote", "--heads", "origin", branch), "");
    assert.equal(existsSync(path.join(fx.runDir, ISSUE)), false);
  } finally { cleanup(fx); }
});

test("unknown governance stops publication, and a recording failure only warns", () => {
  const fx = fixture();
  const previousCwd = process.cwd();
  try {
    const branch = "team/build";
    git(fx.repo, "checkout", "-qb", branch);
    process.chdir(fx.repo);
    const args = ["--build-complete", "push", "--branch", branch, "--issue", ISSUE, "--run-dir", fx.runDir];
    for (const status of [reply(null), reply(2), reply(0, '{"governed":"false"}'), reply(0, '{} {}')]) {
      const probe = deps(fx, { faff: a => a[0] === "commissaire" ? status : undefined });
      assert.equal(we.cmdWorktreeCheckpoint(args, probe.d), 3);
      assert.equal(probe.calls.some(c => c.kind === "git" && c.args[0] === "push"), false);
      assert.equal(existsSync(path.join(fx.runDir, ISSUE)), false);
    }
    const moving = deps(fx, { faff: a => {
      if (a[0] !== "commissaire") return undefined;
      git(fx.repo, "commit", "--allow-empty", "-qm", "moved before publication");
      return reply(0, '{"governed":false}');
    } });
    assert.equal(we.cmdWorktreeCheckpoint(args, moving.d), 1);
    assert.equal(moving.calls.some(c => c.kind === "git" && c.args[0] === "push"), false);
    const warn = deps(fx, { faff: a => a[0] === "commissaire" ? reply(0, '{"governed":true}') : a[0] === "effects" ? reply(1, "", "unwritable ledger") : undefined });
    assert.equal(we.cmdWorktreeCheckpoint(args, warn.d), 0);
    assert.deepEqual(faffCalls(warn.calls, "effects").map(call => call.args[1]), ["declare", "observe"]);
    assert.equal(git(fx.repo, "--git-dir", fx.origin, "rev-parse", branch), git(fx.repo, "rev-parse", "HEAD"));
  } finally { process.chdir(previousCwd); cleanup(fx); }
});

test("build completion refuses the wrong checkout or default branch before it publishes", () => {
  const fx = fixture();
  try {
    git(fx.repo, "commit", "-qm", "local only", "--allow-empty");
    assert.match(buildComplete(fx, "other").stderr, /checked-out branch/);
    assert.match(buildComplete(fx, "main").stderr, /default branch/);
    assert.notEqual(git(fx.repo, "rev-parse", "HEAD"), git(fx.repo, "--git-dir", fx.origin, "rev-parse", "main"));
    assert.equal(existsSync(path.join(fx.runDir, ISSUE)), false);
  } finally { cleanup(fx); }
});

test("git-only build completion writes a local checkpoint and never publishes with an origin configured", () => {
  const fx = fixture({ gitOnly: true });
  try {
    const branch = "isolated";
    git(fx.repo, "checkout", "-qb", branch);
    const local = buildComplete(fx, branch, "git-only");
    assert.equal(local.status, 0, local.stderr);
    assert.deepEqual(JSON.parse(local.stdout), { checkpoint: "written" });
    const file = path.join(fx.runDir, ISSUE, "build-progress.json");
    const previous = readFileSync(file);
    git(fx.parent, "init", "-q", "--bare", fx.origin);
    git(fx.repo, "remote", "add", "origin", fx.origin);
    git(fx.repo, "push", "-q", "origin", "main");
    git(fx.repo, "--git-dir", fx.origin, "symbolic-ref", "HEAD", "refs/heads/main");
    const stale = buildComplete(fx, branch, "git-only");
    assert.notEqual(stale.status, 0);
    assert.equal(git(fx.repo, "ls-remote", "--heads", "origin", branch), "");
    assert.deepEqual(readFileSync(file), previous);
  } finally { cleanup(fx); }
});

test("checkpoint refuses absent or stale remote tips and preserves a previously sealed checkpoint", () => {
  const fx = fixture();
  try {
    const branch = "FAFF-9-demo";
    git(fx.repo, "checkout", "-qb", branch);
    git(fx.repo, "commit", "-qm", "build", "--allow-empty");
    const firstHead = git(fx.repo, "rev-parse", "HEAD");
    const file = path.join(fx.runDir, ISSUE, "build-progress.json");
    const capture = () => faffCli(checkpointArgs(fx, branch, firstHead), fx.repo, fx.env);
    assert.notEqual(capture().status, 0);
    assert.equal(existsSync(file), false);
    git(fx.repo, "push", "-q", "origin", branch);
    assert.equal(capture().status, 0);
    const prior = readFileSync(file);
    git(fx.repo, "commit", "-qm", "moved", "--allow-empty");
    assert.match(capture().stderr, /checked-out head/);
    const newHead = git(fx.repo, "rev-parse", "HEAD");
    const rejected = faffCli(checkpointArgs(fx, branch, newHead), fx.repo, fx.env);
    assert.notEqual(rejected.status, 0);
    assert.match(rejected.stderr, /durable branch/);
    // Simulate a different publisher updating origin while the local remote-tracking ref stays stale.
    git(fx.repo, "--git-dir", fx.origin, "update-ref", `refs/heads/${branch}`, git(fx.repo, "rev-parse", "main"));
    git(fx.repo, "reset", "--hard", firstHead);
    const moved = capture();
    assert.notEqual(moved.status, 0);
    assert.match(moved.stderr, /durable branch/);
    assert.deepEqual(readFileSync(file), prior);
  } finally { cleanup(fx); }
});

test("checkpoint rejects an unrelated checkout, malformed flags, and a missing run directory", () => {
  const fx = fixture({ gitOnly: true });
  try {
    const head = git(fx.repo, "rev-parse", "HEAD");
    const fail = (args) => faffCli(args, fx.repo, fx.env);
    assert.match(fail(checkpointArgs(fx, "other", head)).stderr, /checked-out branch/);
    assert.equal(fail(checkpointArgs(fx, "main", head, "../FAFF-9")).status, 2);
    assert.equal(fail([...checkpointArgs(fx, "main", head), "--head", head]).status, 2);
    assert.equal(fail(checkpointArgs({ runDir: path.join(fx.runDir, "missing") }, "main", head)).status, 2);
    assert.equal(existsSync(path.join(fx.runDir, ISSUE)), false);
  } finally { cleanup(fx); }
});

test("checkpoint refuses when the branch changes while hashing", () => {
  const fx = fixture({ gitOnly: true });
  try {
    const branch = "FAFF-9-demo";
    git(fx.repo, "checkout", "-qb", branch);
    writeFileSync(path.join(fx.repo, "feature.txt"), "built\n");
    git(fx.repo, "add", "feature.txt");
    git(fx.repo, "commit", "-qm", "build");
    const head = git(fx.repo, "rev-parse", "HEAD");
    // The external diff driver moves the ref during the read, after the command pins both tips.
    const diffDriver = path.join(fx.parent, "move-ref.sh");
    writeFileSync(diffDriver, "#!/bin/sh\ngit update-ref refs/heads/FAFF-9-demo main\n", { mode: 0o755 });
    git(fx.repo, "config", "diff.external", diffDriver);
    const result = faffCli(checkpointArgs(fx, branch, head), fx.repo, fx.env);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /refs moved while capturing/);
    assert.equal(existsSync(path.join(fx.runDir, ISSUE)), false);
  } finally { cleanup(fx); }
});

test("checkpoint honors the writer's refusal of an unsupported record version", () => {
  const fx = fixture({ gitOnly: true });
  try {
    const branch = "FAFF-9-demo";
    git(fx.repo, "checkout", "-qb", branch);
    const head = git(fx.repo, "rev-parse", "HEAD");
    const issueDir = path.join(fx.runDir, ISSUE);
    const checkpoint = path.join(issueDir, "build-progress.json");
    const existing = '{"schema_version":99}\n';
    mkdirSync(issueDir);
    writeFileSync(checkpoint, existing);
    const result = faffCli(checkpointArgs(fx, branch, head), fx.repo, fx.env);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /schema_version is not 1/);
    assert.equal(result.stdout, "");
    assert.equal(readFileSync(checkpoint, "utf8"), existing);
  } finally { cleanup(fx); }
});

test("checkpoint hashes more than 64 MiB exactly, reuses it on resume, and cleans up after diff failure", () => {
  const fx = fixture({ gitOnly: true });
  try {
    const branch = "FAFF-9-demo";
    const wt = path.join(fx.wtroot, "build");
    git(fx.repo, "worktree", "add", "-q", "-b", branch, wt);
    writeFileSync(path.join(wt, "feature.txt"), "built\n");
    git(wt, "add", "feature.txt");
    git(wt, "commit", "-qm", "build");
    const head = git(wt, "rev-parse", "HEAD");
    const diffDriver = path.join(fx.parent, "large-diff");
    writeFileSync(diffDriver, `#!${process.execPath}
const { writeFileSync } = require("node:fs");
const block = Buffer.alloc(1024 * 1024, 0xfe);
for (let i = 0; i < 65; i++) writeFileSync(1, block);
writeFileSync(1, Buffer.from([0, 13, 10]));
`, { mode: 0o755 });
    git(wt, "config", "diff.external", diffDriver);
    const scratch = path.join(fx.parent, "scratch");
    mkdirSync(scratch);
    const env = { ...fx.env, TMPDIR: scratch };
    const args = checkpointArgs(fx, branch, head);
    const result = faffCli(args, wt, env);
    assert.equal(result.status, 0, result.stderr);
    const expected = createHash("sha256");
    const block = Buffer.alloc(1024 * 1024, 0xfe);
    for (let i = 0; i < 65; i++) expected.update(block);
    const hash = expected.update(Buffer.from([0, 13, 10])).digest("hex");
    const recordPath = path.join(fx.runDir, ISSUE, "build-progress.json");
    const recorded = readFileSync(recordPath, "utf8");
    assert.equal(JSON.parse(recorded).build.diff_hash, hash);
    assert.deepEqual(readdirSync(scratch), []);
    git(fx.repo, "worktree", "remove", wt);
    const resumed = faffCli([
      "worktree", "ensure", "--issue", ISSUE, "--mode", "autonomous", "--slug", "demo",
      "--labels", "[]", "--run-dir", fx.runDir, "--json",
    ], fx.repo, env);
    assert.equal(resumed.status, 0, resumed.stderr);
    const out = JSON.parse(resumed.stdout);
    assert.equal(out.resume_at, "gate", JSON.stringify(out));
    assert.equal(git(out.wt, "rev-parse", "HEAD"), head);
    assert.deepEqual(readdirSync(scratch), []);
    writeFileSync(diffDriver, "#!/bin/sh\nprintf partial\nexit 1\n");
    const failed = faffCli(args, out.wt, env);
    assert.equal(failed.status, 1);
    assert.match(failed.stderr, /could not hash checkpoint diff/);
    assert.equal(readFileSync(recordPath, "utf8"), recorded);
    assert.deepEqual(readdirSync(scratch), []);
  } finally { cleanup(fx); }
});

test("stack handoff is committed in the exact pinned worktree before ensure returns ready", () => {
  const fx = fixture();
  try {
    writeFileSync(path.join(fx.repo, ".faffrc.yaml"), "graft:\n  dependency_wait: stack\n");
    const tip = git(fx.repo, "rev-parse", "HEAD");
    const parent = { issue: "OLD-1", state: "OPEN", draft: false, pr: 77, branch: "old-parent", head_sha: tip };
    const anchorPath = `.faff/anchors/${path.basename(fx.runDir)}/${ISSUE}/stack-parent.json`;
    mkdirSync(path.dirname(path.join(fx.repo, anchorPath)), { recursive: true });
    writeFileSync(path.join(fx.repo, anchorPath), JSON.stringify({ run_id: path.basename(fx.runDir), dependent: ISSUE,
      parent_issue: parent.issue, parent_pr: parent.pr, parent_branch: parent.branch, parent_tip_sha: tip, parents: [parent] }));
    writeFileSync(path.join(fx.repo, "orchestrator-only.txt"), "must stay outside dependent\n");
    git(fx.repo, "add", "-f", anchorPath, "orchestrator-only.txt"); git(fx.repo, "commit", "-qm", "handoff");
    const env = { FAFF_WORKTREE_BASE_REF: tip, FAFF_STACK_ANCHOR_COMMIT: git(fx.repo, "rev-parse", "HEAD") };
    const { out } = run(fx, { runDir: fx.runDir }, {}, env);
    assert.equal(out.disposition, "ready", JSON.stringify(out));
    assert.equal(out.base_sha, tip);
    assert.equal(JSON.parse(git(out.wt, "show", "HEAD:" + anchorPath)).parent_tip_sha, tip);
    assert.equal(existsSync(path.join(out.wt, "orchestrator-only.txt")), false);
    writeFileSync(path.join(out.wt, anchorPath), "changed\n");
    const { out: refused } = run(fx, { runDir: fx.runDir }, {}, env);
    assert.equal(refused.cause, "stack-handoff-refused", JSON.stringify(refused));
    assert.notEqual(refused.disposition, "ready");
  } finally { cleanup(fx); }
});

test("graft leaves checkout location and branch base to worktree ensure", () => {
  const skill = readFileSync(path.join(BUNDLED, "SKILL.md"), "utf8");
  const start = skill.indexOf("### Worktree provisioning");
  const end = skill.indexOf("## Rendering", start);
  assert.ok(start > 0 && end > start);
  const entry = skill.slice(start, end);
  assert.ok(skill.slice(0, start).includes("faff/references/build.md"), "read the shared build policy at entry");
  assert.match(entry, /Worktree policy/);
  assert.match(entry, /worktree ensure.*scripts\/setup-worktree\.sh/);
  assert.ok(!/branch-off-HEAD|new branch off `?HEAD|config get worktree_root/i.test(skill), "avoid stale HEAD or root advice");
  const step3 = skill.slice(skill.indexOf("**Step 3: Check for Existing Worktree**"), skill.indexOf("**Step 4: Commit spec"));
  assert.ok(step3.includes("worktree ensure --issue") && step3.includes("wt := .wt"), "consume the resolved checkout");
  assert.ok(!step3.includes("~/.faff/worktrees/"), "keep the default location in Worktree policy");
});
