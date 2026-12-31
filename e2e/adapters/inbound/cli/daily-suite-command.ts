// The `daily-suite` command: what the host launcher asks of the suite (begin, advance, finish), and
// the tools beside a run (ledger, baseline, rollup, pr-triage). Each subcommand reads its arguments into a
// request, and the settings from the environment the launcher handed in.

import path from "node:path";
import { parseArgs } from "node:util";
import { type AdvanceRun, type BeginRun, type FinishRun, type RollUp, describeDailyRunError } from "../../../application/ports/inbound/daily-run.ts";
import { type CaptureBaseline, type MeasureLedger, type TriagePullRequests, describeToolError } from "../../../application/ports/inbound/daily-tools.ts";
import { growthPercent, ledgerLine, overLimit } from "../../../domain/daily-suite/ledger.ts";
import { REGIONS_FILE } from "../../../domain/daily-suite/pr-triage.ts";
import { TIERS } from "../../../domain/daily-suite/plan.ts";
import { SCENARIOS_FOLDER } from "../../../domain/daily-suite/scenario.ts";
import { type Settings, describeSettingsError, parseSettings } from "../../../domain/daily-suite/settings.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import { messageOf } from "../../../kernel/thrown.ts";
import type { Command, CommandOutput } from "./command.ts";

export const DAILY_SUITE_EXIT_CODES = { done: 0, red: 1, usage: 2, failed: 4 } as const;

export const DAILY_SUITE_USAGE =
  "usage: daily-suite begin --root ROOT --run RUN_FOLDER --repo CHECKOUT [--candidate PR] [--fetch-failed] [TIER]...\n" +
  "       daily-suite advance --root ROOT --run RUN_FOLDER [--finished STEP_ID --exit CODE --seconds N]\n" +
  "       daily-suite finish --root ROOT --run RUN_FOLDER\n" +
  "       daily-suite ledger --repo CHECKOUT --ref COMMIT --history LEDGER_CSV --out LEDGER_JSON [--growth-limit PERCENT]\n" +
  "       daily-suite baseline --root ROOT --run RUN_FOLDER [--run RUN_FOLDER]... --out BASELINE_JSON\n" +
  "       daily-suite rollup --root ROOT\n" +
  "       daily-suite pr-triage [--input FILE] [--save FILE] [--regions FILE] [--out FILE] [--json FILE]\n" +
  "The scheduled suite's own commands. The host launcher (e2e/host/run-daily.sh) calls the first three; e2e/host/README.md describes a run.\n" +
  `  begin      checks out what is under test and plans the steps; tiers are all (the default), ${TIERS.join(", ")}\n` +
  "  advance    records the step that ended, then prints the next step for the launcher, or that the plan is done\n" +
  "  finish     writes the summary, compares with the baseline, and updates the record store, the findings, the gauges and the off-host copy\n" +
  "  ledger     measures one commit's prose and CLI sizes; exit 1 when total SKILL.md bytes grew past the limit\n" +
  "  baseline   captures a baseline file from finished runs at one commit\n" +
  "  rollup     writes ROOT/rollups/<year>-W<week>.md and .json for every week in the record store, and latest.md\n" +
  "  pr-triage  sorts the open pull requests by risk; needs the gh command unless --input is given\n" +
  "Exit code: 0 done, 1 the run failed or a limit was passed, 2 wrong arguments or settings, 4 the work could not be done.\n";

export interface DailySuiteUseCases {
  readonly begin: BeginRun;
  readonly advance: AdvanceRun;
  readonly finish: FinishRun;
  readonly ledger: MeasureLedger;
  readonly baseline: CaptureBaseline;
  readonly rollup: RollUp;
  readonly triage: TriagePullRequests;
}

/** What the command cannot learn from its arguments. */
export interface DailySuiteSurroundings {
  /** The checkout this program is in, which holds the suite's scenarios. */
  readonly suite: string;
  readonly environment: ReadonlyMap<string, string>;
}

type Options = Readonly<Record<string, { readonly type: "string" | "boolean"; readonly multiple?: boolean }>>;

interface Parsed {
  readonly text: (name: string) => Maybe<string>;
  readonly texts: (name: string) => readonly string[];
  readonly flag: (name: string) => boolean;
  readonly positionals: readonly string[];
}

const parse = (args: readonly string[], options: Options, allowPositionals: boolean): Result<Parsed, string> =>
  Result.attempt(() => parseArgs({ args: [...args], options: { ...options }, allowPositionals, strict: true }))
    .mapErr(messageOf)
    .map(({ values, positionals }) => {
      const given: Readonly<Record<string, string | boolean | readonly (string | boolean)[] | undefined>> = values;
      const texts = (name: string): readonly string[] => [given[name]].flat().filter((value): value is string => typeof value === "string");
      return { text: (name) => Maybe.first(texts(name)), texts, flag: (name) => given[name] === true, positionals };
    });

const required = (parsed: Parsed, names: readonly string[]): Result<Parsed, string> => {
  const missing = names.filter((name) => parsed.text(name).isNothing()).map((name) => `--${name}`);
  return missing.length === 0 ? Result.ok(parsed) : Result.err(`the following arguments are required: ${missing.join(", ")}`);
};

const wholeNumber = (parsed: Parsed, name: string): Result<number, string> => {
  const text = parsed.text(name).unwrapOr("");
  return /^\d+$/.test(text) ? Result.ok(Number(text)) : Result.err(`--${name} takes a whole number, not "${text}"`);
};

const usage = (reason: string): CommandOutput => ({ exitCode: DAILY_SUITE_EXIT_CODES.usage, stdout: "", stderr: `${reason}\n${DAILY_SUITE_USAGE}` });
const failed = (reason: string): CommandOutput => ({ exitCode: DAILY_SUITE_EXIT_CODES.failed, stdout: "", stderr: `daily-suite: ${reason}\n` });
const absolute = (parsed: Parsed, name: string): string => path.resolve(parsed.text(name).unwrapOr(""));

export class DailySuiteCommand implements Command {
  readonly #useCases: DailySuiteUseCases;
  readonly #surroundings: DailySuiteSurroundings;

  constructor(useCases: DailySuiteUseCases, surroundings: DailySuiteSurroundings) {
    this.#useCases = useCases;
    this.#surroundings = surroundings;
    Object.freeze(this);
  }

  async run(args: readonly string[]): Promise<CommandOutput> {
    const [subcommand, ...rest] = args;
    if (args.includes("--help") || args.includes("-h")) return { exitCode: 0, stdout: DAILY_SUITE_USAGE, stderr: "" };
    switch (subcommand) {
      case "begin":
        return this.#withSettings((settings) => this.#begin(rest, settings));
      case "advance":
        return this.#withSettings((settings) => this.#advance(rest, settings));
      case "finish":
        return this.#withSettings((settings) => this.#finish(rest, settings));
      case "ledger":
        return this.#ledger(rest);
      case "baseline":
        return this.#baseline(rest);
      case "rollup":
        return this.#rollup(rest);
      case "pr-triage":
        return this.#triage(rest);
      default:
        return usage(subcommand === undefined ? "a subcommand is required" : `"${subcommand}" is not a subcommand`);
    }
  }

  async #withSettings(run: (settings: Settings) => Promise<CommandOutput>): Promise<CommandOutput> {
    return parseSettings(this.#surroundings.environment).match({ ok: run, err: async (error) => usage(describeSettingsError(error)) });
  }

  async #begin(args: readonly string[], settings: Settings): Promise<CommandOutput> {
    const parsed = parse(args, { root: { type: "string" }, run: { type: "string" }, repo: { type: "string" }, candidate: { type: "string" }, "fetch-failed": { type: "boolean" } }, true).andThen((read) => required(read, ["root", "run", "repo"]));
    if (parsed.isErr()) return usage(parsed.error);
    const read = parsed.value;
    const candidate = read.text("candidate").filter((number) => number !== "");
    if (candidate.filter((number) => !/^\d+$/.test(number)).isSome()) return usage(`--candidate takes a pull request number, not "${candidate.unwrapOr("")}"`);
    const begun = await this.#useCases.begin.execute({
      root: absolute(read, "root"), run: absolute(read, "run"), repo: absolute(read, "repo"), suite: this.#surroundings.suite,
      tiers: read.positionals, candidate, fetched: !read.flag("fetch-failed"), settings,
    });
    return begun.match({
      ok: (run): CommandOutput => ({ exitCode: 0, stdout: "", stderr: `${run.commit.match({ some: (commit) => `commit under test: ${commit}`, nothing: () => "the fetch failed, so nothing is under test" })}; ${run.plannedSteps} step(s) planned\n` }),
      err: (error) => (error.kind === "tiers-invalid" ? usage(describeDailyRunError(error)) : failed(describeDailyRunError(error))),
    });
  }

  async #advance(args: readonly string[], settings: Settings): Promise<CommandOutput> {
    const parsed = parse(args, { root: { type: "string" }, run: { type: "string" }, finished: { type: "string" }, exit: { type: "string" }, seconds: { type: "string" } }, false).andThen((read) => required(read, ["root", "run"]));
    if (parsed.isErr()) return usage(parsed.error);
    const read = parsed.value;
    const finished = read.text("finished").isNothing()
      ? Result.ok<Maybe<{ readonly id: number; readonly exit: number; readonly seconds: number }>, string>(Maybe.nothing())
      : Result.struct({ id: wholeNumber(read, "finished"), exit: wholeNumber(read, "exit"), seconds: wholeNumber(read, "seconds") }).map((end) => Maybe.some(end));
    if (finished.isErr()) return usage(finished.error);
    const next = await this.#useCases.advance.execute({ root: absolute(read, "root"), run: absolute(read, "run"), finished: finished.value, settings });
    return next.match({ ok: (instruction): CommandOutput => ({ exitCode: 0, stdout: instruction, stderr: "" }), err: (error) => failed(describeDailyRunError(error)) });
  }

  async #finish(args: readonly string[], settings: Settings): Promise<CommandOutput> {
    const parsed = parse(args, { root: { type: "string" }, run: { type: "string" } }, false).andThen((read) => required(read, ["root", "run"]));
    if (parsed.isErr()) return usage(parsed.error);
    const finished = await this.#useCases.finish.execute({ root: absolute(parsed.value, "root"), run: absolute(parsed.value, "run"), settings });
    return finished.match({
      ok: (run): CommandOutput => ({ exitCode: run.red ? DAILY_SUITE_EXIT_CODES.red : DAILY_SUITE_EXIT_CODES.done, stdout: run.summary, stderr: run.afterwards.map((problem) => `daily-suite: ${problem}\n`).join("") }),
      err: (error) => failed(describeDailyRunError(error)),
    });
  }

  async #ledger(args: readonly string[]): Promise<CommandOutput> {
    const parsed = parse(args, { repo: { type: "string" }, ref: { type: "string" }, history: { type: "string" }, out: { type: "string" }, "growth-limit": { type: "string" } }, false).andThen((read) => required(read, ["repo", "ref", "history", "out"]));
    if (parsed.isErr()) return usage(parsed.error);
    const read = parsed.value;
    const limit = read.text("growth-limit").unwrapOr("2");
    if (!/^\d+(\.\d+)?$/.test(limit)) return usage(`--growth-limit takes a percentage, not "${limit}"`);
    const measured = await this.#useCases.ledger.execute({ repo: absolute(read, "repo"), ref: read.text("ref").unwrapOr(""), history: absolute(read, "history"), out: absolute(read, "out"), growthLimitPercent: Number(limit) });
    return measured.match({
      ok: (entry): CommandOutput => ({
        exitCode: overLimit(entry) ? DAILY_SUITE_EXIT_CODES.red : DAILY_SUITE_EXIT_CODES.done,
        stdout: ledgerLine(entry),
        stderr: overLimit(entry) ? `SKILL.md grew by ${growthPercent(entry).toFixed(2)}%, which is over the limit of ${entry.growthLimitPercent}%\n` : "",
      }),
      err: (error) => failed(describeToolError(error)),
    });
  }

  async #baseline(args: readonly string[]): Promise<CommandOutput> {
    const parsed = parse(args, { root: { type: "string" }, run: { type: "string", multiple: true }, out: { type: "string" } }, false).andThen((read) => required(read, ["root", "run", "out"]));
    if (parsed.isErr()) return usage(parsed.error);
    const read = parsed.value;
    const out = absolute(read, "out");
    const captured = await this.#useCases.baseline.execute({ root: absolute(read, "root"), runs: read.texts("run").map((run) => path.resolve(run)), out });
    return captured.match({
      ok: (baseline): CommandOutput => ({ exitCode: 0, stdout: `baseline for ${baseline.commit.unwrapOr("an unknown commit").slice(0, 9)} written to ${out}\n`, stderr: "" }),
      err: (error) => failed(describeToolError(error)),
    });
  }

  async #rollup(args: readonly string[]): Promise<CommandOutput> {
    const parsed = parse(args, { root: { type: "string" } }, false).andThen((read) => required(read, ["root"]));
    if (parsed.isErr()) return usage(parsed.error);
    const rolledUp = await this.#useCases.rollup.execute({ root: absolute(parsed.value, "root") });
    return rolledUp.match({
      ok: (written): CommandOutput => ({ exitCode: 0, stdout: `${written.weeks.length} week(s) rolled up in ${written.folder}${Maybe.fromNullable(written.weeks.at(-1)).match({ some: (week) => `; the newest is ${week}`, nothing: () => "" })}\n`, stderr: "" }),
      err: (error) => failed(describeDailyRunError(error)),
    });
  }

  async #triage(args: readonly string[]): Promise<CommandOutput> {
    const parsed = parse(args, { input: { type: "string" }, save: { type: "string" }, regions: { type: "string" }, out: { type: "string" }, json: { type: "string" } }, false);
    if (parsed.isErr()) return usage(parsed.error);
    const read = parsed.value;
    const { suite } = this.#surroundings;
    const file = (name: string): Maybe<string> => read.text(name).map((given) => path.resolve(given));
    const triaged = await this.#useCases.triage.execute({
      repo: suite, input: file("input"), save: file("save"), regions: file("regions").unwrapOr(path.join(suite, REGIONS_FILE)),
      scenarios: path.join(suite, SCENARIOS_FOLDER), markdownOut: file("out"), jsonOut: file("json"),
    });
    return triaged.match({
      ok: (done): CommandOutput => ({ exitCode: 0, stdout: read.text("out").isSome() ? "" : `${done.markdown}\n`, stderr: "" }),
      err: (error) => failed(describeToolError(error)),
    });
  }
}
