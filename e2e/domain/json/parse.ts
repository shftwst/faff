// Reading JSON text into typed values. A parser asks a JsonFields for each field by name and
// shape, and gets back a Result whose error names the source and the field.

import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import type { ParseError } from "./parse-error.ts";
import { type JsonObject, type Shape, aList, anObject } from "./shapes.ts";
import { messageOf } from "../../kernel/thrown.ts";

export const parseJson = (source: string, text: string): Result<unknown, ParseError> =>
  Result.attempt<unknown>(() => JSON.parse(text)).mapErr((thrown) => ({ kind: "not-json", source, detail: messageOf(thrown) }));

export type FieldsParser<T> = (fields: JsonFields) => Result<T, ParseError>;

/** The fields of a JSON document held as text. */
export const parseDocument = (source: string, text: string): Result<JsonFields, ParseError> => parseJson(source, text).andThen((json) => JsonFields.of(source, json));

export class JsonFields {
  readonly #source: string;
  readonly #path: string;
  readonly #object: JsonObject;

  private constructor(source: string, path: string, object: JsonObject) {
    this.#source = source;
    this.#path = path;
    this.#object = object;
    Object.freeze(this);
  }

  /** The fields of a whole document, which must be an object. */
  static of(source: string, json: unknown): Result<JsonFields, ParseError> {
    return JsonFields.#at(source, "", json);
  }

  /** The fields of each item of a list of objects. `path` names the list in errors. */
  static ofEach(source: string, path: string, items: readonly unknown[]): Result<readonly JsonFields[], ParseError> {
    return Result.all(items.map((item, index) => JsonFields.#at(source, `${path}[${index}]`, item)));
  }

  static #at(source: string, path: string, value: unknown): Result<JsonFields, ParseError> {
    return anObject
      .narrow(value)
      .map((object) => new JsonFields(source, path, object))
      .toResult(() => ({ kind: "wrong-type", source, field: path === "" ? "the document" : path, expected: anObject.expected }));
  }

  required<T>(name: string, shape: Shape<T>): Result<T, ParseError> {
    return this.optional(name, shape).andThen((value) => value.toResult(() => this.#missing(name)));
  }

  /** Nothing when the field is absent or null. A field that is present in the wrong shape is still an error. */
  optional<T>(name: string, shape: Shape<T>): Result<Maybe<T>, ParseError> {
    return Maybe.fromNullable(this.#object[name]).match({
      nothing: () => Result.ok(Maybe.nothing()),
      some: (value) => shape.narrow(value).map((narrowed) => Maybe.some(narrowed)).toResult(() => this.#wrongType(name, shape.expected)),
    });
  }

  /** A required nested object, read by `parse`. */
  child<T>(name: string, parse: FieldsParser<T>): Result<T, ParseError> {
    return this.optionalChild(name, parse).andThen((child) => child.toResult(() => this.#missing(name)));
  }

  optionalChild<T>(name: string, parse: FieldsParser<T>): Result<Maybe<T>, ParseError> {
    return Maybe.fromNullable(this.#object[name]).match({
      nothing: () => Result.ok(Maybe.nothing()),
      some: (value) => JsonFields.#at(this.#source, this.#pathTo(name), value).andThen(parse).map((child) => Maybe.some(child)),
    });
  }

  /** An optional field of an optional nested object: Nothing when either is absent. */
  optionalWithin<T>(child: string, name: string, shape: Shape<T>): Result<Maybe<T>, ParseError> {
    return this.optionalChild(child, (fields) => fields.optional(name, shape)).map((found) => found.andThen((value) => value));
  }

  /** A required list of objects, each read by `parse`. */
  children<T>(name: string, parse: FieldsParser<T>): Result<readonly T[], ParseError> {
    return this.required(name, aList).andThen((items) => this.#parseEach(name, items, parse));
  }

  /** A list of objects that is empty when the field is absent or null. */
  optionalChildren<T>(name: string, parse: FieldsParser<T>): Result<readonly T[], ParseError> {
    return this.optional(name, aList).andThen((items) => this.#parseEach(name, items.unwrapOr([]), parse));
  }

  /** A required object whose every value is an object, read by `parse` and kept under its key. */
  childrenByKey<T>(name: string, parse: FieldsParser<T>): Result<ReadonlyMap<string, T>, ParseError> {
    return this.child(name, (container) =>
      Result.all(Object.keys(container.#object).map((key) => container.child(key, parse).map((value) => [key, value] as const))).map((pairs) => new Map(pairs)),
    );
  }

  #parseEach<T>(name: string, items: readonly unknown[], parse: FieldsParser<T>): Result<readonly T[], ParseError> {
    return JsonFields.ofEach(this.#source, this.#pathTo(name), items).andThen((each) => Result.all(each.map(parse)));
  }

  #pathTo(name: string): string {
    return this.#path === "" ? name : `${this.#path}.${name}`;
  }

  #missing(name: string): ParseError {
    return { kind: "missing-field", source: this.#source, field: this.#pathTo(name) };
  }

  #wrongType(name: string, expected: string): ParseError {
    return { kind: "wrong-type", source: this.#source, field: this.#pathTo(name), expected };
  }
}
