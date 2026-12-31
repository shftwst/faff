// The composition root, run as a program: real adapters against a real folder.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const RUN_TS = path.join(path.dirname(fileURLToPath(import.meta.url)), "run.ts");
const run = (...args: readonly string[]) => spawnSync(process.execPath, [RUN_TS, ...args], { encoding: "utf8" });

test("an unknown command prints the usage and exits 2", () => {
  const ended = run("grade", "sequential", "/tmp");
  assert.equal(ended.status, 2);
  assert.match(ended.stderr, /^usage: score \{sequential,parallel\} <run folder>/);
});

test("a run folder that does not exist exits 4", () => {
  const ended = run("score", "sequential", path.join(tmpdir(), "faff-e2e-no-such-run"), "--run-untrusted-code-unsandboxed");
  assert.equal(ended.status, 4);
  assert.match(ended.stderr, /is not a folder/);
});

test("a folder that holds no run records is scored as unscorable, with every gap named", (t) => {
  const folder = mkdtempSync(path.join(tmpdir(), "faff-e2e-run-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  writeFileSync(path.join(folder, "notes.txt"), "not a run");
  const ended = run("score", "sequential", folder, "--run-untrusted-code-unsandboxed");
  const report = JSON.parse(ended.stdout);
  assert.equal(ended.status, 3);
  assert.equal(report.verdict, "unscorable");
  assert.equal(report.gates.find((gate: { name: string }) => gate.name === "single_run").detail, "repo is missing");
  assert.equal(report.gates.every((gate: { outcome: string }) => gate.outcome === "unscorable"), true);
});
