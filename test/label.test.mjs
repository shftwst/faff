// FAFF-187: labelOp, the pure op builder behind `faff label add|remove` (bin/lib/label.js).
// One test per row of the three tables below. A manifest label gives an op descriptor, a name
// outside the manifest is rejected, and the tracker-owned eligibility label is refused in both
// directions (FAFF-218). A configured prefix (FAFF-1044) or a per-role name override (FAFF-1091)
// renames the manifest, and the old default name stops matching. The last test runs the command
// through the real entrypoint.

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { labelOp } from "../plugin/skills/faff/bin/lib/label.js";
import { runCli } from "./helpers/run-cli.mjs";

const LABEL_SELFTEST_CASES = [
  // [ {action, issue, label, present}, expected-or-"reject" ]
  // add of a manifest label, no present set ⇒ ensure_first true, noop null, entry set
  [{ action: "add", issue: "FAFF-99", label: "faff-parked", present: null },
    { action: "add", ensure_first: true, idempotent_noop: null, hasEntry: true, rejected: false }],
  // remove of a machine-breadcrumb manifest label ⇒ ensure_first false, manifest_entry null
  [{ action: "remove", issue: "FAFF-99", label: "faff-parked", present: null },
    { action: "remove", ensure_first: false, idempotent_noop: null, hasEntry: false, rejected: false }],
  // label not in manifest ⇒ rejected
  [{ action: "add", issue: "FAFF-99", label: "not-a-faff-label", present: null },
    { rejected: true }],
  // FAFF-218: the tracker-owned eligibility label is REFUSED in both directions
  [{ action: "add", issue: "FAFF-99", label: "faff-automate", present: null },
    { refused: true }],                                  // crank up
  [{ action: "remove", issue: "FAFF-99", label: "faff-automate", present: null },
    { refused: true }],                                  // crank down
  // refusal precedes idempotency: present-flags are ignored on the refused path
  [{ action: "add", issue: "FAFF-99", label: "faff-automate", present: ["faff-automate"] },
    { refused: true }],
  // add of a present machine-breadcrumb label ⇒ idempotent_noop true (refusal does NOT apply)
  [{ action: "add", issue: "FAFF-99", label: "faff-parked", present: ["faff-parked"] },
    { action: "add", ensure_first: true, idempotent_noop: true, hasEntry: true, rejected: false }],
  // add of an absent label (present set, label not in it) ⇒ idempotent_noop false
  [{ action: "add", issue: "FAFF-99", label: "faff-parked", present: ["faff-automate"] },
    { action: "add", ensure_first: true, idempotent_noop: false, hasEntry: true, rejected: false }],
  // remove of an absent label ⇒ idempotent_noop true (clean no-op)
  [{ action: "remove", issue: "FAFF-99", label: "faff-parked", present: ["faff-automate"] },
    { action: "remove", ensure_first: false, idempotent_noop: true, hasEntry: false, rejected: false }],
  // remove of a present label ⇒ idempotent_noop false (a real removal)
  [{ action: "remove", issue: "FAFF-99", label: "faff-parked", present: ["faff-parked"] },
    { action: "remove", ensure_first: false, idempotent_noop: false, hasEntry: false, rejected: false }],
  // FAFF-403: the new awaiting-review hold label is CLI-writable (no tracker_owned flag),
  // same shape as faff-parked; proves it slots into the manifest-driven op with no special-casing.
  [{ action: "add", issue: "FAFF-403", label: "faff-awaiting-review", present: null },
    { action: "add", ensure_first: true, idempotent_noop: null, hasEntry: true, rejected: false }],
  [{ action: "remove", issue: "FAFF-403", label: "faff-awaiting-review", present: null },
    { action: "remove", ensure_first: false, idempotent_noop: null, hasEntry: false, rejected: false }],
];

// FAFF-1044: a non-default prefix resolves the manifest by role, not the literal "faff-"
// string. A label carrying the DEFAULT prefix is rejected under a configured custom
// prefix (no cross-prefix fallback), and the tracker_owned refusal still fires by role.
const LABEL_PREFIX_SELFTEST_CASES = [
  [{ action: "add", issue: "FAFF-99", label: "sd-parked", present: null, prefix: "sd" },
    { action: "add", ensure_first: true, idempotent_noop: null, hasEntry: true, rejected: false }],
  [{ action: "add", issue: "FAFF-99", label: "faff-parked", present: null, prefix: "sd" },
    { rejected: true }],                                   // default-prefix name doesn't match under "sd"
  [{ action: "add", issue: "FAFF-99", label: "sd-automate", present: null, prefix: "sd" },
    { refused: true }],                                     // tracker_owned refusal still fires by role
];

// FAFF-1091: a per-role name override is threaded via `names`: labelOp finds a renamed label
// by its rendered name and still refuses the tracker-owned `automate` role, while the STALE
// default-prefix literal no longer matches once the role is renamed (no override-axis fallback,
// mirroring the prefix-axis rule). Injection safety: a colon-bearing override name round-trips
// as data (never a second identity), so it can neither be found under the wrong role nor corrupt
// the op: the emitted op carries the exact override string.
const LABEL_OVERRIDE_SELFTEST_CASES = [
  [{ action: "add", issue: "FAFF-1", label: "Some group: eligible", present: null, prefix: "faff", names: { automate: "Some group: eligible" } },
    { refused: true }],                                   // renamed automate refused by role
  [{ action: "remove", issue: "FAFF-1", label: "Some group: eligible", present: null, prefix: "faff", names: { automate: "Some group: eligible" } },
    { refused: true }],                                   // refusal is bidirectional, by role
  [{ action: "add", issue: "FAFF-1", label: "State: Parked", present: null, prefix: "faff", names: { parked: "State: Parked" } },
    { action: "add", ensure_first: true, idempotent_noop: null, hasEntry: true, rejected: false }], // renamed breadcrumb writable
  [{ action: "add", issue: "FAFF-1", label: "faff-automate", present: null, prefix: "faff", names: { automate: "Some group: eligible" } },
    { rejected: true }],                                  // stale default literal no longer matches once renamed
];

for (const [inp, want] of [...LABEL_SELFTEST_CASES, ...LABEL_PREFIX_SELFTEST_CASES, ...LABEL_OVERRIDE_SELFTEST_CASES]) {
  test(JSON.stringify(inp), () => {
    const got = labelOp(inp);
    if (want.refused) {
      assert.equal(got.refused, true);
      assert.equal(got.label, inp.label);
      assert.equal(got.action, inp.action);
    } else if (want.rejected) {
      assert.equal(got.rejected, true);
    } else {
      assert.ok(!got.rejected);
      assert.equal(got.action, want.action);
      assert.equal(got.ensure_first, want.ensure_first);
      assert.equal(got.idempotent_noop, want.idempotent_noop);
      if (want.hasEntry) {
        assert.ok(got.manifest_entry != null);
        assert.equal(got.manifest_entry.name, inp.label);
      } else {
        assert.equal(got.manifest_entry, null);
      }
      assert.equal(got.issue, inp.issue);
      assert.equal(got.label, inp.label);
    }
  });
}

// --- the CLI seam: exactly as CI / users invoke it ---
test("CLI: faff label add prints the label-op block for a control label", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "faff-label-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const r = runCli(["label", "add", "FAFF-99", "faff-parked", "--root", root]);
  assert.equal(r.code, 0);
  assert.match(r.stdout, /^```faff-contract:label-op\n[\s\S]*\n```\n$/);
  const op = JSON.parse(r.stdout.replace(/```faff-contract:label-op|```/g, "").trim());
  assert.equal(op.issue, "FAFF-99");
  assert.equal(op.label, "faff-parked");
  assert.equal(op.action, "add");
});
