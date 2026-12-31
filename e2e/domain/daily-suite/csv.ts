// The comma-separated files the suite keeps (history.csv, ledger.csv, usage.csv, pr-checks.csv),
// in the form Python's csv module wrote them: a field is quoted only when it holds a comma, a quote
// or a line break, and a row ends with a carriage return and a line feed. Reading takes either line ending.

import { Maybe } from "../../kernel/maybe.ts";

const NEEDS_QUOTES = /[",\r\n]/;

const field = (value: string | number): string => {
  const text = String(value);
  return NEEDS_QUOTES.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

export const csvRow = (values: readonly (string | number)[]): string => `${values.map(field).join(",")}\r\n`;

interface Reading {
  readonly rows: readonly (readonly string[])[];
  readonly row: readonly string[];
  readonly field: string;
  readonly quoted: boolean;
  /** Whether the row being read holds anything yet, so a blank line gives no row. */
  readonly begun: boolean;
}

const endRow = (state: Reading): Reading => (state.begun ? { rows: [...state.rows, [...state.row, state.field]], row: [], field: "", quoted: false, begun: false } : state);

/** Every row as its fields. Quotes are read as the csv module writes them; a line break inside quotes stays in its field. */
export const parseCsv = (text: string): readonly (readonly string[])[] => {
  let state: Reading = { rows: [], row: [], field: "", quoted: false, begun: false };
  for (let index = 0; index < text.length; index += 1) {
    const character = text.charAt(index);
    if (state.quoted) {
      if (character !== '"') state = { ...state, field: state.field + character };
      else if (text.charAt(index + 1) === '"') {
        state = { ...state, field: `${state.field}"` };
        index += 1;
      } else state = { ...state, quoted: false };
    } else if (character === '"') state = { ...state, quoted: true, begun: true };
    else if (character === ",") state = { ...state, row: [...state.row, state.field], field: "", begun: true };
    else if (character === "\n") state = endRow(state);
    else if (character !== "\r") state = { ...state, field: state.field + character, begun: true };
  }
  return endRow(state).rows;
};

export type CsvRecord = ReadonlyMap<string, string>;

/** The rows after the first, each keyed by the first row's names. A row shorter than the header lacks the missing fields. */
export const parseCsvRecords = (text: string): { readonly header: readonly string[]; readonly records: readonly CsvRecord[] } => {
  const [header, ...rows] = parseCsv(text);
  const names = Maybe.fromNullable(header).unwrapOr([]);
  return { header: names, records: rows.map((row) => new Map(names.flatMap((name, index) => (index < row.length ? [[name, String(row[index])] as const] : [])))) };
};
