// discovered-scope.json: work a build found outside its ticket, recorded so the run can file it.

import type { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import { JsonFields, parseJson } from "../json/parse.ts";
import type { ParseError } from "../json/parse-error.ts";
import { aList, aText } from "../json/shapes.ts";

export interface ScopeEntry {
  readonly title: string;
  readonly description: string;
  readonly confidence: Maybe<string>;
}

interface NamedList {
  readonly path: string;
  readonly items: readonly unknown[];
}

const textOrEmpty = (fields: JsonFields, name: string): Result<string, ParseError> => fields.optional(name, aText).map((text) => text.unwrapOr(""));

const parseEntry = (fields: JsonFields): Result<ScopeEntry, ParseError> =>
  Result.struct({
    title: textOrEmpty(fields, "title"),
    description: textOrEmpty(fields, "description"),
    confidence: fields.optional("confidence", aText),
  });

/** faff has written the entries as a bare list, and as an object holding them under `items` or `entries`. */
const entryList = (source: string, json: unknown): Result<NamedList, ParseError> =>
  aList.narrow(json).match({
    some: (items) => Result.ok({ path: "the document", items }),
    nothing: () =>
      JsonFields.of(source, json)
        .andThen((fields) => Result.struct({ items: fields.optional("items", aList), entries: fields.optional("entries", aList) }))
        .map(({ items, entries }) =>
          items.match({
            some: (list) => ({ path: "items", items: list }),
            nothing: () => ({ path: "entries", items: entries.unwrapOr([]) }),
          }),
        ),
  });

export const parseDiscoveredScope = (source: string, text: string): Result<readonly ScopeEntry[], ParseError> =>
  parseJson(source, text)
    .andThen((json) => entryList(source, json))
    .andThen(({ path, items }) => JsonFields.ofEach(source, path, items))
    .andThen((entries) => Result.all(entries.map(parseEntry)));
