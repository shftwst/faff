// Writes a value as JSON text the way Python's json.dumps does by default: a space after each comma
// and colon, and every character outside printable ASCII as a \u escape. The Python fakes answered
// in this form, and an agent reads the text, so the form is kept for stored runs to stay comparable.

import { Nothing, Some } from "../../../kernel/maybe.ts";

const NOT_PRINTABLE_ASCII = /[\u007f-￿]/g;

const text = (value: string): string => JSON.stringify(value).replace(NOT_PRINTABLE_ASCII, (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`);

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === "object" && value !== null;

/** A Maybe is written as its value, or as null. So is anything JSON cannot hold. */
export const pythonJson = (value: unknown): string => {
  if (value instanceof Some) return pythonJson(value.value);
  if (value instanceof Nothing) return "null";
  if (typeof value === "string") return text(value);
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (Array.isArray(value)) return `[${value.map(pythonJson).join(", ")}]`;
  if (isRecord(value)) {
    const members = Object.entries(value)
      .filter(([, member]) => member !== undefined)
      .map(([key, member]) => `${text(key)}: ${pythonJson(member)}`);
    return `{${members.join(", ")}}`;
  }
  return "null";
};
