// Model tokens used by each paid step, kept in usage.csv, and the seven-day total a paid step is
// held against. All four token classes count.

import { Maybe } from "../../kernel/maybe.ts";
import type { JsonObject } from "../json/shapes.ts";
import { csvRow, parseCsvRecords } from "./csv.ts";
import { aNumber, at, objectAt, sum, textAt, truthy } from "./loose.ts";
import { DAY_MS, startOf } from "./run-stamp.ts";

const TOKEN_FIELDS = ["input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens", "output_tokens"] as const;

export const tokensIn = (usage: JsonObject): number => sum(TOKEN_FIELDS.map((field) => at(usage, field, aNumber).unwrapOr(0)));

/** The tokens of a paired scenario: each trial record's own count. */
export const pairedTokens = (trialRecords: readonly JsonObject[]): number => sum(trialRecords.map((record) => tokensIn(objectAt(record, "usage"))));

/**
 * The tokens of an installed run. The session's total covers the parent alone; each worker's
 * responses are read from the response timeline, where a response's count only grows, so the
 * largest count of each response is the one to add.
 */
export const installedTokens = (session: Maybe<JsonObject>, responseRows: readonly JsonObject[]): number => {
  const workers = new Map<string, number>();
  for (const row of responseRows.filter((each) => truthy(each["parent"]))) {
    const response = textAt(row, "response").unwrapOr("");
    workers.set(response, Math.max(Maybe.fromNullable(workers.get(response)).unwrapOr(0), tokensIn(objectAt(row, "usage"))));
  }
  return tokensIn(objectAt(session.unwrapOr({}), "usage")) + sum([...workers.values()]);
};

export const USAGE_HEADER = csvRow(["run", "step", "tokens"]);

export const usageRow = (run: string, step: string, tokens: number): string => csvRow([run, step, tokens]);

export const CAP_WINDOW_DAYS = 7;

export interface Used {
  readonly tokens: number;
  /** Rows whose run or count could not be read. They are left out of the total. */
  readonly unreadableRows: number;
}

/** The tokens recorded for runs that began in the seven days up to `now`. */
export const usedInWindow = (usageCsv: string, now: number): Used => {
  const since = now - CAP_WINDOW_DAYS * DAY_MS;
  const read = parseCsvRecords(usageCsv).records.map((record) =>
    Maybe.fromNullable(record.get("run"))
      .andThen(startOf)
      .andThen((began) =>
        Maybe.fromNullable(record.get("tokens"))
          .filter((tokens) => /^\d+$/.test(tokens))
          .map((tokens) => (began >= since ? Number(tokens) : 0)),
      ),
  );
  return { tokens: sum(Maybe.values(read)), unreadableRows: read.filter((row) => row.isNothing()).length };
};
