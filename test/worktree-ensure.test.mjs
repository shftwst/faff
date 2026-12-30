import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";
import { HERE, BUNDLED, ISSUE, KEYS, git, faffCli, fixture, cleanup, run, faffCalls, bashCalls, reply, freshWorktree, rebaseInProgress, pushedBranch, stash, conflicted } from "./helpers/worktree-ensure.mjs";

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
