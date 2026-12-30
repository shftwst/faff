import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { describeGitHistoryError } from "../../../application/ports/outbound/git-history.ts";
import { errorOf, valueOf } from "../../../domain/decision-models/testing/samples.ts";
import { scratchRepository } from "../node/testing/scratch-repository.ts";
import { NodeGitHistory } from "./node-git-history.ts";

const history = new NodeGitHistory();

const repository = (t: TestContext): { readonly work: string; readonly commit: string } => {
  const folder = mkdtempSync(path.join(tmpdir(), "faff-e2e-history-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const { commits } = scratchRepository(folder, [{ "a.txt": "line one\nline two\n", "bom.txt": "\ufeffmarked\n" }]);
  return { work: path.join(folder, "work"), commit: commits[0] ?? "" };
};

test("git says what kind an object is, which blob a path names at a commit, and the blob's text", async (t) => {
  const { work, commit } = repository(t);
  assert.equal(valueOf(await history.objectType(work, commit)), "commit");
  const blob = valueOf(await history.blobAt(work, commit, "a.txt"));
  assert.match(blob, /^[0-9a-f]{40}$/);
  assert.equal(valueOf(await history.objectType(work, blob)), "blob");
  assert.equal(valueOf(await history.blobText(work, blob)), "line one\nline two\n");
});

test("a byte-order mark at the start of a file stays in its text", async (t) => {
  const { work, commit } = repository(t);
  const blob = valueOf(await history.blobAt(work, commit, "bom.txt"));
  assert.equal(valueOf(await history.blobText(work, blob)), "\ufeffmarked\n");
});

test("an object or a path the checkout does not hold is git's failure, with what git said", async (t) => {
  const { work, commit } = repository(t);
  const unknown = errorOf(await history.objectType(work, "0".repeat(40)));
  assert.equal(unknown.kind, "git-failed");
  assert.match(describeGitHistoryError(unknown), /^git cat-file -t 0{40} failed: .*\S/);
  assert.equal(errorOf(await history.blobAt(work, commit, "no-such-file.txt")).kind, "git-failed");
  assert.equal(errorOf(await history.objectType(path.join(work, "..", "not-a-folder"), commit)).kind, "git-failed");
});

test("a blob that is not UTF-8 is an error and is not repaired", async (t) => {
  const { work } = repository(t);
  const file = path.join(work, "latin1.bin");
  writeFileSync(file, Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a]));
  const blob = execFileSync("git", ["-C", work, "hash-object", "-w", file], { encoding: "utf8" }).trim();
  assert.deepEqual(errorOf(await history.blobText(work, blob)), { kind: "blob-not-utf8", blob });
});
