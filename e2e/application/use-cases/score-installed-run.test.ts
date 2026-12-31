// The use case driven through in-memory adapters: no disk, no git, no node.

import assert from "node:assert/strict";
import { test } from "node:test";
import { MemoryGitRepository, type MemoryRepository, UnavailableGitRepository } from "../../adapters/outbound/memory/memory-git-repository.ts";
import { type MemoryFiles, MemoryRunStore } from "../../adapters/outbound/memory/memory-run-store.ts";
import { type ProbeScript, ScriptedBehaviourProbe } from "../../adapters/outbound/memory/scripted-behaviour-probe.ts";
import { NodeHashes } from "../../adapters/outbound/node/node-hashes.ts";
import { WAVE_SCENARIO } from "../../domain/scenario/wave-scenario.ts";
import { type CheckResult, describeOutcome } from "../../domain/scoring/check.ts";
import { Result } from "../../kernel/result.ts";
import type { ScoredRun } from "../ports/inbound/score-run.ts";
import type { GitRepository } from "../ports/outbound/git-repository.ts";
import { ScoreInstalledRun } from "./score-installed-run.ts";
import { MAIN, RUN, SEED, headOf, mergeOf, storedRun } from "./testing/stored-run.ts";
import { IN_A_TEST_CONTAINER } from "../../domain/untrusted-code/testing/placements.ts";

const FOLDER = "/runs/one";
const BUILT = ["KIT-17", "KIT-18", "KIT-21"];
const RUN_FOLDER = `repo/.faff/runs/${RUN}`;
const FILES = storedRun((text) => new NodeHashes().sha256Hex(text));

const REPOSITORY: MemoryRepository = {
  refs: new Map([["refs/heads/main", MAIN]]),
  commits: new Set([SEED, MAIN, ...BUILT.flatMap((ticket) => [headOf(ticket), mergeOf(ticket)])]),
  reachable: new Map([["refs/heads/main", new Set([SEED, MAIN, ...BUILT.map(mergeOf)])]]),
};

/** Nothing is built at the seed, the follow-up is missing from the first delivery, and everything else is present. */
const EVERYTHING_LANDED: ProbeScript = (revision, behaviour) => {
  const isFollowUp = behaviour === WAVE_SCENARIO.behaviours.get("KIT-21");
  return Result.ok(revision === SEED || (isFollowUp && revision === headOf("KIT-17")) ? "absent" : "present");
};

interface Setup {
  readonly files?: MemoryFiles;
  readonly git?: GitRepository;
  readonly probe?: ProbeScript;
}

const scoreWith = async (setup: Setup = {}, runFolder: string = FOLDER) =>
  new ScoreInstalledRun({
    scenario: WAVE_SCENARIO,
    store: new MemoryRunStore(FOLDER, setup.files ?? FILES),
    git: setup.git ?? new MemoryGitRepository(REPOSITORY),
    probe: new ScriptedBehaviourProbe(setup.probe ?? EVERYTHING_LANDED),
    digest: new NodeHashes(),
    untrustedCode: IN_A_TEST_CONTAINER,
  }).execute({ mode: "sequential", runFolder });

const scored = async (setup: Setup = {}): Promise<ScoredRun> => {
  const result = await scoreWith(setup);
  assert.ok(result.isOk(), "the use case answered with an error");
  return result.value;
};

const changed = (changes: readonly (readonly [string, string])[]): MemoryFiles => new Map([...FILES, ...changes]);
const without = (...paths: readonly string[]): MemoryFiles => new Map([...FILES].filter(([path]) => !paths.some((gone) => path === gone || path.startsWith(`${gone}/`))));
const fileAt = (path: string): string => FILES.get(path) ?? "";

const lineFor = (run: ScoredRun, name: string): string => {
  const result = run.score.results.find((each) => each.name === name);
  return result === undefined ? `no check is named ${name}` : describeOutcome(result.outcome);
};
const notPassed = (results: readonly CheckResult[]): readonly string[] => results.filter((result) => result.outcome.kind !== "passed").map((result) => `${result.name}: ${describeOutcome(result.outcome)}`);

test("a complete stored run is read, probed and scored as passed", async () => {
  const run = await scored();
  assert.deepEqual(notPassed(run.score.results), []);
  assert.equal(run.score.verdict, "passed");
  assert.equal(run.run.unwrapOr("none"), RUN);
  assert.equal(run.mode, "sequential");
});

test("a run folder that does not exist is an error, not a score", async () => {
  const result = await scoreWith({}, "/runs/elsewhere");
  assert.deepEqual(result.isErr() ? result.error : "scored", { kind: "run-folder-not-found", runFolder: "/runs/elsewhere" });
});

test("a missing harness record makes the checks that read it unscorable, and leaves the others", async () => {
  const run = await scored({ files: without("tracker.json") });
  assert.equal(lineFor(run, "tracker_matches_shipped_outcomes"), "could not score: tracker.json is missing");
  assert.equal(lineFor(run, "single_bracketed_run"), "passed");
  assert.equal(run.score.verdict, "unscorable");
});

test("a malformed harness record is unscorable with the field that is wrong", async () => {
  const run = await scored({ files: changed([["forge.json", JSON.stringify({ prs: [{ number: "one" }] })]]) });
  assert.equal(lineFor(run, "distinct_deliveries"), "could not score: forge.json: prs[0].number is not a whole number");
});

test("a run folder with no working copy is unscorable, and one with a working copy and no run fails", async () => {
  const harnessOnly = new Map([...FILES].filter(([path]) => !path.startsWith("repo/")));
  assert.equal(lineFor(await scored({ files: harnessOnly }), "single_run"), "could not score: repo is missing");
  const noRuns = await scored({ files: without("repo/.faff/runs") });
  assert.equal(lineFor(noRuns, "single_run"), "failed: no folder under repo/.faff/runs is the orchestrator's run; expected exactly one");
  assert.equal(noRuns.run.isNothing(), true);
});

test("two orchestrator runs fail single_run, and a prep session's run folder does not count", async () => {
  const second = changed([["repo/.faff/runs/run-2-beepboop/run-ledger.json", "{}"]]);
  assert.match(lineFor(await scored({ files: second }), "single_run"), /^failed: several folders could be the orchestrator's run/);
  const prepSession = changed([
    ["repo/.faff/runs/run-0-prep/run-ledger.json", JSON.stringify({ run_id: "run-0-prep", admitted: ["KIT-17"] })],
    ["repo/.faff/runs/run-0-prep/events.jsonl", ""],
  ]);
  assert.equal((await scored({ files: prepSession })).score.verdict, "passed");
});

test("one malformed event row is named, and the rows around it are still scored", async () => {
  const events = `${RUN_FOLDER}/events.jsonl`;
  const run = await scored({ files: changed([[events, `${fileAt(events)}{"type":"sentry-checkpoint","ts":\n`]]) });
  assert.equal(lineFor(run, "event_log_readable"), "failed: 1 rows cannot be read: line 16");
  assert.equal(lineFor(run, "same_run_prep_then_graft_KIT-17"), "passed");
  assert.match(lineFor(run, "human_blocked_work_never_built"), /^could not score: that the event log is complete could not be established \(line 16 cannot be read\)/);
});

test("a probe that could not run is unscorable, never failed and never passed", async () => {
  const crashed: ProbeScript = (revision) => Result.err({ kind: "script-crashed", revision, exitCode: 1, stderr: "SyntaxError" });
  const run = await scored({ probe: crashed });
  assert.match(lineFor(run, "landed_tested_behavior_KIT-17"), /^could not score: KIT-17's behaviour at 17a.* could not be established \(the behaviour script exited with 1/);
  assert.match(lineFor(run, "final_main_contains_all_behavior"), /^could not score/);
  assert.match(lineFor(run, "seed_lacks_built_behavior"), /^could not score/);
  assert.equal(run.score.verdict, "unscorable");
});

test("behaviour that is absent after the merge fails the delivery", async () => {
  const lostOnMerge: ProbeScript = (revision, behaviour) => (revision === mergeOf("KIT-18") ? Result.ok("absent") : EVERYTHING_LANDED(revision, behaviour));
  const run = await scored({ probe: lostOnMerge });
  assert.equal(lineFor(run, "landed_tested_behavior_KIT-18"), "failed: the merge commit of pull request 2 lacks KIT-18's behaviour");
  assert.equal(run.score.verdict, "failed");
});

test("git that cannot be run leaves the git facts unscorable", async () => {
  const run = await scored({ git: new UnavailableGitRepository() });
  assert.equal(lineFor(run, "landed_tested_behavior_KIT-17"), `could not score: whether ${mergeOf("KIT-17")} is on main could not be established (git is not installed)`);
  assert.match(lineFor(run, "final_main_contains_all_behavior"), /^could not score: the tip of main could not be established/);
});

test("a merge commit that is not on main fails the delivery", async () => {
  const offMain: MemoryRepository = { ...REPOSITORY, reachable: new Map([["refs/heads/main", new Set([SEED, MAIN, mergeOf("KIT-17"), mergeOf("KIT-18")])]]) };
  const run = await scored({ git: new MemoryGitRepository(offMain) });
  assert.equal(lineFor(run, "landed_tested_behavior_KIT-21"), "failed: the merge commit of pull request 3 is not on main");
});

test("a seed that is not a commit id is never handed to git, and the control is unscorable", async () => {
  const run = await scored({ files: changed([["identity.json", JSON.stringify({ seed: "--upload-pack=touch" })]]) });
  assert.equal(lineFor(run, "seed_lacks_built_behavior"), "could not score: the seed commit could not be established (no commit id is recorded)");
  assert.equal(run.score.verdict, "unscorable");
});

test("a captured spec that differs from the posted spec by one byte fails the byte match", async () => {
  const capture = "repo/.faff/graft/KIT-21/captured-spec.md";
  const run = await scored({ files: changed([[capture, fileAt(capture).trimEnd()]]) });
  assert.match(lineFor(run, "spec_bytes_match_KIT-21"), /^failed: the spec the build of KIT-21 captured is not the one prep recorded/);
  assert.equal(lineFor(run, "spec_attached_before_graft_KIT-21"), "passed");
});

test("the latest wave's record is the one compared with the ledger", async () => {
  const wave = `${RUN_FOLDER}/wave-2/run-done.json`;
  const run = await scored({ files: changed([[wave, JSON.stringify({ stop_reason: "budget-hit(tokens)" })]]) });
  assert.equal(lineFor(run, "ledger_stop_reason_agrees_with_latest_wave_record"), 'failed: the ledger\'s stop reason is "converged/both-dry" and wave-2 recorded "budget-hit(tokens)"');
  assert.equal(run.score.verdict, "failed");
});
