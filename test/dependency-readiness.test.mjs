import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { selectedDependencyBase } from "../plugin/skills/faff/bin/lib/dependency-readiness.js";

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "faff-stack-base-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => {
    const r = spawnSync("git", ["-c", "commit.gpgsign=false", "-C", root, ...args], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  git("init", "-q", "-b", "main");
  git("remote", "add", "origin", root);
  git("config", "user.name", "Test"); git("config", "user.email", "test@example.invalid");
  const commit = name => { writeFileSync(join(root, name), name); git("add", name); git("commit", "-qm", name); return git("rev-parse", "HEAD"); };
  const first = commit("first"), second = commit("second");
  return { root, git, first, second, commit };
}
const pr = (issue, sha, n = 1) => ({ issue, state: "OPEN", draft: false, pr: n, branch: "feature/" + issue, head_sha: sha });

test("stack base rejects nonexistent SHA even for a single parent", t => {
  const { root } = fixture(t);
  assert.equal(selectedDependencyBase([pr("OLD-1", "a".repeat(40))], root), null);
});
test("stack base must be a real parent commit containing every other parent", t => {
  const { root, git, first, second } = fixture(t);
  const a = pr("OLD-1", first), b = pr("OLD-2", second, 2);
  assert.deepEqual(selectedDependencyBase([a, b], root), b);
  assert.equal(selectedDependencyBase([a, b], root, first), null);
  const tree = git("rev-parse", "HEAD^{tree}");
  assert.equal(selectedDependencyBase([pr("OLD-3", tree)], root), null);
  git("checkout", "-qb", "independent", first);
  writeFileSync(join(root, "independent"), "separate"); git("add", "independent"); git("commit", "-qm", "independent");
  const independent = pr("OLD-4", git("rev-parse", "HEAD"), 4);
  assert.equal(selectedDependencyBase([b, independent], root), null);
});

test("immutable handoff carries only the exact committed anchor and refuses mismatches", async t => {
  const { dependencyHandoff, carryDependencyHandoff, stackAnchorPath } = await import("../plugin/skills/faff/bin/lib/dependency-readiness.js");
  const { mkdirSync, existsSync, readFileSync, symlinkSync } = await import("node:fs");
  const { dirname } = await import("node:path");
  const { root, git, first, second } = fixture(t);
  git("config", "commit.gpgsign", "false");
  writeFileSync(join(root, ".faffrc.yaml"), "graft:\n  dependency_wait: stack\n");
  const parents = [pr("OLD-1", first), pr("OLD-2", second, 2)];
  const base = parents[1], run = "run-stack", issue = "NEW-1";
  const path = stackAnchorPath(run, issue);
  mkdirSync(dirname(join(root, path)), { recursive: true });
  const anchor = { run_id: run, dependent: issue, parent_issue: base.issue, parent_pr: base.pr,
    parent_branch: base.branch, parent_tip_sha: base.head_sha, parents, stacked_at: "2026-12-06T00:00:00Z" };
  const sourceBytes = " \n" + JSON.stringify(anchor, null, 2) + "\n \t";
  writeFileSync(join(root, path), sourceBytes);
  writeFileSync(join(root, "unrelated"), "must not transfer");
  git("add", "-f", path, "unrelated"); git("commit", "-qm", "anchor and unrelated source change");
  const source = git("rev-parse", "HEAD");
  const env = { FAFF_WORKTREE_BASE_REF: second, FAFF_STACK_ANCHOR_COMMIT: source };
  assert.throws(() => dependencyHandoff(root, run, issue, parents, base, {}), /pinned/);
  assert.throws(() => dependencyHandoff(root, run, issue, parents, base, { ...env, FAFF_STACK_ANCHOR_COMMIT: "a".repeat(40) }), /local committed/);
  assert.throws(() => dependencyHandoff(root, "other-run", issue, parents, base, env), /exact run\/issue/);
  assert.throws(() => dependencyHandoff(root, run, "NEW-2", parents, base, env), /exact run\/issue/);
  assert.throws(() => dependencyHandoff(root, run, issue, [parents[0]], base, env), /does not match/);
  const { dependencyInterlock } = await import("../plugin/skills/faff/bin/lib/merge-gate-stack.js");
  let rebases = 0;
  const states = new Map([[1, "OPEN"], [2, "MERGED"]]);
  const interlock = mutate => dependencyInterlock({ cwd: root, runDir: run, issue, headSha: source, mutate,
    observe: ({ pr }) => ({ state: states.get(pr) }), rebase: (_cwd, recorded) => {
      rebases++; assert.equal(recorded.parent_tip_sha, second); return { outcome: "ok", headSha: source };
    } });
  assert.equal(interlock(true).gate, "blocked"); assert.equal(rebases, 0);
  states.set(1, "CLOSED"); assert.equal(interlock(true).park.reconsider, "human");
  states.set(1, null); assert.equal(interlock(true).gate, "blocked");
  states.set(1, "MERGED"); assert.equal(interlock(false).gate, "satisfied"); assert.equal(rebases, 0);
  assert.equal(interlock(true).gate, "satisfied"); assert.equal(rebases, 1);
  assert.throws(() => carryDependencyHandoff(root, root, run, issue, { ...env, FAFF_STACK_ANCHOR_COMMIT: "--output=bad" }, true), /local commit SHA/);
  const wt = join(root, "dependent");
  git("worktree", "add", "-qb", "dependent", wt, second);
  carryDependencyHandoff(root, wt, run, issue, env, true);
  const committed = spawnSync("git", ["-C", wt, "show", "HEAD:" + path], { encoding: "utf8" });
  assert.equal(JSON.parse(committed.stdout).parent_tip_sha, second);
  assert.equal(readFileSync(join(wt, path), "utf8"), sourceBytes);
  assert.equal(existsSync(join(wt, "unrelated")), false);
  carryDependencyHandoff(root, wt, run, issue, env, false);
  writeFileSync(join(wt, path), readFileSync(join(wt, path)) + " ");
  assert.throws(() => carryDependencyHandoff(root, wt, run, issue, env, false), /dirty/);
  const advanced = join(root, "advanced");
  git("worktree", "add", "-qb", "advanced", advanced, source);
  assert.throws(() => carryDependencyHandoff(root, advanced, run, issue, env, true), /exact pinned parent SHA/);
  const wrong = join(root, "wrong");
  git("worktree", "add", "-qb", "wrong", wrong, first);
  assert.throws(() => carryDependencyHandoff(root, wrong, run, issue, env, true), /exact pinned parent SHA|not based/);
  const reused = join(root, "reused");
  git("worktree", "add", "-qb", "reused", reused, second);
  assert.throws(() => carryDependencyHandoff(root, reused, run, issue, env, false), /reused.*no committed/);
  symlinkSync(join(root, ".faff"), join(reused, ".faff"));
  assert.throws(() => carryDependencyHandoff(root, reused, run, issue, env, false), /symlink/);
});
