// FAFF-1415 — `faff worktree ensure`: graft's Step 3 worktree provisioning as one command.
// The git steps run against real temporary repositories (a bare origin with a symbolic HEAD, a main
// checkout, and a worktree root that FAFF_WORKTREE_ROOT points at). Store and restore exit codes the
// real primitives cannot be made to produce on demand are injected through `Deps`. Every child call is
// recorded, so a test can assert what never ran. Case names are the ones the spec's rule inventory cites.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
export const HERE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const CLI = path.join(HERE, "..", "plugin", "skills", "faff", "bin", "faff");
export const BUNDLED = path.resolve(HERE, "..", "plugin", "skills", "faff-graft");
export const we = require("../../plugin/skills/faff/bin/lib/worktree-ensure.js");

export const ISSUE = "FAFF-9";
export const KEYS = ["issue", "disposition", "mode", "cause", "resume_at", "wt", "branch", "base_ref", "behind", "setup_script", "graft_skill_dir", "resume", "detail", "warnings"].sort();

// --- Fixtures ---

export function git(cwd, ...args) {
  const r = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.stderr}`);
  return r.stdout.trim();
}

export function faffCli(args, cwd, env) {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd, env, encoding: "utf8" });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

// A main checkout with a bare origin (unless gitOnly) and a worktree root outside the repo.
export function fixture({ gitOnly = false } = {}) {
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

export function cleanup(fx) {
  rmSync(fx.parent, { recursive: true, force: true });
}

// Real deps for the fixture, with per-call overrides and a call log. An override returns a spawn
// result to replace the real call, or undefined to let it run.
export function deps(fx, over = {}, extraEnv = {}) {
  const real = we.realDeps({ ...fx.env, ...extraEnv });
  const calls = [];
  const wrap = (kind) => (...a) => {
    calls.push({ kind, args: a[0], extra: a[1] });
    const o = over[kind] && over[kind](...a);
    return o === undefined ? real[kind](...a) : o;
  };
  return { calls, d: { ...real, faff: wrap("faff"), git: wrap("git"), gitNet: wrap("gitNet"), gitDiffHash: wrap("gitDiffHash"), bash: wrap("bash"), ...(over.graftSkillDir ? { graftSkillDir: over.graftSkillDir } : {}) } };
}

export function run(fx, opts = {}, over = {}, extraEnv = {}) {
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

export const faffCalls = (calls, sub) => calls.filter((c) => c.kind === "faff" && c.args[0] === sub);
export const bashCalls = (calls, name) => calls.filter((c) => c.kind === "bash" && path.basename(c.args) === name);
export const reply = (status, stdout = "", stderr = "") => ({ status, stdout, stderr });

// A fresh worktree for FAFF-9 made by the command itself.
export function freshWorktree(fx) {
  const { out } = run(fx);
  assert.equal(out.disposition, "ready", JSON.stringify(out));
  return out.wt;
}

export function rebaseInProgress(wt) {
  return ["rebase-merge", "rebase-apply"].some((d) => existsSync(git(wt, "rev-parse", "--path-format=absolute", "--git-path", d)));
}

// A pushed feature branch with one commit, and its checkpoint hash over the three-dot diff.
export function pushedBranch(fx, branch = "FAFF-9-demo", { keepLocal = false } = {}) {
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

export function writeCheckpoint(fx, dir, branch, hash) {
  const r = faffCli(["build-progress", "write", dir, ISSUE, "--build-complete", "--diff-hash", hash, "--branch", branch], fx.repo, fx.env);
  assert.equal(r.status, 0, r.stderr);
  return path.join(dir, ISSUE, "build-progress.json");
}

// A resume store for FAFF-9 stashed by the real CLI, with dialogue rounds when the cause needs them.
export function stash(fx, cause, branch, hash) {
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

export function snapshot(dir) {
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

export function conflicted(fx) {
  const wt = freshWorktree(fx);
  writeFileSync(path.join(wt, "a.txt"), "one\nBRANCH\nthree\n");
  git(wt, "commit", "-q", "-am", "branch edit");
  writeFileSync(path.join(fx.repo, "a.txt"), "one\nMAIN\nthree\n");
  git(fx.repo, "commit", "-q", "-am", "main edit");
  git(fx.repo, "push", "-q", "origin", "main");
  return wt;
}
