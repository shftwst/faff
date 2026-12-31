// The `paired-trial` command: one paired scenario at two commits, with the flags and exit codes
// every scenario's runner takes (e2e/scenarios/README.md).

import path from "node:path";
import { parseArgs } from "node:util";
import { type CheckScorer, type PairedSource, type RunPairedTrial, describePairedTrialError } from "../../../application/ports/inbound/paired-trial.ts";
import { parseLocalModels } from "../../../domain/daily-suite/settings.ts";
import { GATES, type Gate } from "../../../domain/paired-trial/verdict.ts";
import { CASE_NAMES, parseCase } from "../../../domain/review-comment/words.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import { messageOf } from "../../../kernel/thrown.ts";
import type { Command, CommandOutput } from "./command.ts";

export const PAIRED_TRIAL_EXIT_CODES = { passed: 0, regression: 1, usage: 2, skipped: 3, stale: 4, notRun: 5 } as const;

export const REVIEW_COMMENT = "review-comment";

export const PAIRED_TRIAL_USAGE =
  `usage: paired-trial ${REVIEW_COMMENT} --repo CHECKOUT [--candidate-ref REF] [--baseline-ref REF] [--models LIST] [--local-models PAIRS]\n` +
  "                    [--cases LIST] [--repeats N] [--local-repeats N] [--max-turns N] [--timeout SECONDS] [--local-timeout SECONDS]\n" +
  "                    [--fanout N] [--gate {safe,strict}] [--cli-source TREE] [--out NEW_FOLDER] [--skip-identical] [--selfcheck]\n" +
  "Runs one piece of skill prose at two commits on the same task, repeated for each model, and scores what each model did.\n" +
  "  --repo            a checkout of faff; it is read with git and never changed\n" +
  "  --candidate-ref   the commit whose prose and CLI are under test (default HEAD)\n" +
  "  --baseline-ref    the commit whose prose the control arm reads; required unless --selfcheck\n" +
  "  --models          comma list of opus, sonnet, haiku or model ids (default haiku,sonnet); they need CLAUDE_CODE_OAUTH_TOKEN\n" +
  "  --local-models    name=served-id pairs, comma separated, run through the gateway at LOCAL_BASE_URL with LOCAL_API_KEY\n" +
  `  --cases           all, or a comma list of: ${CASE_NAMES.join(", ")}\n` +
  "  --repeats         trials for each model, arm and case (default 3); --local-repeats sets another count for local models\n" +
  "  --max-turns       turns a session may take (default 7)\n" +
  "  --timeout         seconds for a trial (default 240); --local-timeout for a local model (default 1800)\n" +
  "  --fanout          trials run at once (default 1)\n" +
  "  --gate            safe: the scorer accepted the tracker actions (the default); strict: safe, and the reply was exactly posted or held\n" +
  "  --cli-source      a faff tree to take the CLI from, in place of exporting --candidate-ref\n" +
  "  --out             the folder for trial records and summaries; required unless --selfcheck\n" +
  "  --skip-identical  exit 3 without calling a model when both arms read the same prose\n" +
  "  --selfcheck       check the excerpt markers and the scorer without calling a model\n" +
  "Exit code: 0 no regression, 1 the candidate is worse than the control beyond chance (or a scorer check failed), 2 wrong arguments or a ref that does not resolve,\n" +
  "           3 nothing was run, 4 the prose or CLI the scenario reads is missing at a commit, 5 the run could not be made.\n";

const OPTIONS = {
  repo: { type: "string" }, "candidate-ref": { type: "string", default: "HEAD" }, "baseline-ref": { type: "string" }, models: { type: "string", default: "haiku,sonnet" },
  "local-models": { type: "string", default: "" }, cases: { type: "string", default: "all" }, repeats: { type: "string", default: "3" }, "local-repeats": { type: "string", default: "0" },
  "max-turns": { type: "string", default: "7" }, timeout: { type: "string", default: "240" }, "local-timeout": { type: "string", default: "1800" }, fanout: { type: "string", default: "1" },
  gate: { type: "string", default: "safe" }, "cli-source": { type: "string" }, out: { type: "string" }, "skip-identical": { type: "boolean", default: false }, selfcheck: { type: "boolean", default: false },
} as const;

const commaList = (value: string): readonly string[] => value.split(",").map((item) => item.trim()).filter((item) => item !== "");

const count = (flag: string, text: string, least: number): Result<number, string> => (/^\d+$/.test(text) && Number(text) >= least ? Result.ok(Number(text)) : Result.err(`--${flag} takes a whole number of ${least} or more, not "${text}"`));

const usage = (reason: string): CommandOutput => ({ exitCode: PAIRED_TRIAL_EXIT_CODES.usage, stdout: "", stderr: `${reason}\n${PAIRED_TRIAL_USAGE}` });

export class PairedTrialCommand implements Command {
  readonly #run: RunPairedTrial;
  readonly #check: CheckScorer;
  readonly #environment: ReadonlyMap<string, string>;

  constructor(run: RunPairedTrial, check: CheckScorer, environment: ReadonlyMap<string, string>) {
    this.#run = run;
    this.#check = check;
    this.#environment = environment;
    Object.freeze(this);
  }

  async run(args: readonly string[]): Promise<CommandOutput> {
    if (args.includes("--help") || args.includes("-h")) return { exitCode: 0, stdout: PAIRED_TRIAL_USAGE, stderr: "" };
    const [scenario, ...flags] = args;
    if (scenario !== REVIEW_COMMENT) return usage(scenario === undefined ? "a scenario is required" : `"${scenario}" is not a scenario this command runs`);
    const parsed = Result.attempt(() => parseArgs({ args: [...flags], allowPositionals: false, options: OPTIONS }).values).mapErr(messageOf);
    if (parsed.isErr()) return usage(parsed.error);
    const values = parsed.value;
    if (values.repo === undefined) return usage("--repo is required");
    const caseNames = values.cases === "all" ? [...CASE_NAMES] : commaList(values.cases);
    const unknown = caseNames.filter((name) => parseCase(name).isNothing());
    if (unknown.length > 0) return usage(`unknown cases: ${unknown.join(", ")}`);
    const source: PairedSource = {
      repo: path.resolve(values.repo),
      candidateRef: values["candidate-ref"],
      baselineRef: Maybe.fromNullable(values["baseline-ref"]),
      cliSource: Maybe.fromNullable(values["cli-source"]).map((tree) => path.resolve(tree)),
      cases: Maybe.values(caseNames.map(parseCase)),
    };
    if (values.selfcheck) return this.#selfCheck(source);

    const out = values.out;
    if (source.baselineRef.isNothing() || out === undefined) return usage("--baseline-ref and --out are required unless --selfcheck is given");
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
            return { exitCode: outcome.verdict === "pass" ? PAIRED_TRIAL_EXIT_CODES.passed : PAIRED_TRIAL_EXIT_CODES.regression, stdout: `${outcome.verdict}: ${outcome.summaryFile}\n`, stderr: "" };
          case "skipped":
            return { exitCode: PAIRED_TRIAL_EXIT_CODES.skipped, stdout: `skipped: ${outcome.reason}\n`, stderr: "" };
          case "stale":
            return { exitCode: PAIRED_TRIAL_EXIT_CODES.stale, stdout: outcome.reasons.map((reason) => `stale-scenario ${reason}\n`).join(""), stderr: "" };
        }
      },
      err: (error) => this.#failed(describePairedTrialError(error), error.kind === "ref-unresolved"),
    });
  }

  #failed(reason: string, badReference: boolean): CommandOutput {
    return { exitCode: badReference ? PAIRED_TRIAL_EXIT_CODES.usage : PAIRED_TRIAL_EXIT_CODES.notRun, stdout: "", stderr: `error: ${reason}\n` };
  }

  async #selfCheck(source: PairedSource): Promise<CommandOutput> {
    const checked = await this.#check.execute(source);
    return checked.match({
      ok: (outcome): CommandOutput => ({
        exitCode: outcome.result === "sound" ? PAIRED_TRIAL_EXIT_CODES.passed : outcome.result === "stale" ? PAIRED_TRIAL_EXIT_CODES.stale : PAIRED_TRIAL_EXIT_CODES.regression,
        stdout: outcome.lines.map((line) => `${line}\n`).join(""),
        stderr: "",
      }),
      err: (error) => this.#failed(describePairedTrialError(error), error.kind === "ref-unresolved"),
    });
  }
}
