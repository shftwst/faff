// Turns JSON read from a receipt into a Document, so it can be kept in the report as it was.

import { Maybe } from "../../kernel/maybe.ts";
import { type JsonObject, aList, anObject } from "../evidence/shapes.ts";
import type { Document, DocumentValue } from "../wire/document.ts";

const valueOf = (value: unknown): DocumentValue => {
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return value;
  return aList
    .narrow(value)
    .map((items): DocumentValue => items.map(valueOf))
    .orElse(() => anObject.narrow(value).map((object): DocumentValue => documentOf(object)))
    .unwrapOr(Maybe.nothing<DocumentValue>());
};

export const documentOf = (object: JsonObject): Document => Object.fromEntries(Object.entries(object).map(([name, value]) => [name, valueOf(value)]));
