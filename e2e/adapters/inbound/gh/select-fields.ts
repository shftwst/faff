// `--json a,b` prints only the fields a and b of each object, as the real gh does. The Python forge
// ignored the list and printed every field, which let a caller read a field it had not asked for.

import type { DocumentValue } from "../../../domain/wire/document.ts";
import { Nothing, Some } from "../../../kernel/maybe.ts";

const isList = (value: DocumentValue): value is readonly DocumentValue[] => Array.isArray(value);

/**
 * The object with only the named fields, or each object of a list so. A field the stand-in does not
 * hold is left out, where the real gh would print it.
 */
export const selectFields = (value: DocumentValue, fields: readonly string[]): DocumentValue => {
  if (isList(value)) return value.map((item) => selectFields(item, fields));
  if (typeof value !== "object" || value instanceof Some || value instanceof Nothing) return value;
  return Object.fromEntries(Object.entries(value).filter(([field]) => fields.includes(field)));
};
