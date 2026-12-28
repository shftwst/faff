// FAFF-1399: the priority table behind `faff discovered-scope-priority` (bin/lib/discovered-scope-priority.js).
// One test per table row against the pure lookup, then one run through the real CLI. The CLI's argument
// handling and the SKILL.md wiring are covered in test/faff-1399-discovered-scope-priority.test.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { discoveredScopePriority } from "../plugin/skills/faff/bin/lib/discovered-scope-priority.js";
import { runCli } from "./helpers/run-cli.mjs";

// Exhaustive case table: one row per distinct table condition, plus the FAFF-1399 DONE's
// explicitly-named edge cases: the gate_defect short-circuit over relationship:"none", and
// the chain-gap --source chain-gap / --relationship parent combination.
const DISCOVERED_SCOPE_PRIORITY_CASES = [
  // [{relationship, source, gateDefect}], want
  [{ relationship: "none", source: "build", gateDefect: true }, "high"],       // gate_defect short-circuit over a relationship:"none" input
  [{ relationship: "blocker", source: "build", gateDefect: false }, "high"],   // relationship == blocker
  [{ relationship: "blocker", source: "chain-gap", gateDefect: false }, "high"], // upstream chain-gap -> blocker -> high
  [{ relationship: "peer", source: "post-merge", gateDefect: false }, "high"],  // source == post-merge (regression on main)
  [{ relationship: "none", source: "ci-triage", gateDefect: false }, "high"],   // source == ci-triage (regression on main)
  [{ relationship: "blocked-by", source: "build", gateDefect: false }, "medium"], // relationship == blocked-by
  [{ relationship: "blocked-by", source: "chain-gap", gateDefect: false }, "medium"], // downstream chain-gap -> blocked-by -> medium
  [{ relationship: "parent", source: "chain-gap", gateDefect: false }, "medium"], // sub-ticket chain-gap -> parent -> medium
  [{ relationship: "peer", source: "review", gateDefect: false }, "medium"],    // source == review
  [{ relationship: "none", source: "review", gateDefect: false }, "medium"],    // source == review, relationship none
  [{ relationship: "peer", source: "build", gateDefect: false }, "low"],        // default row: peer + build
  [{ relationship: "none", source: "build", gateDefect: false }, "low"],        // default row: none + build
  [{ relationship: "none", source: "orchestrator", gateDefect: false }, "low"], // default row: orchestrator-lane entry
  [{ relationship: "peer", source: "chain-gap", gateDefect: false }, "low"],    // peer chain-gap -> peer -> low
  // gate_defect wins over every other condition, including ones that would otherwise be lower:
  [{ relationship: "peer", source: "build", gateDefect: true }, "high"],
  [{ relationship: "blocked-by", source: "review", gateDefect: true }, "high"],
];

for (const [input, want] of DISCOVERED_SCOPE_PRIORITY_CASES) {
  test(`relationship=${input.relationship} source=${input.source} gateDefect=${input.gateDefect} → ${want}`, () => {
    assert.equal(discoveredScopePriority(input), want);
  });
}

test("the CLI prints the verdict for a relationship, a source and --gate-defect", () => {
  const r = runCli(["discovered-scope-priority", "--relationship", "none", "--source", "build", "--gate-defect"]);
  assert.equal(r.code, 0);
  assert.equal(r.stdout, "high\n");
});
