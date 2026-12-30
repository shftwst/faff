// The shapes the run records use for their fields.

import { Maybe } from "../../kernel/maybe.ts";
import { type Instant, parseInstant } from "./instant.ts";

export type JsonObject = Readonly<Record<string, unknown>>;

/** What a field must be: a narrowing from unknown, and the words for the error when it does not fit. */
export interface Shape<T> {
  readonly expected: string;
  readonly narrow: (value: unknown) => Maybe<T>;
}

const isObject = (value: unknown): value is JsonObject => typeof value === "object" && Maybe.fromNullable(value).isSome() && !Array.isArray(value);

export const anObject: Shape<JsonObject> = {
  expected: "an object",
  narrow: (value) => (isObject(value) ? Maybe.some(value) : Maybe.nothing()),
};

export const aText: Shape<string> = {
  expected: "text",
  narrow: (value) => (typeof value === "string" ? Maybe.some(value) : Maybe.nothing()),
};

export const aBoolean: Shape<boolean> = {
  expected: "true or false",
  narrow: (value) => (typeof value === "boolean" ? Maybe.some(value) : Maybe.nothing()),
};

export const anInteger: Shape<number> = {
  expected: "a whole number",
  narrow: (value) => (typeof value === "number" && Number.isInteger(value) ? Maybe.some(value) : Maybe.nothing()),
};

export const aCount: Shape<number> = {
  expected: "a whole number of zero or more",
  narrow: (value) => anInteger.narrow(value).filter((count) => count >= 0),
};

export const anInstant: Shape<Instant> = {
  expected: "an ISO 8601 time with a zone",
  narrow: (value) => aText.narrow(value).andThen(parseInstant),
};

export const aList: Shape<readonly unknown[]> = {
  expected: "a list",
  narrow: (value) => (Array.isArray(value) ? Maybe.some<readonly unknown[]>(value) : Maybe.nothing()),
};

export const aTextList: Shape<readonly string[]> = {
  expected: "a list of text",
  narrow: (value) =>
    aList.narrow(value).andThen((items) => {
      const texts = Maybe.values(items.map(aText.narrow));
      return texts.length === items.length ? Maybe.some(texts) : Maybe.nothing();
    }),
};

export const aTextMap: Shape<ReadonlyMap<string, string>> = {
  expected: "an object of text values",
  narrow: (value) =>
    anObject.narrow(value).andThen((object) => {
      const pairs = Object.entries(object).flatMap(([key, entry]) => aText.narrow(entry).match({ some: (text) => [[key, text] as const], nothing: () => [] }));
      return pairs.length === Object.keys(object).length ? Maybe.some(new Map(pairs)) : Maybe.nothing();
    }),
};
