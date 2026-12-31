// Reading the records the daily suite pools: files written by other programs, and by earlier
// versions of this one, whose fields may be absent. Each reader says what an absent field means.

import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import { type JsonObject, type Shape, aList, aText, anObject } from "../json/shapes.ts";

export const aNumber: Shape<number> = {
  expected: "a number",
  narrow: (value) => (typeof value === "number" && Number.isFinite(value) ? Maybe.some(value) : Maybe.nothing()),
};

export const at = <T>(object: JsonObject, name: string, shape: Shape<T>): Maybe<T> => Maybe.fromNullable(object[name]).andThen(shape.narrow);

export const textAt = (object: JsonObject, name: string): Maybe<string> => at(object, name, aText);

export const numberAt = (object: JsonObject, name: string): Maybe<number> => at(object, name, aNumber);

/** The object in a field, and an empty one when the field is absent or holds anything else. */
export const objectAt = (object: JsonObject, name: string): JsonObject => at(object, name, anObject).unwrapOr({});

/** The objects in a list field. Anything else in the list is left out. */
export const objectsAt = (object: JsonObject, name: string): readonly JsonObject[] => Maybe.values(at(object, name, aList).unwrapOr([]).map(anObject.narrow));

export const textsAt = (object: JsonObject, name: string): readonly string[] => Maybe.values(at(object, name, aList).unwrapOr([]).map(aText.narrow));

/** Whether a JSON value counts as true the way the Python suite counted it: absent, false, 0, "" and an empty list or object do not. */
export const truthy = (value: unknown): boolean => {
  if (Array.isArray(value)) return value.length > 0;
  return anObject.narrow(value).match({ some: (object) => Object.keys(object).length > 0, nothing: () => Boolean(value) });
};

/** The object a text holds as JSON, or Nothing when it is not JSON or not an object. */
export const objectIn = (text: string): Maybe<JsonObject> =>
  Result.attempt<unknown>(() => JSON.parse(text))
    .toMaybe()
    .andThen(anObject.narrow);

/** The objects of a file that holds one JSON document on each line. A line that is not a JSON object is left out and counted. */
export const objectsInLines = (text: string): { readonly rows: readonly JsonObject[]; readonly unreadable: number } => {
  const lines = text.split("\n").filter((line) => line.trim() !== "");
  const rows = Maybe.values(lines.map(objectIn));
  return { rows, unreadable: lines.length - rows.length };
};

/** A value that may be absent as a list of one or none, for use with flatMap. */
export const present = <T>(maybe: Maybe<T>): readonly T[] => (maybe.isSome() ? [maybe.value] : []);

export const sum = (numbers: readonly number[]): number => numbers.reduce((total, number) => total + number, 0);

export const byText = (left: string, right: string): number => (left < right ? -1 : left > right ? 1 : 0);

export const sortedTexts = (texts: Iterable<string>): readonly string[] => [...new Set(texts)].toSorted(byText);

/** The items under each key, in the order they came. Keys keep the order they were first seen in. */
export const groupedBy = <T>(items: readonly T[], keyOf: (item: T) => string): ReadonlyMap<string, readonly T[]> => {
  const groups = new Map<string, T[]>();
  for (const item of items) groups.set(keyOf(item), [...Maybe.fromNullable(groups.get(keyOf(item))).unwrapOr([]), item]);
  return groups;
};
