import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readdirSync, symlinkSync } from "node:fs";
import path from "node:path";
import { CLI, BUNDLED, we, ISSUE, git, faffCli, fixture, cleanup, run, bashCalls, reply, pushedBranch, writeCheckpoint, conflicted } from "./helpers/worktree-ensure.mjs";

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
