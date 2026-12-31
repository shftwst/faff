// The run file of one arm: whose run it is, the answer for each packet decided so far, and every
// attempt made. It is written before and after each attempt, so a run that stops can be resumed and
// an interrupted or failed attempt stays on record.

import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import { aList, aText, anInteger, anObject } from "../json/shapes.ts";
import type { Document } from "../json/document.ts";
import { type ArmIdentity, armDocument, parseArm } from "./arm.ts";
import { type Decision, type DecisionError, decisionDocument, describeDecisionError, parseDecision } from "./decision.ts";
import { orderedDocument } from "../json/json-text.ts";

export const ATTEMPT_STATUSES = ["started", "ok", "failed"] as const;
export type AttemptStatus = (typeof ATTEMPT_STATUSES)[number];

export interface Attempt {
  readonly packetId: string;
  /** `started` is an attempt that never finished: the run was interrupted while the model was being asked. */
  readonly status: AttemptStatus;
  /** Why a failed attempt failed. */
  readonly error: Maybe<string>;
  readonly elapsedMs: Maybe<number>;
}

export interface RecordedDecision {
  readonly packetId: string;
  readonly decision: Decision;
}

export interface RunRecord {
  readonly arm: ArmIdentity;
  readonly results: readonly RecordedDecision[];
  readonly attempts: readonly Attempt[];
}

export const newRunRecord = (arm: ArmIdentity): RunRecord => ({ arm, results: [], attempts: [] });

export const decisionFor = (record: RunRecord, packetId: string): Maybe<Decision> => Maybe.fromNullable(record.results.find((result) => result.packetId === packetId)).map((result) => result.decision);

export type NextStep =
  | { readonly kind: "already-decided" }
  | { readonly kind: "ask" }
  /** An earlier attempt failed or never finished, and it may already have cost something: asking again needs the operator's word. */
  | { readonly kind: "retry-needs-authority"; readonly earlierAttempts: number };

export const nextStepFor = (record: RunRecord, packetId: string, retryAuthorised: boolean): NextStep => {
  if (decisionFor(record, packetId).isSome()) return { kind: "already-decided" };
  const earlierAttempts = record.attempts.filter((attempt) => attempt.packetId === packetId).length;
  return earlierAttempts > 0 && !retryAuthorised ? { kind: "retry-needs-authority", earlierAttempts } : { kind: "ask" };
};

export const withAttemptStarted = (record: RunRecord, packetId: string): RunRecord => ({
  ...record,
  attempts: [...record.attempts, { packetId, status: "started", error: Maybe.nothing(), elapsedMs: Maybe.nothing() }],
});

/** The record with its latest attempt, the one in progress, closed as given. */
const withLatestAttemptClosed = (record: RunRecord, closed: Pick<Attempt, "status" | "error" | "elapsedMs">): RunRecord => ({
  ...record,
  attempts: record.attempts.map((attempt, index) => (index === record.attempts.length - 1 ? { ...attempt, ...closed } : attempt)),
});

export const withDecision = (record: RunRecord, packetId: string, decision: Decision, elapsedMs: number): RunRecord => ({
  ...withLatestAttemptClosed(record, { status: "ok", error: Maybe.nothing(), elapsedMs: Maybe.some(elapsedMs) }),
  results: [...record.results, { packetId, decision }],
});

export const withFailure = (record: RunRecord, error: string, elapsedMs: number): RunRecord =>
  withLatestAttemptClosed(record, { status: "failed", error: Maybe.some(error), elapsedMs: Maybe.some(elapsedMs) });

const attemptDocument = (attempt: Attempt): Document => ({
  case: attempt.packetId,
  status: attempt.status,
  ...attempt.error.match({ some: (error) => ({ error }), nothing: () => ({}) }),
  ...attempt.elapsedMs.match({ some: (elapsed) => ({ elapsed_ms: elapsed }), nothing: () => ({}) }),
});

export const runRecordDocument = (record: RunRecord): Document => ({
  arm: armDocument(record.arm),
  results: orderedDocument(record.results.map((result) => [result.packetId, decisionDocument(result.decision)])),
  attempts: record.attempts.map(attemptDocument),
});

export type RunRecordError =
  | { readonly kind: "run-record-malformed"; readonly source: string; readonly detail: string }
  /** A saved answer no longer passes the checks every answer passes. */
  | { readonly kind: "saved-decision-invalid"; readonly source: string; readonly packetId: string; readonly error: DecisionError };

export const describeRunRecordError = (error: RunRecordError): string =>
  error.kind === "run-record-malformed"
    ? `${error.source} is not a run file: ${error.detail}`
    : `${error.source}: the saved answer for packet ${error.packetId.slice(0, 12)} is not valid (${describeDecisionError(error.error)})`;

const parseStatus = (value: unknown): Maybe<AttemptStatus> => Maybe.fromNullable(ATTEMPT_STATUSES.find((status) => status === value));

const parseAttempt = (value: unknown): Maybe<Attempt> =>
  anObject.narrow(value).andThen((fields) =>
    aText.narrow(fields["case"]).andThen((packetId) =>
      parseStatus(fields["status"]).map((status) => ({
        packetId,
        status,
        error: aText.narrow(fields["error"]),
        elapsedMs: anInteger.narrow(fields["elapsed_ms"]),
      })),
    ),
  );

/** Reads a run file written by this harness or by the Python harness, and checks every saved answer against the arm's model. */
export const parseRunRecord = (source: string, json: unknown): Result<RunRecord, RunRecordError> => {
  const malformed = (detail: string): Result<RunRecord, RunRecordError> => Result.err({ kind: "run-record-malformed", source, detail });
  const fields = anObject.narrow(json);
  if (fields.isNothing()) return malformed("it is not an object");
  const arm = parseArm(fields.value["arm"]);
  if (arm.isNothing()) return malformed("its arm lacks a schema, suite, provider, model, adapter or key_digest");
  const saved = anObject.narrow(fields.value["results"]);
  const listed = aList.narrow(fields.value["attempts"]);
  if (saved.isNothing() || listed.isNothing()) return malformed("it lacks results or attempts");
  const attempts = Maybe.values(listed.value.map(parseAttempt));
  if (attempts.length !== listed.value.length) return malformed("an attempt lacks a case or a status");
  return Result.all(
    Object.entries(saved.value).map(([packetId, raw]) =>
      parseDecision(raw, arm.value.model)
        .map((decision) => ({ packetId, decision }))
        .mapErr((error): RunRecordError => ({ kind: "saved-decision-invalid", source, packetId, error })),
    ),
  ).map((results) => ({ arm: arm.value, results, attempts }));
};
