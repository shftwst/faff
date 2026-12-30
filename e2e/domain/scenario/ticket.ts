// A ticket is known by its tracker key, such as KIT-17.

export type TicketKey = string;

const escapeForPattern = (text: string): string => text.replace(/[.*+?^${}()|[\]\\-]/g, "\\$&");

// The Python scorer tested `key in text`, so KIT-210 counted as KIT-21. A key now matches only as a
// whole: no letter or digit before it, no digit after it.
export const mentionsTicket = (text: string, key: TicketKey): boolean =>
  new RegExp(`(?<![A-Za-z0-9])${escapeForPattern(key)}(?!\\d)`, "i").test(text);

export const mentionsAnyTicketOf = (text: string, team: string): boolean =>
  new RegExp(`\\b${escapeForPattern(team)}-\\d+\\b`, "i").test(text);
