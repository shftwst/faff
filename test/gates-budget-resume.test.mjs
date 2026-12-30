import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { repo, pkg, gates, progressFile } from "./helpers/gates-budget.mjs";

test("a finished run that discarded progress reports resumed.discarded and one call", () => {
  const dir = repo(pkg({ lint: "sleep 1", test: "sleep 6" }));
  assert.equal(gates(dir, ["--budget-secs", "3"]).status, 3);
  writeFileSync(join(dir, "untracked.txt"), "edit\n");
  const r = gates(dir, ["--json", "--resume", "--budget-secs", "20"]);
  assert.equal(r.status, 0, r.stdout);
  assert.deepEqual(r.json.resumed, { calls: 1, discarded: "tree-changed" });
});

test("units recorded in matching progress are not run again", () => {
  const mark = join(mkdtempSync(join(tmpdir(), "faff-gates-mark-")), "runs.log");
  const dir = repo(pkg({ lint: `echo run >> ${mark} && sleep 1`, test: "sleep 6" }));
  assert.equal(gates(dir, ["--budget-secs", "3"]).status, 3);
  assert.equal(gates(dir, ["--resume", "--budget-secs", "20"]).status, 0);
  assert.equal(readFileSync(mark, "utf8"), "run\n");
});

test("a required rung that fails after a resume ends the ladder with exit 1 and deletes the progress", () => {
  const dir = repo(pkg({ lint: "sleep 1", test: "sleep 4 && false" }));
  assert.equal(gates(dir, ["--budget-secs", "2"]).status, 3);
  assert.equal(existsSync(progressFile(dir)), true);
  const r = gates(dir, ["--json", "--resume", "--budget-secs", "10"]);
  assert.equal(r.status, 1);
  assert.equal(r.json.signal, "fail");
  assert.equal(existsSync(progressFile(dir)), false);
});
