// Test support for the journey runner: every outbound port held in memory, so a journey can be
// played without a disk, a process or the fakes. A test gives the catalogue and one function that
// answers every program a journey starts; that function may write "files" to the site to stand
// for what faff would have left.

import { FixedClock } from "../../../adapters/outbound/memory/fixed-clock.ts";
import { MemoryJourneySite } from "../../../adapters/outbound/memory/memory-journey-site.ts";
import { ScriptedProcessRunner } from "../../../adapters/outbound/memory/scripted-process-runner.ts";
import { ScriptedStepFaults } from "../../../adapters/outbound/memory/scripted-step-faults.ts";
import type { Journey } from "../../../domain/journey/journey.ts";
import type { CallRequest } from "../../../domain/tracker/handle-call.ts";
import type { ToolResponse } from "../../../domain/tracker/tool-response.ts";
import { Result } from "../../../kernel/result.ts";
import type { BuildFixture, BuildFixtureRequest } from "../../ports/inbound/build-fixture.ts";
import type { CallTracker, TrackerCallError } from "../../ports/inbound/call-tracker.ts";
import type { JourneysReport, RunJourneysRequest } from "../../ports/inbound/run-journeys.ts";
import type { Command, Exit, ProcessError } from "../../ports/outbound/process.ts";
import { RunScriptedJourneys } from "../run-scripted-journeys.ts";

export const exit = (code: number, stdout = "", stderr = ""): Result<Exit, ProcessError> => Result.ok({ code, stdout, stderr });

export const REQUEST: RunJourneysRequest = {
  only: [],
  plugin: "/plugin",
  programs: { node: "/bin/node", tracker: "/e2e/fake-tracker.ts", forge: "/e2e/fake-gh.ts" },
  hostPath: "/usr/bin:/bin",
  jobs: 1,
  keepFolders: false,
};

export interface WorldOptions {
  /** Answers a program a journey starts. The default answers every program with exit code 0 and no output. */
  readonly answer?: (command: Command, site: MemoryJourneySite) => Result<Exit, ProcessError>;
  /** Whether the fault whose marker this is counts as reached. The default says every fault was reached. */
  readonly reached?: (marker: string) => boolean;
  /** Answers a tracker call. The default refuses every call. */
  readonly tracker?: (request: CallRequest) => Result<ToolResponse, TrackerCallError>;
  /** Whether the Timer Kit fixture can be built. The default builds it. */
  readonly fixtureFails?: boolean;
}

export class JourneyWorld {
  readonly site = new MemoryJourneySite();
  readonly processes: ScriptedProcessRunner;
  readonly faults: ScriptedStepFaults;
  readonly said: string[] = [];
  readonly fixtures: BuildFixtureRequest[] = [];
  readonly trackerCalls: CallRequest[] = [];
  readonly #journeys: RunScriptedJourneys;

  constructor(catalogue: readonly Journey[], options: WorldOptions = {}) {
    const answer = options.answer ?? (() => exit(0));
    this.processes = new ScriptedProcessRunner((command) => answer(command, this.site));
    this.faults = new ScriptedStepFaults(options.reached ?? (() => true));
    const fixture: BuildFixture = {
      execute: async (request) => {
        this.fixtures.push(request);
        return options.fixtureFails === true
          ? Result.err({ kind: "not-built", part: "repository", fault: { kind: "folder", cause: { kind: "unwritable", path: "repo", detail: "the disk is full" } } })
          : Result.ok({ runFolder: request.runFolder, seed: "0".repeat(40), binFolder: `${request.runFolder}/bin`, environment: new Map() });
      },
    };
    const tracker: CallTracker = {
      execute: async (request) => {
        this.trackerCalls.push(request);
        return (options.tracker ?? (() => Result.err({ kind: "tracker-not-initialised" })))(request);
      },
    };
    this.#journeys = new RunScriptedJourneys({
      catalogue,
      site: this.site,
      faults: this.faults,
      processes: this.processes,
      fixture,
      trackerAt: () => tracker,
      clock: new FixedClock(0),
      progress: { say: (line) => void this.said.push(line) },
    });
  }

  get runner(): RunScriptedJourneys {
    return this.#journeys;
  }

  async run(request: Partial<RunJourneysRequest> = {}): Promise<JourneysReport> {
    const ran = await this.#journeys.execute({ ...REQUEST, ...request });
    if (ran.isErr()) throw new Error(`the journeys were not run: ${JSON.stringify(ran.error)}`);
    return ran.value;
  }

  /** The commands the journeys started, without the two git commands that make an empty repository. */
  get started(): readonly Command[] {
    return this.processes.started.filter((command) => !(command.program === "git" && (command.args[0] === "init" || command.args.includes("--allow-empty"))));
  }
}
