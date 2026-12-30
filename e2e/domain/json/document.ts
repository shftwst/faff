// A JSON document as data: the fields a record has when it is saved in a file or sent in an answer.
// A value that may be absent is a Maybe, which json-text.ts writes as JSON null. This is the one
// type for JSON that has been read or is about to be written; JSON straight from a parser is
// `unknown`, and a JsonObject (shapes.ts) until a parser has read its fields.

import type { Nothing, Some } from "../../kernel/maybe.ts";

/** A Maybe, spelled as its two classes because a type alias cannot refer to itself through another alias. */
export type DocumentValue = string | number | boolean | Some<DocumentValue> | Nothing<DocumentValue> | readonly DocumentValue[] | Document;

export interface Document {
  readonly [field: string]: DocumentValue;
}

/** Tells a list from the other values a document can hold. */
export const isList = (value: DocumentValue): value is readonly DocumentValue[] => Array.isArray(value);
