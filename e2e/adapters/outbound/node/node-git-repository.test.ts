import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { ProcessRunner } from "../../../application/ports/outbound/process.ts";
import type { RunFile } from "../../../application/ports/outbound/run-store.ts";
import { Result } from "../../../kernel/result.ts";
import { NodeGitRepository } from "./node-git-repository.ts";
import { NodeProcessRunner } from "./node-process-runner.ts";
import { scratchRepository } from "./testing/scratch-repository.ts";

const runFolder = mkdtempSync(path.join(tmpdir(), "faff-e2e-git-"));
test.after(() => rmSync(runFolder, { recursive: true, force: true }));
const { commits } = scratchRepository(runFolder, [{ "retry.js": "one" }, { "retry.js": "two" }]);
const [first = "", second = ""] = commits;
const origin: RunFile = { runFolder, path: "origin.git" };
const git = new NodeGitRepository(new NodeProcessRunner());
const answer = <T>(result: Result<T, unknown>): T | string => result.match({ ok: (value): T | string => value, err: (error) => JSON.stringify(error) });

test("a ref resolves to its commit, and a ref the repository lacks is Nothing", async () => {
  assert.equal(answer((await git.resolveRef(origin, "refs/heads/main")).map((tip) => tip.unwrapOr("none"))), second);
  assert.equal(answer((await git.resolveRef(origin, "refs/heads/release")).map((tip) => tip.unwrapOr("none"))), "none");
});

test("an object id is a commit only when the repository holds that commit", async () => {
  assert.equal(answer(await git.isCommit(origin, first)), true);
  assert.equal(answer(await git.isCommit(origin, "0".repeat(40))), false);
});

test("ancestry is answered yes or no", async () => {
  assert.equal(answer(await git.isAncestor(origin, first, "refs/heads/main")), true);
  assert.equal(answer(await git.isAncestor(origin, second, first)), false);
});

test("a folder that is not a repository is an error, not a no", async () => {
  const answered = await git.isAncestor({ runFolder, path: "nowhere.git" }, first, "refs/heads/main");
  assert.equal(answered.match({ ok: () => "answered", err: (error) => (error.kind === "git-failed" ? `${error.kind} ${error.exitCode} ${error.query}` : error.kind) }), `git-failed 128 merge-base --is-ancestor ${first} refs/heads/main`);
});

test("git that cannot be started is an error that carries the cause", async () => {
  const noGit: ProcessRunner = { run: async () => Result.err({ kind: "program-not-found", program: "git" }) };
  const answered = await new NodeGitRepository(noGit).isCommit(origin, first);
  assert.deepEqual(answered.match({ ok: () => ({}), err: (error) => error }), { kind: "git-not-run", cause: { kind: "program-not-found", program: "git" } });
});
