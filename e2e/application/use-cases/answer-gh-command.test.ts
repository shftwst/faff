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
import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import { describeForgeCommandError } from "../ports/inbound/answer-forge-command.ts";
import type { TestError } from "../ports/outbound/commit-tester.ts";
import { AnswerGhCommand } from "./answer-gh-command.ts";

const RUN_FOLDER = "/run";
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
}

/** A forge over an origin with three branches: one green, one red, and one whose commit cannot be checked out. */
const forge = async (rig: Partial<Rig> = {}) => {
  const { seeded = true, whileTesting = () => {} } = rig;
  const store = new MemoryStateStore<ForgeState>();
  if (seeded) await store.create(FORGE_FILE, EMPTY_FORGE_STATE);
  const origin = new MemoryOriginRepository({
    tips: new Map([["main", SEED], ["good", GOOD], ["red", RED], ["broken", BROKEN]]),
    files: new Map([[`${GOOD}:retry.js`, "export {};\n"]]),
    comparison: { base: SEED, mergeBase: SEED, aheadBy: 1, behindBy: 0, commits: [GOOD] },
  });
  const tested: string[] = [];
  const tester = new ScriptedCommitTester((revision) => {
    tested.push(revision);
    whileTesting(revision, origin);
    return revision === BROKEN ? Result.err(NO_CHECKOUT) : Result.ok(revision === RED ? "failure" : "success");
  });
  const workspace = new MemoryCallerWorkspace({ branch: Maybe.some("good"), files: new Map([["body.md", "From a file.\n"]]), standardInput: "From standard input.\n" });
  const useCase = new AnswerGhCommand({ runFolder: RUN_FOLDER, store, origin, tester, workspace, clock: new FixedClock(Date.UTC(2026, 10, 1)) });
  const gh = async (...args: readonly string[]): Promise<ForgeOutput | string> => (await useCase.execute({ arguments: args })).match({ ok: (output): ForgeOutput | string => output, err: describeForgeCommandError });
  const state = (): ForgeState => store.stateOf(FORGE_FILE).unwrapOr(EMPTY_FORGE_STATE);
  const tipOf = async (branch: string): Promise<string> => (await origin.branchTips()).unwrapOr(() => new Map<string, string>()).get(branch) ?? "no such branch";
  return { gh, state, tested, tipOf };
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
  assert.deepEqual(state().pullRequests[0]?.merge.unwrapOr({ at: "", commitOid: "", baseBeforeMerge: "" }), { at: AT, commitOid: SQUASHED, baseBeforeMerge: SEED });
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
  assert.equal(state().pullRequests[0]?.merge.isNothing(), true);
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
