// The `installed-run` command: a mode and the choices for one run in; a scored run folder, and a
// short account of the run as JSON, out.

import path from "node:path";
import type { FakePrograms } from "../../../application/ports/inbound/build-fixture.ts";
import { type InstalledRunOutcome, type RunInstalledScenario, type RunInstalledScenarioError, type RunInstalledScenarioRequest, describeRunInstalledScenarioError } from "../../../application/ports/inbound/run-installed-scenario.ts";
import type { Clock } from "../../../application/ports/outbound/clock.ts";
import { flagValue, hasFlag } from "../../../domain/command-line/flags.ts";
import { describeReviewSettingsError, reviewSettings } from "../../../domain/installed-run/review-settings.ts";
import { runFolderName } from "../../../domain/installed-run/run-folder-name.ts";
import { MODES, parseMode } from "../../../domain/scenario/mode.ts";
import type { Verdict } from "../../../domain/scoring/check.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import { jsonFile } from "../../../domain/json/json-text.ts";
import type { CommandOutput } from "./command.ts";
import { EXIT_CODES } from "./score-command.ts";
import { describePluginSnapshotError } from "../../../domain/failure/plugin-snapshot.ts";
import { placementDocument } from "../../../domain/untrusted-code/placement.ts";
import { retiredFlagNotice } from "./retired-flag.ts";

const FLAGS_WITH_A_VALUE = ["--snapshot", "--ref", "--output", "--model", "--review-model", "--judge-model"];
const SWITCHES = ["--run-metrics", "--guarded-run"];

export const INSTALLED_RUN_USAGE =
  `usage: installed-run {${MODES.join(",")}} [--snapshot <repository>] [--ref <commit or tag>] [--output <new folder>] [--model <model>]\n` +
  "                     [--review-model <model>] [--judge-model <model>] [--run-metrics] [--guarded-run] [--run-untrusted-code-unsandboxed]\n" +
  "Runs faff's unattended run once, as installed, in a fresh run folder, then scores the folder.\n" +
  "  --review-model  the model the default reviewers use on the gateway at LOCAL_BASE_URL (default: $LOCAL_MODEL)\n" +
  "  --judge-model   a different model on the same gateway for the spec and build judges (default: $LOCAL_JUDGE_MODEL)\n" +
  "  --run-metrics   let the harness keep transcripts in its temporary home, so faff can collect run metrics\n" +
  "  --guarded-run   reserve the run's folder name and require evidence from the three installed Stop checks\n" +
  "  --run-untrusted-code-unsandboxed  the run's forge and scorer run code the agent wrote. It runs in an inner container, or in place when faff container-check --gate\n" +
  "                  admits this machine. Where neither holds, it runs in place, with no sandbox around it, only with this flag\n";

/** As `score` exits for the verdict, with two more: the run could not be made at all, and its folder is not safe to keep. */
export const INSTALLED_RUN_EXIT_CODES = { ...EXIT_CODES, notRun: 4, unsafeToKeep: 5 } as const;

const exitCodeFor: Readonly<Record<Verdict, number>> = { passed: EXIT_CODES.passed, failed: EXIT_CODES.failed, unscorable: EXIT_CODES.unscorable };

export interface InstalledRunDefaults {
  /** The repository of faff a run tests when `--snapshot` names none. */
  readonly source: string;
  /** Where a run folder is made when `--output` names none. */
  readonly runsFolder: string;
  readonly model: string;
  readonly fakes: FakePrograms;
}

export interface InstalledRunSurroundings {
  readonly environment: ReadonlyMap<string, string>;
  readonly clock: Clock;
  /** Tells the operator something before the run ends, such as where its folder is. */
  readonly announce: (line: string) => void;
}

/** The first argument that is no flag this command knows, or a flag left without its value. */
const strayArgument = (args: readonly string[]): Maybe<string> => {
  const [head, ...tail] = args;
  if (head === undefined) return Maybe.nothing();
  if (SWITCHES.includes(head)) return strayArgument(tail);
  if (FLAGS_WITH_A_VALUE.includes(head) && tail.length > 0) return strayArgument(tail.slice(1));
  return Maybe.some(head);
};

const report = (outcome: InstalledRunOutcome): string =>
  jsonFile({
    run_folder: outcome.runFolder,
    revision: outcome.revision,
    verdict: outcome.verdict,
    installed: outcome.installed,
    terminal: outcome.terminal,
    returncode: outcome.returnCode,
    session_error: outcome.sessionError,
    untrusted_code: placementDocument(outcome.untrustedCode),
    secret_scrubbed: outcome.scrubbed,
    left_behind: outcome.leftBehind.map(describePluginSnapshotError),
  });

const exitCodeForError = (error: RunInstalledScenarioError): number => (error.kind === "kept-files-unsafe" ? INSTALLED_RUN_EXIT_CODES.unsafeToKeep : INSTALLED_RUN_EXIT_CODES.notRun);

export class InstalledRunCommand {
  readonly #runScenario: RunInstalledScenario;
  readonly #defaults: InstalledRunDefaults;
  readonly #surroundings: InstalledRunSurroundings;

  constructor(runScenario: RunInstalledScenario, defaults: InstalledRunDefaults, surroundings: InstalledRunSurroundings) {
    this.#runScenario = runScenario;
    this.#defaults = defaults;
    this.#surroundings = surroundings;
    Object.freeze(this);
  }

  async run(args: readonly string[]): Promise<CommandOutput> {
    const request = this.#request(args);
    if (request.isErr()) return { exitCode: INSTALLED_RUN_EXIT_CODES.usage, stdout: "", stderr: request.error };
    this.#surroundings.announce(`Run artifacts: ${request.value.runFolder}`);
    const outcome = await this.#runScenario.execute(request.value);
    return outcome.match({
      ok: (run): CommandOutput => ({ exitCode: exitCodeFor[run.verdict], stdout: report(run), stderr: "" }),
      err: (error): CommandOutput => ({ exitCode: exitCodeForError(error), stdout: "", stderr: `${describeRunInstalledScenarioError(error)}\n` }),
    });
  }

  /** The request, or the words to print for arguments that do not make one. */
  #request(args: readonly string[]): Result<RunInstalledScenarioRequest, string> {
    const [modeText = "", ...flags] = args;
    const { environment, clock } = this.#surroundings;
    const mode = parseMode(modeText).toResult(() => INSTALLED_RUN_USAGE);
    const retired = retiredFlagNotice(flags).match({ some: (notice) => Result.err(`${INSTALLED_RUN_USAGE}installed-run: ${notice}`), nothing: () => Result.ok(flags) });
    const stray = strayArgument(flags).match({ some: (argument) => Result.err(`${INSTALLED_RUN_USAGE}installed-run: unrecognised argument: ${argument}\n`), nothing: () => Result.ok(flags) });
    const review = reviewSettings({ reviewModel: flagValue(flags, "--review-model"), judgeModel: flagValue(flags, "--judge-model") }, environment).mapErr((error) => `${describeReviewSettingsError(error)}\n`);
    return Result.struct({ mode, retired, stray, review }).map((read) => ({
      mode: read.mode,
      source: path.resolve(flagValue(flags, "--snapshot").unwrapOr(this.#defaults.source)),
      ref: flagValue(flags, "--ref").unwrapOr("HEAD"),
      runFolder: path.resolve(flagValue(flags, "--output").unwrapOr(path.join(this.#defaults.runsFolder, runFolderName(read.mode, clock.now())))),
      model: flagValue(flags, "--model").unwrapOr(this.#defaults.model),
      review: read.review,
      keepTranscripts: hasFlag(flags, "--run-metrics"),
      guarded: hasFlag(flags, "--guarded-run"),
      hostEnvironment: environment,
      fakes: this.#defaults.fakes,
    }));
  }
}
