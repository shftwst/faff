// invocation.json as the driver writes it: how the session was started and how it ended. The
// scorer reads it back through domain/evidence/invocation.ts, and the field names are shared with
// stored runs.

import { Maybe } from "../../kernel/maybe.ts";
import type { StopHookCounts } from "../evidence/invocation.ts";
import type { Mode } from "../scenario/mode.ts";
import type { Document } from "../json/document.ts";
import { type KeptFilesFault, describeKeptFilesFault } from "./secret-scrub.ts";
import { type UntrustedCodePlacement, placementDocument } from "../untrusted-code/placement.ts";

/** What the sweep of the kept files did. */
export interface ScrubRecord {
  /** The files a secret was removed from, by path inside the run folder. */
  readonly changed: readonly string[];
  /** Nothing when every history searched is clean. */
  readonly fault: Maybe<KeptFilesFault>;
}

export interface InvocationRecord {
  readonly prompts: readonly string[];
  readonly installed: boolean;
  /** The harness's closing account said the session succeeded. */
  readonly terminal: boolean;
  readonly returnCode: Maybe<number>;
  readonly model: string;
  readonly reviewModel: string;
  readonly judgeModel: string;
  readonly mode: Mode;
  readonly runMetrics: boolean;
  readonly guardedRun: boolean;
  /** The commit of faff under test. */
  readonly revision: string;
  /** Where the forge and the scorer run the code the agent writes. */
  readonly untrustedCode: UntrustedCodePlacement;
  readonly reservedRunId: Maybe<string>;
  readonly stopHooks: Maybe<StopHookCounts>;
  /** What stopped the run short, when something did. */
  readonly error: Maybe<string>;
  readonly scrub: Maybe<ScrubRecord>;
}

export interface InvocationStart {
  readonly model: string;
  readonly reviewModel: string;
  readonly judgeModel: string;
  readonly mode: Mode;
  readonly runMetrics: boolean;
  readonly guardedRun: boolean;
  readonly revision: string;
  readonly untrustedCode: UntrustedCodePlacement;
}

export const startedInvocation = (start: InvocationStart): InvocationRecord => ({
  ...start,
  prompts: [],
  installed: false,
  terminal: false,
  returnCode: Maybe.nothing(),
  reservedRunId: Maybe.nothing(),
  stopHooks: Maybe.nothing(),
  error: Maybe.nothing(),
  scrub: Maybe.nothing(),
});

const ERROR_LIMIT = 600;

/** Keeps the first error: what went wrong first is the cause, and what followed is its effect. */
export const withError = (record: InvocationRecord, error: string): InvocationRecord => ({ ...record, error: record.error.orElse(() => Maybe.some(error.slice(0, ERROR_LIMIT))) });

const optional = <T>(value: Maybe<T>, write: (present: T) => Document): Document => value.match({ some: write, nothing: (): Document => ({}) });

const stopHooksDocument = (counts: StopHookCounts): Document => ({
  started: counts.started,
  completed: counts.completed,
  errors: counts.errors,
  blocks: counts.blocks,
  terminal_blocks: counts.terminalBlocks,
});

/** `secret_in_git` is true or false only when the history was searched to an answer, and null when it was not. */
const scrubDocument = (scrub: ScrubRecord): Document => ({
  secret_scrubbed: scrub.changed,
  secret_in_git: scrub.fault.match({ nothing: () => Maybe.some(false), some: (fault) => (fault.kind === "secret-in-history" ? Maybe.some(true) : Maybe.nothing<boolean>()) }),
  ...optional(scrub.fault, (fault) => ({ kept_files_unsafe: describeKeptFilesFault(fault) })),
});

/** A field that does not apply is left out, as stored runs leave it out. */
export const invocationDocument = (record: InvocationRecord): Document => ({
  prompts: record.prompts,
  installed: record.installed,
  terminal: record.terminal,
  returncode: record.returnCode,
  model: record.model,
  review_model: record.reviewModel,
  judge_model: record.judgeModel,
  mode: record.mode,
  run_metrics: record.runMetrics,
  guarded_run: record.guardedRun,
  revision: record.revision,
  untrusted_code: placementDocument(record.untrustedCode),
  ...optional(record.reservedRunId, (id) => ({ reserved_run_id: id })),
  ...optional(record.stopHooks, (counts) => ({ stop_hooks: stopHooksDocument(counts) })),
  ...optional(record.error, (error) => ({ error })),
  ...optional(record.scrub, scrubDocument),
});
