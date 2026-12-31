// Whether a tracker comment is a posted spec for a ticket.

import { Maybe } from "../../kernel/maybe.ts";
import type { TicketKey } from "../scenario/ticket.ts";
import { renderedLines } from "./markdown.ts";

const HEADING = /^(#{1,6})\s+(.*)/;
const DONE_HEADING = /^(?:(?:\d+\.\s+)?DONE\b|definition of done\s*$|acceptance (?:checks|criteria)\b)/i;
const TWO_WORDS = /[\p{L}\p{N}_]+.*\s+.*[\p{L}\p{N}_]+/u;
const STAMP_OR_QUOTE = /^\s*(?:confidence:|>)/i;

const escapeForPattern = (text: string): string => text.replace(/[.*+?^${}()|[\]\\-]/g, "\\$&");

/** The stamp faff's prep writes: a quoted "Spec:" line with high confidence that names the ticket as where the full spec is. */
const hasStamp = (lines: readonly string[], ticket: TicketKey): boolean => {
  const stamp = new RegExp(`^> Spec:\\s+\\S+.*\\bconfidence:\\s*high\\b.*\\bFull spec on\\s+.+?\\s+${escapeForPattern(ticket)}\\.(?:\\s|$)`, "i");
  return lines.some((line) => stamp.test(line));
};

interface SectionState {
  /** The heading level of the definition-of-done section the scan is inside. */
  readonly doneLevel: Maybe<number>;
  readonly populated: boolean;
}

const afterHeading = (state: SectionState, level: number, title: string): SectionState => {
  const staysInside = state.doneLevel.map((doneLevel) => level > doneLevel).unwrapOr(false);
  if (staysInside) return state;
  return { doneLevel: DONE_HEADING.test(title) ? Maybe.some(level) : Maybe.nothing(), populated: state.populated };
};

const afterLine = (state: SectionState, line: string): SectionState => {
  const isContent = state.doneLevel.isSome() && TWO_WORDS.test(line) && !STAMP_OR_QUOTE.test(line);
  return isContent ? { doneLevel: state.doneLevel, populated: true } : state;
};

/** A definition-of-done or acceptance section, subsections included, that holds at least one line of words. */
const hasPopulatedDoneSection = (lines: readonly string[]): boolean =>
  lines.reduce<SectionState>(
    (state, line) =>
      Maybe.fromNullable(HEADING.exec(line)).match({
        some: (heading) => afterHeading(state, Maybe.fromNullable(heading[1]).unwrapOr("").length, Maybe.fromNullable(heading[2]).unwrapOr("")),
        nothing: () => afterLine(state, line),
      }),
    { doneLevel: Maybe.nothing(), populated: false },
  ).populated;

/** Only what sits outside code fences counts. */
export const isSpecComment = (body: string, ticket: TicketKey): boolean => {
  const lines = renderedLines(body);
  return hasStamp(lines, ticket) && hasPopulatedDoneSection(lines);
};
