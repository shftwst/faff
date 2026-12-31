// Runs scripted journeys: each in a folder of its own, step by step, gathering what a step left
// through the ports and asking the pure rules whether faff held to the journey.
//
// Three endings are kept apart. A journey is broken only when a program of the journey ran and an
// expectation was not met, or the program did not come to an end. Everything that stops a journey
// before faff could be judged (a folder that cannot be made, a write to the world that fails, a
// fault that was never reached) is "not run".

import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import { unreachable } from "../../kernel/defect.ts";
import { describeProcessError } from "../../domain/failure/process.ts";
import { withValueAt } from "../../domain/journey/document-edit.ts";
import { journeyEnvironment } from "../../domain/journey/environment.ts";
import type { Action, Capture, Expectation, Journey, LookStep, Program, RunStep, Step, WorldStep } from "../../domain/journey/journey.ts";
import { type Entry, NOTHING_RAN, type StepObservation, capturedFrom, filesNamedBy, judge } from "../../domain/journey/judgement.ts";
import { type Places, fillAction, fillExpectations, fillRunStep, placesOf, withPlace } from "../../domain/journey/places.ts";
import { type Ended, type Failure, statusOf, suiteVerdict } from "../../domain/journey/verdict.ts";
import { documentValueOf } from "../../domain/json/document-value.ts";
import { COMPACT, jsonFile, jsonText } from "../../domain/json/json-text.ts";
import { parseJson } from "../../domain/json/parse.ts";
import type { ReviewBackends } from "../../domain/scenario/wave-config.ts";
import { resultIdOf } from "../../domain/tracker/tool-response.ts";
import type { BuildFixture } from "../ports/inbound/build-fixture.ts";
import type { CallTracker } from "../ports/inbound/call-tracker.ts";
import type { JourneyOutcome, JourneyReport, JourneysReport, NotRun, RunJourneys, RunJourneysError, RunJourneysRequest, WorldFault } from "../ports/inbound/run-journeys.ts";
import type { Clock } from "../ports/outbound/clock.ts";
import type { JourneySite, SiteError } from "../ports/outbound/journey-site.ts";
import type { Exit, ProcessError, ProcessRunner } from "../ports/outbound/process.ts";
import type { Progress } from "../ports/outbound/progress.ts";
import type { RunFile } from "../ports/outbound/run-store.ts";
import type { ArmedFault, StepFaults } from "../ports/outbound/step-faults.ts";
import { IN_PLACE, UNTRUSTED_CODE_VARIABLE } from "../ports/outbound/untrusted-code.ts";

export interface RunScriptedJourneysDependencies {
  readonly catalogue: readonly Journey[];
  readonly site: JourneySite;
  readonly faults: StepFaults;
  readonly processes: ProcessRunner;
  /** Builds the Timer Kit fixture in a journey's folder. */
  readonly fixture: BuildFixture;
  /** The fake tracker whose state is the given file. */
  readonly trackerAt: (stateFile: RunFile) => CallTracker;
  readonly clock: Clock;
  readonly progress: Progress;
}

/** No step of a journey waits on a model or a network, so a step that takes this long is stuck. */
export const STEP_TIMEOUT_MS = 60_000;

/** The fixture's review settings name a gateway. No journey starts a review, so nothing is ever sent there. */
const NO_REVIEW: ReviewBackends = { host: "http://127.0.0.1:9/v1", model: "journey-review", judgeModel: "journey-judge" };

const faffProgram = (plugin: string): string => `${plugin}/skills/faff/bin/faff`;

/**
 * The fake forge tests a commit by running the commit's own tests. In a journey every commit is made
 * by the journey's own steps, from text in this repository, and no agent writes any of it, so the
 * forge is told to run those tests on this machine, as the installed-run driver tells it when an
 * operator has given the word.
 */
const FORGE_TESTS_HERE: readonly (readonly [string, string])[] = [[UNTRUSTED_CODE_VARIABLE, IN_PLACE]];

const environmentOf = (folder: string, hostPath: string, pathFront: readonly string[]): ReadonlyMap<string, string> => new Map([...journeyEnvironment(folder, hostPath, pathFront), ...FORGE_TESTS_HERE]);

/** What a journey carries from one step to the next. */
interface Progressed {
  readonly places: Places;
}

type StepResult = Result<Progressed, JourneyOutcome>;

const notRun = (reason: NotRun): JourneyOutcome => ({ kind: "not-run", reason });

const endedOf = (outcome: JourneyOutcome): Ended => {
  switch (outcome.kind) {
    case "held":
      return { kind: "held" };
    case "broken":
      return { kind: "broken", step: outcome.step };
    case "not-run":
      return { kind: "not-run" };
    default:
      return unreachable(outcome, "endedOf");
  }
};

/** A program that could not be started says nothing about faff. One that started and did not come to an end does. */
const couldNotStart = (error: ProcessError): boolean => error.kind === "program-not-found" || error.kind === "working-folder-missing" || error.kind === "could-not-start";

const ENDS = "the program runs to its end";

export class RunScriptedJourneys implements RunJourneys {
  readonly #catalogue: readonly Journey[];
  readonly #site: JourneySite;
  readonly #faults: StepFaults;
  readonly #processes: ProcessRunner;
  readonly #fixture: BuildFixture;
  readonly #trackerAt: (stateFile: RunFile) => CallTracker;
  readonly #clock: Clock;
  readonly #progress: Progress;

  constructor(dependencies: RunScriptedJourneysDependencies) {
    this.#catalogue = dependencies.catalogue;
    this.#site = dependencies.site;
    this.#faults = dependencies.faults;
    this.#processes = dependencies.processes;
    this.#fixture = dependencies.fixture;
    this.#trackerAt = dependencies.trackerAt;
    this.#clock = dependencies.clock;
    this.#progress = dependencies.progress;
    Object.freeze(this);
  }

  select(only: readonly string[]): Result<readonly Journey[], RunJourneysError> {
    const known = this.#catalogue.map((journey) => journey.name);
    const unknown = only.filter((name) => !known.includes(name));
    if (unknown.length > 0) return Result.err({ kind: "unknown-journey", names: unknown, known });
    return Result.ok(only.length === 0 ? this.#catalogue : this.#catalogue.filter((journey) => only.includes(journey.name)));
  }

  async execute(request: RunJourneysRequest): Promise<Result<JourneysReport, RunJourneysError>> {
    const started = this.#clock.now();
    return this.select(request.only).andThenAsync(async (selected) => {
      const journeys = await this.#inTurns(selected, request);
      return Result.ok({ verdict: suiteVerdict(journeys.map((report) => report.status)), journeys, durationMs: Math.round(this.#clock.now() - started) });
    });
  }

  /** Runs the journeys `jobs` at a time and gives their reports in the order they were asked for. */
  async #inTurns(selected: readonly Journey[], request: RunJourneysRequest): Promise<readonly JourneyReport[]> {
    const reports = new Map<number, JourneyReport>();
    const waiting = [...selected.entries()];
    const worker = async (): Promise<void> => {
      for (let next = waiting.shift(); typeof next === "object"; next = waiting.shift()) {
        const [index, journey] = next;
        reports.set(index, await this.#runOne(journey, request));
      }
    };
    await Promise.all(Array.from({ length: Math.max(1, Math.min(request.jobs, selected.length)) }, worker));
    return selected.flatMap((_journey, index) => Maybe.fromNullable(reports.get(index)).match({ some: (report) => [report], nothing: () => [] }));
  }

  async #runOne(journey: Journey, request: RunJourneysRequest): Promise<JourneyReport> {
    const started = this.#clock.now();
    const opened = await this.#site.open(journey.name);
    const outcome = await opened.match({
      ok: (folder) => this.#inFolder(journey, folder, request),
      err: async (cause): Promise<JourneyOutcome> => notRun({ kind: "site-not-opened", cause }),
    });
    // A folder that cannot be removed is left behind: the outcome of the journey is already known and is what the caller needs.
    if (opened.isOk() && !request.keepFolders) await this.#site.close(opened.value);
    const status = statusOf(journey.waitsOn, endedOf(outcome));
    this.#progress.say(`${status}: ${journey.name}`);
    return { journey, outcome, status, durationMs: Math.round(this.#clock.now() - started), folder: opened.unwrapOr(() => "") };
  }

  async #inFolder(journey: Journey, folder: string, request: RunJourneysRequest): Promise<JourneyOutcome> {
    const seeded = await this.#seed(journey, folder, request);
    if (seeded.isErr()) return notRun(seeded.error);
    let progressed: Progressed = { places: placesOf(folder, request.plugin) };
    for (const [index, step] of journey.steps.entries()) {
      const taken = await this.#take(step, index, folder, progressed, request);
      if (taken.isErr()) return taken.error;
      progressed = taken.value;
    }
    return { kind: "held" };
  }

  // --- the fixture -----------------------------------------------------------------------------------

  async #seed(journey: Journey, folder: string, request: RunJourneysRequest): Promise<Result<string, NotRun>> {
    switch (journey.fixture) {
      case "timer-kit": {
        const built = await this.#fixture.execute({ mode: "sequential", runFolder: folder, programs: { ...request.programs, faff: faffProgram(request.plugin) }, review: NO_REVIEW });
        return built.map(() => folder).mapErr((cause): NotRun => ({ kind: "fixture-not-built", cause }));
      }
      case "empty-repository": {
        const repository = `${folder}/repo`;
        const made = await this.#mustRun("git", ["init", "--quiet", "--initial-branch=main", repository], folder, folder, request);
        const committed = await made.andThenAsync(() => this.#mustRun("git", ["commit", "--quiet", "--allow-empty", "--message", "Start"], repository, folder, request));
        return committed.map(() => folder).mapErr((fault): NotRun => ({ kind: "repository-not-made", fault }));
      }
      default:
        return unreachable(journey.fixture, "seed");
    }
  }

  // --- programs --------------------------------------------------------------------------------------

  #command(program: Program, args: readonly string[], request: RunJourneysRequest): { readonly program: string; readonly args: readonly string[] } {
    switch (program) {
      case "faff":
        return { program: request.programs.node, args: [faffProgram(request.plugin), ...args] };
      case "node":
        return { program: request.programs.node, args };
      case "git":
      case "gh":
        return { program, args };
      default:
        return unreachable(program, "command");
    }
  }

  #start(program: Program, args: readonly string[], cwd: string, environment: ReadonlyMap<string, string>, stdin: Maybe<string>, request: RunJourneysRequest): Promise<Result<Exit, ProcessError>> {
    return this.#processes.run({ ...this.#command(program, args, request), cwd: Maybe.some(cwd), env: Maybe.some(Object.fromEntries(environment)), stdin, timeoutMs: STEP_TIMEOUT_MS });
  }

  /** Runs a program that arranges the world and must succeed. Gives what it printed. */
  async #mustRun(program: Program, args: readonly string[], cwd: string, folder: string, request: RunJourneysRequest): Promise<Result<string, WorldFault>> {
    const ran = await this.#start(program, args, cwd, environmentOf(folder, request.hostPath, []), Maybe.nothing(), request);
    return ran
      .mapErr((cause): WorldFault => ({ kind: "program-not-run", cause }))
      .andThen((exit): Result<string, WorldFault> => (exit.code === 0 ? Result.ok(exit.stdout) : Result.err({ kind: "program-failed", code: exit.code, stderr: exit.stderr })));
  }

  // --- one step --------------------------------------------------------------------------------------

  #take(step: Step, index: number, folder: string, progressed: Progressed, request: RunJourneysRequest): Promise<StepResult> {
    switch (step.kind) {
      case "world":
        return this.#changeWorld(step, folder, progressed, request);
      case "run":
        return this.#run(step, index, folder, progressed, request);
      case "look":
        return this.#look(step, progressed);
      default:
        return unreachable(step, "take");
    }
  }

  async #changeWorld(step: WorldStep, folder: string, progressed: Progressed, request: RunJourneysRequest): Promise<StepResult> {
    const filled = fillAction(step.action, progressed.places);
    if (filled.unknown.length > 0) return Result.err(notRun({ kind: "unknown-placeholder", step: step.name, names: filled.unknown }));
    const done = await this.#perform(filled.value, folder, progressed.places, request);
    return done.map((places) => ({ places })).mapErr((fault) => notRun({ kind: "world-step-failed", step: step.name, fault }));
  }

  async #perform(action: Action, folder: string, places: Places, request: RunJourneysRequest): Promise<Result<Places, WorldFault>> {
    const site = (made: Result<string, SiteError>): Result<Places, WorldFault> => made.map(() => places).mapErr((cause): WorldFault => ({ kind: "site", cause }));
    switch (action.kind) {
      case "write-file":
        return site(await this.#site.writeText(action.path, action.text));
      case "remove-file":
        return site(await this.#site.remove(action.path));
      case "replace-with-folder":
        return site(await this.#site.replaceWithFolder(action.path));
      case "make-unreadable":
        return site(await this.#site.makeUnreadable(action.path));
      case "set-modified-time": {
        const at = Date.parse(action.at);
        if (Number.isNaN(at)) return Result.err({ kind: "bad-instant", text: action.at });
        return site(await this.#site.setModifiedTime(action.path, at));
      }
      case "set-json": {
        const entry = (await this.#site.entry(action.path)).mapErr((cause): WorldFault => ({ kind: "site", cause }));
        const text = entry.andThen((found): Result<string, WorldFault> => (found.kind === "file" ? Result.ok(found.text) : Result.err({ kind: "not-json", path: action.path })));
        const edited = text.andThen((held) =>
          parseJson(action.path, held)
            .map((json) => jsonFile(withValueAt(documentValueOf(json), action.field, action.value)))
            .mapErr((): WorldFault => ({ kind: "not-json", path: action.path })),
        );
        return edited.andThenAsync(async (next) => site(await this.#site.writeText(action.path, next)));
      }
      case "run": {
        const ran = await this.#mustRun(action.program, action.args, action.cwd, folder, request);
        return ran.map((printed) => action.capture.match({ some: (name) => withPlace(places, name, printed.trim()), nothing: () => places }));
      }
      case "tracker-call": {
        const sent = parseJson("the call's arguments", jsonText(action.arguments, COMPACT)).unwrapOr(() => ({}));
        const answered = await this.#trackerAt({ runFolder: folder, path: "tracker.json" }).execute({ tool: action.tool, arguments: sent });
        return answered
          .mapErr((cause): WorldFault => ({ kind: "tracker-refused", cause }))
          .andThen((response) =>
            action.capture.match({
              nothing: (): Result<Places, WorldFault> => Result.ok(places),
              some: (name) => resultIdOf(response).map((id) => withPlace(places, name, id)).toResult((): WorldFault => ({ kind: "nothing-to-capture", name })),
            }),
          );
      }
      default:
        return unreachable(action, "perform");
    }
  }

  async #run(step: RunStep, index: number, folder: string, progressed: Progressed, request: RunJourneysRequest): Promise<StepResult> {
    const filled = fillRunStep(step, progressed.places);
    if (filled.unknown.length > 0) return Result.err(notRun({ kind: "unknown-placeholder", step: step.name, names: filled.unknown }));
    const run = filled.value;
    const armed = await this.#arm(run, index, folder);
    if (armed.isErr()) return Result.err(armed.error);
    const environment = new Map([
      ...environmentOf(folder, request.hostPath, Maybe.values([armed.value.andThen((fault) => fault.pathFront)])),
      ...Object.entries(run.env),
      ...armed.value.map((fault) => [...fault.environment]).unwrapOr([]),
    ]);
    const ran = await this.#start(run.program, run.args, run.cwd, environment, run.stdin, request);
    if (ran.isErr() && couldNotStart(ran.error)) return Result.err(notRun({ kind: "program-not-started", step: run.name, cause: ran.error }));
    const reached = await armed.value.match({
      nothing: async (): Promise<Result<boolean, JourneyOutcome>> => Result.ok(true),
      some: async (fault) => (await this.#faults.reached(fault)).mapErr((cause) => notRun({ kind: "fault-not-armed", step: run.name, cause })),
    });
    if (reached.isErr()) return Result.err(reached.error);
    const stoppedAtFault = reached.value && run.injection.filter((injection) => injection.kind === "stop-at-write").isSome();
    const observed = ran.match({
      ok: (exit): Result<StepObservation, JourneyOutcome> => Result.ok({ ending: { kind: "exited", code: exit.code }, stdout: exit.stdout, stderr: exit.stderr }),
      err: (error): Result<StepObservation, JourneyOutcome> =>
        error.kind === "killed" && stoppedAtFault
          ? Result.ok({ ending: { kind: "stopped-at-fault" }, stdout: "", stderr: "" })
          : Result.err({ kind: "broken", step: run.name, failures: [{ step: run.name, claim: ENDS, seen: describeProcessError(error) }] }),
    });
    if (observed.isErr()) return Result.err(observed.error);
    if (!reached.value) return Result.err(notRun({ kind: "fault-not-reached", step: run.name }));
    const judged = await this.#judged(run.name, run.expect, observed.value);
    return judged.andThen(() => this.#captured(run, observed.value, progressed.places)).map((places) => ({ places }));
  }

  async #look(step: LookStep, progressed: Progressed): Promise<StepResult> {
    const filled = fillExpectations(step.expect, progressed.places);
    if (filled.unknown.length > 0) return Result.err(notRun({ kind: "unknown-placeholder", step: step.name, names: filled.unknown }));
    return (await this.#judged(step.name, filled.value, NOTHING_RAN)).map(() => progressed);
  }

  /** Reads the files the expectations name and judges each expectation. An unmet one breaks the journey at this step. */
  async #judged(step: string, expectations: readonly Expectation[], observation: StepObservation): Promise<Result<string, JourneyOutcome>> {
    const entries = await this.#entries(expectations);
    if (entries.isErr()) return Result.err(notRun({ kind: "evidence-unreadable", step, cause: entries.error }));
    const failures = expectations.flatMap((expectation): readonly Failure[] => {
      const judged = judge(expectation, observation, entries.value);
      return judged.kind === "met" ? [] : [{ step, claim: expectation.claim, seen: judged.seen }];
    });
    return failures.length > 0 ? Result.err({ kind: "broken", step, failures }) : Result.ok(step);
  }

  async #arm(step: RunStep, index: number, folder: string): Promise<Result<Maybe<ArmedFault>, JourneyOutcome>> {
    if (step.injection.isNothing()) return Result.ok(Maybe.nothing());
    const armed = await this.#faults.arm({ folder, step: `step-${index + 1}`, injection: step.injection.value, forge: `${folder}/bin/gh` });
    return armed.map((fault) => Maybe.some(fault)).mapErr((cause) => notRun({ kind: "fault-not-armed", step: step.name, cause }));
  }

  async #entries(expectations: readonly Expectation[]): Promise<Result<ReadonlyMap<string, Entry>, SiteError>> {
    const read = await Promise.all(filesNamedBy(expectations).map(async (path) => (await this.#site.entry(path)).map((entry) => [path, entry] as const)));
    return Result.all(read).map((pairs) => new Map(pairs));
  }

  #captured(step: RunStep, observation: StepObservation, places: Places): Result<Places, JourneyOutcome> {
    return step.capture.reduce<Result<Places, JourneyOutcome>>(
      (kept, capture) =>
        kept.andThen((held) =>
          valueOf(capture, observation)
            .map((value) => withPlace(held, capture.name, value))
            .toResult(() => notRun({ kind: "capture-failed", step: step.name, name: capture.name })),
        ),
      Result.ok(places),
    );
  }
}

const valueOf = (capture: Capture, observation: StepObservation): Maybe<string> => {
  switch (capture.kind) {
    case "output":
      return Maybe.some(observation.stdout.trim()).filter((text) => text !== "");
    case "output-json":
      return capturedFrom(observation.stdout, capture.path);
    default:
      return unreachable(capture, "valueOf");
  }
};
