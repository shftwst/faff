import assert from "node:assert/strict";
import { test } from "node:test";
import { runCli } from "./helpers/run-cli.mjs";

function contract(input, status) {
  const run = runCli(["contract", "delivery-outcome"], { input: JSON.stringify(input) });
  assert.equal(run.code, status, run.stderr || run.stdout);
  return JSON.parse(run.stdout);
}

test("a native delivery confirmed with boolean true is shipped", () => {
  assert.deepEqual(contract({ outcome: "shipped", reason: "", corroborated: true }, 0), {
    outcome: "shipped", reason: "", conformant: true, violations: [],
  });
});

for (const value of [undefined, null, false, "false", "true", 0, 1, [], {}]) {
  test(`a shipped claim with corroborated=${JSON.stringify(value)} fails closed`, () => {
    const result = contract({ outcome: "shipped", corroborated: value }, 1);
    assert.equal(result.outcome, "failed");
    assert.equal(result.reason, "unconfirmed merge/deploy");
    assert.equal(result.conformant, false);
    assert.ok(result.violations.some(v => v.includes("not corroborated")));
  });
}

test("an unconfirmed delivery preserves the producer's diagnostic", () => {
  const result = contract({ outcome: "shipped", reason: "no merge receipt" }, 1);
  assert.equal(result.outcome, "failed");
  assert.equal(result.reason, "no merge receipt");
});

for (const outcome of ["failed", "not-ready"]) {
  test(`${outcome} requires a reason but no success confirmation`, () => {
    const reason = "deployment window closed";
    assert.deepEqual(contract({ outcome, reason }, 0), {
      outcome, reason, conformant: true, violations: [],
    });
    assert.equal(contract({ outcome }, 1).conformant, false);
  });
}
