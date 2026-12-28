// classifyWorktreeStaleness in bin/lib/worktree-check.js: turns a behind count and a threshold into
// fresh or stale. The default threshold is 0 because the FAFF-930 incident showed that a single
// missed merge silently breaks a run on a reused worktree. A count that cannot be read is reported
// stale with an error, never fresh. The command itself runs against real git worktrees in
// test/impure/worktree-check.test.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { classifyWorktreeStaleness } from "../plugin/skills/faff/bin/lib/worktree-check.js";

// [name, input, expected result]. A result is compared as JSON text, so key order counts.
const WTCHECK_SELFTEST_CASES = [
  ["behind=0, threshold=0 -> fresh",
    { behind: 0, threshold: 0 }, { stale: false, behind: 0, threshold: 0, error: null }],
  ["behind=1, threshold=0 -> stale (the FAFF-930 one-missed-merge case)",
    { behind: 1, threshold: 0 }, { stale: true, behind: 1, threshold: 0, error: null }],
  ["behind=3, threshold=5 -> fresh (under an explicit tolerance)",
    { behind: 3, threshold: 5 }, { stale: false, behind: 3, threshold: 5, error: null }],
  ["behind=5, threshold=5 -> fresh (at threshold, not over it)",
    { behind: 5, threshold: 5 }, { stale: false, behind: 5, threshold: 5, error: null }],
  ["behind=6, threshold=5 -> stale (one over the tolerance)",
    { behind: 6, threshold: 5 }, { stale: true, behind: 6, threshold: 5, error: null }],
  ["behind=NaN (unreadable count) -> fail-safe stale, never fresh",
    { behind: NaN, threshold: 0 }, { stale: true, behind: null, threshold: 0, error: "unreadable behind count" }],
  ["behind=-1 (negative, unreadable) -> fail-safe stale, never fresh",
    { behind: -1, threshold: 0 }, { stale: true, behind: null, threshold: 0, error: "unreadable behind count" }],
];

for (const [name, input, want] of WTCHECK_SELFTEST_CASES) {
  test(name, () => {
    const got = classifyWorktreeStaleness(input);
    assert.equal(JSON.stringify(got), JSON.stringify(want));
  });
}
