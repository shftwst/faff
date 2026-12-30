import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { we, ISSUE, git, faffCli, fixture, cleanup, run, faffCalls, bashCalls, reply, freshWorktree, pushedBranch, writeCheckpoint, stash, snapshot } from "./helpers/worktree-ensure.mjs";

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
