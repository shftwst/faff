// The control-label manifest in bin/lib/labels.js: the names controlLabels derives from a prefix and
// per-role overrides, and the ordered operations groupTransitionOps emits. FAFF-1044 added the
// configurable label prefix, FAFF-1091 the per-role names and single-select state groups, and
// FAFF-218 the human-only automate label. The `faff labels` command itself runs through the CLI in
// test/claim-verdict.test.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CONTROL_LABEL_DEFS, controlLabels, groupTransitionOps } from "../plugin/skills/faff/bin/lib/labels.js";

// The default prefix must give the historical faff-* names (zero-config), and a custom prefix must
// give the role-mapped names, while color, tracker_owned, description and group pass through
// unchanged per entry.
const LABELS_SELFTEST_CASES = [
  // [prefix, expectedNames]; role, color, tracker_owned, description and group are checked per entry below
  ["faff", ["faff-automate", "faff-parked", "faff-awaiting-review", "faff-awaiting-spec-review", "faff-claimed", "faff-awaiting-adjudication", "faff-stacked"]],
  ["sd", ["sd-automate", "sd-parked", "sd-awaiting-review", "sd-awaiting-spec-review", "sd-claimed", "sd-awaiting-adjudication", "sd-stacked"]],
];

// Per-role name overrides round-trip through controlLabels(prefix, names).
// [prefix, names, expectedNames]: an overridden role renders its full name (spaces and colons
// allowed); every unset role stays `${prefix}-${role}`.
const LABELS_OVERRIDE_SELFTEST_CASES = [
  // A grouped name and a colon-bearing eligibility name; unset roles fall back to the prefix.
  ["faff", { parked: "State: Parked", automate: "Some group: eligible" },
    ["Some group: eligible", "State: Parked", "faff-awaiting-review", "faff-awaiting-spec-review", "faff-claimed", "faff-awaiting-adjudication", "faff-stacked"]],
  // A custom prefix with a single override: the override wins, the prefix fills the rest.
  ["sd", { claimed: "State: Claimed" },
    ["sd-automate", "sd-parked", "sd-awaiting-review", "sd-awaiting-spec-review", "State: Claimed", "sd-awaiting-adjudication", "sd-stacked"]],
];

// groupTransitionOps ordering table. [{targetRole, present, prefix, names}, expected].
// A grouped target clears every OTHER same-group present label FIRST, then adds; an ungrouped
// target (automate, stacked) is a plain add with no clears; an unknown role rejects. The markers
// "refuse" and "reject" stand for a refused tracker-owned role and a rejected unknown role.
const GROUP_TRANSITION_SELFTEST_CASES = [
  // move into claimed while parked + awaiting-review are present ⇒ remove both (in present-order), then add
  [{ targetRole: "claimed", present: ["faff-parked", "faff-awaiting-review"] },
    [{ action: "remove", label: "faff-parked" }, { action: "remove", label: "faff-awaiting-review" }, { action: "add", label: "faff-claimed" }]],
  // move into parked, nothing else present ⇒ a lone add (no clears)
  [{ targetRole: "parked", present: [] },
    [{ action: "add", label: "faff-parked" }]],
  // ungrouped target (stacked) while a state label is present ⇒ plain add, state label UNTOUCHED
  [{ targetRole: "stacked", present: ["faff-awaiting-review"] },
    [{ action: "add", label: "faff-stacked" }]],
  // The tracker-owned automate role is REFUSED by the transition verb too (never a plain add), so
  // the human-only eligibility label is not reachable through the sibling verb.
  [{ targetRole: "automate", present: ["faff-parked"] }, "refuse"],
  // custom prefix + override: clears the resolved present name, adds the resolved target name
  [{ targetRole: "claimed", present: ["State: Parked"], prefix: "faff", names: { parked: "State: Parked", claimed: "State: Claimed" } },
    [{ action: "remove", label: "State: Parked" }, { action: "add", label: "State: Claimed" }]],
  // unknown role ⇒ rejected
  [{ targetRole: "not-a-role", present: [] }, "reject"],
];

for (const [prefix, wantNames] of LABELS_SELFTEST_CASES) {
  test(`controlLabels(${JSON.stringify(prefix)}) names`, () => {
    const gotNames = controlLabels(prefix).map((l) => l.name);
    assert.equal(JSON.stringify(gotNames), JSON.stringify(wantNames));
  });

  test(`controlLabels(${JSON.stringify(prefix)}) role/color/tracker_owned/description/group pass through unchanged, name === \`\${prefix}-\${role}\``, () => {
    const labels = controlLabels(prefix);
    for (let i = 0; i < labels.length; i++) {
      const l = labels[i];
      const def = CONTROL_LABEL_DEFS[i];
      assert.equal(l.role, def.role, `entry ${i} role`);
      assert.equal(l.color, def.color, `${def.role} color`);
      assert.equal(!!l.tracker_owned, !!def.tracker_owned, `${def.role} tracker_owned`);
      assert.equal(l.description, def.description, `${def.role} description`);
      assert.equal(l.group, def.group, `${def.role} group`);
      assert.equal(l.name, `${prefix}-${l.role}`, `${def.role} name`);
    }
  });
}

for (const [prefix, names, wantNames] of LABELS_OVERRIDE_SELFTEST_CASES) {
  test(`controlLabels(${JSON.stringify(prefix)}, ${JSON.stringify(names)}) names`, () => {
    const gotNames = controlLabels(prefix, names).map((l) => l.name);
    assert.equal(JSON.stringify(gotNames), JSON.stringify(wantNames));
  });
}

for (const [inp, want] of GROUP_TRANSITION_SELFTEST_CASES) {
  test(`groupTransitionOps(${JSON.stringify(inp)})`, () => {
    const got = groupTransitionOps(inp);
    if (want === "reject") {
      assert.ok(got);
      assert.equal(got.rejected, true);
      assert.equal(got.targetRole, inp.targetRole);
    } else if (want === "refuse") {
      assert.ok(got);
      assert.equal(got.refused, true);
      assert.equal(got.targetRole, inp.targetRole);
    } else {
      assert.equal(JSON.stringify(got), JSON.stringify(want));
    }
  });
}
