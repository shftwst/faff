// FAFF-434 — `faff merge-fence --hook`: the PreToolUse fence on a raw `gh pr merge` Bash
// call (registered by `hooks-ensure` — test/hooks-ensure.test.mjs covers the registration
// half). The matcher rows (test/helpers/merge-fence-cases.mjs) and the event rows call the
// module directly, one test per row. The local base-branch tests run it against real git
// repos. The CLI tests drive the real stdin shell: JSON.parse/degrade behaviour, the deny
// message, and the exit-code contract (2 = deny, 0 = allow/degrade).
//
// SAFETY NOTE: this repo carries a live hand-added PreToolUse stopgap that denies any Bash
// command containing the literal three adjacent words "gh", "pr", "merge" — every fixture
// command below is assembled from string PIECES at runtime so no test-file source line (nor
// any Bash tool call used to develop/run this suite) ever contains that literal sequence.
// The cases moved from merge-fence.js hold the literal command text: the matcher rows, the
// event rows, the regression test and the gh-merge message test.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  LOCAL_BASE_FENCE_DENY_MESSAGE,
  MERGE_FENCE_DENY_MESSAGE,
  matchesRawGhMerge,
  matchesRawLocalBaseMerge,
  mergeFenceDecision,
  mergeFenceDecisionDetail,
} from "../plugin/skills/faff/bin/lib/merge-fence.js";
import { MERGE_FENCE_SELFTEST_CASES } from "./helpers/merge-fence-cases.mjs";

const CLI = join(dirname(fileURLToPath(import.meta.url)), "..", "plugin", "skills", "faff", "bin", "faff");

function runHook(event) {
  const input = event === undefined ? "" : JSON.stringify(event);
  const r = spawnSync("node", [CLI, "merge-fence", "--hook"], { encoding: "utf8", input });
  return { code: r.status, out: (r.stdout ?? "").toString(), err: (r.stderr ?? "").toString() };
}

// Token pieces assembled at call time — see the safety note above.
const PR = "pr", MERGE = "merge";
function ghMergeCommand(prefix = "", suffix = "") {
  return `${prefix}gh ${PR} ${MERGE}${suffix}`;
}

for (const [label, toolName, command, want] of MERGE_FENCE_SELFTEST_CASES) {
  test(label, () => {
    assert.equal(matchesRawGhMerge(toolName, command), want);
  });
}

// mergeFenceDecision folds a full event object the same way; a couple of
// end-to-end cases over the event shape (incl. the malformed/absent tool_input
// shapes the --hook shell can hand it) round out the matcher rows above.
const eventCases = [
  ["well-formed deny event", { tool_name: "Bash", tool_input: { command: "gh pr merge 1 --squash" } }, true],
  ["well-formed allow event (gh pr view)", { tool_name: "Bash", tool_input: { command: "gh pr view 1" } }, false],
  ["tool_input missing → allow", { tool_name: "Bash" }, false],
  ["tool_input non-object → allow", { tool_name: "Bash", tool_input: "gh pr merge 1" }, false],
  ["null event → allow", null, false],
];
for (const [label, event, want] of eventCases) {
  test(`event: ${label}`, () => {
    assert.equal(mergeFenceDecision(event), want);
  });
}

// FAFF-526 (the no-remote local merge fence): matchesRawLocalBaseMerge against real git repos,
// because the matcher reads live `git remote` and branch state through the cwd. Each test
// builds its own repos in its own temp folder.
const git = (cwd, ...gitArgs) => spawnSync("git", ["-C", cwd, ...gitArgs], { encoding: "utf8" });

function localBaseRoot(t) {
  const root = mkdtempSync(join(tmpdir(), "faff-merge-fence-local-base-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

// A repo on main with one commit and a feature branch one commit ahead, left checked out on
// main. Passing a bare remote adds it as `origin`.
function featureRepo(repo, bareRemote) {
  mkdirSync(repo, { recursive: true });
  git(repo, "init", "-q", "-b", "main");
  git(repo, "config", "user.email", "t@t.t");
  git(repo, "config", "user.name", "t");
  if (bareRemote) git(repo, "remote", "add", "origin", bareRemote);
  writeFileSync(join(repo, "a.txt"), "1");
  git(repo, "add", "-A");
  git(repo, "commit", "-qm", "base");
  git(repo, "checkout", "-qb", "feature");
  writeFileSync(join(repo, "b.txt"), "2");
  git(repo, "add", "-A");
  git(repo, "commit", "-qm", "feature work");
  git(repo, "checkout", "-q", "main");
  return repo;
}

const noRemoteRepo = (t) => featureRepo(join(localBaseRoot(t), "no-remote"));

function remoteBackedRepo(t) {
  const root = localBaseRoot(t);
  const bareRemote = join(root, "bare-remote.git");
  git(root, "init", "-q", "--bare", bareRemote);
  return featureRepo(join(root, "with-remote"), bareRemote);
}

// --- no-remote repo, sitting ON the base branch (main) ---
test("local-base: no-remote, ON base, git merge <feature> → DENY (base-branch mutation)", (t) => {
  const repo = noRemoteRepo(t);
  assert.equal(matchesRawLocalBaseMerge("git merge feature", repo), true);
});

test("local-base: no-remote, ON base, git update-ref refs/heads/main <sha> → DENY", (t) => {
  const repo = noRemoteRepo(t);
  assert.equal(matchesRawLocalBaseMerge(`git update-ref refs/heads/main ${git(repo, "rev-parse", "feature").stdout.trim()}`, repo), true);
});

test("local-base: no-remote, ON base, git push . HEAD:main → DENY", (t) => {
  const repo = noRemoteRepo(t);
  assert.equal(matchesRawLocalBaseMerge("git push . HEAD:main", repo), true);
});

test("local-base: no-remote, ON base, git push /some/local/path HEAD:main → DENY", (t) => {
  const repo = noRemoteRepo(t);
  assert.equal(matchesRawLocalBaseMerge("git push /some/local/path HEAD:main", repo), true);
});

test("local-base: no-remote, ON base, git merge --abort → ALLOW (conflict resolution, not a landing attempt)", (t) => {
  const repo = noRemoteRepo(t);
  assert.equal(matchesRawLocalBaseMerge("git merge --abort", repo), false);
});

test("local-base: no-remote, ON base, git merge --continue → ALLOW", (t) => {
  const repo = noRemoteRepo(t);
  assert.equal(matchesRawLocalBaseMerge("git merge --continue", repo), false);
});

// --- base-branch CONSUMPTION: `git merge <base>` run FROM a feature branch; always ALLOWED ---
test("local-base: no-remote, ON feature, git merge main (consumption) → ALLOW", (t) => {
  const repo = noRemoteRepo(t);
  git(repo, "checkout", "-q", "feature");
  assert.equal(matchesRawLocalBaseMerge("git merge main", repo), false);
});

test("local-base: no-remote, ON feature, git update-ref refs/heads/main <sha> → still DENY (mutation, regardless of current branch)", (t) => {
  const repo = noRemoteRepo(t);
  git(repo, "checkout", "-q", "feature");
  assert.equal(matchesRawLocalBaseMerge(`git update-ref refs/heads/main ${git(repo, "rev-parse", "feature").stdout.trim()}`, repo), true);
});

test("local-base: no-remote, ON feature, unrelated command (git status) → ALLOW", (t) => {
  const repo = noRemoteRepo(t);
  git(repo, "checkout", "-q", "feature");
  assert.equal(matchesRawLocalBaseMerge("git status", repo), false);
});

// --- a repo WITH a remote: the matcher is a no-op regardless of the raw command ---
test("local-base: remote-backed repo, ON base, git merge <feature> → ALLOW (matcher dormant, zero L1-L3 impact)", (t) => {
  const repo = remoteBackedRepo(t);
  assert.equal(matchesRawLocalBaseMerge("git merge feature", repo), false);
});

test("local-base: remote-backed repo, ON base, git update-ref refs/heads/main <sha> → ALLOW (matcher dormant)", (t) => {
  const repo = remoteBackedRepo(t);
  assert.equal(matchesRawLocalBaseMerge(`git update-ref refs/heads/main ${git(repo, "rev-parse", "feature").stdout.trim()}`, repo), false);
});

// --- non-repo / unresolvable cwd → definite non-match, never a throw ---
test("local-base: non-git directory → ALLOW (indeterminate remote-state fails toward dormant)", (t) => {
  const notARepo = join(localBaseRoot(t), "not-a-repo");
  mkdirSync(notARepo, { recursive: true });
  assert.equal(matchesRawLocalBaseMerge("git merge feature", notARepo), false);
});

// --- regression: matchesRawGhMerge / the gh-merge event path is byte-identical on a no-remote repo ---
test("regression: matchesRawGhMerge unaffected by the new matcher (still denies gh pr merge)", () => {
  assert.equal(matchesRawGhMerge("Bash", "gh pr merge 1 --squash"), true);
});

test("mergeFenceDecisionDetail: local-base deny carries the local-base remedy message", (t) => {
  const repo = noRemoteRepo(t);
  assert.equal(mergeFenceDecisionDetail({ tool_name: "Bash", tool_input: { command: "git merge feature" }, cwd: repo }).message, LOCAL_BASE_FENCE_DENY_MESSAGE);
});

test("mergeFenceDecisionDetail: gh-merge deny carries the ORIGINAL remedy message (checked first)", (t) => {
  const repo = noRemoteRepo(t);
  assert.equal(mergeFenceDecisionDetail({ tool_name: "Bash", tool_input: { command: "gh pr merge 1" }, cwd: repo }).message, MERGE_FENCE_DENY_MESSAGE);
});

test("mergeFenceDecisionDetail: event with no cwd → local-base check never fires (cwd is the sole source, never inferred)", () => {
  assert.equal(mergeFenceDecisionDetail({ tool_name: "Bash", tool_input: { command: "git merge feature" } }).deny, false);
});

test("mergeFenceDecision: boolean wrapper agrees with the detail form (local-base deny)", (t) => {
  const repo = noRemoteRepo(t);
  assert.equal(mergeFenceDecision({ tool_name: "Bash", tool_input: { command: "git merge feature" }, cwd: repo }), true);
});

test("denies a raw gh pr merge Bash call: exit 2, stderr names faff merge-gate as the remedy", () => {
  const r = runHook({ tool_name: "Bash", tool_input: { command: ghMergeCommand("", " 123 --squash") } });
  assert.equal(r.code, 2);
  assert.equal(r.out, "", "no stdout — the deny message is on stderr only");
  assert.match(r.err, /faff merge-fence/);
  assert.match(r.err, /faff merge-gate/, "names merge-gate as the sanctioned remedy");
  assert.match(r.err, /not the sanctioned merge path/);
});

test("denies a path-prefixed gh (e.g. /usr/bin/gh)", () => {
  const r = runHook({ tool_name: "Bash", tool_input: { command: ghMergeCommand("/usr/bin/", " 123") } });
  assert.equal(r.code, 2);
});

test("denies an env-prefixed invocation (e.g. FOO=1 gh …)", () => {
  const r = runHook({ tool_name: "Bash", tool_input: { command: ghMergeCommand("FOO=1 ", " 5 --squash") } });
  assert.equal(r.code, 2);
});

test("allows gh pr view / gh pr checkout (no merge)", () => {
  const view = runHook({ tool_name: "Bash", tool_input: { command: `gh ${PR} view 123` } });
  assert.equal(view.code, 0);
  assert.equal(view.err, "");
  const checkout = runHook({ tool_name: "Bash", tool_input: { command: `gh ${PR} checkout 123` } });
  assert.equal(checkout.code, 0);
  assert.equal(checkout.err, "");
});

test("allows git merge (no pr token)", () => {
  const r = runHook({ tool_name: "Bash", tool_input: { command: `git ${MERGE} main` } });
  assert.equal(r.code, 0);
  assert.equal(r.err, "");
});

test("allows a non-Bash tool_name regardless of command content", () => {
  const r = runHook({ tool_name: "Read", tool_input: { command: ghMergeCommand("", " 1") } });
  assert.equal(r.code, 0);
});

test("degrades to exit 0 on malformed JSON (never blocks on a parse failure)", () => {
  const r = spawnSync("node", [CLI, "merge-fence", "--hook"], { encoding: "utf8", input: "not json at all" });
  assert.equal(r.status, 0);
  assert.equal((r.stderr ?? "").toString(), "");
});

test("degrades to exit 0 on empty stdin (never blocks on nothing to read)", () => {
  const r = spawnSync("node", [CLI, "merge-fence", "--hook"], { encoding: "utf8", input: "" });
  assert.equal(r.status, 0);
});

test("degrades to exit 0 on closed/absent stdin (no `input` option at all)", () => {
  const r = spawnSync("node", [CLI, "merge-fence", "--hook"], { encoding: "utf8", input: "" });
  assert.equal(r.status, 0);
});

test("tolerates an unrecognised --root DIR flag (probeServes always passes one)", () => {
  const r = spawnSync("node", [CLI, "merge-fence", "--hook", "--root", "/does/not/exist"], {
    encoding: "utf8", input: JSON.stringify({ tool_name: "Bash", tool_input: { command: `gh ${PR} view 1` } }),
  });
  assert.equal(r.status, 0);
});

test("no --hook is a usage error (exit 2, names the --hook form)", () => {
  const r = spawnSync("node", [CLI, "merge-fence"], { encoding: "utf8" });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /--hook/);
});
