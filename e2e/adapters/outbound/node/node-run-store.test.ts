import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { NodeRunStore } from "./node-run-store.ts";

const scratchRun = (t: { after: (cleanup: () => void) => void }): string => {
  const runFolder = mkdtempSync(path.join(tmpdir(), "faff-e2e-store-"));
  t.after(() => rmSync(runFolder, { recursive: true, force: true }));
  mkdirSync(path.join(runFolder, "repo", ".faff", "runs", "run-1"), { recursive: true });
  writeFileSync(path.join(runFolder, "tracker.json"), '{"issues":{}}');
  writeFileSync(path.join(runFolder, "repo", ".faff", "runs", "run-1", "captured.md"), Buffer.from([0xef, 0xbb, 0xbf, 0x68, 0x69]));
  writeFileSync(path.join(runFolder, "repo", ".faff", "runs", "notes.md"), "");
  return runFolder;
};

const store = new NodeRunStore();

test("text and bytes are read from a path below the run folder", async (t) => {
  const runFolder = scratchRun(t);
  assert.equal((await store.readText({ runFolder, path: "tracker.json" })).unwrapOr(() => ""), '{"issues":{}}');
  const bytes = await store.readBytes({ runFolder, path: "repo/.faff/runs/run-1/captured.md" });
  assert.deepEqual([...bytes.unwrapOr(() => new Uint8Array())], [0xef, 0xbb, 0xbf, 0x68, 0x69]);
});

test("a folder lists its entries by name, and says which are folders", async (t) => {
  const runFolder = scratchRun(t);
  assert.deepEqual((await store.list({ runFolder, path: "repo/.faff/runs" })).unwrapOr(() => []), [
    { name: "notes.md", isFolder: false },
    { name: "run-1", isFolder: true },
  ]);
  assert.deepEqual((await store.list({ runFolder, path: "" })).unwrapOr(() => []).map((entry) => entry.name), ["repo", "tracker.json"]);
});

test("a file or folder that is not there is not-found, also when the path runs through a file", async (t) => {
  const runFolder = scratchRun(t);
  const errorOf = async (file: string) => (await store.readText({ runFolder, path: file })).match({ ok: () => "read", err: (error) => error.kind });
  assert.equal(await errorOf("forge.json"), "not-found");
  assert.equal(await errorOf("tracker.json/inside"), "not-found");
  assert.deepEqual((await store.list({ runFolder, path: "repo/.faff/prep" })).match({ ok: () => ({}), err: (error) => error }), { kind: "not-found", path: "repo/.faff/prep" });
});

test("anything else that stops a read is unreadable, with the system's reason", async (t) => {
  const runFolder = scratchRun(t);
  const asFile = await store.readText({ runFolder, path: "repo" });
  assert.equal(asFile.match({ ok: () => "read", err: (error) => `${error.kind} ${error.path}` }), "unreadable repo");
  assert.match(asFile.match({ ok: () => "", err: (error) => (error.kind === "unreadable" ? error.detail : "") }), /EISDIR/);
});
