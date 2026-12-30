// The `fixture` command: a mode, a fresh run folder and the review backends in; a built fixture,
// described as JSON, out.

import path from "node:path";
import { type BuildFixture, type BuildFixtureRequest, type BuiltFixture, describeBuildFixtureError } from "../../../application/ports/inbound/build-fixture.ts";
import { flagValue } from "../../../domain/command-line/flags.ts";
import { MODES, parseMode } from "../../../domain/scenario/mode.ts";
import { reviewBackends } from "../../../domain/scenario/wave-config.ts";
import { Result } from "../../../kernel/result.ts";
import { type CommandOutput, EXIT_CODES } from "./score-command.ts";

export const FIXTURE_USAGE =
  `usage: fixture {${MODES.join(",")}} <run folder> --faff <faff program> --review-host <url> --review-model <model> --judge-model <model>\n` +
  "Builds the Timer Kit fixture in a fresh run folder: the seeded repository, the starting tracker and forge states, and the launchers.\n" +
  "The judge model must differ from the review model.\n";

export const FIXTURE_EXIT_CODES = { built: 0, notBuilt: 1, usage: EXIT_CODES.usage } as const;

/** The entry programs of the two fakes, which the fixture's files start. */
export interface FakePrograms {
  readonly node: string;
  readonly tracker: string;
  readonly forge: string;
}

const parseArguments = (args: readonly string[], fakes: FakePrograms): Result<BuildFixtureRequest, string> => {
  const [mode = "", runFolder = "", ...flags] = args;
  const flag = (name: string): Result<string, string> => flagValue(flags, name).toResult(() => FIXTURE_USAGE);
  if (runFolder === "" || runFolder.startsWith("--")) return Result.err(FIXTURE_USAGE);
  return Result.struct({
    mode: parseMode(mode).toResult(() => FIXTURE_USAGE),
    faff: flag("--faff"),
    review: Result.struct({ host: flag("--review-host"), model: flag("--review-model"), judgeModel: flag("--judge-model") }).andThen((review) =>
      reviewBackends(review.host, review.model, review.judgeModel).mapErr(() => FIXTURE_USAGE),
    ),
  }).map((read) => ({ mode: read.mode, runFolder: path.resolve(runFolder), programs: { ...fakes, faff: path.resolve(read.faff) }, review: read.review }));
};

const report = (built: BuiltFixture): string =>
  `${JSON.stringify({ run_folder: built.runFolder, seed: built.seed, bin_folder: built.binFolder, environment: Object.fromEntries(built.environment) }, null, 2)}\n`;

export class FixtureCommand {
  readonly #buildFixture: BuildFixture;
  readonly #fakes: FakePrograms;

  constructor(buildFixture: BuildFixture, fakes: FakePrograms) {
    this.#buildFixture = buildFixture;
    this.#fakes = fakes;
    Object.freeze(this);
  }

  async run(args: readonly string[]): Promise<CommandOutput> {
    const request = parseArguments(args, this.#fakes);
    if (request.isErr()) return { exitCode: FIXTURE_EXIT_CODES.usage, stdout: "", stderr: request.error };
    const built = await this.#buildFixture.execute(request.value);
    return built.match({
      ok: (fixture): CommandOutput => ({ exitCode: FIXTURE_EXIT_CODES.built, stdout: report(fixture), stderr: "" }),
      err: (error): CommandOutput => ({ exitCode: FIXTURE_EXIT_CODES.notBuilt, stdout: "", stderr: `${describeBuildFixtureError(error)}\n` }),
    });
  }
}
