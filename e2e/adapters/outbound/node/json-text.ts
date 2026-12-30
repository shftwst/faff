// Writes a document as the JSON text of a state file: indented, with a Maybe written as its value or as null.

import { Nothing, Some } from "../../../kernel/maybe.ts";

const maybeAsNullable = (_key: string, value: unknown): unknown => {
  if (value instanceof Some) return value.value;
  if (value instanceof Nothing) return null;
  return value;
};

export const jsonText = (document: unknown): string => `${JSON.stringify(document, maybeAsNullable, 2)}\n`;
