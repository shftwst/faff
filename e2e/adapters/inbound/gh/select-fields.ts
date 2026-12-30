// `--json a,b` prints only the fields a and b of each object, as the real gh does. The Python forge
// ignored the list and printed every field, which let a caller read a field it had not asked for.
// The fields have been checked before (json-fields.ts), so each one is there to select.

import type { SelectedField } from "../../../domain/forge/graphql-selection.ts";
import { type DocumentValue, isList } from "../../../domain/json/document.ts";
import { Maybe, Nothing, Some } from "../../../kernel/maybe.ts";

/** The object with only the named fields, or each object of a list so. */
export const selectFields = (value: DocumentValue, fields: readonly string[]): DocumentValue => {
  if (isList(value)) return value.map((item) => selectFields(item, fields));
  if (typeof value !== "object" || value instanceof Some || value instanceof Nothing) return value;
  return Object.fromEntries(Object.entries(value).filter(([field]) => fields.includes(field)));
};

/** The part of a document a GraphQL selection asks for: at each level only the fields selected, in the order asked. */
export const selectTree = (value: DocumentValue, fields: readonly SelectedField[]): DocumentValue => {
  if (fields.length === 0) return value;
  if (isList(value)) return value.map((item) => selectTree(item, fields));
  if (value instanceof Some) return Maybe.some(selectTree(value.value, fields));
  if (typeof value !== "object" || value instanceof Nothing) return value;
  return Object.fromEntries(
    fields.flatMap((field): readonly (readonly [string, DocumentValue])[] => Maybe.fromNullable(value[field.name]).match({ some: (inner) => [[field.name, selectTree(inner, field.fields)]], nothing: () => [] })),
  );
};
