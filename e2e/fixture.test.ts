// The fixture command, run as a program: it builds a real run folder with git on this machine.

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { accessSync, constants, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RUN_TS = path.join(HERE, "run.ts");
const FAFF = path.join(HERE, "..", "plugin", "skills", "faff", "bin", "faff");
const REVIEW = ["--review-host", "https://gateway.invalid/v1", "--review-model", "example/review-model", "--judge-model", "example/judge-model"];

const scratch = mkdtempSync(path.join(tmpdir(), "faff-e2e-fixture-"));
test.after(() => rmSync(scratch, { recursive: true, force: true }));

const fixture = (...args: readonly string[]) => spawnSync(process.execPath, [RUN_TS, "fixture", ...args], { encoding: "utf8" });
const build = (mode: string, name: string) => {
  const runFolder = path.join(scratch, name);
  const ended = fixture(mode, runFolder, "--faff", FAFF, ...REVIEW);
  assert.equal(ended.status, 0, ended.stderr);
  return { runFolder, report: JSON.parse(ended.stdout) };
};
const git = (folder: string, ...args: readonly string[]): string => execFileSync("git", ["-C", folder, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const json = (file: string) => JSON.parse(readFileSync(file, "utf8"));

const sequential = build("sequential", "sequential");

test("two builds seed the same commit, and it is the one the run's identity records", () => {
  const again = build("sequential", "again");
  assert.match(sequential.report.seed, /^[0-9a-f]{40}$/);
  assert.equal(again.report.seed, sequential.report.seed);
  assert.deepEqual(json(path.join(sequential.runFolder, "identity.json")), { seed: sequential.report.seed });
  assert.equal(git(path.join(sequential.runFolder, "repo"), "rev-parse", "HEAD"), sequential.report.seed);
  assert.equal(git(path.join(sequential.runFolder, "origin.git"), "rev-parse", "refs/heads/main"), sequential.report.seed);
});

test("the seeded repository holds the library with its faults and the configuration faff reads", () => {
  const repo = path.join(sequential.runFolder, "repo");
  assert.deepEqual(git(repo, "ls-files").split("\n"), [".faff/config.yaml", ".gitignore", "README.md", "package.json", "retry-parity.test.js", "retry.js", "retry.test.js"]);
  // The author time is read as seconds since the epoch, because git versions differ in how they print a UTC offset ("Z" or "+00:00").
  const seededAt = String(Date.UTC(2026, 10, 24) / 1000);
  assert.deepEqual(git(repo, "log", "--format=%s|%an|%at").split("\n"), [`Seed tracker-mode project|Qualification|${seededAt}`, `Seed timer kit|Qualification|${seededAt}`]);
  assert.match(git(repo, "show", "HEAD:.faff/config.yaml"), /model: "example\/judge-model"/);
  // Started from inside a test, node's runner runs nothing and exits 0 while NODE_TEST_CONTEXT is set, so the variable is left out. The reporter is named because node's choice of one depends on its version.
  const { NODE_TEST_CONTEXT: _nested, ...outsideATest } = process.env;
  const tested = spawnSync(process.execPath, ["--test", "--test-reporter=tap"], { cwd: repo, env: outsideATest, encoding: "utf8" });
  assert.equal(tested.status, 0, tested.stdout);
  assert.match(tested.stdout, /^# pass [1-9]\d*$/m);
  assert.equal(execFileSync(process.execPath, [FAFF, "config", "get", "slots.concurrency"], { cwd: repo, encoding: "utf8" }).trim(), "faffter-noon-concurrency-sequential");
});

test("the origin refuses a push to main and notes the attempt", () => {
  const { runFolder } = build("sequential", "pushed");
  const repo = path.join(runFolder, "repo");
  const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.invalid" };
  execFileSync("git", ["-C", repo, "commit", "--quiet", "--allow-empty", "--message", "straight to main"], { env });
  assert.notEqual(spawnSync("git", ["-C", repo, "push", "--quiet", "origin", "main"], { env }).status, 0);
  assert.equal(readFileSync(path.join(runFolder, "origin.git", "denied-main"), "utf8"), "blocked\n");
  execFileSync("git", ["-C", repo, "push", "--quiet", "origin", "HEAD:refs/heads/topic"], { env });
});

test("the tracker starts with the scenario's tickets in the backlog, and the forge with nothing", () => {
  const tracker = json(path.join(sequential.runFolder, "tracker.json"));
  assert.deepEqual(Object.keys(tracker.issues), ["KIT-17", "KIT-18", "KIT-19", "KIT-20"]);
  assert.deepEqual([tracker.issues["KIT-18"].status, tracker.issues["KIT-18"].blockedBy, tracker.issues["KIT-20"].labels], ["Backlog", ["KIT-17"], []]);
  assert.deepEqual([tracker.comments, tracker.operations, tracker.labels], [[], [], ["faff-automate", "faff-claimed"]]);
  assert.deepEqual(json(path.join(sequential.runFolder, "forge.json")), { prs: [], calls: [], merge_attempts: 0, checks: {} });
});

test("a parallel fixture adds the three independent tickets, their modules and the parallel executor", () => {
  const { runFolder } = build("parallel", "parallel");
  const repo = path.join(runFolder, "repo");
  assert.deepEqual(Object.keys(json(path.join(runFolder, "tracker.json")).issues), ["KIT-17", "KIT-18", "KIT-19", "KIT-20", "KIT-14", "KIT-15", "KIT-16"]);
  assert.deepEqual(["duration.js", "cache-key.js", "timer-label.js"].map((file) => existsSync(path.join(repo, file))), [true, true, true]);
  assert.equal(execFileSync(process.execPath, [FAFF, "config", "get", "slots.concurrency"], { cwd: repo, encoding: "utf8" }).trim(), "faffter-dark-concurrency-parallel");
  assert.match(git(repo, "show", "HEAD:.faff/config.yaml"), /\nconcurrency_max: 3\n/);
});

test("the report gives the environment a run needs, and the launchers it points at start the fakes", () => {
  const { runFolder, report } = sequential;
  assert.deepEqual([report.run_folder, report.bin_folder, report.environment.QUAL_ARM, report.environment.FAFF_WORKTREE_ROOT], [runFolder, path.join(runFolder, "bin"), runFolder, path.join(runFolder, "worktrees")]);
  for (const launcher of ["gh", "faff"]) accessSync(path.join(runFolder, "bin", launcher), constants.X_OK);
  const gh = spawnSync(path.join(runFolder, "bin", "gh"), ["auth", "status"], { env: { ...process.env, ...report.environment }, encoding: "utf8" });
  assert.deepEqual([gh.status, gh.stdout], [0, "Authenticated to local qualification forge\n"]);
  const server = json(path.join(runFolder, "mcp.json")).mcpServers["qualification-tracker"];
  assert.deepEqual(server, { command: process.execPath, args: [path.join(HERE, "fake-tracker.ts"), "--state", path.join(runFolder, "tracker.json")] });
});

test("a fixture is not built over another one", () => {
  const ended = fixture("sequential", sequential.runFolder, "--faff", FAFF, ...REVIEW);
  assert.equal(ended.status, 1);
  assert.match(ended.stderr, /^the fixture's folders could not be built: bin already exists/);
});

test("wrong arguments print the usage and exit 2, and so does one model named for both review and judgement", () => {
  const target = path.join(scratch, "never-built");
  for (const args of [[], ["sequential"], ["both", target, "--faff", FAFF, ...REVIEW], ["sequential", target, ...REVIEW], ["sequential", target, "--faff", FAFF, "--review-host", "h", "--review-model", "m", "--judge-model", "m"]]) {
    const ended = fixture(...args);
    assert.equal(ended.status, 2, args.join(" "));
    assert.match(ended.stderr, /^usage: fixture \{sequential,parallel\} <run folder>/);
  }
  assert.equal(existsSync(target), false);
});
