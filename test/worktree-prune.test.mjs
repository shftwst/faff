// classifyWorktreePrune in bin/lib/worktree-prune.js sorts worktree entries into own, foreign and
// unknown, and names the only ones the command may remove: own entries whose checkout is gone. A live
// peer is protected (the 2026-06-12 clobber), a dangling entry that cannot be shown to be ours is
// skipped, and an issue id matches on a whole token, so owning faff-12 never claims a peer's faff-126.
// The command itself runs against real git worktrees in test/impure/worktree-prune.test.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { classifyWorktreePrune } from "../plugin/skills/faff/bin/lib/worktree-prune.js";
import { seedRepo } from "./helpers/seed-repo.mjs";
import { runCli } from "./helpers/run-cli.mjs";

const WTPRUNE_SELFTEST_CASES = [
  // [name, entries, selector, want{prune,foreign,unknown,own_live}]
  ["own dangling → prune",
    [{ path: "/wt/faff-126", branch: "faff-126", prunable: true }],
    { paths: [], branch: null, issue: "faff-126" },
    { prune: ["/wt/faff-126"], foreign: [], unknown: [], own_live: [] }],
  ["peer LIVE → foreign, protected (the 2026-06-12 clobber)",
    [{ path: "/wt/faff-126", branch: "faff-126", prunable: true },
     { path: "/wt/faff-114", branch: "faff-114", prunable: false }],
    { paths: [], branch: null, issue: "faff-126" },
    { prune: ["/wt/faff-126"], foreign: ["/wt/faff-114"], unknown: [], own_live: [] }],
  ["peer DANGLING but not ours → unknown, fail-safe SKIP",
    [{ path: "/wt/faff-114", branch: "faff-114", prunable: true }],
    { paths: [], branch: null, issue: "faff-126" },
    { prune: [], foreign: [], unknown: ["/wt/faff-114"], own_live: [] }],
  ["own LIVE (in-flight) → skip, not pruned",
    [{ path: "/wt/faff-126", branch: "faff-126", prunable: false }],
    { paths: ["/wt/faff-126"], branch: null, issue: null },
    { prune: [], foreign: [], unknown: [], own_live: ["/wt/faff-126"] }],
  ["no ownership declared → nothing own, nothing pruned",
    [{ path: "/wt/faff-126", branch: "faff-126", prunable: true }],
    { paths: [], branch: null, issue: null },
    { prune: [], foreign: [], unknown: ["/wt/faff-126"], own_live: [] }],
  ["match by exact path (trailing-slash insensitive)",
    [{ path: "/wt/x", branch: "b", prunable: true }],
    { paths: ["/wt/x/"], branch: null, issue: null },
    { prune: ["/wt/x"], foreign: [], unknown: [], own_live: [] }],
  ["match by branch name",
    [{ path: "/wt/anything", branch: "feat/foo", prunable: true }],
    { paths: [], branch: "feat/foo", issue: null },
    { prune: ["/wt/anything"], foreign: [], unknown: [], own_live: [] }],
  ["mixed: prune own dangling, protect peer live, skip foreign dangling",
    [{ path: "/wt/faff-126", branch: "faff-126", prunable: true },
     { path: "/wt/faff-200", branch: "faff-200", prunable: false },
     { path: "/wt/faff-99", branch: "faff-99", prunable: true }],
    { paths: [], branch: null, issue: "faff-126" },
    { prune: ["/wt/faff-126"], foreign: ["/wt/faff-200"], unknown: ["/wt/faff-99"], own_live: [] }],
  ["issue PREFIX collision: owning faff-12 must NOT claim peer faff-126 (fail-safe)",
    [{ path: "/wt/faff-126", branch: "faff-126", prunable: true }],
    { paths: [], branch: null, issue: "faff-12" },
    { prune: [], foreign: [], unknown: ["/wt/faff-126"], own_live: [] }],
  ["issue token match: faff-12 owns its own faff-12-slug worktree",
    [{ path: "/wt/faff-12-add-thing", branch: "faff-12-add-thing", prunable: true }],
    { paths: [], branch: null, issue: "faff-12" },
    { prune: ["/wt/faff-12-add-thing"], foreign: [], unknown: [], own_live: [] }],
  ["branch is EXACT: owning branch faff-1 must NOT claim peer branch faff-12",
    [{ path: "/wt/x", branch: "faff-12", prunable: true }],
    { paths: [], branch: "faff-1", issue: null },
    { prune: [], foreign: [], unknown: ["/wt/x"], own_live: [] }],
];

// A result is compared as JSON text over the entry paths, so key order and list order count.
const pick = (o) => ({ prune: o.prune.map((e) => e.path), foreign: o.foreign.map((e) => e.path), unknown: o.unknown.map((e) => e.path), own_live: o.own_live.map((e) => e.path) });

for (const [name, entries, sel, want] of WTPRUNE_SELFTEST_CASES) {
  test(name, () => {
    const got = classifyWorktreePrune(entries, sel);
    assert.equal(JSON.stringify(pick(got)), JSON.stringify(want));
  });
}

// The command deletes .git/worktrees/<id>, and its --selftest flag used to be read before any other
// argument. The flag is gone, so the old self-test argv, and the flag next to a selector that matches
// a dangling entry, must both stop at the argument check with that entry still in place.
test("worktree-prune --selftest exits 2 and removes nothing", (t) => {
  const { root, danglingAdminPath, teardown } = seedRepo({ danglingWorktree: { name: "gone-selftest" } });
  t.after(teardown);
  assert.ok(danglingAdminPath, "seedRepo must resolve the dangling admin-dir id");
  assert.ok(existsSync(danglingAdminPath), "the dangling own admin dir exists before the run");

  for (const argv of [["worktree-prune", "--selftest"], ["worktree-prune", "--selftest", "--branch", "gone-selftest"]]) {
    const { stdout, stderr, code } = runCli(argv, { cwd: root });
    assert.equal(code, 2, `${argv.join(" ")}: ${stderr}`);
    assert.equal(stdout, "", `${argv.join(" ")} must print nothing on stdout`);
    assert.match(stderr, /unknown flag --selftest/);
    assert.ok(existsSync(danglingAdminPath), `${argv.join(" ")} must leave the dangling admin dir in place`);
  }
});
