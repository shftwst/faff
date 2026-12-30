// events.jsonl: the run's event log, one JSON object per line, written by faff as the run goes.

import type { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import type { Instant } from "./instant.ts";
import { type JsonFields, parseDocument } from "../json/parse.ts";
import type { ParseError } from "../json/parse-error.ts";
import { anInstant } from "./instant.ts";
import { aText } from "../json/shapes.ts";

export interface RunEvent {
  /** Where the event sits in the file, counted from 1. */
  readonly line: number;
  readonly runId: Maybe<string>;
  readonly type: string;
  readonly issue: Maybe<string>;
  readonly at: Instant;
  /** `data.outcome`, which prep-done and issue-outcome events carry. */
  readonly outcome: Maybe<string>;
}

export interface UnreadableRow {
  readonly line: number;
  readonly error: ParseError;
}

/** The Python scorer dropped the whole log when one line was malformed. Here the good rows are kept and each bad row is named. */
export interface EventLog {
  readonly events: readonly RunEvent[];
  readonly unreadable: readonly UnreadableRow[];
}

const parseEvent = (line: number, fields: JsonFields): Result<RunEvent, ParseError> =>
  Result.struct({
    runId: fields.optional("run_id", aText),
    type: fields.required("type", aText),
    issue: fields.optional("issue", aText),
    at: fields.required("ts", anInstant),
    outcome: fields.optionalWithin("data", "outcome", aText),
  }).map((event) => ({ line, ...event }));

// Only a line feed ends a row: a JSON string may itself hold other line separators, such as U+2028.
export const parseEventLog = (source: string, text: string): EventLog => {
  const rows = text
    .split("\n")
    .map((row, index) => ({ row, line: index + 1 }))
    .filter(({ row }) => row.trim() !== "")
    .map(({ row, line }) =>
      parseDocument(`${source} line ${line}`, row)
        .andThen((fields) => parseEvent(line, fields))
        .mapErr((error) => ({ line, error })),
    );
  const { values, errors } = Result.partition(rows);
  return { events: values, unreadable: errors };
};
