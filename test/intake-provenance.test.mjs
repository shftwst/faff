// FAFF-212 intake provenance guard (bin/lib/intake-provenance.js): the parts that need no
// filesystem, one test per table row. intakeVerdict and intakeExit decide whether a ticket came
// through the front door: a recorded marker first, then a human-set faff-automate label (FAFF-223),
// under the configured prefix (FAFF-1044) or a renamed automate label (FAFF-1091).
// validateIntakeRecord holds a copy of the argument checks that `faff intake-record` makes inline
// (FAFF-220 added --initiated), so its rows test that copy and not the command. initiatedOf reads
// the audit field back. The commands themselves run against fixture roots in intakecheck.test.mjs.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { initiatedOf, intakeExit, intakeVerdict, validateIntakeRecord } = require("../plugin/skills/faff/bin/lib/intake-provenance.js");

// [marker, labels, mode, want, interactive]. A row that leaves out interactive means false. The
// result is compared as JSON text, so key order counts.
const INTAKECHECK_SELFTEST_CASES = [
  // basis: recorded via wins, no warn, exit 0
  [{ intake: { via: "jot" } }, [], "block", { satisfied: true, basis: "jot", exit: 0 }],
  [{ intake: { via: "backfill" } }, [], "block", { satisfied: true, basis: "backfill", exit: 0 }],
  [{ intake: { via: "fast_track", reason: "prod outage" } }, [], "block", { satisfied: true, basis: "fast_track", exit: 0 }],
  // FAFF-1043: the retired jot-intake label is inert; it satisfies nothing on its own.
  [null, ["faff-jot-intake"], "block", { satisfied: false, basis: "no-provenance", exit: 3 }],
  // FAFF-223: faff-automate (write-abstained, human-set) → eligibility-gesture, NO warn, exit 0
  [null, ["faff-automate"], "block", { satisfied: true, basis: "eligibility-gesture", exit: 0 }],
  // FAFF-223: precedence; a recorded marker still wins over the eligibility-gesture label
  [{ intake: { via: "jot" } }, ["faff-automate"], "block", { satisfied: true, basis: "jot", exit: 0 }],
  // FAFF-1043: with the bridge gone, a ticket carrying the retired label plus automate resolves
  // eligibility-gesture; satisfied, and WITHOUT the spurious warn the bridge used to add.
  [null, ["faff-jot-intake", "faff-automate"], "block", { satisfied: true, basis: "eligibility-gesture", exit: 0 }],
  // neither, block → unsatisfied exit 3
  [null, [], "block", { satisfied: false, basis: "no-provenance", exit: 3 }],
  // FAFF-223: PAIRED bypass; same no-provenance block case, but --interactive → exit 0
  // (the human at the keyboard is the sanction). Pinned against the non-interactive exit-3
  // case directly above: the only difference is the interactive dimension.
  [null, [], "block", { satisfied: false, basis: "no-provenance", exit: 0 }, true],
  // FAFF-223: --interactive is a no-op when the verdict is already satisfied (no spurious bypass flag)
  [{ intake: { via: "jot" } }, [], "block", { satisfied: true, basis: "jot", exit: 0 }, true],
  // FAFF-223: --interactive is a no-op under warn (warn never blocked anyway; still exit 0)
  [null, [], "warn", { satisfied: false, basis: "no-provenance", exit: 0 }, true],
  // neither, WARN → unsatisfied but exit 0 (warn never blocks)
  [null, [], "warn", { satisfied: false, basis: "no-provenance", exit: 0 }],
  // off → always satisfied, exit 0, even with no marker / no label
  [null, [], "off", { satisfied: true, basis: "gate-off", exit: 0 }],
  // malformed marker (null) + the retired label → still gates as absent (no-provenance; warn mode, so exit 0)
  [null, ["faff-jot-intake"], "warn", { satisfied: false, basis: "no-provenance", exit: 0 }],
];

for (const [marker, labels, mode, want, interactive = false] of INTAKECHECK_SELFTEST_CASES) {
  const via = marker && marker.intake && marker.intake.via;
  test(`via=${via} labels=[${labels.join(",")}] mode=${mode}${interactive ? " --interactive" : ""} → ${JSON.stringify(want)}`, () => {
    const v = intakeVerdict(marker, labels, mode);
    const exit = intakeExit(v, mode, interactive);
    const got = { satisfied: v.satisfied, basis: v.basis, ...(v.warn ? { warn: true } : {}), exit };
    assert.equal(JSON.stringify(got), JSON.stringify(want));
  });
}

// [labels, prefix, want basis]. A configured prefix looks for <prefix>-automate. The default
// "faff-automate" does not satisfy under another prefix (no cross-prefix fallback), and the retired
// jot-intake label satisfies nothing at any prefix.
const INTAKE_PREFIX_SELFTEST_CASES = [
  [["sd-jot-intake"], "sd", "no-provenance"],     // retired: inert even at its own prefix
  [["sd-automate"], "sd", "eligibility-gesture"],
  [["faff-automate"], "sd", "no-provenance"],     // default-prefix label doesn't satisfy under "sd"
];

for (const [labels, prefix, wantBasis] of INTAKE_PREFIX_SELFTEST_CASES) {
  test(`labels=[${labels.join(",")}] prefix=${prefix} → basis=${wantBasis}`, () => {
    const v = intakeVerdict(null, labels, "block", prefix);
    assert.equal(v.basis, wantBasis);
  });
}

// [labels, prefix, automateName, want basis]. A renamed automate label counts as the front-door
// signal even under the default prefix, and the stale default literal stops counting once the role
// is renamed.
const INTAKE_OVERRIDE_SELFTEST_CASES = [
  [["Some group: eligible"], "faff", "Some group: eligible", "eligibility-gesture"],
  [["faff-automate"], "faff", "Some group: eligible", "no-provenance"],
];

for (const [labels, prefix, automateName, wantBasis] of INTAKE_OVERRIDE_SELFTEST_CASES) {
  test(`labels=[${labels.join(",")}] prefix=${prefix} automateName=${JSON.stringify(automateName)} → basis=${wantBasis}`, () => {
    const v = intakeVerdict(null, labels, "block", prefix, automateName);
    assert.equal(v.basis, wantBasis);
  });
}

// validateIntakeRecord, in memory: fast-track needs a reason, fast-track is stored as fast_track,
// and an unknown via or an unknown initiated value is rejected.
const INTAKE_RECORD_SELFTEST_CASES = [
  // [via, reason, initiated] → { accepted, via?, initiated? }   (initiated omitted ⇒ absent flag)
  ["jot", null, undefined, { accepted: true, via: "jot" }],
  ["backfill", null, undefined, { accepted: true, via: "backfill" }],
  ["fast-track", "prod outage", undefined, { accepted: true, via: "fast_track" }],
  ["fast-track", null, undefined, { accepted: false }],          // fast-track without reason → reject, write nothing
  ["fast-track", "  ", undefined, { accepted: false }],           // whitespace-only reason → reject
  ["bogus", null, undefined, { accepted: false }],                // unknown via → reject
  // FAFF-220: --initiated validation (parity with --via). Valid modes accepted + echoed; bogus → reject.
  ["jot", null, "interactive", { accepted: true, via: "jot", initiated: "interactive" }],
  ["jot", null, "autonomous", { accepted: true, via: "jot", initiated: "autonomous" }],
  ["jot", null, "bogus", { accepted: false }],                    // invalid initiated → reject (parity with --via)
  ["jot", null, "", { accepted: false }],                          // empty initiated → not a member → reject
];

for (const [via, reason, initiated, want] of INTAKE_RECORD_SELFTEST_CASES) {
  test(`via=${via} reason=${JSON.stringify(reason)} initiated=${JSON.stringify(initiated)} → ${JSON.stringify(want)}`, () => {
    const got = validateIntakeRecord(via, reason, initiated);
    const pick = want.accepted
      ? { accepted: got.accepted, via: got.via, ...(want.initiated !== undefined ? { initiated: got.initiated } : {}) }
      : { accepted: got.accepted };
    assert.equal(JSON.stringify(pick), JSON.stringify(want));
  });
}

// initiatedOf: a recorded mode reads back as itself; a v1 marker, a missing key, an unknown value
// and no marker at all read back as null, with no error.
const INITIATED_OF_SELFTEST_CASES = [
  [{ schema: 2, initiated: "interactive" }, "interactive"],   // v2 recorded mode → itself
  [{ schema: 2, initiated: "autonomous" }, "autonomous"],
  [{ schema: 2, intake: { via: "jot" } }, null],              // v2, no initiated (mode-unknown) → null
  [{ schema: 1, intake: { via: "jot" } }, null],              // legacy v1 marker (no key) → null, grandfathered
  [{ schema: 2, initiated: "bogus" }, null],                  // malformed/unknown value → null
  [null, null],                                               // absent marker → null
];

for (const [marker, want] of INITIATED_OF_SELFTEST_CASES) {
  test(`marker=${JSON.stringify(marker)} → ${JSON.stringify(want)}`, () => {
    assert.equal(initiatedOf(marker), want);
  });
}
