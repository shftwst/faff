// JSON whose layout this harness does not fix (an agent's usage figures, a tool's inputs), carried
// as a document value: read once from unknown input, and written back as it was.

import { Maybe, Nothing, Some } from "../../kernel/maybe.ts";
import { type JsonObject, anObject } from "../evidence/shapes.ts";
import type { Document, DocumentValue } from "../wire/document.ts";

const isList = (value: DocumentValue): value is readonly DocumentValue[] => Array.isArray(value);

export const documentOf = (object: JsonObject): Document => Object.fromEntries(Object.entries(object).map(([key, value]) => [key, documentValueOf(value)]));

/** A JSON null, and anything JSON cannot hold, becomes Nothing. */
export const documentValueOf = (value: unknown): DocumentValue => {
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return value;
  if (Array.isArray(value)) return value.map(documentValueOf);
  return anObject.narrow(value).match<DocumentValue>({ some: documentOf, nothing: () => new Nothing<DocumentValue>() });
};

/** The field of a document, when the value is itself a document that has it. */
export const fieldOf = (value: DocumentValue, name: string): Maybe<DocumentValue> => {
  if (value instanceof Some || value instanceof Nothing || typeof value !== "object" || isList(value)) return Maybe.nothing();
  return Maybe.fromNullable(value[name]);
};

/** The fields of a value that is a document, and none for any other value. */
export const fieldsOf = (value: DocumentValue): readonly (readonly [string, DocumentValue])[] => {
  if (value instanceof Some) return fieldsOf(value.value);
  if (value instanceof Nothing || typeof value !== "object" || isList(value)) return [];
  return Object.entries(value);
};

export const itemsOf = (value: DocumentValue): readonly DocumentValue[] => {
  if (value instanceof Some) return itemsOf(value.value);
  return typeof value === "object" && !(value instanceof Nothing) && isList(value) ? value : [];
};

export const textOf = (value: DocumentValue): Maybe<string> => {
  if (value instanceof Some) return textOf(value.value);
  return typeof value === "string" ? Maybe.some(value) : Maybe.nothing();
};

/** A whole number of zero or more. A boolean is never a count, and neither is a fraction. */
export const countOf = (value: DocumentValue): Maybe<number> => {
  if (value instanceof Some) return countOf(value.value);
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? Maybe.some(value) : Maybe.nothing();
};

export const compactJson = (value: DocumentValue): string => {
  if (value instanceof Some) return compactJson(value.value);
  if (value instanceof Nothing) return "null";
  if (typeof value !== "object") return JSON.stringify(value);
  if (isList(value)) return `[${value.map(compactJson).join(",")}]`;
  return `{${Object.entries(value)
    .map(([key, member]) => `${JSON.stringify(key)}:${compactJson(member)}`)
    .join(",")}}`;
};

/** A value as the text a pattern is matched against: text as it is, anything else as JSON, and an absent value as nothing at all. */
export const searchableText = (value: Maybe<DocumentValue>): string =>
  value.match({ nothing: () => "", some: (present) => textOf(present).unwrapOr(compactJson(present)) });

/** Applies `change` to every text in a value, keys included. */
export const mapText = (value: DocumentValue, change: (text: string) => string): DocumentValue => {
  if (value instanceof Some) return new Some(mapText(value.value, change));
  if (value instanceof Nothing) return value;
  if (typeof value === "string") return change(value);
  if (typeof value !== "object") return value;
  if (isList(value)) return value.map((item) => mapText(item, change));
  return Object.fromEntries(Object.entries(value).map(([key, member]) => [change(key), mapText(member, change)]));
};
