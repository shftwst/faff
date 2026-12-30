// A moment in a run record, as seconds since the Unix epoch. Records carry ISO 8601 text with a zone.

import { Maybe } from "../../kernel/maybe.ts";
import { type Shape, aText } from "../json/shapes.ts";

export type Instant = number;

const ISO_WITH_ZONE = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:[.,](\d{1,6})\d*)?)?(?:Z|([+-])(\d{2}):?(\d{2})(?::\d{2})?)$/;

const isSameMoment = (parts: readonly string[], date: Date): boolean => {
  const read = [date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate(), date.getUTCHours(), date.getUTCMinutes(), date.getUTCSeconds()];
  return parts.every((part, index) => Number(part) === read[index]);
};

/** Nothing when the text is not a time, names no zone, or names a date or time of day that does not exist. */
export const parseInstant = (text: string): Maybe<Instant> =>
  Maybe.fromNullable(ISO_WITH_ZONE.exec(text.trim())).map((match) => {
    // A group the text left out reads as the value that stands for it: no seconds, no fraction, the zone Z.
    const group = (index: number, whenLeftOut: string): string => Maybe.fromNullable(match[index]).unwrapOr(whenLeftOut);
    const [year, month, day, hour, minute] = [group(1, ""), group(2, ""), group(3, ""), group(4, ""), group(5, "")];
    const [second, fraction, sign, zoneHours, zoneMinutes] = [group(6, "0"), group(7, ""), group(8, "+"), group(9, "0"), group(10, "0")];
    const utcSeconds = Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second)) / 1000;
    const zoneSeconds = (sign === "-" ? -1 : 1) * (Number(zoneHours) * 3600 + Number(zoneMinutes) * 60);
    return { parts: [year, month, day, hour, minute, second], utcSeconds, instant: utcSeconds - zoneSeconds + (fraction === "" ? 0 : Number(`0.${fraction}`)) };
  })
    // Date.UTC rolls a date that is not on the calendar into the next month (30 February becomes
    // 2 March), and an hour of 25 into the next day. Such text names no moment, so it is refused.
    .filter(({ parts, utcSeconds }) => isSameMoment(parts, new Date(utcSeconds * 1000)))
    .map(({ instant }) => instant);

export const anInstant: Shape<Instant> = {
  expected: "an ISO 8601 time with a zone",
  narrow: (value) => aText.narrow(value).andThen(parseInstant),
};
