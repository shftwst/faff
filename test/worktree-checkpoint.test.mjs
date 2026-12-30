import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { we, ISSUE, git, faffCli, fixture, cleanup, deps, run, faffCalls, reply } from "./helpers/worktree-ensure.mjs";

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
