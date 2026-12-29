// FAFF-1263: `faff evidence-readiness`, the measurable exit criterion for the warn-only period.
// The cases moved here from the module's in-file self-test (FAFF-1419) call evaluate, resolveWriterCommits,
// wholeToken and the module's constants directly, with no git repository. The last test runs the command
// through the CLI. test/faff-1263-evidence-readiness.test.mjs runs the command against throwaway git repositories.

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  ROUTINE_FILES,
  UNSAFE_PATH,
  WRITER_MERGES,
  WRITER_PROOF_FILES,
  WRITER_TICKETS,
  evaluate,
  resolveWriterCommits,
  wholeToken,
} from "../plugin/skills/faff/bin/lib/evidence-readiness.js";
import { runCli } from "./helpers/run-cli.mjs";

// The fixtures are built once, when the file loads, and the tests only read them.
const writers = WRITER_TICKETS.map((issue, i) => ({ issue, commit: String(i).repeat(40), before_since: true }));
const files = [...ROUTINE_FILES, ...WRITER_PROOF_FILES];
const anchor = (run, issue, over = {}) => ({ anchor: `${run}/${issue}`, run, issue, status: "pass", files: [], present: files, bound: true, commit: "c", ...over });
const base = { since: "s".repeat(40), head: "h".repeat(40), writers, occasional: ["landing-progress.json"], dropped: [], ignored: [], unbound: [] };
const run = "run-20261014-000000-beepboop-list-aaaaaa";
const ready = (over) => evaluate({ ...base, anchors: [anchor(run, "FAFF-1")], ...over }).ready;
const P = "a".repeat(40), NEWER = "b".repeat(40), OTHER = "c".repeat(40);
const pinOnly = (pin) => ({ "FAFF-1266": pin });
const lines = [`${NEWER}\tfix: follow-up (FAFF-1266) (#9)`, `${OTHER}\tdocs: unrelated`, `${P}\tfeat: writer (FAFF-1266) (#1)`];

test("a clean qualifying window is ready", () => {
  assert.ok(ready({}));
});

test("an empty window is not ready", () => {
  assert.ok(!ready({ anchors: [] }));
});

test("a legacy anchor is one warning", () => {
  assert.equal(evaluate({ ...base, anchors: [anchor(run, "FAFF-1"), anchor(run, "FAFF-2", { status: "legacy" })] }).warnings, 1);
});

test("a failing anchor with several bad files is one warning", () => {
  assert.equal(evaluate({ ...base, anchors: [anchor(run, "FAFF-1", { status: "fail", files: ["a", "b", "c"] })] }).warnings, 1);
});

test("no beep-boop run is not ready", () => {
  assert.ok(!ready({ anchors: [anchor("run-20261014-000000-graft-FAFF-1", "FAFF-1")] }));
});

test("an unbound anchor does not qualify its run", () => {
  assert.ok(!ready({ anchors: [anchor(run, "FAFF-1", { bound: false })] }));
});

test("a missing routine file blocks", () => {
  assert.ok(!ready({ anchors: [anchor(run, "FAFF-1", { present: files.filter((f) => f !== "build-progress.json") })] }));
});

test("a missing writer-proof file blocks", () => {
  assert.ok(!ready({ anchors: [anchor(run, "FAFF-1", { present: ROUTINE_FILES })] }));
});

test("a dropped path blocks", () => {
  assert.ok(!ready({ dropped: [{ path: "x", reason: "y" }] }));
});

test("a writer merged after --since blocks", () => {
  assert.ok(!ready({ writers: writers.map((w, i) => (i === 0 ? { ...w, before_since: false } : w)) }));
});

test("a writer with no commit blocks", () => {
  assert.ok(!ready({ writers: writers.map((w, i) => (i === 0 ? { ...w, commit: null } : w)) }));
});

test("an ignored path does not block", () => {
  assert.ok(ready({ ignored: [{ path: "README.md", reason: "shallow" }] }));
});

test("an occasional file never blocks", () => {
  assert.ok(ready({}));
  assert.ok(Object.values(evaluate({ ...base, anchors: [anchor(run, "FAFF-1")] }).occasional_files).every((v) => v.observed === false));
});

test("whole-token binding rejects a longer number", () => {
  assert.equal(wholeToken("feat (FAFF-90)", "FAFF-9"), false);
  assert.equal(wholeToken("feat (FAFF-9) (#1)", "FAFF-9"), true);
});

test("a verified pin wins over a newer matching line", () => {
  assert.equal(resolveWriterCommits(lines, ["FAFF-1266"], pinOnly(P))["FAFF-1266"], P);
});

test("a pin absent from the log falls back to the newest match", () => {
  assert.equal(resolveWriterCommits(lines, ["FAFF-1266"], pinOnly("d".repeat(40)))["FAFF-1266"], NEWER);
});

test("a pin whose subject does not name the ticket falls back", () => {
  assert.equal(resolveWriterCommits(lines, ["FAFF-1266"], pinOnly(OTHER))["FAFF-1266"], NEWER);
});

test("an unpinned ticket with no match is null", () => {
  assert.equal(resolveWriterCommits(lines, ["FAFF-1267"], { "FAFF-1267": null })["FAFF-1267"], null);
});

test("the subject match is the literal parenthesised ticket", () => {
  assert.equal(resolveWriterCommits([`${P}\tfeat (FAFF-12660)`, `${OTHER}\tfeat for FAFF-1266`], ["FAFF-1266"], {})["FAFF-1266"], null);
});

test("WRITER_MERGES has exactly the writer tickets, each null or a full sha", () => {
  assert.ok(Object.isFrozen(WRITER_MERGES));
  assert.equal(JSON.stringify(Object.keys(WRITER_MERGES).sort()), JSON.stringify([...WRITER_TICKETS].sort()));
  assert.ok(Object.values(WRITER_MERGES).every((v) => v === null || /^[0-9a-f]{40}$/.test(v)));
});

test("unsafe path characters are recognised", () => {
  assert.ok(UNSAFE_PATH.test("a|b"));
  assert.ok(UNSAFE_PATH.test("a\nb"));
  assert.ok(!UNSAFE_PATH.test("a/b"));
});

// Runs the command through the CLI, in a temporary folder with its own .faff/config.yaml.
test("the command without --since exits 2 and says the revision is required", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "faff-evidence-readiness-cli-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, ".faff"));
  fs.writeFileSync(path.join(root, ".faff", "config.yaml"), "");
  const r = runCli(["evidence-readiness"], { cwd: root });
  assert.equal(r.code, 2);
  assert.equal(r.stdout, "");
  assert.equal(r.stderr, "faff evidence-readiness: --since <rev> is required\n");
});
