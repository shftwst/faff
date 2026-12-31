import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { type TestContext, test } from "node:test";
import type { ProcessRunner } from "../../../application/ports/outbound/process.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import { NodeProcessRunner } from "./node-process-runner.ts";
import { NodeRevisionSnapshots } from "./node-revision-snapshots.ts";
import { scratchRepository } from "./testing/scratch-repository.ts";

const snapshots = new NodeRevisionSnapshots(new NodeProcessRunner());

const scratch = (t: TestContext) => {
  const folder = mkdtempSync(path.join(tmpdir(), "faff-e2e-snapshots-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const repository = scratchRepository(folder, [{ "a.txt": "first" }, { "a.txt": "second", "b.txt": "added" }]);
  return { folder, checkout: path.join(folder, "work"), commits: repository.commits };
};

test("a revision resolves to its commit, and one the checkout does not have is Nothing", async (t) => {
  const { checkout, commits } = scratch(t);
  assert.deepEqual(await snapshots.resolveCommit(checkout, "HEAD"), Result.ok(Maybe.some(commits[1])));
  assert.deepEqual(await snapshots.resolveCommit(checkout, "HEAD~1"), Result.ok(Maybe.some(commits[0])));
  assert.deepEqual(await snapshots.resolveCommit(checkout, "no-such-branch"), Result.ok(Maybe.nothing()));
  assert.deepEqual(await snapshots.resolveCommit(checkout, "--help"), Result.ok(Maybe.nothing()));
});

test("a folder that is not a repository is an error, not a missing revision", async (t) => {
  const folder = mkdtempSync(path.join(tmpdir(), "faff-e2e-snapshots-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const resolved = await snapshots.resolveCommit(folder, "HEAD");
  assert.equal(resolved.match({ ok: () => "", err: (error) => error.kind }), "git-failed");
});

test("a git that runs out of time is an error value that names the step", async (t) => {
  const { checkout } = scratch(t);
  const stuck: ProcessRunner = { run: async (command) => Result.err({ kind: "timed-out", program: command.program, afterMs: command.timeoutMs, stdout: "", stderr: "" }) };
  const hurried = new NodeRevisionSnapshots(stuck, { queryMs: 5, initMs: 5, fetchMs: 5, checkoutMs: 5 });
  assert.deepEqual(await hurried.resolveCommit(checkout, "HEAD"), Result.err({ kind: "git-not-run", step: "resolving HEAD", cause: { kind: "timed-out", program: "git", afterMs: 5, stdout: "", stderr: "" } }));
});

test("changed and untracked paths are counted, and a clean checkout has none", async (t) => {
  const { checkout } = scratch(t);
  assert.deepEqual(await snapshots.uncommittedPaths(checkout), Result.ok(0));
  writeFileSync(path.join(checkout, "a.txt"), "edited");
  writeFileSync(path.join(checkout, "new.txt"), "untracked");
  assert.deepEqual(await snapshots.uncommittedPaths(checkout), Result.ok(2));
});

test("the main checkout is the folder that holds the repository's git folder", async (t) => {
  const { checkout } = scratch(t);
  const main = await snapshots.mainCheckout(checkout);
  assert.equal(main.map((folder) => path.basename(folder)).unwrapOr(() => ""), "work");
});

test("a snapshot holds the files of the commit asked for and none of the checkout's uncommitted changes", async (t) => {
  const { folder, checkout, commits } = scratch(t);
  writeFileSync(path.join(checkout, "a.txt"), "edited and not committed");
  const first = await snapshots.snapshot(checkout, commits[0] ?? "", { runFolder: folder, path: "old" });
  const head = await snapshots.snapshot(checkout, commits[1] ?? "", { runFolder: folder, path: "new" });
  assert.equal(first.isOk() && head.isOk(), true);
  assert.equal(readFileSync(path.join(folder, "old/a.txt"), "utf8"), "first");
  assert.equal(existsSync(path.join(folder, "old/b.txt")), false);
  assert.equal(readFileSync(path.join(folder, "new/a.txt"), "utf8"), "second");
  assert.equal(readFileSync(path.join(checkout, "a.txt"), "utf8"), "edited and not committed");
});

test("a snapshot into a folder that is already there is refused, as is a commit the checkout does not hold", async (t) => {
  const { folder, checkout, commits } = scratch(t);
  const again = await snapshots.snapshot(checkout, commits[0] ?? "", { runFolder: folder, path: "work" });
  assert.equal(again.match({ ok: () => "", err: (error) => error.kind }), "folder-not-made");
  const unknown = await snapshots.snapshot(checkout, "0".repeat(40), { runFolder: folder, path: "none" });
  assert.equal(unknown.match({ ok: () => "", err: (error) => `${error.kind}: ${error.kind === "git-failed" ? error.step : ""}` }), `git-failed: fetching the snapshot of ${"0".repeat(40)} in none`);
});
