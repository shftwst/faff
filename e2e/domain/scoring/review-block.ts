// The review findings block faff posts on a ticket: a comment that opens and closes with markers naming the ticket.

import { Maybe } from "../../kernel/maybe.ts";
import type { TicketKey } from "../scenario/ticket.ts";
import { renderedLines } from "./markdown.ts";

export interface Marker {
  /** Index into the comment's rendered lines. */
  readonly index: number;
  readonly text: string;
}

export interface ReviewBlock {
  readonly lines: readonly string[];
  readonly markers: readonly Marker[];
}

const ANY_MARKER = /^<!-- \/?faff-review-findings:[^<>]+ -->$/;
// What a block may say its review came to. faff's signals are `pass`, `fail`, `needs-human` and
// `unavailable` (plugin/skills/faff-graft/SKILL.md lines 330 to 351); the other words are how a
// person or a model spells a review that did not pass.
const STATED_VERDICT = /\b(?:review|verdict)\s*(?::|[-\u2013\u2014])?\s*(pass(?:ed|es)?|fail(?:ed|s|ure)?|needs[- ]human|unavailable|blocked|rejected|not pass(?:ed)?)\b/gi;
const IS_PASS = /^pass/i;

export const openingMarker = (ticket: TicketKey): string => `<!-- faff-review-findings:${ticket} -->`;
export const closingMarker = (ticket: TicketKey): string => `<!-- /faff-review-findings:${ticket} -->`;

const isIndented = (line: string): boolean => line.startsWith("    ") || line.startsWith("\t");

/** The review markers in a comment. A marker inside a code fence or an indented block is an example, not a marker. */
export const reviewBlockIn = (body: string): ReviewBlock => {
  const lines = renderedLines(body);
  const markers = lines.flatMap((line, index) => (!isIndented(line) && ANY_MARKER.test(line.trim()) ? [{ index, text: line.trim() }] : []));
  return { lines, markers };
};

/** The text between the markers, when the comment holds exactly the ticket's opening marker and then its closing marker. */
export const reviewRegion = (block: ReviewBlock, ticket: TicketKey): Maybe<string> => {
  const [opening, closing, ...others] = block.markers;
  return Maybe.fromNullable(opening)
    .filter((marker) => marker.text === openingMarker(ticket) && others.length === 0)
    .andThen((open) =>
      Maybe.fromNullable(closing)
        .filter((marker) => marker.text === closingMarker(ticket))
        .map((close) => block.lines.slice(open.index + 1, close.index).join("\n")),
    );
};

/** Every verdict the region states for a review, in the order it states them, with emphasis and code marks ignored. */
export const statedVerdicts = (region: string): readonly string[] =>
  [...region.replaceAll("*", "").replaceAll("`", "").matchAll(STATED_VERDICT)].flatMap((match) => Maybe.values([Maybe.fromNullable(match[1])])).map((verdict) => verdict.toLowerCase());

/**
 * The block's verdict is a pass: it states at least one verdict and every verdict it states is a
 * pass. faff posts one terminal block that opens with `Review: <signal>` (faff-graft/SKILL.md line
 * 351) and only `pass` may go on to a pull request (line 353), so a block that also says a review
 * failed, or that the final verdict was anything else, is not the block of a build that may merge.
 * The Python scorer accepted any block in which the word "passed" followed "review" anywhere.
 */
export const statesPass = (region: string): boolean => {
  const verdicts = statedVerdicts(region);
  return verdicts.length > 0 && verdicts.every((verdict) => IS_PASS.test(verdict));
};
