import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { type TestContext, test } from "node:test";
import { Maybe } from "../../../kernel/maybe.ts";
import { NodeSuiteWorkspace } from "./node-suite-workspace.ts";

const workspace = new NodeSuiteWorkspace();
const scratch = (t: TestContext): string => {
  const folder = mkdtempSync(path.join(tmpdir(), "faff-e2e-workspace-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  return folder;
};

test("a run folder is made fresh and private, with the folders above it, and a second attempt is refused", async (t) => {
  const runFolder = path.join(scratch(t), "runs", "one");
  const made = await workspace.create(runFolder);
  assert.equal(made.map((real) => path.basename(real)).unwrapOr(() => ""), "one");
  assert.equal(statSync(runFolder).mode & 0o777, 0o700);
  assert.deepEqual((await workspace.create(runFolder)).match({ ok: () => ({}), err: (error) => error }), { kind: "already-exists", path: runFolder });
});

test("text and JSON are written whole, over what was there, with the folders above made", async (t) => {
  const runFolder = scratch(t);
  const file = { runFolder, path: "cases/a/result.json" };
  assert.equal((await workspace.writeJson(file, { status: "pass", turns: Maybe.nothing(), usage: Maybe.some({ tokens: 3 }) })).isOk(), true);
  assert.deepEqual(JSON.parse(readFileSync(path.join(runFolder, file.path), "utf8")), { status: "pass", turns: null, usage: { tokens: 3 } });
  assert.equal((await workspace.writeText(file, "again\n")).isOk(), true);
  assert.equal(readFileSync(path.join(runFolder, file.path), "utf8"), "again\n");
  assert.deepEqual(readdirSync(path.join(runFolder, "cases/a")), ["result.json"]);
  const blocked = await workspace.writeText({ runFolder, path: "cases/a/result.json/below.txt" }, "x");
  assert.equal(blocked.match({ ok: () => "", err: (error) => error.kind }), "unwritable");
});

test("a folder is copied with everything in it, over a folder that keeps its other files", async (t) => {
  const runFolder = scratch(t);
  await workspace.writeText({ runFolder, path: "harness/test/a.test.mjs" }, "harness a");
  await workspace.writeText({ runFolder, path: "harness/test/deep/b.test.mjs" }, "harness b");
  await workspace.writeText({ runFolder, path: "arm/test/a.test.mjs" }, "arm a");
  await workspace.writeText({ runFolder, path: "arm/test/own.test.mjs" }, "arm own");
  assert.equal((await workspace.copyFolder({ runFolder, path: "harness/test" }, { runFolder, path: "arm/test" })).isOk(), true);
  const read = (name: string): string => readFileSync(path.join(runFolder, "arm/test", name), "utf8");
  assert.deepEqual([read("a.test.mjs"), read("deep/b.test.mjs"), read("own.test.mjs")], ["harness a", "harness b", "arm own"]);
  assert.equal((await workspace.copyFolder({ runFolder, path: "none" }, { runFolder, path: "arm/none" })).isErr(), true);
});

test("a scratch folder is new each time and is gone once removed", async () => {
  const first = (await workspace.makeScratchFolder()).unwrapOr(() => "");
  const second = (await workspace.makeScratchFolder()).unwrapOr(() => "");
  assert.equal(existsSync(first) && existsSync(second) && first !== second, true);
  await workspace.removeScratchFolder(first);
  await workspace.removeScratchFolder(second);
  assert.equal(existsSync(first) || existsSync(second), false);
});
