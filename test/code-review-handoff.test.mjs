import assert from "node:assert/strict";
import test from "node:test";
import { codeReviewHandoff } from "../plugin/skills/faffter-dark-adversarial-review/code-review.mjs";
import { mandatoryRemap } from "../plugin/skills/faffter-dark-adversarial-review/review-call.mjs";

for (const mode of ["automated", "interactive"]) {
  test(`${mode} review never turns a structural fault, crash or unknown exit into a skip`, () => {
    assert.equal(codeReviewHandoff(0, mode), null);
    for (const exit of [2, 3, 4, 6, 7, 11]) {
      const row = codeReviewHandoff(exit, mode);
      assert.equal(row.exit, exit);
      assert.equal(row.mode, mode);
      assert.equal(row.signal, "needs-human");
      assert.ok(row.require);
      assert.equal(row.adversarial_outcome, undefined);
      assert.equal(row.note, undefined);
    }
    for (const exit of [1, 10, 14, 137]) {
      const row = codeReviewHandoff(exit, mode);
      assert.equal(row.signal, undefined);
      assert.equal(row.adversarial_outcome, undefined);
      assert.equal(row.stop, "fault");
    }
    assert.deepEqual(codeReviewHandoff(13, mode), { exit: 13, mode, stop: "reconcile-diff" });
  });

  test(`${mode} advisory skips distinguish deadlines from exhaustion`, () => {
    assert.deepEqual(codeReviewHandoff(8, mode), { exit: 8, mode, signal: "pass", note: "phase2: skipped-deadline" });
    for (const exit of [5, 12]) {
      const row = codeReviewHandoff(exit, mode);
      assert.equal(row.signal, "pass");
      assert.equal(row.exit, exit);
      assert.equal(row.mode, mode);
      assert.match(row.note, /skip/i);
      if (mode === "automated") {
        assert.equal(row.adversarial_outcome, "chain-outage-skipped");
        assert.match(row.note, /^## Adversarial findings \u2014 SKIPPED \(all backends unreachable\)\n/);
        assert.match(row.note, /shipped without adversarial review/);
      } else {
        assert.equal(row.adversarial_outcome, undefined);
        assert.doesNotMatch(row.note, /shipped/);
      }
    }
  });

  test(`${mode} handoff preserves the mandatory override and the actionable outage`, () => {
    for (const raw of [5, 8, 9, 12]) {
      const row = codeReviewHandoff(mandatoryRemap(raw, true), mode);
      assert.equal(row.exit, 9);
      assert.equal(row.signal, "unavailable");
      assert.equal(row.adversarial_outcome, "mandatory-chain-outage");
      assert.match(row.require, /location.*action/i);
      assert.equal(row.note, undefined);
    }
    for (const raw of [2, 4, 6, 7, 11]) {
      assert.equal(codeReviewHandoff(mandatoryRemap(raw, true), mode).signal, "needs-human");
    }
  });
}

test("legacy, unknown and missing modes cannot opt in to advisory skips", () => {
  for (const mode of [null, undefined, "unattended", ""]) {
    for (const exit of [0, 5, 8, 9, 12, 13]) assert.equal(codeReviewHandoff(exit, mode), null);
  }
});
