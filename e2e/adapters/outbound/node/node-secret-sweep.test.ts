import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { Command } from "../../../application/ports/outbound/process.ts";
import { describeSweepError } from "../../../application/ports/outbound/secret-sweep.ts";
import { Result } from "../../../kernel/result.ts";
import { ScriptedProcessRunner } from "../memory/scripted-process-runner.ts";
import { NodeProcessRunner } from "./node-process-runner.ts";
import { NodeSecretSweep } from "./node-secret-sweep.ts";

const KEY = "key-that-must-stay-out";
const scratch = mkdtempSync(path.join(tmpdir(), "faff-e2e-sweep-"));
test.after(() => rmSync(scratch, { recursive: true, force: true }));

const GIT_ENV = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.invalid" };
const git = (folder: string, ...args: readonly string[]): string => execFileSync("git", ["-C", folder, ...args], { env: GIT_ENV, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

/** A run folder with a working copy that has one commit, and a bare origin with none. */
const runFolder = (name: string): string => {
  const folder = path.join(scratch, name);
  mkdirSync(path.join(folder, "repo"), { recursive: true });
  git(path.join(folder, "repo"), "init", "--quiet", "--initial-branch=main");
  writeFileSync(path.join(folder, "repo", "README.md"), "Timer Kit\n");
  git(path.join(folder, "repo"), "add", "README.md");
  git(path.join(folder, "repo"), "commit", "--quiet", "--message", "seed");
  execFileSync("git", ["init", "--quiet", "--bare", path.join(folder, "origin.git")], { env: GIT_ENV });
  return folder;
};

const sweep = new NodeSecretSweep(new NodeProcessRunner());
const answer = async (folder: string, gitFolder: string): Promise<string> => (await sweep.searchHistory({ runFolder: folder, path: gitFolder }, [KEY])).match({ ok: (found) => found, err: describeSweepError });

test("a secret is removed from every kept file and git's own files are left as they are", async () => {
  const folder = runFolder("files");
  for (const relative of ["tracker.json", "repo/.faff/runs/r/note.md", "repo/.git/note", "origin.git/objects/ab", "clean.txt"]) {
    mkdirSync(path.dirname(path.join(folder, relative)), { recursive: true });
    writeFileSync(path.join(folder, relative), relative === "clean.txt" ? "nothing to hide" : `before ${KEY} between ${KEY} after`);
  }
  symlinkSync(path.join(folder, "tracker.json"), path.join(folder, "link-to-tracker"));
  const changed = await sweep.redactFiles({ runFolder: folder, path: "" }, ["", KEY].filter((secret) => secret !== ""));
  assert.deepEqual(changed.unwrapOr(() => []), ["repo/.faff/runs/r/note.md", "tracker.json"]);
  assert.equal(readFileSync(path.join(folder, "tracker.json"), "utf8"), "before [redacted] between [redacted] after");
  assert.equal(readFileSync(path.join(folder, "repo/.git/note"), "utf8").includes(KEY), true);
  assert.equal(readFileSync(path.join(folder, "origin.git/objects/ab"), "utf8").includes(KEY), true);
});

test("a history without the secret is clean, an empty one too, and a folder that is not there has no history", async () => {
  const folder = runFolder("clean");
  assert.deepEqual([await answer(folder, "repo/.git"), await answer(folder, "origin.git"), await answer(folder, "no-such.git")], ["clean", "clean", "no-repository"]);
});

test("a secret committed and then deleted from the working copy is found in the history", async () => {
  const folder = runFolder("committed");
  const repo = path.join(folder, "repo");
  writeFileSync(path.join(repo, "leak.txt"), `token=${KEY}\n`);
  git(repo, "add", "leak.txt");
  git(repo, "commit", "--quiet", "--message", "leak");
  git(repo, "rm", "--quiet", "leak.txt");
  git(repo, "commit", "--quiet", "--message", "remove the leak");
  assert.equal(await answer(folder, "repo/.git"), "holds-secret");
});

test("a secret in a commit that was amended away, which no branch names any more, is still found", async () => {
  const folder = runFolder("amended");
  const repo = path.join(folder, "repo");
  writeFileSync(path.join(repo, "leak.txt"), `token=${KEY}\n`);
  git(repo, "add", "leak.txt");
  git(repo, "commit", "--quiet", "--message", "leak");
  writeFileSync(path.join(repo, "leak.txt"), "token=removed\n");
  git(repo, "add", "leak.txt");
  git(repo, "commit", "--quiet", "--amend", "--message", "no leak");
  assert.equal(await answer(folder, "repo/.git"), "holds-secret");
});

test("a folder git cannot read as a repository is an error, never a clean answer", async () => {
  const folder = runFolder("broken");
  mkdirSync(path.join(folder, "broken.git"));
  assert.match(await answer(folder, "broken.git"), /^git could not list commits: git exited with 128: /);
});

test("a search that fails after the commits were listed is an error, never a clean answer", async () => {
  const folder = runFolder("search-fails");
  const failing = new ScriptedProcessRunner((command) =>
    command.args.includes("rev-list") ? Result.ok({ code: 0, stdout: "abc123\n", stderr: "" }) : Result.ok({ code: 2, stdout: "", stderr: "fatal: unable to read tree" }),
  );
  const searched = await new NodeSecretSweep(failing).searchHistory({ runFolder: folder, path: "repo/.git" }, [KEY]);
  assert.equal(searched.match({ ok: (found) => found, err: describeSweepError }), "git could not search commits: git exited with 2: fatal: unable to read tree");
  const absent = new NodeSecretSweep(new ScriptedProcessRunner(() => Result.err({ kind: "program-not-found", program: "git" })));
  assert.equal((await absent.searchHistory({ runFolder: folder, path: "repo/.git" }, [KEY])).match({ ok: (found) => found, err: describeSweepError }), "git could not list commits: git is not installed");
});

test("the secret reaches git on standard input and never on its command line", async () => {
  const folder = runFolder("command-line");
  const commands: Command[] = [];
  const recording = new ScriptedProcessRunner((command) => {
    commands.push(command);
    return Result.ok({ code: command.args.includes("rev-list") ? 0 : 1, stdout: "abc123\n", stderr: "" });
  });
  assert.equal((await new NodeSecretSweep(recording).searchHistory({ runFolder: folder, path: "repo/.git" }, [KEY, "second-key"])).unwrapOr(() => "holds-secret"), "clean");
  const [, search] = commands;
  assert.deepEqual(search?.args.slice(2), ["grep", "-q", "-F", "-f", "-", "abc123"]);
  assert.equal(search?.stdin.unwrapOr(""), `${KEY}\nsecond-key\n`);
  assert.equal(commands.some((command) => command.args.join(" ").includes(KEY)), false);
});

test("a run folder that cannot be listed is an error", async () => {
  const swept = await sweep.redactFiles({ runFolder: path.join(scratch, "no-such-run"), path: "" }, [KEY]);
  assert.equal(swept.match({ ok: () => "", err: (error) => error.kind }), "files-not-swept");
});
