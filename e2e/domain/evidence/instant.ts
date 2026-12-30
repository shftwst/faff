// A moment in a run record, as seconds since the Unix epoch. Records carry ISO 8601 text with a zone.

import { Maybe } from "../../kernel/maybe.ts";
import { type Shape, aText } from "../json/shapes.ts";

export type Instant = number;

const ISO_WITH_ZONE = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:[.,](\d{1,6})\d*)?)?(?:Z|([+-])(\d{2}):?(\d{2})(?::\d{2})?)$/;

/** Nothing when the text is not a time, or names no zone. */
export const parseInstant = (text: string): Maybe<Instant> =>
  Maybe.fromNullable(ISO_WITH_ZONE.exec(text.trim())).map((match) => {
    const [, year = "", month = "", day = "", hour = "", minute = "", second = "0", fraction = "", sign = "+", zoneHours = "0", zoneMinutes = "0"] = match;
    const utcSeconds = Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second)) / 1000;
    const zoneSeconds = (sign === "-" ? -1 : 1) * (Number(zoneHours) * 3600 + Number(zoneMinutes) * 60);
    return utcSeconds - zoneSeconds + (fraction === "" ? 0 : Number(`0.${fraction}`));
  });

export const anInstant: Shape<Instant> = {
  expected: "an ISO 8601 time with a zone",
  narrow: (value) => aText.narrow(value).andThen(parseInstant),
};
