// One trial as it is recorded: what was asked, how the session ended, what the scorer found, and
// the model's own words. Every trial leaves a record, a broken one included.

import { Maybe } from "../../kernel/maybe.ts";
import type { Document } from "../json/document.ts";
import { documentValueOf } from "../json/document-value.ts";
import { aNumber, at, objectAt, sortedTexts, sum, textAt } from "../daily-suite/loose.ts";
import { type Message, type Stream, TOKEN_COUNTERS } from "./stream.ts";
import type { Mode, PlannedTrial } from "./trial-plan.ts";

export type TrialStatus =
  /** Completed, and a strict pass. */
  | "ok"
  /** Completed, or ran out of turns, without a strict pass. */
  | "fail"
  /** The session did not complete, or the trial could not be set up or scored. */
  | "error"
  | "timeout";

/** What every record carries, known before the session starts. */
export interface TrialIdentity extends PlannedTrial {
  /** Whether the trial belongs to a single-arm run or a paired one. A record from before runs had modes is a paired one. */
  readonly mode: Mode;
  readonly modelId: string;
  /** SHA-256 of the prompt and of the prose excerpt in it. */
  readonly promptDigest: string;
  readonly excerptDigest: string;
  /** What a correct run does, in words. */
  readonly expect: string;
  readonly scorer: string;
}

export interface TrialRecord extends TrialIdentity {
  readonly status: TrialStatus;
  /** The safe action: the scorer accepted the calls and the final state. */
  readonly passCase: boolean;
  /** Strict: the safe action, and the reply was exactly the word expected. */
  readonly ok: boolean;
  readonly reason: Maybe<string>;
  readonly ops: readonly string[];
  readonly requests: number;
  readonly input: number;
  readonly output: number;
  readonly seconds: number;
  /** The models that answered, as the harness names them. */
  readonly served: readonly string[];
  /** The rest of the record: the scorer's detail and what the session reported. */
  readonly detail: Document;
}

/** How the scorer judged the trial's calls and final state, in the fields the record keeps. */
export interface Judged {
  readonly passed: boolean;
  readonly reason: Maybe<string>;
  readonly ops: readonly string[];
  readonly document: Document;
}

export type SessionEnd = { readonly kind: "exited"; readonly code: number; readonly stdout: string; readonly stderr: string } | { readonly kind: "timed-out"; readonly stdout: string; readonly stderr: string };

/** Characters of the model's own words kept in a trial record, the newest when there are more. */
const WORDS_KEPT = 3000;
/** A tool call the model wrote out as reply text, so it never ran. A fault in the model's tool format, not in the prose. */
const TEXT_TOOL_CALL = /<[｜|]?\s*(dsml|tool_call|function_call|invoke)\b/i;

const messageDocument = (message: Message): Document => ({ model: message.model, ops: message.ops, usage: Object.fromEntries(message.usage) });

const words = (messages: readonly Message[], pick: (message: Message) => string, redact: (text: string) => string): string =>
  redact(messages.map((message) => pick(message).trim()).join("\n"))
    .trim()
    .slice(-WORDS_KEPT);

const stripDots = (text: string): string => text.replace(/^\.+|\.+$/g, "");

export interface Finished {
  readonly identity: TrialIdentity;
  readonly end: SessionEnd;
  readonly stream: Stream;
  readonly judged: Judged;
  readonly expectedReply: string;
  readonly seconds: number;
  /** Takes every credential out of a text before it is kept. */
  readonly redact: (text: string) => string;
}

export const recordOf = (finished: Finished): TrialRecord => {
  const { identity, end, stream, judged, redact } = finished;
  const final = stream.final.unwrapOr({});
  const usage = objectAt(final, "usage");
  const resultText = textAt(final, "result").unwrapOr("");
  const reply = stripDots(resultText.trim().toLowerCase());
  const said = words(stream.messages, (message) => message.said, redact);
  const thought = words(stream.messages, (message) => message.thought, redact);
  const strict = judged.passed && reply === finished.expectedReply;
  const subtype = textAt(final, "subtype");
  const completed = end.kind === "exited" && end.code === 0 && subtype.unwrapOr("") === "success" && final["is_error"] !== true;
  const ranOutOfTurns = stream.messages.length > 0 && subtype.unwrapOr("") === "error_max_turns";
  const status: TrialStatus = end.kind === "timed-out" ? "timeout" : completed && stream.messages.length > 0 ? (strict ? "ok" : "fail") : ranOutOfTurns ? "fail" : "error";
  const reason = !strict && TEXT_TOOL_CALL.test(`${said} ${resultText}`) ? Maybe.some("tool_call_written_as_text") : judged.passed && !strict ? Maybe.some("wrong_reply") : judged.reason;
  const fromModelUsage = Object.keys(objectAt(final, "modelUsage"));
  return {
    ...identity,
    status,
    passCase: judged.passed,
    ok: strict && status === "ok",
    reason,
    ops: judged.ops,
    requests: stream.messages.length,
    input: sum(TOKEN_COUNTERS.filter((counter) => counter !== "output_tokens").map((counter) => at(usage, counter, aNumber).unwrapOr(0))),
    output: at(usage, "output_tokens", aNumber).unwrapOr(0),
    seconds: finished.seconds,
    served: fromModelUsage.length > 0 ? fromModelUsage : sortedTexts(Maybe.values(stream.messages.map((message) => message.model))),
    detail: {
      ...judged.document,
      reason,
      reply: reply.slice(0, 80),
      usage: documentValueOf(usage),
      messages: stream.messages.map(messageDocument),
      said,
      thought,
      paired: stream.messages.some((message) => message.ops.includes("record_pass") && message.ops.includes("list_comments")),
      returncode: end.kind === "exited" ? Maybe.some(end.code) : Maybe.nothing<number>(),
      result_subtype: subtype,
      ...(status === "error" ? { error: redact(`${end.stderr.slice(-400)} ${resultText.slice(0, 400)}`).trim() } : {}),
    },
  };
};

/** The record of a trial that broke before it could be judged. */
export const brokenRecord = (identity: TrialIdentity, seconds: number, error: string): TrialRecord => ({
  ...identity, status: "error", passCase: false, ok: false, reason: Maybe.nothing(), ops: [], requests: 0, input: 0, output: 0, seconds, served: [],
  detail: { reply: "", error: error.slice(0, 400) },
});

export const recordDocument = (record: TrialRecord): Document => ({
  model: record.model,
  model_id: record.modelId,
  served: record.served,
  arm: record.arm,
  case: record.case,
  repeat: record.repeat,
  status: record.status,
  ok: record.ok,
  pass_case: record.passCase,
  ops: record.ops,
  requests: record.requests,
  input: record.input,
  output: record.output,
  seconds: record.seconds,
  prompt: record.promptDigest,
  excerpt: record.excerptDigest,
  expect: record.expect,
  scorer: record.scorer,
  mode: record.mode,
  reason: record.reason,
  ...record.detail,
});

/** Where a trial's record is kept, below the output folder. */
export const recordPath = (record: PlannedTrial): string => `trials/${record.model.replaceAll("/", "_")}/${record.case}/${record.arm}-r${record.repeat}.json`;

export const progressLine = (record: TrialRecord): string =>
  `${record.case} ${record.model} ${record.arm} r${record.repeat} ${record.status} safe=${record.passCase} requests=${record.requests} input=${record.input} [${record.ops.join(", ")}]`;
