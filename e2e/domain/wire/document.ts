// A JSON document as data: the fields a record has when it is saved in a state file or sent in an
// answer. Turning a document into text is an adapter's job. A value that may be absent is a Maybe,
// which an adapter writes as JSON null.

import type { Nothing, Some } from "../../kernel/maybe.ts";

/** A Maybe, spelled as its two classes because a type alias cannot refer to itself through another alias. */
export type DocumentValue = string | number | boolean | Some<DocumentValue> | Nothing<DocumentValue> | readonly DocumentValue[] | Document;

export interface Document {
  readonly [field: string]: DocumentValue;
}
