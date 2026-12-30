import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { repo, pkg, gates, ownedRun, contractBlock, progressFile, readProgress } from "./helpers/gates-budget.mjs";

test("an incomplete call exits 3 with no contract block, and --resume finishes with the uninterrupted contract", () => {
  const dir = repo(pkg({ lint: "sleep 1", test: "sleep 6" }));
  const run = ownedRun(dir);
  const target = ["--run-dir", run, "--unit", "ABC-1"];
  const first = gates(dir, ["--json", "--budget-secs", "5", ...target]);
  const firstTick = readFileSync(join(run, "heartbeat.ABC-1"), "utf8");
  assert.equal(first.status, 3, first.stderr);
  assert.equal(first.json.status, "incomplete");
  assert.equal(first.json.units_done, 1);
  assert.equal(first.json.units_total, 2);
  assert.equal("contract" in first.json, false);
  assert.equal("receipt" in first.json, false);
  assert.equal("signal" in first.json, false);
  // A budget cut is discarded: only the finished lint unit is in progress.
  assert.deepEqual(readProgress(dir).done.map((u) => [u.rung_index, u.unit, u.status]), [[0, "whole", "pass"]]);

  const second = gates(dir, ["--json", "--resume", "--budget-secs", "5", ...target]);
  assert.ok(Date.parse(readFileSync(join(run, "heartbeat.ABC-1"), "utf8").trim()) > Date.parse(firstTick.trim()));
  assert.equal(second.status, 0, second.stderr);
  assert.equal(second.json.resumed.calls, 2);
  assert.deepEqual(second.json.receipt, { signal: "pass", violations: [] });
  assert.equal("discarded" in second.json.resumed, false);
  assert.equal(existsSync(progressFile(dir)), false);

  const plain = gates(dir, []);
  const resumedText = gates(dir, ["--budget-secs", "5"]);   // fresh progress; finishes in two calls below
  assert.equal(resumedText.status, 3);
  const finished = gates(dir, ["--resume", "--budget-secs", "5"]);
  assert.equal(finished.status, 0);
  assert.equal(contractBlock(finished.stdout), contractBlock(plain.stdout));
});
