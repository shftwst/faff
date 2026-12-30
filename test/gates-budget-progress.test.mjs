import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { writeFileSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { CLI, env, git, repo, pkg, gates, progressFile, readProgress } from "./helpers/gates-budget.mjs";

test("progress redacts configured and secret-shaped values from a failing unit, stores no pass detail, and is ignored by git", () => {
  const dir = repo({
    // A CI `run: node --test` step is the shard-capable UNIT rung the file pool splits.
    ".github/workflows/ci.yml": "on: pull_request\njobs:\n  t:\n    runs-on: ubuntu-latest\n    steps:\n      - run: node --test\n",
    ".faff/config.yaml": "gates:\n  local_test_files: t/*.test.mjs\n  local_shard_concurrency: 1\nbackends:\n  x:\n    api_key_env: GATES_BUDGET_TEST_KEY\n",
    // Largest first in the pool, so the failing file runs, then the slow one is cut.
    "t/a.test.mjs": `import { test } from "node:test";\n// ${"padding ".repeat(40)}\ntest("leaks", () => { throw "key " + process.env.GATES_BUDGET_TEST_KEY + " token=abcdefghijklmnop"; });\n`,
    "t/b.test.mjs": `import { test } from "node:test";\ntest("slow", async () => { await new Promise((r) => setTimeout(r, 15000)); });\n`,
  });
  const r = gates(dir, ["--json", "--budget-secs", "3"], { GATES_BUDGET_TEST_KEY: "configured-secret-value-123" });
  assert.equal(r.status, 3, r.stdout + r.stderr);
  const raw = readFileSync(progressFile(dir), "utf8");
  assert.equal(raw.includes("configured-secret-value-123"), false);
  assert.equal(raw.includes("abcdefghijklmnop"), false);
  const rec = readProgress(dir).done.find((u) => u.unit === "file:t/a.test.mjs");
  assert.equal(rec.status, "fail");
  assert.match(rec.detail, /\[REDACTED\]/);                // the configured secret value
  assert.match(rec.detail, /\[redacted\]/);                // the secret-shaped token=… value
  assert.equal(readFileSync(join(dir, ".faff", "gates", ".gitignore"), "utf8"), "*\n");
  assert.equal(git(dir, "status", "--porcelain"), "");
});

test("--clear-progress deletes the progress, runs nothing, and refuses other flags", () => {
  const dir = repo(pkg({ lint: "sleep 1", test: "sleep 6" }));
  assert.equal(gates(dir, ["--budget-secs", "3"]).status, 3);
  const c = gates(dir, ["--clear-progress"]);
  assert.equal(c.status, 0);
  assert.equal(c.stdout, "");
  assert.equal(existsSync(progressFile(dir)), false);
  assert.equal(gates(dir, ["--clear-progress", "--resume"]).status, 2);
});

// A CI `run: node --test` step is the shard-capable UNIT rung the file pool splits.
const POOL_CI = "on: pull_request\njobs:\n  t:\n    runs-on: ubuntu-latest\n    steps:\n      - run: node --test\n";
const quickTest = `import { test } from "node:test";\n// ${"padding ".repeat(40)}\ntest("quick", () => {});\n`;
const slowTest = `import { test } from "node:test";\ntest("slow", async () => { await new Promise((r) => setTimeout(r, 12000)); });\n`;

test("editing an ignored pool test file between calls reports plan-changed", () => {
  const dir = repo({
    ".github/workflows/ci.yml": POOL_CI,
    ".gitignore": "t/local.test.mjs\n",
    ".faff/config.yaml": "gates:\n  local_test_files: t/*.test.mjs\n  local_shard_concurrency: 1\n",
    "t/a.test.mjs": quickTest,
    "t/b.test.mjs": slowTest,
  });
  writeFileSync(join(dir, "t", "local.test.mjs"), `import { test } from "node:test";\ntest("local", () => {});\n`);
  assert.equal(gates(dir, ["--budget-secs", "3"]).status, 3);
  writeFileSync(join(dir, "t", "local.test.mjs"), `import { test } from "node:test";\ntest("local edited", () => {});\n`);
  assert.equal(gates(dir, ["--json", "--resume", "--budget-secs", "3"]).json.discarded, "plan-changed");
});

test("progress is rewritten after each recorded unit, so a killed call keeps what it finished", async () => {
  const dir = repo({
    ".github/workflows/ci.yml": POOL_CI,
    ".faff/config.yaml": "gates:\n  local_test_files: t/*.test.mjs\n  local_shard_concurrency: 1\n",
    "t/a.test.mjs": quickTest,
    "t/b.test.mjs": slowTest,
  });
  const child = spawn("node", [CLI, "gates", "run", "--root", dir, "--budget-secs", "60"], { env: env(), stdio: "ignore" });
  const deadline = Date.now() + 20000;
  while (!existsSync(progressFile(dir)) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 100));
  child.kill("SIGKILL");
  await new Promise((r) => child.on("exit", r));
  const units = readProgress(dir).done.map((u) => u.unit);
  assert.deepEqual(units, ["file:t/a.test.mjs"]);
});
