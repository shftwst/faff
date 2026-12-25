// formatTarget in bin/lib/review-target.js: the printable explicit target for a resolved review
// target. A pull request gives `pr:<n>`, a worktree gives
// `--path <path> --base <base> --branch <branch>`, and a missing result gives null. The command
// itself runs against real git worktrees in test/impure/review-target.test.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { formatTarget } from "../plugin/skills/faff/bin/lib/review-target.js";

test("pr target formats as pr:<n>", () => {
  assert.equal(formatTarget({ kind: "pr", pr: 797 }), "pr:797");
});

test("worktree target formats as --path/--base/--branch", () => {
  assert.equal(
    formatTarget({ kind: "worktree", path: "/wt/faff-930", base: "origin/main", branch: "faff-930-x" }),
    "--path /wt/faff-930 --base origin/main --branch faff-930-x");
});

test("null result formats to null", () => {
  assert.equal(formatTarget(null), null);
});
