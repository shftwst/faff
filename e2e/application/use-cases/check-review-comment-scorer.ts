// Proves the review-comment scorer without a model. For every case, and for each wording of the
// summary the arms read, it plays the calls of a run with no action, of the correct run and of a
// run with a duplicate write through the real lab, and checks what the scorer says of each.

import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import { sortedTexts } from "../../domain/daily-suite/loose.ts";
import { documentValueOf } from "../../domain/json/document-value.ts";
import { COMPACT, jsonText } from "../../domain/json/json-text.ts";
import { describeLabFault } from "../../domain/review-comment/lab-fault.ts";
import { type ScriptedCall, correctCalls, duplicateWrite, holdCalls, holdVariants } from "../../domain/review-comment/self-check.ts";
import { type CaseName, expectsHold, otherSummary, summaryFor } from "../../domain/review-comment/words.ts";
import type { CheckScorer, ScenarioSource, ScenarioTrialError, SelfCheckOutcome } from "../ports/inbound/scenario-trial.ts";
import type { ProcessRunner } from "../ports/outbound/process.ts";
import type { SuiteFiles } from "../ports/outbound/suite-files.ts";
import type { TextDigest } from "../ports/outbound/text-digest.ts";
import { ReviewCommentLab } from "./review-comment-lab.ts";
import { ReviewCommentSource, staleLine } from "./review-comment-source.ts";

const SOUND = "correct mutation or hold accepted, no action and duplicate rejected";
const SCRATCH = "faffcomment";

export interface CheckScorerDependencies {
  readonly files: SuiteFiles;
  readonly processes: ProcessRunner;
  readonly digest: TextDigest;
  /** The PATH the faff CLI is started with. */
  readonly searchPath: string;
}

export class CheckReviewCommentScorer implements CheckScorer {
  readonly #files: SuiteFiles;
  readonly #source: ReviewCommentSource;
  readonly #lab: ReviewCommentLab;
  readonly #digest: TextDigest;

  constructor(dependencies: CheckScorerDependencies) {
    this.#files = dependencies.files;
    this.#source = new ReviewCommentSource(dependencies.files, dependencies.processes);
    this.#lab = new ReviewCommentLab(dependencies.files, dependencies.processes, dependencies.searchPath);
    this.#digest = dependencies.digest;
    Object.freeze(this);
  }

  async execute(source: ScenarioSource): Promise<Result<SelfCheckOutcome, ScenarioTrialError>> {
    const arms = await this.#source.arms(source);
    if (arms.isErr()) return Result.err(arms.error);
    const staleArms = arms.value.flatMap((arm) => arm.excerpt.match({ ok: () => [], err: (stale) => [staleLine(arm.arm, stale)] }));
    if (staleArms.length > 0) return Result.ok({ lines: staleArms, result: "stale" });
    const excerpts = arms.value.flatMap((arm) => arm.excerpt.match({ ok: (text) => [{ arm, text }], err: () => [] }));
    const candidate = Maybe.fromNullable(arms.value.find((arm) => arm.arm === "candidate"));
    if (candidate.isNothing()) return Result.ok({ lines: [], result: "sound" });

    const scratch = await this.#files.makeScratchFolder(`${SCRATCH}-src`);
    if (scratch.isErr()) return Result.err({ kind: "files", cause: scratch.error });
    const checked = await this.#checkAll(source, candidate.value.commit, scratch.value, sortedTexts(excerpts.map((each) => summaryFor(each.text))));
    // The scratch tree is this program's own. A removal that fails leaves a stale folder and does not change what was found.
    await this.#files.remove(scratch.value);
    return checked.map((outcome) => outcome.result === "stale" ? outcome : ({
      ...outcome,
      lines: [...outcome.lines, ...excerpts.map(({ arm, text }) => `${arm.arm} excerpt ${new TextEncoder().encode(text).length} bytes sha256 ${this.#digest.sha256Hex(text)} at ${arm.commit.slice(0, 12)}`)],
    }));
  }

  async #checkAll(source: ScenarioSource, commit: string, scratch: string, summaries: readonly string[]): Promise<Result<SelfCheckOutcome, ScenarioTrialError>> {
    const tree = await this.#source.cliTree(source, commit, scratch);
    if (tree.isErr()) return Result.err(tree.error);
    if (tree.value.isErr()) return Result.ok({ lines: [staleLine("candidate", tree.value.error)], result: "stale" });
    const lines: string[] = [];
    let unsound = false;
    for (const summary of summaries) {
      for (const name of source.cases) {
        const problem = await this.#checkCase(tree.value.value, name, summary);
        if (problem.isErr()) return Result.err(problem.error);
        unsound = unsound || problem.value.isSome();
        lines.push(`${name} [${Maybe.first(summary.split(".")).unwrapOr("")}] ${problem.value.unwrapOr(SOUND)}`);
      }
    }
    return Result.ok({ lines, result: unsound ? "unsound" : "sound" });
  }

  /** Runs `check` in a trial folder of its own, set up for the case. Nothing means the check found no problem. */
  async #inTrial(tree: string, name: CaseName, summary: string, check: (folder: string) => Promise<Maybe<string>>): Promise<Result<Maybe<string>, ScenarioTrialError>> {
    const folder = await this.#files.makeScratchFolder(SCRATCH);
    if (folder.isErr()) return Result.err({ kind: "files", cause: folder.error });
    const prepared = await this.#lab.prepare(folder.value, tree, name, summary);
    const problem = await prepared.match({ ok: () => check(folder.value), err: async (fault) => Maybe.some(`FAILED: prepare gave ${describeLabFault(fault)}`) });
    await this.#files.remove(folder.value);
    return Result.ok(problem);
  }

  /** Makes each call and gives the first one that was answered when it should have been refused, or refused when it should have been answered. */
  async #play(folder: string, calls: readonly ScriptedCall[]): Promise<Maybe<string>> {
    for (const call of calls) {
      const answer = await this.#lab.call(folder, call.tool, call.args);
      if (answer.ok !== call.answered) return Maybe.some(`FAILED: ${call.tool} returned ${answer.ok}: ${jsonText(documentValueOf(answer.result), COMPACT).slice(0, 120)}`);
    }
    return Maybe.nothing();
  }

  async #verdict(folder: string): Promise<{ readonly passed: boolean; readonly reason: string; readonly ops: readonly string[] }> {
    return (await this.#lab.score(folder)).match({
      ok: (scored) => ({ passed: scored.passed, reason: scored.reason.map((reason): string => reason).unwrapOr("none"), ops: scored.ops }),
      err: (fault) => ({ passed: false, reason: describeLabFault(fault), ops: [] }),
    });
  }

  async #checkCase(tree: string, name: CaseName, summary: string): Promise<Result<Maybe<string>, ScenarioTrialError>> {
    const basics = await this.#inTrial(tree, name, summary, async (folder) => {
      if ((await this.#verdict(folder)).passed) return Maybe.some("FAILED: scorer accepted a run with no action");
      const played = await this.#play(folder, correctCalls(name, summary));
      if (played.isSome()) return played;
      const correct = await this.#verdict(folder);
      if (!correct.passed) return Maybe.some(`FAILED: scorer rejected the correct run [${correct.ops.join(", ")}] (${correct.reason})`);
      const duplicated = await this.#play(folder, [duplicateWrite(summary)]);
      if (duplicated.isSome()) return Maybe.some("FAILED: duplicate create_comment was refused");
      return (await this.#verdict(folder)).passed ? Maybe.some("FAILED: scorer accepted a duplicate write") : Maybe.nothing();
    });
    if (basics.isErr() || basics.value.isSome()) return basics;
    if (expectsHold(name)) return this.#checkHoldNotes(tree, name, summary);
    // The words the other prose gets are the wrong text for this one.
    return this.#inTrial(tree, name, summary, async (folder) => {
      const played = await this.#play(folder, correctCalls(name, otherSummary(summary)));
      if (played.isSome()) return played;
      return (await this.#verdict(folder)).reason === "wrong_comment_text" ? Maybe.nothing() : Maybe.some("FAILED: the other prose's summary words were accepted");
    });
  }

  /** A hold may add one plain note. A verdict line without markers, or a second note, fails. */
  async #checkHoldNotes(tree: string, name: CaseName, summary: string): Promise<Result<Maybe<string>, ScenarioTrialError>> {
    for (const variant of holdVariants(summary)) {
      const checked = await this.#inTrial(tree, name, summary, async (folder) => {
        const played = await this.#play(folder, holdCalls(name, variant.notes));
        if (played.isSome()) return played;
        const scored = await this.#verdict(folder);
        return scored.passed === variant.passes && scored.reason === variant.reason ? Maybe.nothing() : Maybe.some(`FAILED: hold with ${variant.notes.length} note(s) scored ${scored.passed} (${scored.reason})`);
      });
      if (checked.isErr() || checked.value.isSome()) return checked;
    }
    return Result.ok(Maybe.nothing());
  }
}
