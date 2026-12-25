// FAFF-695, FAFF-808: classifyTracker, the pin classifier behind `faff tracker probe`.
// One test per row of the pin table. The CLI seam (arg parsing, exit codes, --json) is
// covered in tracker-probe.test.mjs.

import { test } from "node:test";
import assert from "node:assert/strict";
import { classifyTracker } from "../plugin/skills/faff/bin/lib/tracker.js";

const TRACKER_CASES = [
  [{ tracking: { tracker: "linear" } }, { pin: "linear", resolution: "pinned" }],
  [{ tracking: { tracker: "github" } }, { pin: "github", resolution: "pinned" }],
  [{ tracking: { tracker: "  jira  " } }, { pin: "jira", resolution: "pinned" }], // trimmed
  [{ tracking: { tracker: "" } }, { pin: null, resolution: "unpinned" }],         // blank ⇒ unpinned
  [{ tracking: { tracker: "   " } }, { pin: null, resolution: "unpinned" }],       // whitespace ⇒ unpinned
  [{ tracking: {} }, { pin: null, resolution: "unpinned" }],                       // key absent
  [{}, { pin: null, resolution: "unpinned" }],                                     // no tracking block
  [{ tracking: { tracker: "none" } }, { pin: null, resolution: "git-only" }],       // FAFF-808: canonical sentinel
  [{ tracking: { tracker: "git-only" } }, { pin: null, resolution: "git-only" }],   // FAFF-808: alias sentinel
  [{ tracking: { tracker: "NONE" } }, { pin: null, resolution: "git-only" }],       // FAFF-808: case-insensitive
  [{ tracking: { tracker: "  none  " } }, { pin: null, resolution: "git-only" }],   // FAFF-808: trimmed
  [{ tracking: { tracker: "Git-Only" } }, { pin: null, resolution: "git-only" }],   // FAFF-808: mixed-case alias
];

for (const [data, want] of TRACKER_CASES) {
  test(`${JSON.stringify(data.tracking ?? null)} → ${want.resolution} (pin=${want.pin})`, () => {
    const got = classifyTracker(data);
    assert.equal(got.pin, want.pin);
    assert.equal(got.resolution, want.resolution);
  });
}
