import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { NodeSuiteFiles } from "./node-suite-files.ts";

const scratch = (t: { after: (cleanup: () => void) => void }): string => {
  const folder = mkdtempSync(path.join(tmpdir(), "faff-e2e-files-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  return folder;
};
const files = new NodeSuiteFiles();
const kindOf = <T>(result: { match: (cases: { ok: (value: T) => string; err: (error: { kind: string }) => string }) => string }): string => result.match({ ok: () => "ok", err: (error) => error.kind });

test("a file is written whole with the folders above it, added to, and read back", async (t) => {
  const root = scratch(t);
  const file = path.join(root, "records", "deep", "steps.jsonl");
  assert.equal((await files.writeText(file, "one\n")).unwrapOr(() => ""), file);
  await files.appendText(file, "two\n");
  await files.appendText(path.join(root, "new", "log.txt"), "first\n");
  assert.equal((await files.readText(file)).unwrapOr(() => ""), "one\ntwo\n");
  assert.equal(readFileSync(path.join(root, "new", "log.txt"), "utf8"), "first\n");
  await files.writeText(file, "replaced\n");
  assert.equal(readFileSync(file, "utf8"), "replaced\n");
});

test("what is not there is not-found, and what cannot be read or written says why", async (t) => {
  const root = scratch(t);
  writeFileSync(path.join(root, "plain"), "x");
  assert.equal(kindOf(await files.readText(path.join(root, "missing"))), "not-found");
  assert.equal(kindOf(await files.readText(path.join(root, "plain", "inside"))), "not-found");
  assert.equal(kindOf(await files.readText(root)), "unreadable");
  assert.equal(kindOf(await files.list(path.join(root, "missing"))), "not-found");
  assert.equal(kindOf(await files.writeText(path.join(root, "plain", "inside"), "x")), "unwritable");
  assert.equal(kindOf(await files.appendText(path.join(root, "plain", "inside"), "x")), "unwritable");
  assert.equal(kindOf(await files.rename(path.join(root, "missing"), path.join(root, "other"))), "unwritable");
});

test("a folder is listed by name, and the files below it are found at any depth", async (t) => {
  const root = scratch(t);
  for (const name of ["b/trials/haiku/a/candidate-r1.json", "b/trials/haiku/a/control-r1.json", "b/trials/qwen/b/candidate-r1.json", "b/summary.json", "a.txt"]) {
    mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    writeFileSync(path.join(root, name), "{}");
  }
  assert.deepEqual((await files.list(root)).unwrapOr(() => []), [{ name: "a.txt", isFolder: false }, { name: "b", isFolder: true }]);
  assert.deepEqual((await files.filesBelow(path.join(root, "b", "trials"))).unwrapOr(() => []), ["haiku/a/candidate-r1.json", "haiku/a/control-r1.json", "qwen/b/candidate-r1.json"]);
  assert.deepEqual((await files.filesBelow(path.join(root, "nothing"))).unwrapOr(() => ["unread"]), []);
});

test("folders are made and removed whole, a scratch folder is new each time, and removing what is not there succeeds", async (t) => {
  const root = scratch(t);
  await files.makeFolder(path.join(root, "x", "y"));
  writeFileSync(path.join(root, "x", "y", "file"), "x");
  assert.equal(statSync(path.join(root, "x", "y")).isDirectory(), true);
  assert.equal(kindOf(await files.remove(path.join(root, "x"))), "ok");
  assert.equal(existsSync(path.join(root, "x")), false);
  assert.equal(kindOf(await files.remove(path.join(root, "x"))), "ok");
  const [first, second] = [(await files.makeScratchFolder("faff-e2e-test-")).unwrapOr(() => ""), (await files.makeScratchFolder("faff-e2e-test-")).unwrapOr(() => "")];
  t.after(() => [first, second].forEach((folder) => rmSync(folder, { recursive: true, force: true })));
  assert.equal(first !== second && statSync(first).isDirectory() && path.basename(first).startsWith("faff-e2e-test-"), true);
});

test("a file is renamed, and a link is pointed at a new target in place of the old one", async (t) => {
  const root = scratch(t);
  writeFileSync(path.join(root, "ledger.csv"), "old");
  await files.rename(path.join(root, "ledger.csv"), path.join(root, "ledger.csv.old"));
  assert.deepEqual([existsSync(path.join(root, "ledger.csv")), readFileSync(path.join(root, "ledger.csv.old"), "utf8")], [false, "old"]);
  const link = path.join(root, "latest");
  await files.pointLink(link, path.join(root, "runs", "r1"));
  await files.pointLink(link, path.join(root, "runs", "r2"));
  assert.equal(readlinkSync(link), path.join(root, "runs", "r2"));
});
