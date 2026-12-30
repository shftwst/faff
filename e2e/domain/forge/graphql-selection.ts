// The one GraphQL query the forge answers: a pull request of the repository by number. The query's
// selection is parsed, so the answer holds exactly the fields asked for, and a field the stand-in
// does not hold is refused by name.

import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";

export interface SelectedField {
  readonly name: string;
  /** Empty for a field with no selection of its own. */
  readonly fields: readonly SelectedField[];
}

interface Holds {
  readonly [field: string]: Holds;
}

const LEAF: Holds = {};
const REF: Holds = { name: LEAF, target: { oid: LEAF } };

/** What the stand-in can answer under `query { ... }`. */
const HELD: Holds = {
  repository: {
    nameWithOwner: LEAF,
    pullRequest: {
      number: LEAF, url: LEAF, state: LEAF, title: LEAF, body: LEAF, isDraft: LEAF, createdAt: LEAF, mergedAt: LEAF,
      headRefName: LEAF, headRefOid: LEAF, baseRefName: LEAF, baseRefOid: LEAF,
      mergeStateStatus: LEAF, mergeable: LEAF, reviewDecision: LEAF,
      headRef: REF, baseRef: REF, mergeCommit: { oid: LEAF }, author: { login: LEAF },
    },
  },
};

/** The query cut into names, the spread, brackets and single marks. The pattern is made for each call, so no match position is shared between calls. */
const tokensOf = (query: string): readonly string[] => Maybe.fromNullable<readonly string[]>(query.match(/\.\.\.|[A-Za-z_][A-Za-z0-9_]*|[{}()]|[^\s{}()]/g)).unwrapOr([]);

/** The fields between a `{` and its `}`. `... on Type { }` adds its fields to those around it. Arguments are passed over. */
const parseSelection = (tokens: readonly string[]): Result<readonly SelectedField[], string> => {
  let at = 0;
  const next = (): string => Maybe.fromNullable(tokens[at]).unwrapOr("");
  const selection = (): Result<readonly SelectedField[], string> => {
    if (next() !== "{") return Result.err(`expected { and found ${next() === "" ? "the end of the query" : next()}`);
    at += 1;
    const fields: SelectedField[] = [];
    while (next() !== "}") {
      if (next() === "") return Result.err("a selection is not closed");
      if (next() === "...") {
        at += 3;
        const spread = selection();
        if (spread.isErr()) return spread;
        fields.push(...spread.value);
        continue;
      }
      const name = next();
      if (!/^[A-Za-z_]/.test(name)) return Result.err(`expected a field and found ${name}`);
      at += 1;
      if (next() === ":") return Result.err(`an alias (${name}:) is not supported`);
      if (next() === "(") while (next() !== ")" && next() !== "") at += 1;
      if (next() === ")") at += 1;
      if (next() !== "{") {
        fields.push({ name, fields: [] });
        continue;
      }
      const inner = selection();
      if (inner.isErr()) return inner;
      fields.push({ name, fields: inner.value });
    }
    at += 1;
    return Result.ok(fields);
  };
  // The operation's name and its variable definitions come before the first selection.
  while (next() !== "{" && next() !== "") at = next() === "(" && tokens.includes(")", at) ? tokens.indexOf(")", at) + 1 : at + 1;
  return selection();
};

const checkHeld = (fields: readonly SelectedField[], held: Holds, path: string): Result<readonly SelectedField[], string> => {
  for (const field of fields) {
    const here = `${path}${field.name}`;
    const inner = Object.hasOwn(held, field.name) ? Maybe.fromNullable(held[field.name]) : Maybe.nothing<Holds>();
    if (inner.isNothing()) return Result.err(`the GraphQL field ${here}`);
    const isLeaf = Object.keys(inner.value).length === 0;
    if (isLeaf !== (field.fields.length === 0)) return Result.err(`the GraphQL field ${here} ${isLeaf ? "with a selection" : "without a selection"}`);
    const below = checkHeld(field.fields, inner.value, `${here}.`);
    if (below.isErr()) return below;
  }
  return Result.ok(fields);
};

/** The fields a query selects, or what about it the stand-in does not support. */
export const selectionOf = (query: string): Result<readonly SelectedField[], string> => {
  if (!/^\s*query\b/.test(query)) return Result.err("a GraphQL operation other than a query");
  return parseSelection(tokensOf(query))
    .mapErr((detail) => `this GraphQL query (${detail})`)
    .andThen((fields) => checkHeld(fields, HELD, ""));
};

/** Whether the selection asks for the field at this path, such as ["repository", "pullRequest", "headRef"]. */
export const selects = (fields: readonly SelectedField[], path: readonly string[]): boolean => {
  const [name, ...rest] = path;
  return fields.some((field) => field.name === name && (rest.length === 0 || selects(field.fields, rest)));
};
