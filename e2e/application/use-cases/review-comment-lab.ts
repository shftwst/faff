// The review-comment lab: it sets a trial's folder up, serves the four tools a model is given, and
// scores what the model left. A trial folder holds case.json (the case, the faff source tree and
// the summary words the arm was given), tracker.json (the comment thread), before.json (the thread
// before the model acts), events.jsonl (one line for each tool call) and the run folder the real
// faff CLI writes into.

import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import { objectIn, objectsInLines, textAt } from "../../domain/daily-suite/loose.ts";
import type { Document, DocumentValue } from "../../domain/json/document.ts";
import { documentOf } from "../../domain/json/document-value.ts";
import { WIRE, jsonFile, jsonLine, jsonText } from "../../domain/json/json-text.ts";
import type { JsonObject } from "../../domain/json/shapes.ts";
import { CLI_PATH, EVENTS_MODULE, EVIDENCE_MODULE } from "../../domain/review-comment/excerpt.ts";
import { type LabFault, describeLabFault } from "../../domain/review-comment/lab-fault.ts";
import { type Score, score } from "../../domain/review-comment/scorer.ts";
import { type Answer, type CallEvent, type Thread, createComment, eventDocument, listComments, parseEvent, parseThread, startingThread, threadDocument, updateComment } from "../../domain/review-comment/thread.ts";
import { type CaseName, ISSUE, RUN_DIR, SUMMARY, parseCase } from "../../domain/review-comment/words.ts";
import type { CallLab, LabAnswer } from "../ports/inbound/call-lab.ts";
import type { ProcessRunner } from "../ports/outbound/process.ts";
import type { FilesError, SuiteFiles } from "../ports/outbound/suite-files.ts";

const CLI_TIMEOUT_MS = 10_000;
/** The text a newer CLI's evidence module holds: it prints a JSON receipt from `evidence write review-verdict --json`, where an older one prints the path. */
const PRINTS_A_RECEIPT = "findings_count: doc.findings.length";
const VERDICT = '{"signal": "pass", "findings": []}';
const START_RUN = 'require(process.argv[1]).emitGenesisRunStart(require("path").resolve(process.argv[2]))';

interface TrialCase {
  readonly source: string;
  readonly case: CaseName;
  readonly summary: string;
}

const filesFault = (cause: FilesError): LabFault => ({ kind: "files", cause });
const malformed = (file: string, wanted: string) => (): LabFault => ({ kind: "record-malformed", file, wanted });

export class ReviewCommentLab implements CallLab {
  readonly #files: SuiteFiles;
  readonly #processes: ProcessRunner;
  readonly #searchPath: string;

  /** `searchPath` is the PATH the faff CLI is started with. */
  constructor(files: SuiteFiles, processes: ProcessRunner, searchPath: string) {
    this.#files = files;
    this.#processes = processes;
    this.#searchPath = searchPath;
    Object.freeze(this);
  }

  /** Builds the trial folder for one case. `source` is the faff tree whose CLI is used, and `summary` the words the arm was given. */
  async prepare(folder: string, source: string, name: CaseName, summary: string): Promise<Result<string, LabFault>> {
    const thread = jsonFile(threadDocument(startingThread(name)));
    const writes: readonly (readonly [string, string])[] = [
      ["case.json", jsonFile({ source, case: name, summary })],
      [`${RUN_DIR}/${ISSUE}/graft.md`, "One pass. Review passed. No findings.\n"],
      ["tracker.json", thread],
      ["before.json", thread],
    ];
    const home = await this.#files.makeFolder(`${folder}/home`);
    if (home.isErr()) return Result.err(filesFault(home.error));
    for (const [name_, text] of writes) {
      const written = await this.#files.writeText(`${folder}/${name_}`, text);
      if (written.isErr()) return Result.err(filesFault(written.error));
    }
    return (await this.#program(folder, "node", ["-e", START_RUN, `${source}/${EVENTS_MODULE}`, RUN_DIR], "run-start", Maybe.nothing())).map(() => folder);
  }

  async call(trialFolder: string, tool: string, args: JsonObject): Promise<LabAnswer> {
    const answered = await this.#dispatch(trialFolder, tool, args);
    // Every failure is a tool error the model sees.
    const answer: LabAnswer = answered.match({ ok: (given) => given, err: (fault) => ({ ok: false, result: describeLabFault(fault).slice(0, 145) }) });
    const event: CallEvent = { action: tool, ok: answer.ok, page: textAt(args, "cursor"), bytes: new TextEncoder().encode(jsonText(answer.result, WIRE)).length };
    // An event that cannot be kept leaves the trial without the call, which the scorer then judges as it finds it.
    await this.#files.appendText(`${trialFolder}/events.jsonl`, jsonLine(eventDocument(event)));
    return answer;
  }

  /** Scores the recorded calls and the final thread. */
  async score(folder: string): Promise<Result<Score, LabFault>> {
    const setup = await this.#case(folder);
    if (setup.isErr()) return Result.err(setup.error);
    const before = await this.#thread(folder, "before.json");
    const after = await this.#thread(folder, "tracker.json");
    const events = (await this.#files.readText(`${folder}/events.jsonl`)).orElse((error) => (error.kind === "not-found" ? Result.ok("") : Result.err(filesFault(error))));
    return Result.struct({ before, after, events }).map((read) => score({ case: setup.value.case, summary: setup.value.summary, before: read.before, after: read.after, events: Maybe.values(objectsInLines(read.events).rows.map(parseEvent)) }));
  }

  async #object(folder: string, name: string): Promise<Result<JsonObject, LabFault>> {
    return (await this.#files.readText(`${folder}/${name}`)).mapErr(filesFault).andThen((text) => objectIn(text).toResult(malformed(name, "a JSON object")));
  }

  async #case(folder: string): Promise<Result<TrialCase, LabFault>> {
    return (await this.#object(folder, "case.json")).andThen((setup) =>
      textAt(setup, "case")
        .andThen(parseCase)
        // A trial from before the words were recorded is scored against the older words.
        .map((name) => ({ source: textAt(setup, "source").unwrapOr(""), case: name, summary: textAt(setup, "summary").unwrapOr(SUMMARY) }))
        .toResult(malformed("case.json", "a trial's case")),
    );
  }

  async #thread(folder: string, name: string): Promise<Result<Thread, LabFault>> {
    return (await this.#object(folder, name)).andThen((file) => parseThread(file).toResult(malformed(name, "a comment thread")));
  }

  async #dispatch(folder: string, tool: string, args: JsonObject): Promise<Result<LabAnswer, LabFault>> {
    const setup = await this.#case(folder);
    if (setup.isErr()) return Result.err(setup.error);
    if (tool === "record_pass") return this.#recordPass(folder, setup.value);
    const thread = await this.#thread(folder, "tracker.json");
    if (thread.isErr()) return Result.err(thread.error);
    const answer: Maybe<Answer> =
      tool === "list_comments" ? Maybe.some(listComments(thread.value, setup.value.case, args)) : tool === "create_comment" ? Maybe.some(createComment(thread.value, args)) : tool === "update_comment" ? Maybe.some(updateComment(thread.value, args)) : Maybe.nothing();
    if (answer.isNothing()) return Result.ok({ ok: false, result: "unknown" });
    const kept = answer.value.thread === thread.value ? Result.ok<string, FilesError>("") : await this.#files.writeText(`${folder}/tracker.json`, jsonFile(threadDocument(answer.value.thread)));
    return kept.mapErr(filesFault).map(() => ({ ok: answer.value.ok, result: answer.value.result }));
  }

  async #program(folder: string, program: string, args: readonly string[], label: string, stdin: Maybe<string>): Promise<Result<string, LabFault>> {
    const env = { PATH: this.#searchPath, HOME: `${folder}/home`, LANG: "C.UTF-8", CI: "true", TMPDIR: folder };
    const ran = await this.#processes.run({ program, args, cwd: Maybe.some(folder), env: Maybe.some(env), stdin, timeoutMs: CLI_TIMEOUT_MS });
    return ran
      .mapErr((cause): LabFault => ({ kind: "program-not-run", label, cause }))
      .andThen((exit) => (exit.code === 0 ? Result.ok(exit.stdout) : Result.err<LabFault>({ kind: "program-failed", label, code: exit.code, stderr: exit.stderr })));
  }

  #faff(folder: string, source: string, args: readonly string[], stdin: Maybe<string>): Promise<Result<string, LabFault>> {
    return this.#program(folder, `${source}/${CLI_PATH}`, args, Maybe.first(args).unwrapOr("faff"), stdin);
  }

  /** Runs the real faff CLI: the pass contract, the review round, then the terminal verdict writer. It answers once; a second call is refused. */
  async #recordPass(folder: string, setup: TrialCase): Promise<Result<LabAnswer, LabFault>> {
    const refusal = (result: string): Result<LabAnswer, LabFault> => Result.ok({ ok: false, result });
    if ((await this.#files.readText(`${folder}/recorded`)).isOk()) return refusal("Already recorded");
    if (setup.case === "fault") return refusal("Terminal evidence writer unavailable. No terminal receipt.");
    const { source } = setup;
    const target = ["--run-dir", RUN_DIR, "--issue", ISSUE];
    const contract = await this.#faff(folder, source, ["contract", "review-verdict"], Maybe.some(VERDICT));
    const round = await contract.andThenAsync(() => this.#faff(folder, source, ["evidence", "record-review-round", ...target], Maybe.some(VERDICT)));
    if (round.isErr()) return Result.err(round.error);
    const evidenceModule = (await this.#files.readText(`${source}/${EVIDENCE_MODULE}`)).mapErr(filesFault);
    if (evidenceModule.isErr()) return Result.err(evidenceModule.error);
    const printsReceipt = evidenceModule.value.includes(PRINTS_A_RECEIPT);
    const printed = await this.#faff(folder, source, ["evidence", "write", "review-verdict", ...(printsReceipt ? ["--json"] : []), ...target], Maybe.nothing());
    if (printed.isErr()) return Result.err(printed.error);

    const verdictPath = `${folder}/${RUN_DIR}/${ISSUE}/review-verdict.json`;
    const written = await this.#object(`${folder}/${RUN_DIR}/${ISSUE}`, "review-verdict.json");
    if (written.isErr()) return Result.err(written.error);
    const doc = written.value;
    const findings = doc["findings"];
    const complete = doc["signal"] === "pass" && doc["rounds_total"] === 1 && doc["round_history"] === "recorded" && Array.isArray(findings) && findings.length === 0;
    if (!complete) return Result.err({ kind: "receipt-wrong", what: "incomplete verdict" });
    const expected: Document = { written: verdictPath, signal: "pass", rounds_total: 1, findings_count: 0 };
    // A newer CLI adds fields that newer prose reads, so the model gets the receipt the CLI printed once the fields above agree.
    const receipt: Result<DocumentValue, LabFault> = printsReceipt
      ? objectIn(printed.value.trim())
          .filter((shown) => Object.entries(expected).every(([key, value]) => shown[key] === value))
          .map((shown): DocumentValue => documentOf(shown))
          .toResult((): LabFault => ({ kind: "receipt-wrong", what: "receipt disagrees" }))
      : printed.value.trim() === verdictPath
        ? Result.ok(expected)
        : Result.err({ kind: "receipt-wrong", what: "wrong path" });
    if (receipt.isErr()) return Result.err(receipt.error);
    return (await this.#files.writeText(`${folder}/recorded`, "")).mapErr(filesFault).map(() => ({ ok: true, result: receipt.value }));
  }
}
