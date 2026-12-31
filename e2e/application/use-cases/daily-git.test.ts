// The use cases that ask git, against a small real repository made for each test.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { FixedClock } from "../../adapters/outbound/memory/fixed-clock.ts";
import { NodeHashes } from "../../adapters/outbound/node/node-hashes.ts";
import { NodeProcessRunner } from "../../adapters/outbound/node/node-process-runner.ts";
import { NodeSuiteFiles } from "../../adapters/outbound/node/node-suite-files.ts";
import { parseRunState } from "../../domain/daily-suite/run-state.ts";
import { parseSettings } from "../../domain/daily-suite/settings.ts";
import { Maybe } from "../../kernel/maybe.ts";
import { describeDailyRunError } from "../ports/inbound/daily-run.ts";
import { describeToolError } from "../ports/inbound/daily-tools.ts";
import { BeginDailyRun } from "./begin-daily-run.ts";
import { MeasureLedgerAtCommit, parseTree } from "./measure-ledger.ts";

const GIT_ENV = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null", GIT_AUTHOR_NAME: "Scratch", GIT_AUTHOR_EMAIL: "scratch@example.invalid", GIT_COMMITTER_NAME: "Scratch", GIT_COMMITTER_EMAIL: "scratch@example.invalid" };
const git = (cwd: string, ...args: readonly string[]): string => execFileSync("git", args, { cwd, env: GIT_ENV, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

const THURSDAY = Date.UTC(2026, 11, 31, 9, 0, 0);
const settings = parseSettings(new Map()).unwrapOr(() => assert.fail("settings"));

interface Host {
  readonly root: string;
  readonly repo: string;
  readonly suite: string;
  readonly run: string;
  /** Writes files in the origin's working copy and commits them on the branch checked out there. */
  readonly commit: (files: Readonly<Record<string, string>>) => string;
  readonly origin: (...args: readonly string[]) => string;
  readonly fetch: () => void;
}

/** A suite root with an origin, the checkout under test and the suite's own checkout of main. */
const host = (t: { after: (cleanup: () => void) => void }): Host => {
  const root = mkdtempSync(path.join(tmpdir(), "faff-e2e-daily-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const origin = path.join(root, "origin");
  mkdirSync(origin);
  git(origin, "init", "--quiet", "--initial-branch=main");
  const commit = (files: Readonly<Record<string, string>>): string => {
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(origin, name)), { recursive: true });
      writeFileSync(path.join(origin, name), text);
    }
    git(origin, "add", "--all");
    git(origin, "commit", "--quiet", "--message", "change");
    return git(origin, "rev-parse", "HEAD");
  };
  commit({
    "plugin/skills/faff-graft/SKILL.md": "graft prose\n",
    "docs/guide.md": "guide\n",
    "e2e/scenarios/demo/scenario.json": '{"runner":["node","e2e/run.ts","scenario-trial","demo"],"code":["e2e/scenarios/demo/scenario.json","e2e/missing.ts"]}',
    "e2e/scenarios/demo/watch.txt": "plugin/skills/faff-graft/SKILL.md\nplugin/skills/gone.md\n",
  });
  const repo = path.join(root, "repo");
  const suite = path.join(root, "work", "suite");
  git(root, "clone", "--quiet", origin, repo);
  git(root, "clone", "--quiet", origin, suite);
  const run = path.join(root, "runs", "20261231T090000Z");
  mkdirSync(run, { recursive: true });
  return { root, repo, suite, run, commit, origin: (...args) => git(origin, ...args), fetch: () => void git(repo, "fetch", "--quiet", "--prune", "origin") };
};

const begin = async (at: Host, changes: { readonly tiers?: readonly string[]; readonly candidate?: string; readonly fetched?: boolean } = {}) => {
  const useCase = new BeginDailyRun({ files: new NodeSuiteFiles(), processes: new NodeProcessRunner(), digest: new NodeHashes(), clock: new FixedClock(THURSDAY) });
  return useCase.execute({ root: at.root, run: at.run, repo: at.repo, suite: at.suite, tiers: changes.tiers ?? ["ledger", "scenarios"], candidate: Maybe.fromNullable(changes.candidate), fetched: changes.fetched ?? true, settings });
};

const stateOf = (at: Host) => parseRunState("run-state.json", readFileSync(path.join(at.run, "run-state.json"), "utf8")).unwrapOr(() => assert.fail("the state was not written"));
const fetchPullRequest = (at: Host, number: string, head: string, merge?: string): void => {
  git(at.repo, "fetch", "--quiet", "origin", `+${head}:refs/remotes/origin/pr-${number}-head`);
  if (merge !== undefined) git(at.repo, "fetch", "--quiet", "origin", `+${merge}:refs/remotes/origin/pr-${number}-merge`);
};

test("a run against main checks out main's head, cleans the checkout and plans single-arm scenarios with no control commit", async (t) => {
  const at = host(t);
  const head = at.commit({ "plugin/skills/faff-graft/SKILL.md": "graft prose, changed\n" });
  at.fetch();
  writeFileSync(path.join(at.repo, "left-over.txt"), "from an earlier run");
  const begun = (await begin(at)).unwrapOr((error) => assert.fail(describeDailyRunError(error)));
  assert.deepEqual([begun.commit.unwrapOr(""), begun.plannedSteps], [head, 2]);
  assert.deepEqual([git(at.repo, "rev-parse", "HEAD"), existsSync(path.join(at.repo, "left-over.txt"))], [head, false]);
  assert.equal(readFileSync(path.join(at.run, "steps.tsv"), "utf8"), "setup\tfetch\tpass\t0\t0\n");
  const state = stateOf(at);
  assert.deepEqual([state.context.commit.unwrapOr(""), state.context.control.isNothing(), state.context.note.isNothing(), state.next], [head, true, true, 0]);
  assert.deepEqual(state.steps.map((step) => step.name), ["size-ledger", "scenario-demo"]);
  const scenario = state.steps[1]?.action;
  assert.deepEqual(scenario?.kind === "run" && scenario.run.argv.slice(0, 9), ["node", "e2e/run.ts", "scenario-trial", "demo", "single", "--repo", at.repo, "--ref", head]);
});

test("a commit main has already been through is skipped, and a scenario runs again only when what it reads changes", async (t) => {
  const at = host(t);
  const first = stateOf(((await begin(at)).isOk(), at));
  const fingerprint = first.steps[1]?.action.kind === "run" ? (first.steps[1].action.run.marks[0]?.value ?? "") : assert.fail("the scenario was not planned");
  mkdirSync(path.join(at.root, "state"));
  writeFileSync(path.join(at.root, "state", "ledger.sha"), `${git(at.repo, "rev-parse", "HEAD")}\n`);
  writeFileSync(path.join(at.root, "state", "scenario-demo.fingerprint"), `${fingerprint}\n`);
  await begin(at);
  assert.deepEqual(stateOf(at).steps.map((step) => `${step.name} ${step.action.kind}`), ["size-ledger skip", "scenario-demo skip"]);
  at.commit({ "docs/guide.md": "a change the scenario does not read\n" });
  at.fetch();
  await begin(at);
  assert.deepEqual(stateOf(at).steps.map((step) => `${step.name} ${step.action.kind}`), ["size-ledger run", "scenario-demo skip"]);
  at.commit({ "plugin/skills/faff-graft/SKILL.md": "new prose\n" });
  at.fetch();
  await begin(at);
  assert.deepEqual(stateOf(at).steps.map((step) => `${step.name} ${step.action.kind}`), ["size-ledger run", "scenario-demo run"]);
});

test("a failed fetch is recorded, and nothing is planned or checked out", async (t) => {
  const at = host(t);
  const before = git(at.repo, "rev-parse", "HEAD");
  const begun = (await begin(at, { fetched: false })).unwrapOr((error) => assert.fail(describeDailyRunError(error)));
  assert.deepEqual([begun.commit.isNothing(), begun.plannedSteps, git(at.repo, "rev-parse", "HEAD")], [true, 0, before]);
  assert.equal(readFileSync(path.join(at.run, "steps.tsv"), "utf8"), "setup\tfetch\tfail\t1\t0\n");
  assert.equal(stateOf(at).context.commit.isNothing(), true);
});

test("a tier that does not exist is refused before anything is touched", async (t) => {
  const at = host(t);
  assert.equal((await begin(at, { tiers: ["everything"] })).match({ ok: () => "", err: (error) => error.kind }), "tiers-invalid");
  assert.equal(existsSync(path.join(at.run, "steps.tsv")), false);
});

/** A branch off main with one commit, and GitHub's merge of it into main as it is then. */
const pullRequest = (at: Host, files: Readonly<Record<string, string>>): { readonly head: string; readonly merge: string; readonly base: string } => {
  const base = at.origin("rev-parse", "main");
  at.origin("checkout", "--quiet", "-b", "feature");
  const head = at.commit(files);
  at.origin("checkout", "--quiet", "--detach", "main");
  at.origin("merge", "--quiet", "--no-ff", "--no-edit", "feature");
  const merge = at.origin("rev-parse", "HEAD");
  at.origin("update-ref", "refs/pull/12/merge", merge);
  at.origin("checkout", "--quiet", "main");
  return { head, merge, base };
};

test("a pull request is tested as GitHub's merge of it into its base, with the base as the control, and its scenarios run paired", async (t) => {
  const at = host(t);
  const { head, merge, base } = pullRequest(at, { "plugin/skills/faff-graft/SKILL.md": "prose from the pull request\n" });
  at.fetch();
  fetchPullRequest(at, "12", head, merge);
  (await begin(at, { candidate: "12" })).unwrapOr((error) => assert.fail(describeDailyRunError(error)));
  const state = stateOf(at);
  assert.deepEqual([state.context.commit.unwrapOr(""), state.context.control.unwrapOr(""), state.context.note.unwrapOr("")], [merge, base, `PR #12 merged into its base at ${base.slice(0, 9)}`]);
  assert.deepEqual(state.steps.map((step) => step.name), ["size-ledger-base", "size-ledger", "paired-demo"]);
  const paired = state.steps[2]?.action;
  assert.deepEqual(paired?.kind === "run" && paired.run.argv.slice(4, 11), ["paired", "--repo", at.repo, "--candidate-ref", merge, "--baseline-ref", base]);
});

test("a pull request that leaves a scenario's files alone skips the scenario", async (t) => {
  const at = host(t);
  const { head, merge } = pullRequest(at, { "docs/guide.md": "docs only\n" });
  at.fetch();
  fetchPullRequest(at, "12", head, merge);
  await begin(at, { candidate: "12" });
  assert.deepEqual(stateOf(at).steps.map((step) => `${step.name} ${step.action.kind}`), ["size-ledger-base run", "size-ledger run", "paired-demo skip"]);
});

test("a merge GitHub made of an older head says nothing about this one, so the head is tested as it is", async (t) => {
  const at = host(t);
  const { merge } = pullRequest(at, { "docs/guide.md": "first push\n" });
  at.origin("checkout", "--quiet", "feature");
  const newHead = at.commit({ "docs/guide.md": "second push\n" });
  at.origin("checkout", "--quiet", "main");
  const base = at.origin("rev-parse", "main");
  at.fetch();
  fetchPullRequest(at, "12", newHead, merge);
  await begin(at, { candidate: "12" });
  const { context } = stateOf(at);
  assert.deepEqual([context.commit.unwrapOr(""), context.control.unwrapOr("")], [newHead, base]);
  assert.match(context.note.unwrapOr(""), /^PR #12 conflicts with its base, so its head was checked as it is, against [0-9a-f]{9}\. Rebase it and check again$/);
});

test("with no merge from GitHub at all the head is tested as it is, against where it left main", async (t) => {
  const at = host(t);
  const { head, base } = pullRequest(at, { "docs/guide.md": "a change\n" });
  at.fetch();
  fetchPullRequest(at, "12", head);
  await begin(at, { candidate: "12" });
  assert.deepEqual([stateOf(at).context.commit.unwrapOr(""), stateOf(at).context.control.unwrapOr("")], [head, base]);
});

test("a merge against an older main is made again against today's, and a conflict there tests the head as it is", async (t) => {
  const at = host(t);
  const { head, merge, base } = pullRequest(at, { "docs/guide.md": "from the pull request\n" });
  const moved = at.commit({ "docs/other.md": "main moved on\n" });
  at.fetch();
  fetchPullRequest(at, "12", head, merge);
  await begin(at, { candidate: "12" });
  const clean = stateOf(at).context;
  assert.deepEqual([clean.control.unwrapOr(""), clean.note.unwrapOr("")], [moved, `PR #12 merged into main at ${moved.slice(0, 9)}`]);
  assert.deepEqual(git(at.repo, "rev-parse", "HEAD^1", "HEAD^2").split("\n"), [moved, head]);
  assert.equal(readFileSync(path.join(at.repo, "docs/guide.md"), "utf8"), "from the pull request\n");

  const conflicting = at.commit({ "docs/guide.md": "main changed the same line\n" });
  // The launcher's fetch prunes, so it fetches the pull request's refs again on every run.
  at.fetch();
  fetchPullRequest(at, "12", head, merge);
  (await begin(at, { candidate: "12" })).unwrapOr((error) => assert.fail(describeDailyRunError(error)));
  const conflict = stateOf(at).context;
  assert.deepEqual([conflict.commit.unwrapOr(""), conflict.control.unwrapOr(""), git(at.repo, "rev-parse", "HEAD")], [head, base, head]);
  assert.match(conflict.note.unwrapOr(""), /^PR #12 conflicts with main today, so its head was checked as it is/);
  assert.equal(git(at.repo, "status", "--porcelain"), "");
  assert.notEqual(conflicting, head);
});

test("a pull request whose base is another branch is tested as GitHub merged it, and the summary says so", async (t) => {
  const at = host(t);
  at.origin("checkout", "--quiet", "-b", "release");
  const releaseTip = at.commit({ "docs/release.md": "release only\n" });
  at.origin("checkout", "--quiet", "-b", "fix");
  const head = at.commit({ "docs/fix.md": "fix\n" });
  at.origin("checkout", "--quiet", "--detach", "release");
  at.origin("merge", "--quiet", "--no-ff", "--no-edit", "fix");
  const merge = at.origin("rev-parse", "HEAD");
  at.origin("update-ref", "refs/keep/merge", merge);
  at.origin("checkout", "--quiet", "main");
  at.fetch();
  fetchPullRequest(at, "12", head, merge);
  await begin(at, { candidate: "12" });
  const { context } = stateOf(at);
  assert.deepEqual([context.commit.unwrapOr(""), context.control.unwrapOr("")], [merge, releaseTip]);
  assert.match(context.note.unwrapOr(""), /, a branch other than main$/);
});

test("a pull request whose head was not fetched is an error that names it", async (t) => {
  const at = host(t);
  assert.equal((await begin(at, { candidate: "99" })).match({ ok: () => "", err: describeDailyRunError }), "refs/remotes/origin/pr-99-head (the head of PR #99) names no commit in the checkout");
});

test("a scenario folder with a damaged scenario.json stops the run and names the scenario", async (t) => {
  const at = host(t);
  writeFileSync(path.join(at.suite, "e2e/scenarios/demo/scenario.json"), '{"runner":[]}');
  assert.match((await begin(at)).match({ ok: () => "", err: describeDailyRunError }), /^scenario demo cannot be run: /);
});

// ---------------------------------------------------------------------------------------------
// The size ledger
// ---------------------------------------------------------------------------------------------

const ledger = (_at: Host) => new MeasureLedgerAtCommit({ files: new NodeSuiteFiles(), processes: new NodeProcessRunner(), clock: new FixedClock(THURSDAY) });
const LEDGER_FILES = { "plugin/skills/faff/SKILL.md": "one\ntwo\n", "plugin/skills/faff/bin/lib/a.ts": 'const b = require("./b");\n', "plugin/skills/faff/bin/lib/a.js": "x\n", "plugin/skills/faff/legacy-js-modules.json": '["a.js"]', "test/one.test.mjs": "\n" };

test("the ledger measures a commit from git, so files that are not committed are not counted", async (t) => {
  const at = host(t);
  const commit = at.commit(LEDGER_FILES);
  at.fetch();
  mkdirSync(path.join(at.repo, "plugin/skills/faff/node_modules/pkg"), { recursive: true });
  writeFileSync(path.join(at.repo, "plugin/skills/faff/node_modules/pkg/README.md"), "x".repeat(5000));
  const history = path.join(at.root, "ledger.csv");
  const out = path.join(at.run, "ledger.json");
  const entry = (await ledger(at).execute({ repo: at.repo, ref: "origin/main", history, out, growthLimitPercent: 2 })).unwrapOr((error) => assert.fail(describeToolError(error)));
  assert.deepEqual([entry.commit, entry.previous.isNothing()], [commit, true]);
  assert.deepEqual(entry.measure.counters, { skill_md_bytes: 20, skill_md_lines: 3, skills_markdown_bytes: 20, cli_lib_ts_files: 1, cli_lib_js_files: 1, cli_lib_bytes: 28, test_files: 1, legacy_js_modules: 1, ts_untyped_local_requires: 1, ts_files_naming_claude: 0 });
  assert.equal(readFileSync(history, "utf8"), `date,sha,skill_md_bytes,skill_md_lines,skills_markdown_bytes,cli_lib_ts_files,cli_lib_js_files,cli_lib_bytes,test_files,legacy_js_modules,ts_untyped_local_requires,ts_files_naming_claude\r\n2026-12-31,${commit},20,3,20,1,1,28,1,1,1,0\r\n`);
  assert.deepEqual(JSON.parse(readFileSync(out, "utf8")).now.per_skill_bytes, { "faff-graft": 12, faff: 8 });
});

test("a later commit is compared with the row before it, and a history with other columns is set aside", async (t) => {
  const at = host(t);
  at.commit(LEDGER_FILES);
  at.fetch();
  const history = path.join(at.root, "ledger.csv");
  const out = path.join(at.run, "ledger.json");
  await ledger(at).execute({ repo: at.repo, ref: "origin/main", history, out, growthLimitPercent: 2 });
  at.commit({ "plugin/skills/faff/SKILL.md": "one\ntwo\nthree\n" });
  at.fetch();
  const grown = (await ledger(at).execute({ repo: at.repo, ref: "origin/main", history, out, growthLimitPercent: 2 })).unwrapOr((error) => assert.fail(describeToolError(error)));
  assert.deepEqual([grown.previous.map((row) => row.counters.skill_md_bytes).unwrapOr(0), grown.measure.counters.skill_md_bytes, JSON.parse(readFileSync(out, "utf8")).over_limit], [20, 26, true]);
  assert.equal(readFileSync(history, "utf8").split("\r\n").length, 4);

  writeFileSync(history, "date,sha,skill_md_bytes\r\n2026-12-01,old,10\r\n");
  const afresh = (await ledger(at).execute({ repo: at.repo, ref: "origin/main", history, out, growthLimitPercent: 2 })).unwrapOr((error) => assert.fail(describeToolError(error)));
  assert.equal(afresh.previous.isNothing(), true);
  assert.equal(readFileSync(`${history}.old`, "utf8"), "date,sha,skill_md_bytes\r\n2026-12-01,old,10\r\n");
  assert.equal(readFileSync(history, "utf8").split("\r\n").length, 3);
});

test("a ref that names no commit, and a listing git did not write, are errors", async (t) => {
  const at = host(t);
  const outcome = await ledger(at).execute({ repo: at.repo, ref: "no-such-ref", history: path.join(at.root, "ledger.csv"), out: path.join(at.run, "ledger.json"), growthLimitPercent: 2 });
  assert.equal(outcome.match({ ok: () => "", err: describeToolError }), "no-such-ref names no commit in the checkout");
  assert.deepEqual(parseTree("100644 blob abc123      12\tplugin/skills/a b.md\x00120000 blob abc123       -\tlink\x00160000 commit abc123       -\tsub\x00").unwrapOr(() => []), [{ path: "plugin/skills/a b.md", bytes: 12 }]);
  assert.equal(parseTree("nonsense\x00").match({ ok: () => "", err: describeToolError }), "git listed a file in a form that could not be read: nonsense");
});
