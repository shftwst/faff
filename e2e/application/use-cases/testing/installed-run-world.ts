// Test support: everything an installed run touches, held in memory and scripted, so the use case
// can be driven with no disk, no git, no agent harness and no model. Each test changes the one part
// it is about, and reads back what the use case asked of the others.

import { FixedClock } from "../../../adapters/outbound/memory/fixed-clock.ts";
import { MemoryRunRecorder } from "../../../adapters/outbound/memory/memory-run-recorder.ts";
import { MemoryRunStore } from "../../../adapters/outbound/memory/memory-run-store.ts";
import { type HarnessScript, ScriptedAgentHarness, type ScriptedSession } from "../../../adapters/outbound/memory/scripted-agent-harness.ts";
import { ScriptedPluginSnapshots, type SnapshotScript } from "../../../adapters/outbound/memory/scripted-plugin-snapshots.ts";
import { type ProcessScript, ScriptedProcessRunner } from "../../../adapters/outbound/memory/scripted-process-runner.ts";
import { ScriptedSecretSweep, type SweepScript } from "../../../adapters/outbound/memory/scripted-secret-sweep.ts";
import type { LaunchPlan } from "../../../domain/installed-run/launch-plan.ts";
import { WAVE_SCENARIO } from "../../../domain/scenario/wave-scenario.ts";
import { type CheckResult, passed, verdictOf } from "../../../domain/scoring/check.ts";
import type { ObservedEntry, SessionEntry } from "../../../domain/session/session-entry.ts";
import { TOOLS, assistantResponse, toolCall } from "../../../domain/session/testing/sessions.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import type { BuildFixtureRequest } from "../../ports/inbound/build-fixture.ts";
import type { RunInstalledScenarioRequest } from "../../ports/inbound/run-installed-scenario.ts";
import type { PluginInstallRequest } from "../../ports/outbound/agent-harness.ts";
import type { PluginSnapshot } from "../../ports/outbound/plugin-snapshot.ts";
import type { Command } from "../../ports/outbound/process.ts";
import { RunInstalledScenarioUseCase } from "../run-installed-scenario.ts";
import { IN_A_TEST_CONTAINER } from "../../../domain/untrusted-code/testing/placements.ts";

export const RUN_FOLDER = "/runs/one";
export const TOKEN = "harness-token-that-must-not-be-kept";
export const KEY = "gateway-key-that-must-not-be-kept";
export const SNAPSHOT: PluginSnapshot = { scratch: "/snap", folder: "/snap/source", revision: "abc123" };
export const INSTALL_PATH = "/scratch/claude/plugins/faff";
export const NOON = Date.UTC(2026, 11, 30, 12, 0, 0);
export const RUN_ID = "run-20261230-120000-beepboop-full-aaaaaaaabbbb";
export const SESSION_ID = "session-0002";

export const REQUEST: RunInstalledScenarioRequest = {
  mode: "sequential",
  source: "/checkout/faff",
  ref: "HEAD",
  runFolder: RUN_FOLDER,
  model: "model-a",
  review: { host: "https://gateway.invalid/v1", model: "review-m", judgeModel: "judge-m" },
  keepTranscripts: false,
  guarded: false,
  hostEnvironment: new Map([["PATH", "/usr/bin"], ["LANG", "en_CA.UTF-8"], ["HARNESS_TOKEN", TOKEN], ["LOCAL_API_KEY", KEY], ["AWS_SECRET_ACCESS_KEY", "never passed on"]]),
  fakes: { node: "/usr/bin/node", tracker: "/e2e/fake-tracker.ts", forge: "/e2e/fake-gh.ts" },
};

export const observed = (...entries: readonly SessionEntry[]): readonly ObservedEntry[] => entries.map((entry, index) => ({ line: index + 1, at: NOON + index * 1000, entry }));

/** A short session: the orchestrator runs one shell command and closes with a message that quotes the gateway key. */
export const SHORT_SESSION: ScriptedSession = {
  ending: { kind: "exited", code: 0 },
  entries: observed(
    assistantResponse("response-1", { calls: [toolCall("t1", "Shell", { command: "faff run heartbeat KIT-17" })], usage: new Map([["output_tokens", 5]]) }),
    { kind: "unreadable", reason: "not JSON" },
    assistantResponse("no-id", { responseId: Maybe.nothing() }),
    { kind: "result", succeeded: true, text: Maybe.some(`done, with ${KEY}`), usage: { input_tokens: 4 }, turns: 2, modelUsage: {} },
  ),
};

const GATE: CheckResult = { name: "single_run", role: "gate", claim: "one run", outcome: passed };

/** The parts of the world a test may change. */
export interface WorldChanges {
  readonly harness?: Partial<HarnessScript>;
  readonly snapshots?: Partial<SnapshotScript>;
  readonly sweep?: Partial<SweepScript>;
  readonly processes?: ProcessScript;
  readonly fixtureBuilt?: boolean;
  /** Files of the run folder that refuse every write. */
  readonly unwritable?: readonly string[];
  /** Files the run folder already holds, as a reader sees them. */
  readonly stored?: ReadonlyMap<string, string>;
  readonly scored?: readonly CheckResult[];
}

/** What the use case asked of each part, in order. */
export interface Asked {
  readonly commands: Command[];
  readonly installs: PluginInstallRequest[];
  readonly plans: LaunchPlan[];
  readonly fixtures: BuildFixtureRequest[];
  readonly sweeps: (readonly string[])[];
  readonly discarded: PluginSnapshot[];
  readonly homesClosed: string[];
  readonly scoredFolders: string[];
}

export const world = (changes: WorldChanges = {}) => {
  const asked: Asked = { commands: [], installs: [], plans: [], fixtures: [], sweeps: [], discarded: [], homesClosed: [], scoredFolders: [] };
  const recorder = new MemoryRunRecorder(RUN_FOLDER, changes.unwritable ?? []);
  const freshIds = ["AAAAAAAA-BBBB-4ccc-8ddd-eeeeeeeeeeee", SESSION_ID];
  const scored = changes.scored ?? [GATE];
  const answer = changes.processes ?? (() => Result.ok({ code: 0, stdout: "", stderr: "" }));
  const install = changes.harness?.install ?? (() => Result.ok({ installPath: INSTALL_PATH }));
  const session = changes.harness?.session ?? (() => Result.ok(SHORT_SESSION));
  const closeHome = changes.harness?.closeHome ?? ((home) => Result.ok(home));
  const useCase = new RunInstalledScenarioUseCase({
    scenario: WAVE_SCENARIO,
    harness: new ScriptedAgentHarness({
      credentialVariables: ["HARNESS_TOKEN"],
      tools: TOOLS,
      home: Result.ok({ folder: "/scratch", environment: new Map([["HOME", "/scratch/home"]]) }),
      ...changes.harness,
      install: (request) => {
        asked.installs.push(request);
        return install(request);
      },
      session: (plan) => {
        asked.plans.push(plan);
        return session(plan);
      },
      closeHome: (home) => {
        asked.homesClosed.push(home.folder);
        return closeHome(home);
      },
    }),
    fixture: {
      execute: async (request) => {
        asked.fixtures.push(request);
        if (changes.fixtureBuilt === false) return Result.err({ kind: "not-built", part: "repository", fault: { kind: "seed", cause: { kind: "git-not-run", cause: { kind: "program-not-found", program: "git" } } } });
        return Result.ok({ runFolder: RUN_FOLDER, seed: "5".repeat(40), binFolder: `${RUN_FOLDER}/bin`, environment: new Map([["QUAL_ARM", RUN_FOLDER]]) });
      },
    },
    scorer: {
      execute: async (request) => {
        asked.scoredFolders.push(request.runFolder);
        return Result.ok({ mode: request.mode, runFolder: request.runFolder, run: Maybe.nothing(), faff: { version: Maybe.nothing(), revision: Maybe.nothing() }, score: { verdict: verdictOf(scored), results: scored }, untrustedCode: IN_A_TEST_CONTAINER });
      },
    },
    snapshots: new ScriptedPluginSnapshots({
      take: () => Result.ok(SNAPSHOT),
      discard: (snapshot) => {
        asked.discarded.push(snapshot);
        return Result.ok(snapshot);
      },
      contentDigest: () => Result.ok("the same digest"),
      ...changes.snapshots,
    }),
    recorder,
    store: new MemoryRunStore(RUN_FOLDER, changes.stored ?? new Map()),
    sweep: new ScriptedSecretSweep({
      redactFiles: (_runFolder, secrets) => {
        asked.sweeps.push(secrets);
        return Result.ok(["tracker.json"]);
      },
      searchHistory: () => Result.ok("clean"),
      ...changes.sweep,
    }),
    processes: new ScriptedProcessRunner((command) => {
      asked.commands.push(command);
      return answer(command);
    }),
    clock: new FixedClock(NOON),
    ids: { fresh: () => freshIds.shift() ?? "no id left" },
    untrustedCode: IN_A_TEST_CONTAINER,
  });
  return { useCase, recorder, asked, json: (path: string) => JSON.parse(recorder.text(path).unwrapOr("null")) };
};
