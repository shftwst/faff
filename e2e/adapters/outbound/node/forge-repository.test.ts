// The forge's three Node adapters against a real repository in a scratch folder: the origin, the
// commit tester and the caller's workspace.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { test } from "node:test";
import type { RunFile } from "../../../application/ports/outbound/run-store.ts";
import { Result } from "../../../kernel/result.ts";
import { NodeCallerWorkspace } from "./node-caller-workspace.ts";
import { hostEnvironment } from "./host-environment.ts";
import { HostUntrustedCode, hostSettings } from "./host-untrusted-code.ts";
import { NodeCommitTester } from "./node-commit-tester.ts";
import { NodeOriginRepository } from "./node-origin-repository.ts";
import { NodeProcessRunner } from "./node-process-runner.ts";
import { scratchRepository } from "./testing/scratch-repository.ts";

const runFolder = mkdtempSync(path.join(tmpdir(), "faff-e2e-forge-test-"));
test.after(() => rmSync(runFolder, { recursive: true, force: true }));

const PASSING = "import test from 'node:test';\ntest('passes', () => {});\n";
const { commits } = scratchRepository(runFolder, [{ "package.json": '{"type":"module"}', "lib.test.js": PASSING }, { "lib.js": "export const n = 1;\n" }]);
const [seed = "", main = ""] = commits;

const work = path.join(runFolder, "work");
const ORIGIN_PATH = path.join(runFolder, "origin.git");
const GIT_ENV = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null", GIT_AUTHOR_NAME: "Scratch", GIT_AUTHOR_EMAIL: "scratch@example.invalid", GIT_COMMITTER_NAME: "Scratch", GIT_COMMITTER_EMAIL: "scratch@example.invalid" };
const git = (...args: readonly string[]): string => execFileSync("git", args, { cwd: work, env: GIT_ENV, encoding: "utf8" }).trim();

/** A branch off the seed commit with one more file, pushed to the origin. */
const publish = (branch: string, file: string, content: string): string => {
  git("checkout", "--quiet", "-b", branch, seed);
  writeFileSync(path.join(work, file), content);
  git("add", "--all");
  git("commit", "--quiet", "--message", branch);
  git("push", "--quiet", ORIGIN_PATH, branch);
  return git("rev-parse", "HEAD");
};
const topic = publish("topic", "topic.js", "export const topic = true;\n");
const red = publish("red", "red.test.js", "throw new Error('red');\n");
publish("untested", "notes.md", "no tests here\n");
git("rm", "--quiet", "lib.test.js");
git("commit", "--quiet", "--message", "drop the tests");
git("push", "--quiet", ORIGIN_PATH, "untested");
const noTests = git("rev-parse", "HEAD");

// A commit with a folder below the root, held by a ref that is no branch so the list of branches is unchanged.
const ANCHOR = ".faff/anchors/run-1/KIT-17";
git("checkout", "--quiet", "-b", "anchored", seed);
mkdirSync(path.join(work, ANCHOR), { recursive: true });
writeFileSync(path.join(work, ANCHOR, "run-ledger.json"), "{}\n");
git("add", "--all");
git("commit", "--quiet", "--message", "anchored");
git("push", "--quiet", ORIGIN_PATH, "HEAD:refs/probe/anchored");
const anchored = git("rev-parse", "HEAD");

const origin: RunFile = { runFolder, path: "origin.git" };
const processes = new NodeProcessRunner();
const repository = new NodeOriginRepository(processes, { name: "Forge", email: "forge@example.invalid" });
const valueOf = <T>(result: Result<T, unknown>): T => result.unwrapOr((error) => assert.fail(JSON.stringify(error)));
const failure = <T>(result: Result<T, { readonly kind: string }>): string => result.match({ ok: () => "answered", err: (error) => error.kind });
const inOrigin = (...args: readonly string[]): string => execFileSync("git", ["--git-dir", ORIGIN_PATH, ...args], { env: GIT_ENV, encoding: "utf8" }).trim();

test("every branch tip comes back in one answer", async () => {
  assert.deepEqual([...valueOf(await repository.branchTips(origin))].toSorted(), [["main", main], ["red", red], ["topic", topic], ["untested", noTests]].toSorted());
});

test("two commits compare as ahead, behind, diverged or identical, with the commits the head adds", async () => {
  assert.deepEqual(valueOf(await repository.compare(origin, seed, topic)), { base: seed, mergeBase: seed, aheadBy: 1, behindBy: 0, commits: [topic] });
  assert.deepEqual(valueOf(await repository.compare(origin, main, topic)), { base: main, mergeBase: seed, aheadBy: 1, behindBy: 1, commits: [topic] });
  assert.deepEqual(valueOf(await repository.compare(origin, topic, topic)), { base: topic, mergeBase: topic, aheadBy: 0, behindBy: 0, commits: [] });
  assert.equal(failure(await repository.compare(origin, seed, "0".repeat(40))), "git-failed");
});

test("a file is read at a revision, the root is a folder, and anything else is Nothing", async () => {
  const read = async (revision: string, file: string): Promise<string> =>
    valueOf(await repository.read(origin, revision, file)).match({ some: (entry) => (entry.kind === "file" ? new TextDecoder().decode(entry.bytes) : "the root"), nothing: () => "nothing" });
  assert.equal(await read(topic, "topic.js"), "export const topic = true;\n");
  assert.equal(await read("topic", ""), "the root");
  assert.equal(await read(main, "topic.js"), "nothing");
  assert.equal(await read("no-such-ref", "lib.js"), "nothing");
});

test("the kind of what a revision holds at a path is named as git names it, and Nothing is what the origin lacks", async () => {
  const kind = async (revision: string, file: string): Promise<string> => valueOf(await repository.kindAt(origin, revision, file)).match({ some: (found) => found, nothing: () => "nothing" });
  assert.equal(await kind(anchored, ""), "commit");
  assert.equal(await kind(anchored, ".faff"), "tree");
  assert.equal(await kind(anchored, ANCHOR), "tree");
  assert.equal(await kind(anchored, `${ANCHOR}/run-ledger.json`), "blob");
  assert.equal(await kind(anchored, "lib.test.js"), "blob");
  assert.equal(await kind(inOrigin("rev-parse", `${anchored}^{tree}`), ""), "tree");
  assert.equal(await kind(anchored, ".faff/anchors/run-1/KIT-18"), "nothing");
  assert.equal(await kind(main, ANCHOR), "nothing");
  assert.equal(await kind("f".repeat(40), ""), "nothing");
  assert.equal(await kind("f".repeat(40), ANCHOR), "nothing");
  assert.equal(await kind("--help", ""), "nothing");
  assert.equal(await kind(anchored, "lib.test.js\nlib.js"), "nothing");
});

test("a squash has the base as its only parent, a merge has the head as its second, and neither moves a ref", async () => {
  const squash = valueOf(await repository.createMergeCommit(origin, { base: main, head: topic, strategy: "squash", message: "Squashed" }));
  const merge = valueOf(await repository.createMergeCommit(origin, { base: main, head: topic, strategy: "merge", message: "Merged" }));
  assert.deepEqual([inOrigin("log", "-1", "--format=%P %s", squash), inOrigin("log", "-1", "--format=%P %s", merge)], [`${main} Squashed`, `${main} ${topic} Merged`]);
  assert.equal(inOrigin("ls-tree", "--name-only", squash), "lib.js\nlib.test.js\npackage.json\ntopic.js");
  assert.equal(inOrigin("rev-parse", "refs/heads/main"), main);
});

test("a merge of two commits that change the same file differently fails", async () => {
  const clash = publish("clash", "lib.js", "export const n = 2;\n");
  assert.equal(failure(await repository.createMergeCommit(origin, { base: main, head: clash, strategy: "squash", message: "Clash" })), "git-failed");
});

test("ref updates apply together, and none applies when one ref is no longer where the update says", async () => {
  const moved = publish("moved", "moved.js", "export {};\n");
  const stale = await repository.updateRefs(origin, [{ kind: "move", ref: "refs/heads/moved", from: moved, to: topic }, { kind: "verify", ref: "refs/heads/topic", at: main }]);
  assert.equal(failure(stale), "git-failed");
  assert.equal(inOrigin("rev-parse", "refs/heads/moved"), moved);
  valueOf(await repository.updateRefs(origin, [{ kind: "move", ref: "refs/heads/moved", from: moved, to: topic }, { kind: "verify", ref: "refs/heads/topic", at: topic }]));
  assert.equal(inOrigin("rev-parse", "refs/heads/moved"), topic);
  valueOf(await repository.updateRefs(origin, [{ kind: "delete", ref: "refs/heads/moved", from: topic }]));
  assert.equal(valueOf(await repository.branchTips(origin)).has("moved"), false);
});

// The commits tested here are this test's own, so they run on this machine.
const tester = new NodeCommitTester(processes, new HostUntrustedCode(hostSettings(hostEnvironment())));

test("a commit whose tests pass is a success, and one whose tests fail is a failure", async () => {
  assert.equal(valueOf(await tester.test(origin, topic)), "success");
  assert.equal(valueOf(await tester.test(origin, red)), "failure");
});

test("a commit with no tests at all is a failure: nothing was shown to pass", async () => {
  assert.equal(valueOf(await tester.test(origin, noTests)), "failure");
});

test("a merge commit no branch points at yet can be tested", async () => {
  const unpublished = valueOf(await repository.createMergeCommit(origin, { base: main, head: topic, strategy: "squash", message: "Not published" }));
  assert.equal(valueOf(await tester.test(origin, unpublished)), "success");
});

test("a commit the origin does not hold is an error that says which step failed, and no folder is left behind", async () => {
  const leftBefore = readdirSync(tmpdir()).filter((name) => name.startsWith("faff-e2e-forge-") && !name.startsWith("faff-e2e-forge-test-")).length;
  const tested = await tester.test(origin, "0".repeat(40));
  assert.equal(tested.match({ ok: () => "tested", err: (error) => (error.kind === "checkout-failed" ? `${error.kind} at ${error.step}` : error.kind) }), "checkout-failed at fetch");
  assert.equal(readdirSync(tmpdir()).filter((name) => name.startsWith("faff-e2e-forge-") && !name.startsWith("faff-e2e-forge-test-")).length, leftBefore);
});

test("the caller's workspace gives its branch, a file by relative path and its standard input", async () => {
  git("checkout", "--quiet", "topic");
  const workspace = new NodeCallerWorkspace(processes, work, Readable.from(["piped ", "in\n"]));
  assert.equal(valueOf(await workspace.currentBranch()).unwrapOr("none"), "topic");
  assert.equal(valueOf(await workspace.readText("topic.js")), "export const topic = true;\n");
  assert.equal(failure(await workspace.readText("missing.md")), "unreadable");
  assert.equal(valueOf(await workspace.readStandardInput()), "piped in\n");
});

test("a workspace on no branch has no current branch, and a folder that is no repository is an error", async () => {
  git("checkout", "--quiet", "--detach", topic);
  assert.equal(valueOf(await new NodeCallerWorkspace(processes, work, Readable.from([])).currentBranch()).isNothing(), true);
  assert.equal(failure(await new NodeCallerWorkspace(processes, tmpdir(), Readable.from([])).currentBranch()), "git");
});

test("a head merges cleanly or conflicts, and a commit that is not there is a failure, not a conflict", async () => {
  const clashing = publish("clashing", "lib.js", "export const n = 3;\n");
  git("checkout", "--quiet", "main");
  assert.equal(valueOf(await repository.mergesCleanly(origin, main, topic)), true);
  assert.equal(valueOf(await repository.mergesCleanly(origin, valueOf(await repository.branchTips(origin)).get("clash") ?? "", clashing)), false);
  assert.equal(failure(await repository.mergesCleanly(origin, main, "f".repeat(40))), "git-failed");
});

test("a repository that cannot be read is a failure and never reads as a file that is not there", async () => {
  const nowhere: RunFile = { runFolder, path: "no-such-origin.git" };
  assert.equal(failure(await repository.read(nowhere, "main", "lib.js")), "git-failed");
  assert.equal(failure(await repository.read(nowhere, "main", "")), "git-failed");
  assert.equal(failure(await repository.branchTips(nowhere)), "git-failed");
  assert.equal(failure(await repository.kindAt(nowhere, anchored, "")), "git-failed");
  assert.equal(failure(await repository.kindAt(nowhere, anchored, ANCHOR)), "git-failed");
  const noGit = new NodeOriginRepository({ run: async () => Result.err({ kind: "program-not-found", program: "git" }) }, { name: "Forge", email: "forge@example.invalid" });
  assert.equal(failure(await noGit.read(origin, "main", "lib.js")), "git-not-run");
  assert.equal(failure(await noGit.kindAt(origin, anchored, ANCHOR)), "git-not-run");
  assert.equal(valueOf(await repository.read(origin, "main", "no-such-file.js")).isNothing(), true);
  assert.equal(valueOf(await repository.read(origin, "no-such-branch", "lib.js")).isNothing(), true);
  assert.equal(valueOf(await repository.read(origin, "main", "lib.js/below-a-file")).isNothing(), true);
});
