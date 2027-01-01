// The four GraphQL queries faff's merge gate sends to find out whether a pull request inherited an
// evidence anchor from its base branch (plugin/skills/faff/bin/lib/merge-gate-inherited-anchor.ts).
// Each is recognised by its whole text, so the forge answers exactly the fields that text selects
// and refuses a query that differs in any way. This file reads the variables the call passes.

import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import type { CommitPath, ForgeCommand } from "./command.ts";
import type { ForgeError } from "./forge-error.ts";
import { OWNER, REPOSITORY_NAME, SLUG } from "./repository.ts";

const BASE_REF_FIELDS = "number baseRefName baseRef{name target{__typename ... on Commit{oid}}}";
const REBASE_REF_FIELD = "rebaseRef:ref(qualifiedName:$rebaseRef){target{__typename ... on Commit{oid}}}";

const BASE_REF_QUERY = "query FaffInheritedBase($owner:String!,$name:String!,$number:Int!){" +
  `repository(owner:$owner,name:$name){pullRequest(number:$number){${BASE_REF_FIELDS}}}}`;

const BASE_REF_STACKED_QUERY = "query FaffInheritedBaseStacked($owner:String!,$name:String!,$number:Int!,$rebaseRef:String!){" +
  `repository(owner:$owner,name:$name){pullRequest(number:$number){${BASE_REF_FIELDS}} ${REBASE_REF_FIELD}}}`;

const OBJECT_QUERY = "query FaffInheritedAnchor($owner:String!,$name:String!,$mergeBase:GitObjectID!,$expression:String!){" +
  "repository(owner:$owner,name:$name){mergeBase:object(oid:$mergeBase){__typename} anchor:object(expression:$expression){__typename}}}";

const OBJECT_STACKED_QUERY = "query FaffInheritedAnchorStacked($owner:String!,$name:String!,$mergeBase:GitObjectID!,$expression:String!,$rebaseExpression:String!){" +
  "repository(owner:$owner,name:$name){mergeBase:object(oid:$mergeBase){__typename} anchor:object(expression:$expression){__typename} rebaseAnchor:object(expression:$rebaseExpression){__typename}}}";

/** One of the four queries. `variables` are the ones its operation declares, and the call may pass no others. */
export interface InheritedQuery {
  /** `base` reads a pull request's base branch. `anchor` reads what a commit holds at a path. */
  readonly family: "base" | "anchor";
  /** Whether it also reads the branch, or the path on it, that the pull request is rebased onto. */
  readonly stacked: boolean;
  readonly variables: readonly string[];
}

const REPOSITORY_VARIABLES = ["query", "owner", "name"];

const KNOWN: ReadonlyMap<string, InheritedQuery> = new Map([
  [BASE_REF_QUERY, { family: "base", stacked: false, variables: [...REPOSITORY_VARIABLES, "number"] }],
  [BASE_REF_STACKED_QUERY, { family: "base", stacked: true, variables: [...REPOSITORY_VARIABLES, "number", "rebaseRef"] }],
  [OBJECT_QUERY, { family: "anchor", stacked: false, variables: [...REPOSITORY_VARIABLES, "mergeBase", "expression"] }],
  [OBJECT_STACKED_QUERY, { family: "anchor", stacked: true, variables: [...REPOSITORY_VARIABLES, "mergeBase", "expression", "rebaseExpression"] }],
]);

const squeezed = (text: string): string => text.replace(/\s+/g, " ").trim();

/** The query the text is, where only the spacing may differ. */
export const inheritedQueryOf = (query: string): Maybe<InheritedQuery> => Maybe.fromNullable(KNOWN.get(squeezed(query)));

const notModelledHere = (what: string): ForgeError => ({ kind: "not-modelled", what });

/** The value of the first `key=value` in the fields of a call. */
export const keyed = (fields: readonly string[], key: string): Maybe<string> => Maybe.fromNullable(fields.find((field) => field.startsWith(`${key}=`))).map((field) => field.slice(key.length + 1));

const variable = (fields: readonly string[], key: string): Result<string, ForgeError> => keyed(fields, key).toResult(() => notModelledHere(`a GraphQL query without its ${key} variable`));

const COMMIT_ID = /^[0-9a-f]{40}$/;
const COMMIT_PATH = /^([0-9a-f]{40}):([^\0\r\n]+)$/;
const BRANCH_PREFIX = "refs/heads/";

/** The call passes only variables the query declares, each once. */
const declared = (query: InheritedQuery, fields: readonly string[]): Result<readonly string[], ForgeError> => {
  const stray = Maybe.fromNullable(fields.find((field) => !query.variables.some((key) => field.startsWith(`${key}=`))));
  if (stray.isSome()) return Result.err(notModelledHere(`the GraphQL variable in ${stray.value}`));
  const twice = Maybe.fromNullable(query.variables.find((key) => fields.filter((field) => field.startsWith(`${key}=`)).length > 1));
  return twice.match({
    some: (key) => Result.err(notModelledHere(`the GraphQL variable ${key} given more than once`)),
    nothing: () => Result.ok(fields),
  });
};

/** The query is about the fixture repository, named as the merge gate names it, or by the placeholders gh fills in. */
const aboutThisRepository = (fields: readonly string[]): Result<readonly string[], ForgeError> =>
  Result.struct({ owner: variable(fields, "owner"), name: variable(fields, "name") }).andThen(({ owner, name }) =>
    ["{owner}", OWNER].includes(owner) && ["{repo}", REPOSITORY_NAME].includes(name) ? Result.ok(fields) : Result.err(notModelledHere(`a GraphQL query about a repository other than ${SLUG}`)),
  );

/** `<commit id>:<path>`, the expression that names a path in a commit's tree. The path is a name below the root, with no `.` or `..` in it. */
const commitPath = (key: string, text: string): Result<CommitPath, ForgeError> =>
  Maybe.fromNullable(COMMIT_PATH.exec(text))
    .andThen((found) => Maybe.fromNullable(found[1]).andThen((commit) => Maybe.fromNullable(found[2]).map((path): CommitPath => ({ commit, path }))))
    .filter(({ path }) => !path.split("/").some((part) => part === "." || part === ".."))
    .toResult(() => notModelledHere(`a GraphQL ${key} variable that is not "<40 hex commit id>:<path>" (${text})`));

const branchOf = (qualifiedName: string): Result<string, ForgeError> =>
  Maybe.some(qualifiedName)
    .filter((name) => name.startsWith(BRANCH_PREFIX) && name.length > BRANCH_PREFIX.length)
    .map((name) => name.slice(BRANCH_PREFIX.length))
    .toResult(() => notModelledHere(`a GraphQL rebaseRef variable that is not a branch (${BRANCH_PREFIX}<name>): ${qualifiedName}`));

const wholeNumber = (text: string): Result<string, ForgeError> => (/^\d+$/.test(text) ? Result.ok(text) : Result.err(notModelledHere("a GraphQL query without a whole number in its number variable")));

const commitId = (id: string): Result<string, ForgeError> =>
  COMMIT_ID.test(id) ? Result.ok(id) : Result.err(notModelledHere(`a GraphQL mergeBase variable that is not a 40 character commit id (${id})`));

const baseCommand = (query: InheritedQuery, fields: readonly string[]): Result<ForgeCommand, ForgeError> =>
  Result.struct({
    number: variable(fields, "number").andThen(wholeNumber),
    rebaseBranch: query.stacked ? variable(fields, "rebaseRef").andThen(branchOf).map((branch) => Maybe.some(branch)) : Result.ok<Maybe<string>, ForgeError>(Maybe.nothing()),
  }).map(({ number, rebaseBranch }): ForgeCommand => ({ kind: "inherited-base-query", number, rebaseBranch }));

const anchorCommand = (query: InheritedQuery, fields: readonly string[]): Result<ForgeCommand, ForgeError> =>
  Result.struct({
    mergeBase: variable(fields, "mergeBase").andThen(commitId),
    anchor: variable(fields, "expression").andThen((text) => commitPath("expression", text)),
    rebaseAnchor: query.stacked ? variable(fields, "rebaseExpression").andThen((text) => commitPath("rebaseExpression", text)).map((found) => Maybe.some(found)) : Result.ok<Maybe<CommitPath>, ForgeError>(Maybe.nothing()),
  }).map(({ mergeBase, anchor, rebaseAnchor }): ForgeCommand => ({ kind: "inherited-anchor-query", mergeBase, anchor, rebaseAnchor }));

/** The command a call of one of the four queries stands for, or why the forge refuses its variables. `fields` are the `key=value` of each `-f` and `-F`. */
export const inheritedQueryCommand = (query: InheritedQuery, fields: readonly string[]): Result<ForgeCommand, ForgeError> =>
  declared(query, fields)
    .andThen(aboutThisRepository)
    .andThen(() => (query.family === "base" ? baseCommand(query, fields) : anchorCommand(query, fields)));
