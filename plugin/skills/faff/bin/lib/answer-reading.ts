// ===========================================================================
// === region:factory — answer-reading — FAFF-1559: read a reviewer's fixed values for what they say ===
//
// The one place that turns a reviewer's free text into a fixed value: a severity word in a finding
// heading, the field name of a bullet, a remediation keyword. Reading removes outer whitespace,
// decoration, case and separators inside a word, and takes a leading keyword; it never picks between
// two keywords and never maps an unknown word to a near one. Pure; no I/O.
// ===========================================================================

const { REVIEW_SEVERITIES, SPEC_REVIEW_REMEDIATIONS }: {
  REVIEW_SEVERITIES: readonly string[];
  SPEC_REVIEW_REMEDIATIONS: readonly string[];
} = require("./review-vocab");

export type ReadingStatus = "exact" | "changed" | "unreadable";

export type UnreadableReason =
  | "empty"
  | "no-word-at-start"
  | "several-words"
  | "negated"
  | "unknown-word"
  | "no-separator";

export interface Vocabulary {
  readonly words: readonly string[];
  readonly aliases: Readonly<Record<string, string>>;
}

export interface Reading {
  readonly status: ReadingStatus;
  readonly value: string | null;
  readonly as_written: string;
  readonly rest: string | null;
  readonly reason: UnreadableReason | null;
}

export interface HeadingReading {
  readonly severity: Reading;
  readonly title: string;
}

export type FieldSeparator = "colon" | "dash" | "equals";

export interface FieldLine {
  readonly key: string;
  readonly value: string;
  readonly as_written: string;
  readonly separator: FieldSeparator;
}

export interface KeywordOptions {
  readonly requireSeparator?: boolean;
  readonly label?: string | null;
  readonly prefix?: boolean;
  readonly checkRest?: boolean;
  readonly commaOffers?: boolean;
  readonly equalsBoundary?: boolean;
  readonly hyphenRun?: boolean;
}

export interface HeadingOptions {
  readonly anyLevel?: boolean;
  readonly strict?: boolean;
}

export interface FieldOptions {
  readonly strict?: boolean;
}

export const REVIEW_SEVERITY: Vocabulary = { words: REVIEW_SEVERITIES, aliases: { blocker: "critical" } };
export const REMEDIATION: Vocabulary = { words: SPEC_REVIEW_REMEDIATIONS, aliases: {} };
export const FINDING_KEYS: Vocabulary = {
  words: ["claim", "evidence", "predicted_consequence", "spec_anchor", "remediation"],
  aliases: {},
};

const DECORATION = "`*_\"'“”‘’[]()";
const CLOSING_DECORATION = "`*_\"'“”‘’])";
const BOUNDARY_PUNCTUATION = "—–:,.;(/|";
const NEGATIONS = new Set(["not", "no", "never", "without", "don't", "don’t"]);

const SEVERITY_HEADING_STRICT = /^###\s*\[?(critical|major|minor|observation)\]?\s*[:—-]\s*(.*)$/i;
const SEVERITY_LIKE_HEADING_STRICT = /^#{1,6}\s*\[?(critical|major|minor|observation)\]?\s*[:—-]\s*/i;
const HYPHEN_RUN = /^-+(?=\s|$)/;
const FIELD_LINE_STRICT = /^-\s*(?:\*{1,2}|_{1,2})?(claim|evidence|predicted_consequence|spec_anchor)(?:\*{1,2}|_{1,2})?\s*:\s*(?:\*{1,2}|_{1,2})?\s*(.*)$/i;

type Detailed = Reading & { readonly after: string };

function unreadable(written: string, reason: UnreadableReason): Detailed {
  return { status: "unreadable", value: null, as_written: written, rest: null, reason, after: "" };
}

function stripLeading(text: string, chars: string): string {
  let index = 0;
  while (index < text.length && chars.includes(text.charAt(index))) index += 1;
  return text.slice(index);
}

const isWhitespace = (char: string): boolean => char !== "" && /\s/.test(char);

function skipSpaceAndDecoration(text: string): string {
  let index = 0;
  while (index < text.length && (isWhitespace(text.charAt(index)) || DECORATION.includes(text.charAt(index)))) index += 1;
  return text.slice(index);
}

function compact(text: string): string {
  return text.toLowerCase().replace(/[ _-]/g, "");
}

function compactTable(vocabulary: Vocabulary): Map<string, string> {
  const table = new Map<string, string>();
  for (const word of vocabulary.words) table.set(compact(word), word);
  for (const [alias, canonical] of Object.entries(vocabulary.aliases)) table.set(compact(alias), canonical);
  return table;
}

// The first one to three letter runs of the text, each pair joined by exactly one space, hyphen or underscore.
function leadingRuns(text: string): { compact: string; end: number }[] {
  const runs: { compact: string; end: number }[] = [];
  const letters = /\p{L}+/uy;
  let position = 0;
  let joined = "";
  for (let count = 0; count < 3; count += 1) {
    letters.lastIndex = position;
    const match = letters.exec(text);
    if (match === null) break;
    joined += match[0].toLowerCase();
    position = letters.lastIndex;
    runs.push({ compact: joined, end: position });
    const separator = text.charAt(position);
    if (!" -_".includes(separator) || !/^\p{L}/u.test(text.slice(position + 1, position + 2))) break;
    position += 1;
  }
  return runs;
}

function atBoundary(after: string, equalsBoundary: boolean): boolean {
  if (after === "") return true;
  const first = after.charAt(0);
  if (isWhitespace(first)) return true;
  if (BOUNDARY_PUNCTUATION.includes(first)) return true;
  if (equalsBoundary && first === "=") return true;
  return first === "-" && (after.length === 1 || isWhitespace(after.charAt(1)));
}

// Vocabulary words at the start of the text, longest run first, with the text after each.
function leadingMatches(text: string, table: Map<string, string>): { value: string; after: string }[] {
  const matches: { value: string; after: string }[] = [];
  const runs = leadingRuns(text);
  for (let index = runs.length - 1; index >= 0; index -= 1) {
    const run = runs[index];
    const value = run === undefined ? undefined : table.get(run.compact);
    if (run !== undefined && value !== undefined) {
      matches.push({ value, after: stripLeading(text.slice(run.end), CLOSING_DECORATION) });
    }
  }
  return matches;
}

function startsWithVocabularyWord(text: string, table: Map<string, string>, equalsBoundary: boolean): boolean {
  return leadingMatches(text, table).some(match => atBoundary(match.after, equalsBoundary));
}

function offersAlternative(after: string, table: Map<string, string>, commaOffers: boolean): boolean {
  let text = skipSpaceAndDecoration(after);
  if (text.startsWith(",")) {
    const afterComma = skipSpaceAndDecoration(text.slice(1));
    if (commaOffers && startsWithVocabularyWord(afterComma, table, false)) return true;
    text = afterComma;
  }
  const connector = /^(?:and\/or|or)(?!\p{L})|^[/|]/u.exec(text);
  if (connector === null) return false;
  return startsWithVocabularyWord(skipSpaceAndDecoration(text.slice(connector[0].length)), table, false);
}

function stripLabelAndPrefix(text: string, options: KeywordOptions): string {
  let result = text;
  if (typeof options.label === "string" && options.label !== "") {
    const escaped = options.label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const label = new RegExp(`^${escaped}[\`*_"'“”‘’\\[\\]()]*:[\\s\`*_"'“”‘’\\[\\]()]*`, "i");
    result = result.replace(label, "");
  }
  if (options.prefix === true) {
    result = result.replace(/^(?:\d+|finding\s+\d+)\s*(?::|\.|\)|—|–|-(?=\s))\s*/i, "");
  }
  return result;
}

function laterWord(text: string, table: Map<string, string>): { negated: boolean } | null {
  const tokens = [...text.matchAll(/[\p{L}'’]+/gu)];
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token === undefined || token.index === undefined) continue;
    if (leadingMatches(text.slice(token.index), table).length === 0) continue;
    const before = index === 0 ? "" : (tokens[index - 1]?.[0] ?? "").toLowerCase();
    return { negated: NEGATIONS.has(before) };
  }
  return null;
}

function restOf(after: string): string | null {
  let text = after;
  for (;;) {
    const first = text.charAt(0);
    const strippable = first !== "" && (isWhitespace(first) || DECORATION.includes(first) || BOUNDARY_PUNCTUATION.includes(first) ||
      (first === "-" && (text.length === 1 || isWhitespace(text.charAt(1)))));
    if (!strippable) break;
    text = text.slice(1);
  }
  return text === "" ? null : text;
}

function readDetailed(text: string, vocabulary: Vocabulary, options: KeywordOptions): Detailed {
  const written = text.trim();
  if (written === "") return unreadable(written, "empty");
  const table = compactTable(vocabulary);
  const equalsBoundary = options.equalsBoundary === true;
  const stripped = stripLeading(stripLabelAndPrefix(written, options), DECORATION + " \t\r\n");
  const body = stripped.trimStart();
  // A heading may separate the word from its title with a run of hyphens before whitespace ("--").
  const bounded = (rest: string): boolean => atBoundary(rest, equalsBoundary) || (options.hyphenRun === true && HYPHEN_RUN.test(rest));
  let noSeparator = false;
  for (const match of leadingMatches(body, table)) {
    const { after } = match;
    if (options.checkRest === true && offersAlternative(after, table, options.commaOffers === true)) {
      return unreadable(written, "several-words");
    }
    if (options.requireSeparator === true && isWhitespace(after.charAt(0))) {
      const next = after.trimStart();
      if (next !== "" && !bounded(next)) {
        noSeparator = true;
        continue;
      }
    }
    if (!bounded(after)) {
      noSeparator = true;
      continue;
    }
    return {
      status: written === match.value ? "exact" : "changed",
      value: match.value,
      as_written: written,
      rest: restOf(after),
      reason: null,
      after,
    };
  }
  if (noSeparator) return unreadable(written, "no-separator");
  const later = laterWord(body, table);
  if (later !== null) return unreadable(written, later.negated ? "negated" : "no-word-at-start");
  return unreadable(written, "unknown-word");
}

function visible(reading: Detailed): Reading {
  const { after: _after, ...rest } = reading;
  return rest;
}

export function readKeyword(text: string, vocabulary: Vocabulary, options: KeywordOptions = {}): Reading {
  return visible(readDetailed(text, vocabulary, options));
}

function severityUnreadable(line: string, reason: UnreadableReason): Reading {
  return { status: "unreadable", value: null, as_written: line, rest: null, reason };
}

function readStrictHeading(line: string, anyLevel: boolean): HeadingReading | null {
  const pattern = anyLevel ? SEVERITY_LIKE_HEADING_STRICT : SEVERITY_HEADING_STRICT;
  const matched = pattern.exec(line);
  const trimmed = line.trim();
  if (matched !== null) {
    const value = (matched[1] ?? "").toLowerCase();
    const exact = trimmed.startsWith(`### ${value}:`) && (trimmed.length === value.length + 5 || isWhitespace(trimmed.charAt(value.length + 5)));
    const title = (anyLevel ? line.slice(matched[0].length) : matched[2] ?? "").trim();
    return {
      severity: { status: exact ? "exact" : "changed", value, as_written: trimmed, rest: title === "" ? null : title, reason: null },
      title,
    };
  }
  if (!/^#{1,6}/.test(line)) return null;
  if (!anyLevel && !/^###(?!#)/.test(line)) return null;
  return { severity: severityUnreadable(trimmed, "unknown-word"), title: line.replace(/^#+\s*/, "").trim() };
}

function matchingParenthesis(text: string): number {
  let depth = 0;
  for (let index = 0; index < text.length; index += 1) {
    const char = text.charAt(index);
    if (char === "(") depth += 1;
    else if (char === ")") {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

function qualifierOffersSeverity(qualifier: string, table: Map<string, string>): boolean {
  const lead = /^(?:and\/or|or(?!\p{L})|\/|could be|maybe|possibly|might be)/iu.exec(qualifier.trimStart());
  if (lead === null) return false;
  return startsWithVocabularyWord(skipSpaceAndDecoration(qualifier.trimStart().slice(lead[0].length)), table, false);
}

function headingTail(text: string): string {
  let tail = stripLeading(text.trimStart(), CLOSING_DECORATION).trimStart();
  const separator = /^(?:[:,.;—–]|-+(?=\s|$))/.exec(tail);
  if (separator !== null) tail = stripLeading(tail.slice(separator[0].length), CLOSING_DECORATION);
  return tail.trim();
}

export function readSeverityHeading(line: string, options: HeadingOptions = {}): HeadingReading | null {
  const anyLevel = options.anyLevel === true;
  if (options.strict === true) return readStrictHeading(line, anyLevel);
  // Whitespace after the hashes is optional, as it was for the expressions this reader replaced.
  const lead = (anyLevel ? /^#{1,6}(?!#)\s*/ : /^###(?!#)\s*/).exec(line);
  if (lead === null) return null;
  const trimmed = line.trim();
  const heading = line.slice(lead[0].length).trim();
  const read = readDetailed(heading, REVIEW_SEVERITY, {
    requireSeparator: true, label: "Severity", prefix: true, checkRest: true, commaOffers: true, hyphenRun: true,
  });
  if (read.status === "unreadable") {
    return { severity: severityUnreadable(trimmed, read.reason ?? "unknown-word"), title: heading };
  }
  let tail = read.after;
  const opening = read.after.trimStart();
  if (opening.startsWith("(")) {
    const close = matchingParenthesis(opening);
    const qualifier = close === -1 ? opening.slice(1) : opening.slice(1, close);
    if (qualifierOffersSeverity(qualifier, compactTable(REVIEW_SEVERITY))) {
      return { severity: severityUnreadable(trimmed, "several-words"), title: heading };
    }
    tail = close === -1 ? "" : opening.slice(close + 1);
  }
  const title = headingTail(tail);
  const value = read.value ?? "";
  const exact = trimmed.startsWith(`### ${value}:`) && (trimmed.length === value.length + 5 || isWhitespace(trimmed.charAt(value.length + 5)));
  return {
    severity: { status: exact ? "exact" : "changed", value, as_written: trimmed, rest: title === "" ? null : title, reason: null },
    title,
  };
}

// True when the line has the form the strict reading takes as a rated heading: a severity word right
// after the hashes, then a colon, an em dash or a hyphen. A heading of that form that the lenient
// reading cannot read (`### major -x`) is still a reviewer's rating, so callers treat it as a finding
// with an unread severity and never as prose or a clean pass.
export function hasRatedHeadingForm(line: string, options: HeadingOptions = {}): boolean {
  // Trailing whitespace is removed first: a carriage return at the end of a CRLF line would stop the match.
  return (options.anyLevel === true ? SEVERITY_LIKE_HEADING_STRICT : SEVERITY_HEADING_STRICT).test(line.trimEnd());
}

export function readFieldLine(line: string, keys: Vocabulary, options: FieldOptions = {}): FieldLine | null {
  if (options.strict === true) {
    const matched = FIELD_LINE_STRICT.exec(line);
    if (matched === null) return null;
    return { key: (matched[1] ?? "").toLowerCase(), value: matched[2] ?? "", as_written: line.trim(), separator: "colon" };
  }
  const marker = /^ {0,3}(?:[-+]|\*(?=\s)|\d+[.)])\s*/.exec(line);
  if (marker === null) return null;
  const read = readDetailed(line.slice(marker[0].length), keys, { requireSeparator: true, checkRest: false, equalsBoundary: true });
  if (read.status === "unreadable" || read.value === null) return null;
  const after = read.after.trimStart();
  const asWritten = line.trim();
  if (after.startsWith(":")) {
    return { key: read.value, value: stripLeading(after.slice(1), CLOSING_DECORATION).trimStart(), as_written: asWritten, separator: "colon" };
  }
  const other = /^(?:—|–|-|=)/.exec(after);
  if (other === null) return null;
  const separator: FieldSeparator = other[0] === "=" ? "equals" : "dash";
  return { key: read.value, value: stripLeading(after.slice(1), DECORATION).trimStart(), as_written: asWritten, separator };
}

const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g;
const AS_WRITTEN_LIMIT = 500;
const CUT_MARK = "...";

// Reviewer text in a note: every control character becomes one space, the text is cut to 80
// characters (or `limit`) with "...", and the result is a JSON string, so a note stays one line and a
// quote in the text cannot close the quoting.
export function quoteReviewerText(text: unknown, limit = 80): string {
  const flat = String(text ?? "").replace(CONTROL_CHARACTERS, " ");
  const chars = [...flat];
  return JSON.stringify(chars.length > limit ? `${chars.slice(0, limit).join("")}${CUT_MARK}` : flat);
}

// Reviewer text kept as written in an objection: one line, control characters replaced by a space,
// and at most 500 characters counted both as code points and as string length, "..." included.
// A cut never splits a surrogate pair.
export function boundReviewerText(text: unknown): string {
  const flat = String(text ?? "").replace(CONTROL_CHARACTERS, " ");
  if (flat.length <= AS_WRITTEN_LIMIT) return flat;
  const room = AS_WRITTEN_LIMIT - CUT_MARK.length;
  let kept = "";
  for (const char of flat) {
    if (kept.length + char.length > room) break;
    kept += char;
  }
  return `${kept}${CUT_MARK}`;
}
