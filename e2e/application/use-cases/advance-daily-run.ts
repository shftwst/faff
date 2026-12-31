// Advances a run by one call from the launcher: records the step that has just ended and what it
// left, then deals with the steps that need no container until one does, or the plan is done.

import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import { advanced, decide, instructionFor } from "../../domain/daily-suite/advance.ts";
import { objectsInLines } from "../../domain/daily-suite/loose.ts";
import type { PlannedStep, StepRun, UsageSource } from "../../domain/daily-suite/plan.ts";
import { timeOfDay } from "../../domain/daily-suite/run-stamp.ts";
import type { RunState } from "../../domain/daily-suite/run-state.ts";
import { INSTALLED_UNSAFE_TO_KEEP, type StepStatus, statusOfExit } from "../../domain/daily-suite/step.ts";
import { USAGE_HEADER, installedTokens, pairedTokens, usageRow, usedInWindow } from "../../domain/daily-suite/usage.ts";
import type { AdvanceRun, AdvanceRunRequest, DailyRunError, StepEnd } from "../ports/inbound/daily-run.ts";
import type { Clock } from "../ports/outbound/clock.ts";
import type { Progress } from "../ports/outbound/progress.ts";
import type { SuiteFiles } from "../ports/outbound/suite-files.ts";
import { RunFiles, filesError, nameOf } from "./run-files.ts";

export interface AdvanceDailyRunDependencies {
  readonly files: SuiteFiles;
  readonly clock: Clock;
  readonly progress: Progress;
}

const JUDGED: readonly StepStatus[] = ["pass", "fail"];

export class AdvanceDailyRun implements AdvanceRun {
  readonly #files: SuiteFiles;
  readonly #runFiles: RunFiles;
  readonly #clock: Clock;
  readonly #progress: Progress;

  constructor(dependencies: AdvanceDailyRunDependencies) {
    this.#files = dependencies.files;
    this.#runFiles = new RunFiles(dependencies.files);
    this.#clock = dependencies.clock;
    this.#progress = dependencies.progress;
    Object.freeze(this);
  }

  async execute(request: AdvanceRunRequest): Promise<Result<string, DailyRunError>> {
    const read = await this.#runFiles.state(request.run);
    if (read.isErr()) return Result.err(read.error);
    const ended = await request.finished.match({
      nothing: async (): Promise<Result<RunState, DailyRunError>> => Result.ok(read.value),
      some: (finished) => this.#ended(request, read.value, finished),
    });
    if (ended.isErr()) return Result.err(ended.error);
    let state = ended.value;
    for (;;) {
      const usage = await this.#runFiles.textOrEmpty(`${request.root}/usage.csv`);
      if (usage.isErr()) return Result.err(usage.error);
      const decision = decide(state, { used: usedInWindow(usage.value, this.#clock.now()).tokens, cap: request.settings.weeklyTokenCap });
      const instruction = instructionFor(decision);
      if (instruction.isSome()) return Result.ok(instruction.value);
      const dealtWith = decision.kind === "skip" ? await this.#skip(request.run, state, decision.step, decision.reason, decision.note) : decision.kind === "leave-out" ? await this.#runFiles.saveState(request.run, advanced(state, decision.step, Maybe.nothing())) : Result.ok<RunState, DailyRunError>(state);
      if (dealtWith.isErr()) return Result.err(dealtWith.error);
      state = dealtWith.value;
    }
  }

  #say(step: PlannedStep, outcome: string): void {
    this.#progress.say(`${timeOfDay(this.#clock.now())} ${step.tier}/${step.name} ${outcome}`);
  }

  async #skip(run: string, state: RunState, step: PlannedStep, reason: string, note: string): Promise<Result<RunState, DailyRunError>> {
    const logged = (await this.#files.writeText(`${run}/${step.name}.log`, `skipped: ${reason}\n`)).mapErr(filesError);
    const recorded = await logged.andThenAsync(() => this.#runFiles.recordStep(run, { tier: step.tier, name: step.name, status: "skipped", exit: 0, seconds: 0 }));
    this.#say(step, `skipped (${note})`);
    return recorded.andThenAsync(() => this.#runFiles.saveState(run, advanced(state, step, Maybe.some("skipped"))));
  }

  async #ended(request: AdvanceRunRequest, state: RunState, finished: StepEnd): Promise<Result<RunState, DailyRunError>> {
    const awaited = state.steps.flatMap((step) => (step.id === state.next && step.id === finished.id && step.action.kind === "run" ? [{ step, run: step.action.run }] : []));
    const [found] = awaited;
    if (awaited.length === 0 || !found) return Result.err({ kind: "step-not-expected", id: finished.id, expected: state.next });
    const { step, run } = found;
    const status = statusOfExit(finished.exit, run.exitRule, run.advisory);
    const recorded = await this.#runFiles.recordStep(request.run, { tier: step.tier, name: step.name, status, exit: finished.exit, seconds: finished.seconds });
    if (recorded.isErr()) return Result.err(recorded.error);
    this.#say(step, `${status} (exit ${finished.exit})`);
    const tidied = await this.#afterwards(request, step, run, status, finished.exit);
    if (tidied.isErr()) return Result.err(tidied.error);
    return this.#runFiles.saveState(request.run, advanced(state, step, Maybe.some(status)));
  }

  async #afterwards(request: AdvanceRunRequest, step: PlannedStep, run: StepRun, status: StepStatus, exit: number): Promise<Result<string, DailyRunError>> {
    const used = await run.usage.match({ some: (source) => this.#recordUsage(request, step.name, source), nothing: async (): Promise<Result<string, DailyRunError>> => Result.ok("") });
    if (used.isErr()) return Result.err(used.error);
    // A folder that holds a secret is removed after its token counts are read and before anything else reads it.
    const unsafe = run.exitRule === "installed" && exit === INSTALLED_UNSAFE_TO_KEEP ? run.removeWhenUnsafe : [];
    for (const folder of [...run.removeAfter, ...unsafe]) {
      const removed = await this.#files.remove(folder);
      if (removed.isErr()) return Result.err(filesError(removed.error));
    }
    for (const mark of run.marks.filter((each) => each.when === "always" || JUDGED.includes(status))) {
      const written = await this.#files.writeText(`${request.root}/state/${mark.file}`, `${mark.value}\n`);
      if (written.isErr()) return Result.err(filesError(written.error));
    }
    return Result.ok(step.name);
  }

  async #tokens(request: AdvanceRunRequest, step: string, source: UsageSource): Promise<number> {
    const folder = `${request.run}/${step}`;
    if (source === "paired") return pairedTokens((await this.#runFiles.trialRecords(request.root, request.run, step)).map((trial) => trial.record));
    const responses = (await this.#runFiles.text(`${folder}/responses.jsonl`)).map((text) => objectsInLines(text).rows).unwrapOr([]);
    return installedTokens(await this.#runFiles.object(`${folder}/session.json`), responses);
  }

  /** Adds the step's token count to usage.csv. A step that left no folder used nothing that can be counted. */
  async #recordUsage(request: AdvanceRunRequest, step: string, source: UsageSource): Promise<Result<string, DailyRunError>> {
    const folder = await this.#files.list(`${request.run}/${step}`);
    if (folder.isErr()) return Result.ok("");
    const tokens = await this.#tokens(request, step, source);
    const ledger = `${request.root}/usage.csv`;
    const before = await this.#runFiles.textOrEmpty(ledger);
    if (before.isErr()) return Result.err(before.error);
    const row = `${before.value === "" ? USAGE_HEADER : ""}${usageRow(nameOf(request.run), step, tokens)}`;
    const appended = await this.#files.appendText(ledger, row);
    const logged = await appended.andThenAsync(() => this.#files.appendText(`${request.run}/usage.log`, `${step}: ${tokens} tokens\n`));
    return logged.mapErr(filesError);
  }
}
