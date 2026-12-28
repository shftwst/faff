// FAFF-152, FAFF-992: computeParkHistory, the counting core behind `faff park-history`.
// One test per row of the case table: park records are counted per issue and root-cause class
// inside a rolling 21-day window that ends at an injected now, and an issue is flagged as
// repeat_parked at three parks of the same class. The CLI seam is driven through the real
// entrypoint in faff-tidy-repeat-park.test.mjs.

import { test } from "node:test";
import assert from "node:assert/strict";
import { computeParkHistory } from "../plugin/skills/faff/bin/lib/park-history.js";

const PARK_HISTORY_SELFTEST_CASES = [
  // [parks, now, onlyIssue, wantRepeatParked]
  // FLAG: 3 same-class within 21d → flagged.
  [[
    { issue_id: "ISS-RP", root_cause_class: "punt-not-closed", timestamp: "2026-06-01T09:00:00Z" },
    { issue_id: "ISS-RP", root_cause_class: "punt-not-closed", timestamp: "2026-06-08T09:00:00Z" },
    { issue_id: "ISS-RP", root_cause_class: "punt-not-closed", timestamp: "2026-06-15T09:00:00Z" },
  ], "2026-06-16T00:00:00Z", null, ["ISS-RP"]],
  // UNDER: only 2 same-class in window → not flagged.
  [[
    { issue_id: "ISS-U", root_cause_class: "gap", timestamp: "2026-06-08T09:00:00Z" },
    { issue_id: "ISS-U", root_cause_class: "gap", timestamp: "2026-06-15T09:00:00Z" },
  ], "2026-06-16T00:00:00Z", null, []],
  // WINDOW: a 3rd same-class park but dated > 21d before now → not flagged.
  [[
    { issue_id: "ISS-W", root_cause_class: "cycle", timestamp: "2026-05-01T09:00:00Z" },
    { issue_id: "ISS-W", root_cause_class: "cycle", timestamp: "2026-06-08T09:00:00Z" },
    { issue_id: "ISS-W", root_cause_class: "cycle", timestamp: "2026-06-15T09:00:00Z" },
  ], "2026-06-16T00:00:00Z", null, []],
  // MIXED: 3 parks across 3 different classes → not flagged (threshold is per-class).
  [[
    { issue_id: "ISS-M", root_cause_class: "punt-not-closed", timestamp: "2026-06-01T09:00:00Z" },
    { issue_id: "ISS-M", root_cause_class: "gap", timestamp: "2026-06-08T09:00:00Z" },
    { issue_id: "ISS-M", root_cause_class: "cycle", timestamp: "2026-06-15T09:00:00Z" },
  ], "2026-06-16T00:00:00Z", null, []],
  // EXACT-EDGE: a same-class park exactly 21d before now is inside the window.
  [[
    { issue_id: "ISS-E", root_cause_class: "other", timestamp: "2026-05-26T00:00:00Z" },
    { issue_id: "ISS-E", root_cause_class: "other", timestamp: "2026-06-05T00:00:00Z" },
    { issue_id: "ISS-E", root_cause_class: "other", timestamp: "2026-06-16T00:00:00Z" },
  ], "2026-06-16T00:00:00Z", null, ["ISS-E"]],
  // FILTER: --issue narrows the result to one issue even when others would flag.
  [[
    { issue_id: "ISS-RP", root_cause_class: "gap", timestamp: "2026-06-01T09:00:00Z" },
    { issue_id: "ISS-RP", root_cause_class: "gap", timestamp: "2026-06-08T09:00:00Z" },
    { issue_id: "ISS-RP", root_cause_class: "gap", timestamp: "2026-06-15T09:00:00Z" },
    { issue_id: "ISS-OTHER", root_cause_class: "gap", timestamp: "2026-06-01T09:00:00Z" },
    { issue_id: "ISS-OTHER", root_cause_class: "gap", timestamp: "2026-06-08T09:00:00Z" },
    { issue_id: "ISS-OTHER", root_cause_class: "gap", timestamp: "2026-06-15T09:00:00Z" },
  ], "2026-06-16T00:00:00Z", "ISS-RP", ["ISS-RP"]],
  // OUT-OF-ENUM: a record with a bogus class is ignored, not counted.
  [[
    { issue_id: "ISS-X", root_cause_class: "not-a-real-class", timestamp: "2026-06-01T09:00:00Z" },
    { issue_id: "ISS-X", root_cause_class: "not-a-real-class", timestamp: "2026-06-08T09:00:00Z" },
    { issue_id: "ISS-X", root_cause_class: "not-a-real-class", timestamp: "2026-06-15T09:00:00Z" },
  ], "2026-06-16T00:00:00Z", null, []],
  // FAFF-992: records carrying the new reconsider/cited_input fields count IDENTICALLY; the reader
  // keys only on issue_id/root_cause_class/timestamp, so the orthogonal axis never perturbs counting.
  [[
    { issue_id: "ISS-RC", root_cause_class: "punt-not-closed", timestamp: "2026-06-01T09:00:00Z", reconsider: "human", cited_input: null },
    { issue_id: "ISS-RC", root_cause_class: "punt-not-closed", timestamp: "2026-06-08T09:00:00Z", reconsider: "machine", cited_input: { kind: "config-file", ref: "docs/x.md", keys: ["k"], fingerprint: "sha256:abc" } },
    { issue_id: "ISS-RC", root_cause_class: "punt-not-closed", timestamp: "2026-06-15T09:00:00Z", reconsider: "machine", cited_input: { kind: "backend", ref: "spark", fingerprint: "" } },
  ], "2026-06-16T00:00:00Z", null, ["ISS-RC"]],
];

for (const [parks, now, onlyIssue, want] of PARK_HISTORY_SELFTEST_CASES) {
  test(`now=${now}${onlyIssue ? ` issue=${onlyIssue}` : ""} → repeat_parked=${JSON.stringify(want)}`, () => {
    const got = computeParkHistory(parks, Date.parse(now), onlyIssue).repeat_parked;
    assert.deepEqual(got, want);
  });
}
