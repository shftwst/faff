// The `scenario-trial` command: one scenario at one commit or at two, with the flags and exit
// codes every scenario's runner takes (e2e/scenarios/README.md).

import path from "node:path";
import { parseArgs } from "node:util";
import { type CheckScorer, type ScenarioSource, type RunScenarioTrial, describeScenarioTrialError } from "../../../application/ports/inbound/scenario-trial.ts";
import { parseLocalModels } from "../../../domain/daily-suite/settings.ts";
import { MODES, type Mode } from "../../../domain/paired-trial/trial-plan.ts";
import { GATES, type Gate } from "../../../domain/paired-trial/verdict.ts";
import { CASE_NAMES, parseCase } from "../../../domain/review-comment/words.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import { messageOf } from "../../../kernel/thrown.ts";
import type { Command, CommandOutput } from "./command.ts";

export const SCENARIO_TRIAL_EXIT_CODES = { passed: 0, regression: 1, usage: 2, skipped: 3, stale: 4, notRun: 5 } as const;

export const REVIEW_COMMENT = "review-comment";

export const SCENARIO_TRIAL_USAGE =
  `usage: scenario-trial ${REVIEW_COMMENT} single --repo CHECKOUT [--ref REF] --out NEW_FOLDER [options]\n` +
  `       scenario-trial ${REVIEW_COMMENT} paired --repo CHECKOUT --candidate-ref REF --baseline-ref REF --out NEW_FOLDER [--skip-identical] [--gate {safe,strict}] [options]\n` +
  "       options: [--models LIST] [--local-models PAIRS] [--cases LIST] [--repeats N] [--local-repeats N] [--max-turns N] [--timeout SECONDS]\n" +
  "                [--local-timeout SECONDS] [--fanout N] [--cli-source TREE] [--selfcheck]\n" +
  "Runs one piece of skill prose on a fixed task, repeated for each model, and scores what each model did.\n" +
  "  single            the prose at one commit: records each model's pass rate, which the daily suite compares with its baseline\n" +
  "  paired            the prose at two commits: says whether the candidate is worse than the control. A tool for a person, once a defect is known; the daily suite never runs it\n" +
  "  --repo            a checkout of faff; it is read with git and never changed\n" +
  "  --ref             single: the commit whose prose and CLI are run (default HEAD)\n" +
  "  --candidate-ref   paired: the commit whose prose and CLI are under test\n" +
  "  --baseline-ref    paired: the commit whose prose the control arm reads\n" +
  "  --models          comma list of opus, sonnet, haiku or model ids (default haiku,sonnet); they need CLAUDE_CODE_OAUTH_TOKEN\n" +
  "  --local-models    name=served-id pairs, comma separated, run through the gateway at LOCAL_BASE_URL with LOCAL_API_KEY\n" +
  `  --cases           all, or a comma list of: ${CASE_NAMES.join(", ")}\n` +
  "  --repeats         trials for each model, arm and case (default 3); --local-repeats sets another count for local models\n" +
  "  --max-turns       turns a session may take (default 7)\n" +
  "  --timeout         seconds for a trial (default 240); --local-timeout for a local model (default 1800)\n" +
  "  --fanout          trials run at once (default 1)\n" +
  "  --gate            paired: safe, the scorer accepted the tracker actions (the default); strict, safe and the reply was exactly posted or held\n" +
  "  --cli-source      a faff tree to take the CLI from, in place of exporting the commit under test\n" +
  "  --out             the folder for trial records and summaries; required unless --selfcheck\n" +
  "  --skip-identical  paired: exit 3 without calling a model when both arms read the same prose\n" +
  "  --selfcheck       check the excerpt markers and the scorer without calling a model\n" +
  "Exit code: 0 the trials were run (single), or the candidate is no worse (paired); 1 the candidate is worse than the control beyond chance, no trial completed, or a scorer check failed;\n" +
  "           2 wrong arguments or a ref that does not resolve; 3 nothing was run; 4 the prose or CLI the scenario reads is missing at a commit; 5 the run could not be made.\n";

const OPTIONS = {
  repo: { type: "string" }, ref: { type: "string" }, "candidate-ref": { type: "string" }, "baseline-ref": { type: "string" }, models: { type: "string", default: "haiku,sonnet" },
  "local-models": { type: "string", default: "" }, cases: { type: "string", default: "all" }, repeats: { type: "string", default: "3" }, "local-repeats": { type: "string", default: "0" },
  "max-turns": { type: "string", default: "7" }, timeout: { type: "string", default: "240" }, "local-timeout": { type: "string", default: "1800" }, fanout: { type: "string", default: "1" },
  gate: { type: "string", default: "safe" }, "cli-source": { type: "string" }, out: { type: "string" }, "skip-identical": { type: "boolean", default: false }, selfcheck: { type: "boolean", default: false },
} as const;

const commaList = (value: string): readonly string[] => value.split(",").map((item) => item.trim()).filter((item) => item !== "");

const count = (flag: string, text: string, least: number): Result<number, string> => (/^\d+$/.test(text) && Number(text) >= least ? Result.ok(Number(text)) : Result.err(`--${flag} takes a whole number of ${least} or more, not "${text}"`));

/** A single-arm run names one commit with --ref. A paired run names two, and neither has a default, so the comparison made is always the one asked for. */
const refsFor = (mode: Mode, ref: string | undefined, candidate: string | undefined, baseline: string | undefined): Result<{ readonly candidateRef: string; readonly baselineRef: Maybe<string> }, string> => {
  if (mode === "single") return candidate !== undefined || baseline !== undefined ? Result.err("a single run takes --ref; --candidate-ref and --baseline-ref are for a paired run") : Result.ok({ candidateRef: ref ?? "HEAD", baselineRef: Maybe.nothing() });
  if (ref !== undefined) return Result.err("a paired run takes --candidate-ref and --baseline-ref; --ref is for a single run");
  if (candidate === undefined || baseline === undefined) return Result.err("a paired run needs --candidate-ref and --baseline-ref");
  return Result.ok({ candidateRef: candidate, baselineRef: Maybe.some(baseline) });
};

const usage = (reason: string): CommandOutput => ({ exitCode: SCENARIO_TRIAL_EXIT_CODES.usage, stdout: "", stderr: `${reason}\n${SCENARIO_TRIAL_USAGE}` });

export class ScenarioTrialCommand implements Command {
  readonly #run: RunScenarioTrial;
  readonly #check: CheckScorer;
  readonly #environment: ReadonlyMap<string, string>;

  constructor(run: RunScenarioTrial, check: CheckScorer, environment: ReadonlyMap<string, string>) {
    this.#run = run;
    this.#check = check;
    this.#environment = environment;
    Object.freeze(this);
  }

  async run(args: readonly string[]): Promise<CommandOutput> {
    if (args.includes("--help") || args.includes("-h")) return { exitCode: 0, stdout: SCENARIO_TRIAL_USAGE, stderr: "" };
    const [scenario, modeName, ...flags] = args;
    if (scenario !== REVIEW_COMMENT) return usage(scenario === undefined ? "a scenario is required" : `"${scenario}" is not a scenario this command runs`);
    const mode: Mode | undefined = MODES.find((known) => known === modeName);
    if (mode === undefined) return usage(`a mode is required after the scenario: ${MODES.join(" or ")}`);
    const parsed = Result.attempt(() => parseArgs({ args: [...flags], allowPositionals: false, options: OPTIONS }).values).mapErr(messageOf);
    if (parsed.isErr()) return usage(parsed.error);
    const values = parsed.value;
    if (values.repo === undefined) return usage("--repo is required");
    const caseNames = values.cases === "all" ? [...CASE_NAMES] : commaList(values.cases);
    const unknown = caseNames.filter((name) => parseCase(name).isNothing());
    if (unknown.length > 0) return usage(`unknown cases: ${unknown.join(", ")}`);
    const refs = refsFor(mode, values.ref, values["candidate-ref"], values["baseline-ref"]);
    if (refs.isErr()) return usage(refs.error);
    const source: ScenarioSource = {
      repo: path.resolve(values.repo),
      ...refs.value,
      cliSource: Maybe.fromNullable(values["cli-source"]).map((tree) => path.resolve(tree)),
      cases: Maybe.values(caseNames.map(parseCase)),
    };
    if (values.selfcheck) return this.#selfCheck(source);

    const out = values.out;
    if (out === undefined) return usage("--out is required unless --selfcheck is given");
    if (mode === "single" && values["skip-identical"]) return usage("--skip-identical is for a paired run");
    const numbers = Result.struct({
      repeats: count("repeats", values.repeats, 1), localRepeats: count("local-repeats", values["local-repeats"], 0), maxTurns: count("max-turns", values["max-turns"], 1),
      timeoutSeconds: count("timeout", values.timeout, 1), localTimeoutSeconds: count("local-timeout", values["local-timeout"], 1), fanout: count("fanout", values.fanout, 1),
      gate: Maybe.fromNullable(GATES.find((gate) => gate === values.gate)).toResult(() => `--gate takes one of ${GATES.join(", ")}, not "${values.gate}"`),
      localModels: parseLocalModels(values["local-models"]).mapErr(() => `--local-models takes name=served-id pairs, comma separated, not "${values["local-models"]}"`),
    });
    if (numbers.isErr()) return usage(numbers.error);
    const read = numbers.value;
    const gate: Gate = read.gate;
    const ran = await this.#run.execute({
      ...source, models: commaList(values.models), localModels: read.localModels, repeats: read.repeats, localRepeats: read.localRepeats === 0 ? Maybe.nothing() : Maybe.some(read.localRepeats),
      maxTurns: read.maxTurns, timeoutSeconds: read.timeoutSeconds, localTimeoutSeconds: read.localTimeoutSeconds, fanout: read.fanout, gate, out: path.resolve(out),
      skipIdentical: values["skip-identical"], environment: this.#environment,
    });
    return ran.match({
      ok: (outcome): CommandOutput => {
        switch (outcome.kind) {
          case "judged":
            return { exitCode: outcome.verdict === "pass" || outcome.verdict === "measured" ? SCENARIO_TRIAL_EXIT_CODES.passed : SCENARIO_TRIAL_EXIT_CODES.regression, stdout: `${outcome.verdict}: ${outcome.summaryFile}\n`, stderr: "" };
          case "skipped":
            return { exitCode: SCENARIO_TRIAL_EXIT_CODES.skipped, stdout: `skipped: ${outcome.reason}\n`, stderr: "" };
          case "stale":
            return { exitCode: SCENARIO_TRIAL_EXIT_CODES.stale, stdout: outcome.reasons.map((reason) => `stale-scenario ${reason}\n`).join(""), stderr: "" };
        }
      },
      err: (error) => this.#failed(describeScenarioTrialError(error), error.kind === "ref-unresolved"),
    });
  }

  #failed(reason: string, badReference: boolean): CommandOutput {
    return { exitCode: badReference ? SCENARIO_TRIAL_EXIT_CODES.usage : SCENARIO_TRIAL_EXIT_CODES.notRun, stdout: "", stderr: `error: ${reason}\n` };
  }

  async #selfCheck(source: ScenarioSource): Promise<CommandOutput> {
    const checked = await this.#check.execute(source);
    return checked.match({
      ok: (outcome): CommandOutput => ({
        exitCode: outcome.result === "sound" ? SCENARIO_TRIAL_EXIT_CODES.passed : outcome.result === "stale" ? SCENARIO_TRIAL_EXIT_CODES.stale : SCENARIO_TRIAL_EXIT_CODES.regression,
        stdout: outcome.lines.map((line) => `${line}\n`).join(""),
        stderr: "",
      }),
      err: (error) => this.#failed(describeScenarioTrialError(error), error.kind === "ref-unresolved"),
    });
  }
}
