// A run's name starts with the UTC time it began, as 20261231T090000Z, and ends with -pr<N> when
// it checked a pull request. Times in a name sort as text, so a window is cut by comparing names.

import { Maybe } from "../../kernel/maybe.ts";

const STAMP = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z/;
const PULL_REQUEST = /-pr(\d+)$/;

export const STAMP_LENGTH = 16;

const pad = (value: number, width: number): string => String(value).padStart(width, "0");

export const stampOf = (epochMs: number): string => {
  const at = new Date(epochMs);
  return `${pad(at.getUTCFullYear(), 4)}${pad(at.getUTCMonth() + 1, 2)}${pad(at.getUTCDate(), 2)}T${pad(at.getUTCHours(), 2)}${pad(at.getUTCMinutes(), 2)}${pad(at.getUTCSeconds(), 2)}Z`;
};

/** When a run began, in milliseconds since the Unix epoch, from its name. Nothing when the name does not start with a real time. */
export const startOf = (runName: string): Maybe<number> =>
  Maybe.fromNullable(STAMP.exec(runName)).andThen((match) => {
    const [year, month, day, hour, minute, second] = match.slice(1).map(Number);
    const epochMs = Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second));
    return stampOf(epochMs) === runName.slice(0, STAMP_LENGTH) ? Maybe.some(epochMs) : Maybe.nothing();
  });

/** The pull request a run checked, from its name. */
export const pullRequestOf = (runName: string): Maybe<string> => Maybe.fromNullable(PULL_REQUEST.exec(runName)).andThen((match) => Maybe.fromNullable(match[1]));

export const runNameOf = (stamp: string, pullRequest: Maybe<string>): string => pullRequest.match({ some: (number) => `${stamp}-pr${number}`, nothing: () => stamp });

export const DAY_MS = 86_400_000;

/** 2026-12-31 */
export const dateOf = (epochMs: number): string => new Date(epochMs).toISOString().slice(0, 10);

/** 2026-12-31T09:00:00+00:00, to the second. */
export const secondOf = (epochMs: number): string => `${new Date(Math.floor(epochMs / 1000) * 1000).toISOString().slice(0, 19)}+00:00`;

/** 09:00:00 */
export const timeOfDay = (epochMs: number): string => new Date(epochMs).toISOString().slice(11, 19);

/** The day of the week in UTC: 1 is Monday and 7 is Sunday. */
export const weekdayOf = (epochMs: number): number => ((new Date(epochMs).getUTCDay() + 6) % 7) + 1;

/** The ISO 8601 week a time falls in, as 2026-W53. The week's year is that of its Thursday. */
export const isoWeekOf = (epochMs: number): string => {
  const thursday = epochMs + (4 - weekdayOf(epochMs)) * DAY_MS;
  const year = new Date(thursday).getUTCFullYear();
  const week = Math.floor((thursday - Date.UTC(year, 0, 1)) / (7 * DAY_MS)) + 1;
  return `${year}-W${pad(week, 2)}`;
};
