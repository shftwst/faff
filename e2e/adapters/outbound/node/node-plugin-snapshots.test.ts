import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { describePluginSnapshotError } from "../../../application/ports/outbound/plugin-snapshot.ts";
import { NodePluginSnapshots } from "./node-plugin-snapshots.ts";
import { NodeProcessRunner } from "./node-process-runner.ts";

const scratch = mkdtempSync(path.join(tmpdir(), "faff-e2e-snapshot-"));
test.after(() => rmSync(scratch, { recursive: true, force: true }));

const GIT_ENV = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.invalid" };
const git = (folder: string, ...args: readonly string[]): string => execFileSync("git", ["-C", folder, ...args], { env: GIT_ENV, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

const source = path.join(scratch, "source");
mkdirSync(path.join(source, "plugin"), { recursive: true });
git(source, "init", "--quiet", "--initial-branch=main");
const commit = (content: string): string => {
  writeFileSync(path.join(source, "plugin", "note.txt"), content);
  git(source, "add", "--all");
  git(source, "commit", "--quiet", "--message", content.trim());
  return git(source, "rev-parse", "HEAD");
};
const first = commit("first\n");
const second = commit("second\n");

const snapshots = new NodePluginSnapshots(new NodeProcessRunner());

test("a snapshot is the named commit checked out in a folder of its own, which discarding removes", async () => {
  writeFileSync(path.join(source, "plugin", "note.txt"), "uncommitted\n");
  const taken = await snapshots.take(source, "HEAD~1");
  assert.ok(taken.isOk(), taken.match({ ok: () => "", err: describePluginSnapshotError }));
  assert.deepEqual([taken.value.revision, readFileSync(path.join(taken.value.folder, "plugin", "note.txt"), "utf8")], [first, "first\n"]);
  assert.equal(git(taken.value.folder, "rev-parse", "HEAD"), first);
  assert.equal((await snapshots.discard(taken.value)).isOk(), true);
  assert.equal(existsSync(taken.value.scratch), false);
  assert.equal(git(source, "rev-parse", "HEAD"), second);
});

test("a ref that names no commit is an error that names the ref", async () => {
  const taken = await snapshots.take(source, "no-such-tag");
  assert.match(taken.match({ ok: () => "", err: describePluginSnapshotError }), /^no-such-tag names no commit in /);
});

test("two folders with the same files have the same digest, and a changed, renamed or added file changes it", async () => {
  const folder = (name: string, files: Readonly<Record<string, string>>): string => {
    for (const [relative, content] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(scratch, name, relative)), { recursive: true });
      writeFileSync(path.join(scratch, name, relative), content);
    }
    return path.join(scratch, name);
  };
  const digest = async (name: string, files: Readonly<Record<string, string>>): Promise<string> => (await snapshots.contentDigest(folder(name, files))).unwrapOr(() => "not digested");
  const same = await digest("a", { "skills/faff/bin/faff": "#!/bin/sh\n", "plugin.json": "{}" });
  assert.match(same, /^[0-9a-f]{64}$/);
  assert.equal(await digest("b", { "plugin.json": "{}", "skills/faff/bin/faff": "#!/bin/sh\n" }), same);
  assert.notEqual(await digest("c", { "skills/faff/bin/faff": "#!/bin/sh\nexit 1\n", "plugin.json": "{}" }), same);
  assert.notEqual(await digest("d", { "skills/faff/bin/faff2": "#!/bin/sh\n", "plugin.json": "{}" }), same);
  assert.notEqual(await digest("e", { "skills/faff/bin/faff": "#!/bin/sh\n", "plugin.json": "{}", extra: "" }), same);
});

test("a folder that is not there cannot be digested", async () => {
  assert.equal((await snapshots.contentDigest(path.join(scratch, "no-such-folder"))).match({ ok: () => "", err: (error) => error.kind }), "folder-not-digested");
});
