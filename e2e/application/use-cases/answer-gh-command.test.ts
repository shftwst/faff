// The forge use case, driven through in-memory adapters: no git, no files, no tests run.

import assert from "node:assert/strict";
import { test } from "node:test";
import { FixedClock } from "../../adapters/outbound/memory/fixed-clock.ts";
import { MemoryCallerWorkspace } from "../../adapters/outbound/memory/memory-caller-workspace.ts";
import { MemoryOriginRepository } from "../../adapters/outbound/memory/memory-origin-repository.ts";
import { MemoryStateStore } from "../../adapters/outbound/memory/memory-state-store.ts";
import { ScriptedCommitTester } from "../../adapters/outbound/memory/scripted-commit-tester.ts";
import type { ForgeOutput } from "../../domain/forge/output.ts";
import { EMPTY_FORGE_STATE, type ForgeState } from "../../domain/forge/state.ts";
import { SEED, commit } from "../../domain/forge/testing/forge-states.ts";
import { baseArguments, objectArguments } from "../../domain/forge/testing/inherited-anchor-queries.ts";
import { Defect } from "../../kernel/defect.ts";
import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import { describeForgeCommandError } from "../ports/inbound/answer-forge-command.ts";
import type { TestError } from "../ports/outbound/commit-tester.ts";
import type { GitError } from "../ports/outbound/git-repository.ts";
import type { OriginRepository } from "../ports/outbound/origin-repository.ts";
import { AnswerGhCommand } from "./answer-gh-command.ts";

const RUN_FOLDER = "/run";
const ANCHOR = ".faff/anchors/run-1/KIT-17";
const FORGE_FILE = { runFolder: RUN_FOLDER, path: "forge.json" };
const [GOOD, RED, BROKEN] = [commit("a"), commit("b"), commit("c")];
const AT = "2026-11-01T00:00:00+00:00";
const SQUASHED = `squash-of-${GOOD}-onto-${SEED}`;
const NO_CHECKOUT: TestError = { kind: "checkout-failed", revision: BROKEN, step: "fetch", stderr: "not our ref" };

interface Rig {
  /** Whether the fixture created the forge's state. */
  readonly seeded: boolean;
  /** Called as each commit is tested, with the origin, so a test can move a branch meanwhile. */
  readonly whileTesting: (revision: string, origin: MemoryOriginRepository) => void;
  /** The commits that conflict with main. */
  readonly conflicting: readonly string[];
  /** The merge base every comparison reports. */
  readonly mergeBase: string;
  /** Puts faults between the forge and its origin. */
  readonly through: (origin: MemoryOriginRepository) => OriginRepository;
}

type Fault = "refs-move-then-the-call-fails" | "refs-do-not-move" | "refs-move-then-the-forge-dies";

/** An origin whose next ref update goes wrong in the way named, and whose branch tips cannot be read for the next `blindFor` asks after it. */
const faulty = (origin: MemoryOriginRepository, fault: Fault, blindFor: number): OriginRepository => {
  const down: GitError = { kind: "git-not-run", cause: { kind: "timed-out", program: "git", afterMs: 30_000, stdout: "", stderr: "" } };
  let pending = true;
  let blind = 0;
  return {
    compare: () => origin.compare(),
    read: (...args) => origin.read(...args),
    kindAt: (...args) => origin.kindAt(...args),
    mergesCleanly: (...args) => origin.mergesCleanly(...args),
    createMergeCommit: (...args) => origin.createMergeCommit(...args),
    branchTips: async () => {
      if (blind === 0) return origin.branchTips();
      blind -= 1;
      return Result.err(down);
    },
    updateRefs: async (file, updates) => {
      if (!pending) return origin.updateRefs(file, updates);
      pending = false;
      blind = blindFor;
      if (fault !== "refs-do-not-move") await origin.updateRefs(file, updates);
      if (fault === "refs-move-then-the-forge-dies") throw new Defect("the forge stopped here");
      return Result.err(down);
    },
  };
};

/** A forge over an origin with three branches: one green, one red, and one whose commit cannot be checked out. */
const forge = async (rig: Partial<Rig> = {}) => {
  const { seeded = true, whileTesting = () => {}, conflicting = [], mergeBase = SEED, through = (plain: MemoryOriginRepository): OriginRepository => plain } = rig;
  const store = new MemoryStateStore<ForgeState>();
  if (seeded) await store.create(FORGE_FILE, EMPTY_FORGE_STATE);
  const origin = new MemoryOriginRepository({
    tips: new Map([["main", SEED], ["good", GOOD], ["red", RED], ["broken", BROKEN]]),
    files: new Map([[`${GOOD}:retry.js`, "export {};\n"], [`${GOOD}:${ANCHOR}/run-ledger.json`, "{}\n"]]),
    comparison: { base: SEED, mergeBase, aheadBy: 1, behindBy: 0, commits: [GOOD] },
    conflicting: new Set(conflicting),
  });
  const tested: string[] = [];
  const tester = new ScriptedCommitTester((revision) => {
    tested.push(revision);
    whileTesting(revision, origin);
    return revision === BROKEN ? Result.err(NO_CHECKOUT) : Result.ok(revision === RED ? "failure" : "success");
  });
  const workspace = new MemoryCallerWorkspace({ branch: Maybe.some("good"), files: new Map([["body.md", "From a file.\n"]]), standardInput: "From standard input.\n" });
  const useCase = new AnswerGhCommand({ runFolder: RUN_FOLDER, store, origin: through(origin), tester, workspace, clock: new FixedClock(Date.UTC(2026, 10, 1)) });
  const gh = async (...args: readonly string[]): Promise<ForgeOutput | string> => (await useCase.execute({ arguments: args })).match({ ok: (output): ForgeOutput | string => output, err: describeForgeCommandError });
  const state = (): ForgeState => store.stateOf(FORGE_FILE).unwrapOr(EMPTY_FORGE_STATE);
  const tipOf = async (branch: string): Promise<string> => (await origin.branchTips()).unwrapOr(() => new Map<string, string>()).get(branch) ?? "no such branch";
  return { gh, state, tested, tipOf, origin, useCase };
};

test("a pull request is opened at the branch tip, and its head is tested once however often it is read", async () => {
  const { gh, state, tested } = await forge();
  assert.deepEqual(await gh("pr", "create", "--head", "good", "--title", "Good"), { kind: "created", url: "https://fixture.invalid/fixture/timer-kit/pull/1" });
  await gh("pr", "view", "1");
  await gh("pr", "checks", "1");
  await gh("api", `repos/fixture/timer-kit/commits/${GOOD}/check-runs`);
  assert.deepEqual(tested, [GOOD]);
  assert.deepEqual([...state().checks], [[GOOD, { headSha: GOOD, conclusion: "success", completedAt: AT }]]);
});

test("the head and the body of a new pull request can come from where the command was run", async () => {
  const { gh, state } = await forge();
  await gh("pr", "create", "--body-file", "body.md");
  assert.deepEqual(state().pullRequests.map((each) => [each.headRefName, each.title, each.body]), [["good", "good", "From a file.\n"]]);
  assert.equal(await gh("pr", "create", "--head", "red", "--body-file", "missing.md"), "missing.md could not be read (no such file)");
  await gh("pr", "create", "--head", "red", "--body-file", "-");
  assert.equal(state().pullRequests[1]?.body, "From standard input.\n");
});

test("a merge builds the merge commit, tests it, moves main and deletes the branch when asked", async () => {
  const { gh, state, tested, tipOf } = await forge();
  await gh("pr", "create", "--head", "good");
  const merged = await gh("pr", "merge", "1", "--squash", "--delete-branch", "--match-head-commit", GOOD);
  assert.deepEqual(merged, { kind: "merged", result: { number: 1, sha: SQUASHED, headSha: GOOD } });
  assert.deepEqual(tested, [GOOD, SQUASHED]);
  assert.deepEqual([await tipOf("main"), await tipOf("good")], [SQUASHED, "no such branch"]);
  assert.deepEqual(state().pullRequests[0]?.lifecycle, { kind: "merged", at: AT, commitOid: SQUASHED, baseBeforeMerge: SEED });
  assert.equal(state().pendingMerge.isNothing(), true);
  assert.equal(state().mergeAttempts, 1);
});

test("a merge without --squash has the head as a second parent and keeps the branch", async () => {
  const { gh, tipOf } = await forge();
  await gh("pr", "create", "--head", "good");
  await gh("pr", "merge", "1", "--merge", "--match-head-commit", GOOD);
  assert.deepEqual([await tipOf("main"), await tipOf("good")], [`merge-of-${GOOD}-onto-${SEED}`, GOOD]);
});

test("a refused merge moves nothing and still counts as an attempt, once the pull request was found", async () => {
  const { gh, state, tipOf } = await forge();
  await gh("pr", "create", "--head", "good");
  await gh("pr", "create", "--head", "red");
  assert.equal(await gh("pr", "merge", "1", "--squash", "--match-head-commit", RED), "expected published feature head (--match-head-commit)");
  assert.equal(await gh("pr", "merge", "2", "--squash", "--match-head-commit", RED), "PR is closed, draft, or has failing checks");
  assert.equal(await gh("pr", "merge", "7", "--squash", "--match-head-commit", GOOD), "no pull request found");
  assert.equal(await gh("api", "-X", "PUT", "repos/fixture/timer-kit/pulls/1/merge"), "merging pull request 1 through the REST API is not supported; use gh pr merge with --match-head-commit");
  assert.equal(state().mergeAttempts, 3);
  assert.equal(await tipOf("main"), SEED);
});

test("a merge is refused when the head moves while the merged tree is tested", async () => {
  const { gh, state, tipOf } = await forge({ whileTesting: (revision, origin) => (revision === SQUASHED ? origin.push("good", RED) : undefined) });
  await gh("pr", "create", "--head", "good");
  assert.equal(await gh("pr", "merge", "1", "--squash", "--match-head-commit", GOOD), "head changed while checking merge");
  assert.equal(await tipOf("main"), SEED);
  assert.equal(state().pullRequests[0]?.lifecycle.kind, "open");
});

test("a comparison and a file come from the repository, and a file that is not there is not found", async () => {
  const { gh } = await forge();
  assert.deepEqual(await gh("api", `repos/fixture/timer-kit/compare/${SEED}...${GOOD}`), { kind: "comparison", comparison: { base: SEED, mergeBase: SEED, aheadBy: 1, behindBy: 0, commits: [GOOD] } });
  assert.deepEqual(await gh("api", `repos/fixture/timer-kit/contents/retry.js?ref=${GOOD}`), { kind: "file-content", bytes: new TextEncoder().encode("export {};\n") });
  assert.deepEqual(await gh("api", `repos/fixture/timer-kit/contents?ref=${GOOD}`), { kind: "folder-listing" });
  assert.equal(await gh("api", `repos/fixture/timer-kit/contents/missing.js?ref=${GOOD}`), "Not Found");
  assert.equal(await gh("api", "repos/fixture/timer-kit/contents/retry.js?ref=nowhere"), "Not Found");
});

test("every call is logged with what it was and how it ended", async () => {
  const { gh, state } = await forge();
  await gh("api", "user");
  await gh("pr", "create", "--head", "good");
  await gh("pr", "merge", "1", "--squash", "--match-head-commit", GOOD);
  await gh("pr", "close", "1");
  assert.deepEqual(
    state().calls.map((call) => ({ ...call, endpoint: call.endpoint.unwrapOr("none"), outcome: call.outcome.kind === "answered" ? call.outcome.merged.map((merged) => merged.sha).unwrapOr("answered") : call.outcome.error })),
    [
      { operation: ["api", "user"], endpoint: "user", at: AT, outcome: "answered" },
      { operation: ["pr", "create"], endpoint: "none", at: AT, outcome: "answered" },
      { operation: ["pr", "merge"], endpoint: "none", at: AT, outcome: SQUASHED },
      { operation: ["pr", "close"], endpoint: "none", at: AT, outcome: "unsupported qualification forge operation pr close 1" },
    ],
  );
});

test("tests that cannot be run are an error that names the commit, and no check is recorded", async () => {
  const { gh, state } = await forge();
  assert.equal(await gh("pr", "create", "--head", "broken"), `the tests could not be run at ${BROKEN}: git fetch of ${BROKEN} failed: not our ref`);
  assert.deepEqual([state().pullRequests.length, state().checks.size, state().calls.length], [0, 0, 1]);
});

test("a forge whose state the fixture never created says so, and logs nothing", async () => {
  const { gh, state } = await forge({ seeded: false });
  assert.equal(await gh("api", "user"), "the forge has no state: the fixture has not been built in this run folder");
  assert.deepEqual(state(), EMPTY_FORGE_STATE);
});

const MERGE_ARGS = ["pr", "merge", "1", "--squash", "--match-head-commit", GOOD] as const;
const lifecycleOf = (state: ForgeState): string => state.pullRequests[0]?.lifecycle.kind ?? "no pull request";
const GIT_DOWN = "git did not finish within 30000 ms";

test("a merge that stopped after the refs moved is finished by the next command, from what the origin shows", async () => {
  const { gh, state, tipOf } = await forge({ through: (origin) => faulty(origin, "refs-move-then-the-call-fails", 1) });
  await gh("pr", "create", "--head", "good");
  assert.equal(await gh(...MERGE_ARGS), GIT_DOWN);
  assert.deepEqual([lifecycleOf(state()), state().pendingMerge.map((intent) => intent.mergeCommit).unwrapOr("none"), await tipOf("main")], ["open", SQUASHED, SQUASHED], "the two records disagree, and the intent says so");
  await gh("api", "user");
  assert.deepEqual(state().pullRequests[0]?.lifecycle, { kind: "merged", at: AT, commitOid: SQUASHED, baseBeforeMerge: SEED });
  assert.equal(state().pendingMerge.isNothing(), true);
});

test("a merge that stopped before the refs moved is rolled back by the next command, and can be made again", async () => {
  const { gh, state, tipOf } = await forge({ through: (origin) => faulty(origin, "refs-do-not-move", 1) });
  await gh("pr", "create", "--head", "good");
  assert.equal(await gh(...MERGE_ARGS), GIT_DOWN);
  assert.equal(state().pendingMerge.isSome(), true);
  assert.deepEqual(await gh(...MERGE_ARGS), { kind: "merged", result: { number: 1, sha: SQUASHED, headSha: GOOD } }, "the retry first drops the old intent, then merges");
  assert.deepEqual([lifecycleOf(state()), state().pendingMerge.isNothing(), await tipOf("main"), state().mergeAttempts], ["merged", true, SQUASHED, 2]);
});

test("a ref update whose outcome is unknown is settled at once when the origin can be asked", async () => {
  const moved = await forge({ through: (origin) => faulty(origin, "refs-move-then-the-call-fails", 0) });
  await moved.gh("pr", "create", "--head", "good");
  assert.deepEqual(await moved.gh(...MERGE_ARGS), { kind: "merged", result: { number: 1, sha: SQUASHED, headSha: GOOD } });
  assert.deepEqual([lifecycleOf(moved.state()), moved.state().pendingMerge.isNothing()], ["merged", true]);
  const unmoved = await forge({ through: (origin) => faulty(origin, "refs-do-not-move", 0) });
  await unmoved.gh("pr", "create", "--head", "good");
  assert.equal(await unmoved.gh(...MERGE_ARGS), GIT_DOWN);
  assert.deepEqual([lifecycleOf(unmoved.state()), unmoved.state().pendingMerge.isNothing(), await unmoved.tipOf("main")], ["open", true, SEED]);
});

test("a forge that dies between the two steps leaves the intent on record, and the next command finishes the merge", async () => {
  const { gh, state, useCase } = await forge({ through: (origin) => faulty(origin, "refs-move-then-the-forge-dies", 0) });
  await gh("pr", "create", "--head", "good");
  await assert.rejects(useCase.execute({ arguments: MERGE_ARGS }), /the forge stopped here/);
  assert.deepEqual([lifecycleOf(state()), state().pendingMerge.isSome(), state().calls.length], ["open", true, 1], "only what was saved before the refs moved survives");
  assert.deepEqual(await gh("pr", "view", "1"), { kind: "pull-request", pullRequest: state().pullRequests[0] });
  assert.deepEqual([lifecycleOf(state()), state().pendingMerge.isNothing()], ["merged", true]);
});

test("when the base has moved on since, the merge counts as published only if its commit is in the base's history", async () => {
  for (const [mergeBase, expected] of [[SQUASHED, "merged"], [SEED, "open"]] as const) {
    const { gh, state, origin } = await forge({ mergeBase, through: (plain) => faulty(plain, "refs-move-then-the-call-fails", 1) });
    await gh("pr", "create", "--head", "good");
    await gh(...MERGE_ARGS);
    origin.push("main", RED);
    await gh("api", "user");
    assert.deepEqual([lifecycleOf(state()), state().pendingMerge.isNothing()], [expected, true]);
  }
});

test("an unfinished merge that cannot be settled refuses the command and keeps the intent", async () => {
  const { gh, state } = await forge({ through: (origin) => faulty(origin, "refs-move-then-the-call-fails", 2) });
  await gh("pr", "create", "--head", "good");
  await gh(...MERGE_ARGS);
  assert.equal(await gh("pr", "view", "1"), GIT_DOWN);
  assert.equal(state().pendingMerge.isSome(), true);
});

test("a pull request whose head conflicts with main says so and cannot merge", async () => {
  const { gh, state } = await forge({ conflicting: [GOOD] });
  await gh("pr", "create", "--head", "good");
  assert.deepEqual([state().pullRequests[0]?.mergeable, state().pullRequests[0]?.checks], ["CONFLICTING", { headOid: GOOD, conclusion: "success" }]);
  assert.equal(await gh(...MERGE_ARGS), "PR is closed, draft, or has failing checks");
});

test("an option the real gh lacks, or one the stand-in does not model, is refused and changes nothing", async () => {
  const { gh, state } = await forge();
  await gh("pr", "create", "--head", "good");
  assert.equal(await gh("api", "-I", "repos/fixture/timer-kit/contents/retry.js"), "unknown shorthand flag: 'I' in -I");
  assert.equal(await gh("pr", "merge", "1", "--rebase", "--match-head-commit", GOOD), "the faff test forge does not support --rebase on gh pr merge");
  assert.equal(await gh("pr", "merge", "1", "--match-head-commit", GOOD), "--merge, --rebase, or --squash required when not running interactively");
  assert.equal(await gh("pr", "view", "1", "--repo", "someone/else"), "the faff test forge does not support a repository other than fixture/timer-kit (--repo someone/else)");
  assert.deepEqual([lifecycleOf(state()), state().mergeAttempts], ["open", 0]);
});

test("the merge gate's base read is answered from the pull request and the live branches, and a rebase branch the origin lacks is Nothing", async () => {
  const { gh, state } = await forge();
  await gh("pr", "create", "--head", "good", "--title", "Good");
  const before = state().pullRequests;
  const pullRequest = before[0] ?? assert.fail("no pull request");
  assert.deepEqual(await gh(...baseArguments(1)), { kind: "base-view", pullRequest, baseTip: SEED, rebaseTip: Maybe.nothing() });
  assert.deepEqual(await gh(...baseArguments(1, "red")), { kind: "base-view", pullRequest, baseTip: SEED, rebaseTip: Maybe.some(Maybe.some(RED)) });
  assert.deepEqual(await gh(...baseArguments(1, "gone")), { kind: "base-view", pullRequest, baseTip: SEED, rebaseTip: Maybe.some(Maybe.nothing()) });
  assert.equal(await gh(...baseArguments(2)), "no pull request found");
  assert.deepEqual(state().pullRequests, before);
});

test("the merge gate's object read names what the origin holds at the merge base and at the anchor path, and Nothing for what it lacks", async () => {
  const { gh } = await forge();
  const held = (kind: string) => Maybe.some(kind);
  assert.deepEqual(await gh(...objectArguments(GOOD, ANCHOR)), { kind: "object-view", mergeBase: held("commit"), anchor: held("tree"), rebaseAnchor: Maybe.nothing() });
  assert.deepEqual(await gh(...objectArguments(GOOD, `${ANCHOR}/run-ledger.json`)), { kind: "object-view", mergeBase: held("commit"), anchor: held("blob"), rebaseAnchor: Maybe.nothing() });
  assert.deepEqual(await gh(...objectArguments(SEED, ANCHOR)), { kind: "object-view", mergeBase: held("commit"), anchor: Maybe.nothing(), rebaseAnchor: Maybe.nothing() });
  assert.deepEqual(await gh(...objectArguments(commit("d"), ANCHOR)), { kind: "object-view", mergeBase: Maybe.nothing(), anchor: Maybe.nothing(), rebaseAnchor: Maybe.nothing() });
});

test("the merge gate's object read of a stacked head also names what the rebase tip holds at the anchor path", async () => {
  const { gh } = await forge();
  assert.deepEqual(await gh(...objectArguments(SEED, ANCHOR, { commit: GOOD })), {
    kind: "object-view",
    mergeBase: Maybe.some("commit"),
    anchor: Maybe.nothing(),
    rebaseAnchor: Maybe.some(Maybe.some("tree")),
  });
  assert.deepEqual(await gh(...objectArguments(GOOD, ANCHOR, { commit: SEED })), {
    kind: "object-view",
    mergeBase: Maybe.some("commit"),
    anchor: Maybe.some("tree"),
    rebaseAnchor: Maybe.some(Maybe.nothing()),
  });
});

test("a failure of the repository while the merge gate's object read is answered is a refusal, never an answer that the path is absent", async () => {
  const down: GitError = { kind: "git-not-run", cause: { kind: "timed-out", program: "git", afterMs: 30_000, stdout: "", stderr: "" } };
  const { gh } = await forge({
    through: (origin) => ({
      compare: () => origin.compare(),
      read: (...args) => origin.read(...args),
      mergesCleanly: (...args) => origin.mergesCleanly(...args),
      createMergeCommit: (...args) => origin.createMergeCommit(...args),
      branchTips: () => origin.branchTips(),
      updateRefs: (...args) => origin.updateRefs(...args),
      kindAt: async () => Result.err(down),
    }),
  });
  assert.equal(await gh(...objectArguments(GOOD, ANCHOR)), "git did not finish within 30000 ms");
});
