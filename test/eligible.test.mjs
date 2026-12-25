// FAFF-61 / FAFF-1097: the automation-eligibility function (bin/lib/eligible.js).
// One signal decides: the faff-automate label. The default and tracker arguments stay only to
// keep the fixed three-argument signature and never change the verdict. FAFF-1044 / FAFF-1091:
// a configured label prefix or a per-role override renames that label, and the stale
// "faff-automate" literal never matches under either.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { runCli } from "./helpers/run-cli.mjs";

const require = createRequire(import.meta.url);
const { automationEligible, normalizeEligibilityLabels } = require("../plugin/skills/faff/bin/lib/eligible.js");

// --- the verdict table, one test per row ---
// Rows: [[labels, default, trackerPresent], want]. Only faff-automate presence decides; the rows
// that vary default and trackerPresent show they are ignored.
const ELIGIBLE_CASES = [
  [[["faff-automate"], "opt-in", true], true],                    // explicit include, tracker present
  [[["faff-automate"], "opt-in", false], true],                   // explicit include, git-only ⇒ still eligible
  [[["faff-automate"], "garbage", true], true],                   // default ignored; automate present wins
  [[[], "opt-in", true], false],                                  // unlabelled ⇒ ineligible (one opt-in model)
  [[[], "opt-in", false], false],                                 // unlabelled, git-only ⇒ ineligible (opt-in everywhere)
  [[[], "garbage", false], false],                                // default ignored; absent ⇒ ineligible
  [[[], "opt-in", undefined], false],                             // legacy 2-arg call ⇒ ineligible
];
for (const [[labels, def, tracker], want] of ELIGIBLE_CASES) {
  test(`labels=[${labels.join(",")}] default=${def} tracker=${tracker} → ${want}`, () => {
    assert.equal(automationEligible(labels, def, tracker), want);
  });
}

// --- a configured prefix resolves automate by role against that prefix ---
// normalizeEligibilityLabels maps the configured-prefix label onto the literal automationEligible
// compares, and the default-prefix "faff-automate" does not match under a custom prefix (no
// cross-prefix fallback). Rows: [rawLabels, prefix, default, trackerPresent, want], judged after
// normalizeEligibilityLabels and automationEligible.
const ELIGIBLE_PREFIX_CASES = [
  [["sd-automate"], "sd", "opt-in", true, true],             // explicit include under the configured prefix
  [["faff-automate"], "sd", "opt-in", true, false],          // default-prefix label doesn't match under "sd"
];
for (const [rawLabels, prefix, def, tracker, want] of ELIGIBLE_PREFIX_CASES) {
  test(`labels=[${rawLabels.join(",")}] prefix=${prefix} default=${def} tracker=${tracker} → ${want}`, () => {
    const normLabels = normalizeEligibilityLabels(rawLabels, prefix);
    assert.equal(automationEligible(normLabels, def, tracker), want);
  });
}

// --- a renamed automate (tracking.control_labels.automate), mirroring the prefix axis ---
// Row 1: the override name resolves eligible. Row 2: with an override set, the stale default
// literal "faff-automate" resolves NOT eligible; it must never fail open.
// Rows: [rawLabels, prefix, automateName, default, trackerPresent, want].
const ELIGIBLE_OVERRIDE_CASES = [
  [["Some group: eligible"], "faff", "Some group: eligible", "opt-in", true, true],  // override recognised eligible
  [["faff-automate"], "faff", "Some group: eligible", "opt-in", true, false],        // stale default literal NOT eligible
];
for (const [rawLabels, prefix, automateName, def, tracker, want] of ELIGIBLE_OVERRIDE_CASES) {
  test(`labels=[${rawLabels.join(",")}] prefix=${prefix} automateName=${JSON.stringify(automateName)} → ${want}`, () => {
    const normLabels = normalizeEligibilityLabels(rawLabels, prefix, automateName);
    assert.equal(automationEligible(normLabels, def, tracker), want);
  });
}

// --- the CLI seam: exactly as CI / users invoke it ---
test("CLI: faff eligible prints true for a faff-automate label", () => {
  const r = runCli(["eligible", "--label", "faff-automate"]);
  assert.equal(r.code, 0);
  assert.equal(r.stdout.trim(), "true");
});
