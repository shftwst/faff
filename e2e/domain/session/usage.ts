// Token usage from three sources that do not agree by construction: the responses seen in the
// stream, the harness's closing figures for the session, and its figures for each model. They are
// compared, and never added together.

import { Maybe } from "../../kernel/maybe.ts";
import type { DocumentValue } from "../json/document.ts";
import { countOf, fieldOf, fieldsOf } from "../json/document-value.ts";

/** The four classes of token, as a response names them. */
export const TOKEN_CLASSES = ["input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens", "output_tokens"] as const;
export type TokenClass = (typeof TOKEN_CLASSES)[number];

const INPUT_CLASSES: readonly TokenClass[] = ["input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens"];

/** The same classes as a harness names them in its figures for one model. */
const MODEL_COUNTER: Readonly<Record<TokenClass, string>> = {
  input_tokens: "inputTokens",
  cache_creation_input_tokens: "cacheCreationInputTokens",
  cache_read_input_tokens: "cacheReadInputTokens",
  output_tokens: "outputTokens",
};

export type TokenCounts = Readonly<Record<TokenClass, number>>;

export interface Totals extends TokenCounts {
  readonly responses: number;
}

/** What is counted for one response: its usage counters, and whether a worker made it. */
export interface Counted {
  readonly parent: Maybe<string>;
  readonly usage: ReadonlyMap<string, number>;
}

const countsFrom = (read: (tokenClass: TokenClass) => Maybe<number>): Maybe<TokenCounts> =>
  read("input_tokens").andThen((input) =>
    read("cache_creation_input_tokens").andThen((cacheCreation) =>
      read("cache_read_input_tokens").andThen((cacheRead) =>
        read("output_tokens").map((output) => ({ input_tokens: input, cache_creation_input_tokens: cacheCreation, cache_read_input_tokens: cacheRead, output_tokens: output })),
      ),
    ),
  );

const responseCount = (usage: ReadonlyMap<string, number>, tokenClass: TokenClass): Maybe<number> => Maybe.fromNullable(usage.get(tokenClass)).filter((count) => count >= 0);

const has = (usage: ReadonlyMap<string, number>, classes: readonly TokenClass[]): boolean => classes.every((tokenClass) => responseCount(usage, tokenClass).isSome());

/** A model's four counters, or Nothing when any is missing or is not a count. */
const modelCounts = (row: DocumentValue): Maybe<TokenCounts> => countsFrom((tokenClass) => fieldOf(row, MODEL_COUNTER[tokenClass]).andThen(countOf));

/**
 * The counters for each model, and nothing else the harness reported beside them. Nothing when
 * there are no models or any model's counters are incomplete: part of a set cannot give a total.
 */
export const modelUsageOf = (usage: DocumentValue): Maybe<ReadonlyMap<string, TokenCounts>> => {
  const models = fieldsOf(usage);
  const counted = models.flatMap(([model, row]) => modelCounts(row).match({ some: (counts) => [[model, counts] as const], nothing: () => [] }));
  return models.length > 0 && counted.length === models.length ? Maybe.some(new Map(counted)) : Maybe.nothing();
};

/** The model counters as session.json holds them, under the harness's own names. */
export const modelUsageDocument = (usage: ReadonlyMap<string, TokenCounts>): DocumentValue =>
  Object.fromEntries([...usage].map(([model, counts]) => [model, Object.fromEntries(TOKEN_CLASSES.map((tokenClass) => [MODEL_COUNTER[tokenClass], counts[tokenClass]]))]));

const sum = (numbers: readonly number[]): number => numbers.reduce((total, each) => total + each, 0);

const sumOf = (rows: readonly Counted[], tokenClass: TokenClass): number => sum(rows.map((row) => Maybe.fromNullable(row.usage.get(tokenClass)).unwrapOr(0)));

/** A counter a response did not report counts as zero. */
export const totalsOf = (rows: readonly Counted[]): Totals => ({
  responses: rows.length,
  input_tokens: sumOf(rows, "input_tokens"),
  cache_creation_input_tokens: sumOf(rows, "cache_creation_input_tokens"),
  cache_read_input_tokens: sumOf(rows, "cache_read_input_tokens"),
  output_tokens: sumOf(rows, "output_tokens"),
});

/** Which responses add up to the session's closing input figures: the orchestrator's own, every response seen, both or neither. */
export type InputMatch = "both" | "parent" | "timeline" | "neither";

export interface UsageCoverage {
  /** Nothing when the session's figures or some response's counters are incomplete. */
  readonly sessionInputMatches: Maybe<InputMatch>;
  readonly modelTotal: Maybe<TokenCounts>;
  /** What the models were charged beyond what the stream showed. Nothing unless every response reported all four classes. */
  readonly modelMinusTimeline: Maybe<TokenCounts>;
}

const modelTotal = (models: ReadonlyMap<string, TokenCounts>): TokenCounts => ({
  input_tokens: sum([...models.values()].map((counts) => counts.input_tokens)),
  cache_creation_input_tokens: sum([...models.values()].map((counts) => counts.cache_creation_input_tokens)),
  cache_read_input_tokens: sum([...models.values()].map((counts) => counts.cache_read_input_tokens)),
  output_tokens: sum([...models.values()].map((counts) => counts.output_tokens)),
});

const difference = (reported: TokenCounts, observed: Totals): TokenCounts => ({
  input_tokens: reported.input_tokens - observed.input_tokens,
  cache_creation_input_tokens: reported.cache_creation_input_tokens - observed.cache_creation_input_tokens,
  cache_read_input_tokens: reported.cache_read_input_tokens - observed.cache_read_input_tokens,
  output_tokens: reported.output_tokens - observed.output_tokens,
});

const inputMatch = (rows: readonly Counted[], sessionUsage: DocumentValue): Maybe<InputMatch> => {
  const session = INPUT_CLASSES.flatMap((tokenClass) => fieldOf(sessionUsage, tokenClass).andThen(countOf).match({ some: (count) => [[tokenClass, count] as const], nothing: () => [] }));
  if (rows.length === 0 || session.length !== INPUT_CLASSES.length || !rows.every((row) => has(row.usage, INPUT_CLASSES))) return Maybe.nothing();
  const agreesWith = (totals: Totals): boolean => session.every(([tokenClass, count]) => totals[tokenClass] === count);
  const parent = agreesWith(totalsOf(rows.filter((row) => !isWorker(row))));
  const timeline = agreesWith(totalsOf(rows));
  if (parent) return Maybe.some(timeline ? "both" : "parent");
  return Maybe.some(timeline ? "timeline" : "neither");
};

/** A response is a worker's when it was made under a dispatch. */
export const isWorker = (row: { readonly parent: Maybe<string> }): boolean => row.parent.map((parent) => parent !== "").unwrapOr(false);

export const usageCoverage = (rows: readonly Counted[], sessionUsage: DocumentValue, sessionModelUsage: DocumentValue): UsageCoverage => {
  const reported = modelUsageOf(sessionModelUsage).map(modelTotal);
  const everyRowComplete = rows.length > 0 && rows.every((row) => has(row.usage, TOKEN_CLASSES));
  return {
    sessionInputMatches: inputMatch(rows, sessionUsage),
    modelTotal: reported,
    modelMinusTimeline: reported.filter(() => everyRowComplete).map((total) => difference(total, totalsOf(rows))),
  };
};
