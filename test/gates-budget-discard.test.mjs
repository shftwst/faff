import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync, readFileSync, symlinkSync, rmSync } from "node:fs";
import { join } from "node:path";
import { repo, pkg, gates, progressFile, readProgress } from "./helpers/gates-budget.mjs";

test("the non-JSON exit-3 output is the single incomplete line, preceded by the discard line when set", () => {
  const dir = repo(pkg({ lint: "sleep 1", test: "sleep 6" }));
  const r = gates(dir, ["--budget-secs", "3"]);
  assert.equal(r.status, 3);
  assert.equal(r.stdout, "gate ladder: incomplete (budget 3s): 1 of 2 units done; run again with --resume\n");
  writeFileSync(join(dir, "package.json"), JSON.stringify({ scripts: { lint: "sleep 1", test: "sleep 6" } }) + "\n");
  const again = gates(dir, ["--resume", "--budget-secs", "3"]);
  assert.equal(again.status, 3);
  assert.equal(again.stdout, "progress discarded: tree-changed\ngate ladder: incomplete (budget 3s): 1 of 2 units done; run again with --resume\n");
});

test("a tree change, a plan change and stale progress each discard the progress", () => {
  const dir = repo(pkg({ lint: "sleep 1", test: "sleep 6" }));
  assert.equal(gates(dir, ["--budget-secs", "3"]).status, 3);
  writeFileSync(join(dir, "untracked.txt"), "new\n");
  assert.equal(gates(dir, ["--json", "--resume", "--budget-secs", "3"]).json.discarded, "tree-changed");

  mkdirSync(join(dir, ".faff"), { recursive: true });
  writeFileSync(join(dir, ".faff", "config.yaml"), "gates:\n  rung_timeout_ms: 900000\n");
  assert.equal(gates(dir, ["--json", "--resume", "--budget-secs", "3"]).json.discarded, "plan-changed");

  const p = readProgress(dir);
  p.written_at = new Date(Date.now() - 2 * 3600 * 1000).toISOString();
  writeFileSync(progressFile(dir), JSON.stringify(p));
  const stale = gates(dir, ["--json", "--resume", "--budget-secs", "3"]);
  assert.equal(stale.json.discarded, "stale");
  assert.equal(stale.json.units_done, 1);
});

test("changing gates.run_budget_secs does not change the plan", () => {
  const dir = repo(pkg({ lint: "sleep 1", test: "sleep 6" }));
  mkdirSync(join(dir, ".faff"), { recursive: true });
  writeFileSync(join(dir, ".faff", "config.yaml"), "gates:\n  run_budget_secs: 3\n");
  assert.equal(gates(dir, ["--resume"]).status, 3);
  writeFileSync(join(dir, ".faff", "config.yaml"), "gates:\n  run_budget_secs: 4\n");
  const r = gates(dir, ["--json", "--resume"]);
  const discarded = r.json.status === "incomplete" ? r.json.discarded : r.json.resumed.discarded;
  assert.equal(discarded, undefined);
  if (r.json.status !== "incomplete") assert.equal(r.json.resumed.calls, 2);
});

test("a malformed or symlinked progress file is reported unreadable and never used", () => {
  const dir = repo(pkg({ lint: "sleep 1", test: "sleep 6" }));
  assert.equal(gates(dir, ["--budget-secs", "3"]).status, 3);
  writeFileSync(progressFile(dir), "{not json");
  assert.equal(gates(dir, ["--json", "--resume", "--budget-secs", "3"]).json.discarded, "unreadable");
  const real = join(dir, "elsewhere.json");
  writeFileSync(real, readFileSync(progressFile(dir)));
  rmSync(progressFile(dir));
  symlinkSync(real, progressFile(dir));
  const r = gates(dir, ["--json", "--resume", "--budget-secs", "3"]);
  assert.equal(r.json.discarded, "unreadable");
});
