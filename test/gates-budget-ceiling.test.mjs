import { test, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { registerCaseStart } from "./helpers/case-start.mjs";
import { repo, pkg, gates, ownedRun, progressFile, readProgress } from "./helpers/gates-budget.mjs";

const require = createRequire(import.meta.url);
registerCaseStart(import.meta.url);

const markerDir = mkdtempSync(join(tmpdir(), "faff-ceiling-marker-"));
after(() => rmSync(markerDir, { recursive: true, force: true }));

test("a unit that cannot finish by the ceiling is recorded errored, the run ends needs-human, and a higher ceiling retries it", async () => {
  // The unit writes the marker only if it runs to the end, so the marker is an order, not a clock.
  const marker = join(markerDir, "finished");
  const dir = repo(pkg({ lint: `sleep 4 && touch '${marker}'`, test: "true" }));
  const run = ownedRun(dir);
  const first = gates(dir, ["--json", "--resume", "--budget-secs", "1", "--run-dir", run, "--unit", "ABC-1"], { FAFF_RUN_HEARTBEAT_STALE_SECS: "1" });   // ceiling 2 s
  assert.equal(existsSync(marker), false, "the call stopped at the ceiling, not when the unit finished");
  await sleep(4000);
  assert.equal(existsSync(marker), false, "the ceiling cut stopped the unit");
  assert.equal(first.status, 3);
  assert.equal(first.json.units_done, 1);
  const rec = readProgress(dir).done[0];
  assert.equal(rec.reason, "exceeds-call-budget");
  assert.equal(rec.ceiling_secs, 2);

  const second = gates(dir, ["--json", "--resume", "--budget-secs", "1"]);
  assert.equal(second.status, 1);
  assert.equal(second.json.signal, "needs-human");
  assert.deepEqual(second.json.contract.rungs, [{ kind: "LINT", status: "errored" }, { kind: "UNIT", status: "pass" }]);

  // Leave a ceiling cut behind again, then resume under a budget whose ceiling is higher.
  rmSync(progressFile(dir), { force: true });
  assert.equal(gates(dir, ["--resume", "--budget-secs", "1"]).status, 3);
  const retried = gates(dir, ["--json", "--resume", "--budget-secs", "8"]);
  assert.equal(retried.status, 0, retried.stdout);
  assert.equal(retried.json.contract.rungs[0].status, "pass");
});

test("a call whose first unit outlasts the budget still runs it to the ceiling, and units_done rises every exit-3 call", () => {
  const dir = repo(pkg({ lint: "sleep 3", typecheck: "sleep 3", test: "true" }));
  const seen = [];
  for (let i = 0; i < 5; i++) {
    const r = gates(dir, ["--json", "--resume", "--budget-secs", "2"]);   // ceiling 4 s
    if (r.status !== 3) { assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr); break; }
    seen.push(r.json.units_done);
  }
  assert.ok(seen.length >= 1);
  for (let i = 1; i < seen.length; i++) assert.ok(seen[i] > seen[i - 1], `units_done ${seen}`);
});

test("setup time before the first unit does not shorten that unit's ceiling", async () => {
  const { runBudgetedLadder } = require("../plugin/skills/faff/bin/lib/gates-select.js");
  const dir = repo(pkg({ lint: "sleep 3" }));
  // Setup takes 3 s, longer than the 2 s budget. Measured from the call's start the 4 s ceiling would
  // cut the 3 s unit after 1 s; measured on the call clock, the unit finishes inside it.
  const afterSetup = () => new Promise((r) => setTimeout(r, 3000));
  const res = await runBudgetedLadder(dir, { budgetSecs: 2, resume: false, afterSetup });
  assert.ok(res.outcome, JSON.stringify(res));
  assert.ok(res.outcome.setup_ms >= 3000);
  assert.equal(res.outcome.rungs[0].status, "pass");
});
