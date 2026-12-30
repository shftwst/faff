// Writes a document as indented JSON for a person to read, with a Maybe written as its value or as null.

import { Nothing, Some } from "../../../kernel/maybe.ts";

const maybeAsNullable = (_key: string, value: unknown): unknown => {
  if (value instanceof Some) return value.value;
  if (value instanceof Nothing) return null;
  return value;
};

export const indentedJson = (document: unknown): string => `${JSON.stringify(document, maybeAsNullable, 2)}\n`;
