import assert from "node:assert/strict";
import { test } from "node:test";
import { MemoryGitRepository } from "./memory-git-repository.ts";
import { MemoryOriginRepository } from "./memory-origin-repository.ts";
import { MemoryRunStore } from "./memory-run-store.ts";

const store = new MemoryRunStore("/run", new Map([["tracker.json", "{}"], ["repo/.faff/runs/run-1/run-ledger.json", "{}"], ["repo/.faff/runs/run-1/KIT-17/merge-record.json", "{}"]]));
const origin = { runFolder: "/run", path: "origin.git" };

test("the in-memory store answers as a folder on disk would", async () => {
  assert.equal((await store.readText({ runFolder: "/run", path: "tracker.json" })).unwrapOr(() => "missing"), "{}");
  assert.equal((await store.readText({ runFolder: "/other", path: "tracker.json" })).isErr(), true);
  assert.deepEqual((await store.list({ runFolder: "/run", path: "" })).unwrapOr(() => []), [
    { name: "repo", isFolder: true },
    { name: "tracker.json", isFolder: false },
  ]);
  assert.deepEqual((await store.list({ runFolder: "/run", path: "repo/.faff/runs/run-1" })).unwrapOr(() => []), [
    { name: "KIT-17", isFolder: true },
    { name: "run-ledger.json", isFolder: false },
  ]);
  assert.deepEqual((await store.list({ runFolder: "/run", path: "repo/.faff/prep" })).match({ ok: () => ({}), err: (error) => error }), { kind: "not-found", path: "repo/.faff/prep" });
  assert.deepEqual([...(await store.readBytes({ runFolder: "/run", path: "tracker.json" })).unwrapOr(() => new Uint8Array())], [123, 125]);
});

test("the in-memory repository answers from what it was told it holds", async () => {
  const git = new MemoryGitRepository({ refs: new Map([["refs/heads/main", "b"]]), commits: new Set(["a", "b"]), reachable: new Map([["refs/heads/main", new Set(["a", "b"])]]) });
  assert.equal((await git.resolveRef(origin, "refs/heads/main")).map((tip) => tip.unwrapOr("none")).unwrapOr(() => ""), "b");
  assert.equal((await git.resolveRef(origin, "refs/heads/other")).map((tip) => tip.isNothing()).unwrapOr(() => false), true);
  assert.equal((await git.isCommit(origin, "c")).unwrapOr(() => true), false);
  assert.equal((await git.isAncestor(origin, "a", "refs/heads/main")).unwrapOr(() => false), true);
  assert.equal((await git.isAncestor(origin, "c", "refs/heads/main")).unwrapOr(() => true), false);
});

test("the in-memory origin names what it holds at a path as a folder, a file or the commit itself, and Nothing for what it lacks", async () => {
  const held = new MemoryOriginRepository({
    tips: new Map([["main", "a"], ["bare", "z"]]),
    files: new Map([["a:lib.js", "x"], ["a:.faff/anchors/run-1/KIT-17/run-ledger.json", "{}"]]),
    comparison: { base: "a", mergeBase: "a", aheadBy: 0, behindBy: 0, commits: [] },
    conflicting: new Set(),
  });
  const kind = async (revision: string, path: string): Promise<string> => (await held.kindAt(origin, revision, path)).unwrapOr(() => assert.fail("a failure")).match({ some: (found) => found, nothing: () => "nothing" });
  assert.deepEqual(
    [await kind("a", ""), await kind("a", "lib.js"), await kind("a", ".faff"), await kind("a", ".faff/anchors/run-1/KIT-17"), await kind("a", ".faff/anchors/run-1/KIT-17/run-ledger.json")],
    ["commit", "blob", "tree", "tree", "blob"],
  );
  assert.deepEqual([await kind("a", ".faff/anchors/run-1/KIT-18"), await kind("a", ".fa"), await kind("c", ""), await kind("c", "lib.js")], ["nothing", "nothing", "nothing", "nothing"]);
  assert.deepEqual([await kind("z", ""), await kind("z", "lib.js")], ["commit", "nothing"]);
});
