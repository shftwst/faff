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
const STATES_PASS = /\b(?:review|verdict)\s*(?::|[-\u2013\u2014])?\s*pass(?:ed)?\b/i;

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

/** The region says the review or verdict passed, with emphasis and code marks ignored. */
export const statesPass = (region: string): boolean => STATES_PASS.test(region.replaceAll("*", "").replaceAll("`", ""));
