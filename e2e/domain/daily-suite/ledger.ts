// The size ledger: for one commit, the bytes of skill prose, the count and bytes of CLI modules,
// and counters that show how far the CLI is from typed TypeScript. Each commit adds a row to
// ledger.csv, and the step fails when total SKILL.md bytes grew by more than the limit since the
// previous recorded commit. Only committed files are measured.

import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import type { Document } from "../json/document.ts";
import { csvRow, parseCsvRecords } from "./csv.ts";
import { byText, sum } from "./loose.ts";
import { signed } from "./summary.ts";

/** A file of the commit: its path from the repository's top and its size. */
export interface TreeFile {
  readonly path: string;
  readonly bytes: number;
}

export const COUNTERS = [
  "skill_md_bytes", "skill_md_lines", "skills_markdown_bytes", "cli_lib_ts_files", "cli_lib_js_files", "cli_lib_bytes", "test_files",
  "legacy_js_modules", "ts_untyped_local_requires", "ts_files_naming_claude",
] as const;
export type Counter = (typeof COUNTERS)[number];
export type Counters = Readonly<Record<Counter, number>>;

export const LEDGER_FIELDS: readonly string[] = ["date", "sha", ...COUNTERS];

export const SKILLS = "plugin/skills/";
export const CLI_LIB = "plugin/skills/faff/bin/lib/";
export const LEGACY_LIST = "plugin/skills/faff/legacy-js-modules.json";
/** The folders of a commit the ledger lists. */
export const MEASURED_FOLDERS: readonly string[] = ["plugin/skills", "test"];

const SKILL_PROMPT = /^plugin\/skills\/([^/]+)\/SKILL\.md$/;
const TEST_FILE = /^test\/[^/]+\.test\.mjs$/;
const LOCAL_REQUIRE = /require\(\s*["']\.{1,2}\//g;
/** The line breaks Python's splitlines counts, so line counts carry on from the rows already in ledger.csv. */
const LINE_BREAK = /\r\n|[\n\r\v\f\u001c\u001d\u001e\u0085\u2028\u2029]/;

const isSkillPrompt = (file: TreeFile): boolean => SKILL_PROMPT.test(file.path);
const isCliSource = (file: TreeFile): boolean => file.path.startsWith(CLI_LIB) && file.path.endsWith(".ts");
const isCliModule = (file: TreeFile): boolean => file.path.startsWith(CLI_LIB) && (file.path.endsWith(".ts") || file.path.endsWith(".js"));

/** The files whose text the measure reads, beyond their sizes. */
export const textsNeeded = (tree: readonly TreeFile[]): readonly string[] => [...tree.filter((file) => isSkillPrompt(file) || isCliSource(file)).map((file) => file.path), ...tree.filter((file) => file.path === LEGACY_LIST).map((file) => file.path)];

const lineCount = (text: string): number => {
  const parts = text.split(LINE_BREAK);
  return parts.at(-1) === "" ? parts.length - 1 : parts.length;
};

export interface Measure {
  readonly counters: Counters;
  /** Each skill's SKILL.md size, largest first. */
  readonly perSkillBytes: readonly (readonly [string, number])[];
}

export type LedgerError = { readonly kind: "text-missing"; readonly path: string } | { readonly kind: "legacy-list-unreadable"; readonly path: string };

export const describeLedgerError = (error: LedgerError): string =>
  error.kind === "text-missing" ? `${error.path} is in the commit but its text was not read` : `${error.path} is not a JSON list or object, so the legacy modules cannot be counted`;

const legacyCount = (text: Maybe<string>): Result<number, LedgerError> =>
  text.match({
    nothing: () => Result.ok(0),
    some: (present) =>
      Result.attempt<unknown>(() => JSON.parse(present))
        .toMaybe()
        .andThen((parsed) => (Array.isArray(parsed) ? Maybe.some(parsed.length) : typeof parsed === "object" ? Maybe.fromNullable(parsed).map((object) => Object.keys(object).length) : Maybe.nothing<number>()))
        .toResult((): LedgerError => ({ kind: "legacy-list-unreadable", path: LEGACY_LIST })),
  });

export const measure = (tree: readonly TreeFile[], texts: ReadonlyMap<string, string>): Result<Measure, LedgerError> => {
  const sorted = tree.toSorted((left, right) => byText(left.path, right.path));
  const textOf = (file: TreeFile): Result<string, LedgerError> => Maybe.fromNullable(texts.get(file.path)).toResult(() => ({ kind: "text-missing", path: file.path }));
  const prompts = sorted.filter(isSkillPrompt);
  const modules = sorted.filter(isCliModule);
  return Result.struct({
    promptTexts: Result.all(prompts.map(textOf)),
    sources: Result.all(sorted.filter(isCliSource).map(textOf)),
    legacy: legacyCount(Maybe.fromNullable(texts.get(LEGACY_LIST))),
  }).map(({ promptTexts, sources, legacy }) => ({
    counters: {
      skill_md_bytes: sum(prompts.map((file) => file.bytes)),
      skill_md_lines: sum(promptTexts.map(lineCount)),
      skills_markdown_bytes: sum(sorted.filter((file) => file.path.startsWith(SKILLS) && file.path.endsWith(".md")).map((file) => file.bytes)),
      cli_lib_ts_files: modules.filter((file) => file.path.endsWith(".ts")).length,
      cli_lib_js_files: modules.filter((file) => file.path.endsWith(".js")).length,
      cli_lib_bytes: sum(modules.map((file) => file.bytes)),
      test_files: sorted.filter((file) => TEST_FILE.test(file.path)).length,
      legacy_js_modules: legacy,
      ts_untyped_local_requires: sum(sources.map((text) => [...text.matchAll(LOCAL_REQUIRE)].length)),
      ts_files_naming_claude: sources.filter((text) => text.includes("CLAUDE_") || text.includes("claude -p")).length,
    },
    perSkillBytes: prompts.map((file) => [file.path.replace(SKILL_PROMPT, "$1"), file.bytes] as const).toSorted(([, left], [, right]) => right - left),
  }));
};

export interface PreviousRow {
  readonly commit: string;
  readonly counters: Counters;
}

export const ledgerHeader = (): string => csvRow(LEDGER_FIELDS);

/** Whether a ledger.csv has the columns written today. One that does not is set aside and a new one begun. */
export const hasCurrentColumns = (history: string): boolean => history.split(/\r?\n/)[0] === LEDGER_FIELDS.join(",");

const countersOf = (record: ReadonlyMap<string, string>): Maybe<Counters> => {
  const read = COUNTERS.map((counter) => Maybe.fromNullable(record.get(counter)).filter((value) => /^-?\d+$/.test(value)).map((value) => [counter, Number(value)] as const));
  const pairs = Maybe.values(read);
  if (pairs.length !== COUNTERS.length) return Maybe.nothing();
  const value = (counter: Counter): number => Maybe.fromNullable(pairs.find(([name]) => name === counter)).map(([, count]) => count).unwrapOr(0);
  return Maybe.some({
    skill_md_bytes: value("skill_md_bytes"), skill_md_lines: value("skill_md_lines"), skills_markdown_bytes: value("skills_markdown_bytes"), cli_lib_ts_files: value("cli_lib_ts_files"),
    cli_lib_js_files: value("cli_lib_js_files"), cli_lib_bytes: value("cli_lib_bytes"), test_files: value("test_files"), legacy_js_modules: value("legacy_js_modules"),
    ts_untyped_local_requires: value("ts_untyped_local_requires"), ts_files_naming_claude: value("ts_files_naming_claude"),
  });
};

export interface DatedRow extends PreviousRow {
  /** The day the commit was measured, as 2026-12-31. */
  readonly date: string;
}

/** Every row of the history that can be read, in the order it was written. */
export const ledgerRows = (history: string): readonly DatedRow[] =>
  parseCsvRecords(history).records.flatMap((record) =>
    Maybe.fromNullable(record.get("sha"))
      .andThen((sha) => countersOf(record).map((counters) => ({ commit: sha, counters, date: Maybe.fromNullable(record.get("date")).unwrapOr("") })))
      .match({ some: (row) => [row], nothing: () => [] }),
  );

/** The newest row of the history that is for another commit and can be read. */
export const previousRow = (history: string, commit: string): Maybe<PreviousRow> =>
  Maybe.fromNullable(
    parseCsvRecords(history)
      .records.flatMap((record) =>
        Maybe.fromNullable(record.get("sha"))
          .filter((sha) => sha !== commit)
          .andThen((sha) => countersOf(record).map((counters) => ({ commit: sha, counters })))
          .match({ some: (row) => [row], nothing: () => [] }),
      )
      .at(-1),
  );

export interface LedgerEntry {
  readonly commit: string;
  readonly measure: Measure;
  readonly previous: Maybe<PreviousRow>;
  readonly growthLimitPercent: number;
}

const delta = (entry: LedgerEntry, counter: Counter): number => entry.previous.map((previous) => entry.measure.counters[counter] - previous.counters[counter]).unwrapOr(0);

/** The growth of total SKILL.md bytes since the previous recorded commit, as a percentage. Zero when there is no previous commit. */
export const growthPercent = (entry: LedgerEntry): number =>
  entry.previous.filter((previous) => previous.counters.skill_md_bytes !== 0).map((previous) => (100 * delta(entry, "skill_md_bytes")) / previous.counters.skill_md_bytes).unwrapOr(0);

export const overLimit = (entry: LedgerEntry): boolean => growthPercent(entry) > entry.growthLimitPercent;

export const ledgerRow = (entry: LedgerEntry, date: string): string => csvRow([date, entry.commit, ...COUNTERS.map((counter) => entry.measure.counters[counter])]);

const toThreePlaces = (value: number): number => Math.round(value * 1000) / 1000;

export const ledgerDocument = (entry: LedgerEntry): Document => ({
  sha: entry.commit,
  now: {
    legacy_js_modules: entry.measure.counters.legacy_js_modules,
    ts_untyped_local_requires: entry.measure.counters.ts_untyped_local_requires,
    ts_files_naming_claude: entry.measure.counters.ts_files_naming_claude,
    skill_md_bytes: entry.measure.counters.skill_md_bytes,
    skill_md_lines: entry.measure.counters.skill_md_lines,
    skills_markdown_bytes: entry.measure.counters.skills_markdown_bytes,
    cli_lib_ts_files: entry.measure.counters.cli_lib_ts_files,
    cli_lib_js_files: entry.measure.counters.cli_lib_js_files,
    cli_lib_bytes: entry.measure.counters.cli_lib_bytes,
    test_files: entry.measure.counters.test_files,
    per_skill_bytes: Object.fromEntries(entry.measure.perSkillBytes),
  },
  previous_sha: entry.previous.map((previous) => previous.commit),
  deltas: entry.previous.isSome() ? Object.fromEntries(COUNTERS.map((counter) => [counter, delta(entry, counter)])) : {},
  skill_md_growth_percent: toThreePlaces(growthPercent(entry)),
  growth_limit_percent: entry.growthLimitPercent,
  over_limit: overLimit(entry),
});

export const ledgerLine = (entry: LedgerEntry): string => {
  const change = delta(entry, "skill_md_bytes");
  return `SKILL.md total ${entry.measure.counters.skill_md_bytes} bytes, change ${change < 0 ? "" : "+"}${change} (${signed(growthPercent(entry), 2)}%)\n`;
};
