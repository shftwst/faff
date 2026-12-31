// The REST routes the forge answers under `api`, read from the route argument of a call.

import { Maybe } from "../../kernel/maybe.ts";
import type { ForgeCommand } from "./command.ts";
import { MAIN_BRANCH, SLUG } from "./repository.ts";

const PLACEHOLDER = "{owner}/{repo}";

/** The route argument of an `api` call, for the call log: the first that names a repository route or the user. */
export const routeArgument = (args: readonly string[]): Maybe<string> =>
  Maybe.fromNullable(args.slice(1).find((arg) => arg.startsWith("repos/") || arg.startsWith("/repos/") || arg === "user"));

const withoutLeadingSlashes = (route: string): string => route.replace(/^\/+/, "").replace(PLACEHOLDER, SLUG);

const withoutQuery = (route: string): string => route.replace(/[?#].*$/s, "");

/** The route without its query, with the repository placeholder filled in: what the call log records. */
export const endpointOf = (route: string): string => withoutQuery(withoutLeadingSlashes(route)).replace(/\/+$/, "");

const queryOf = (route: string): string => {
  const beforeFragment = route.replace(/#.*$/s, "");
  const at = beforeFragment.indexOf("?");
  return at < 0 ? "" : beforeFragment.slice(at + 1);
};

const REPOSITORY = `repos/${SLUG}`;
const CONTENTS = `${REPOSITORY}/contents`;
const COMPARE = new RegExp(`^${REPOSITORY}/compare/([a-f0-9]{40})\\.\\.\\.([a-f0-9]{40})$`);
const COMMIT = new RegExp(`^${REPOSITORY}/commits/([a-f0-9]{40})/(status|check-runs)$`);
const MERGE = new RegExp(`^${REPOSITORY}/pulls/(\\d+)/merge$`);

/** What a pattern captured, when it matched. */
const captured = (pattern: RegExp, text: string): Maybe<readonly string[]> => Maybe.fromNullable(pattern.exec(text)).map((match) => match.slice(1));

const capture = (captures: readonly string[], index: number): Maybe<string> => Maybe.fromNullable(captures[index]);

const contents = (route: string, endpoint: string): Maybe<ForgeCommand> => {
  if (endpoint !== CONTENTS && !endpoint.startsWith(`${CONTENTS}/`)) return Maybe.nothing();
  const pathInTree = withoutQuery(withoutLeadingSlashes(route)).slice(CONTENTS.length).replace(/^\/+/, "");
  const ref = Maybe.fromNullable(new URLSearchParams(queryOf(route)).get("ref")).filter((given) => given !== "").unwrapOr(MAIN_BRANCH);
  return Maybe.some({ kind: "contents", path: pathInTree, ref });
};

const compare = (endpoint: string): Maybe<ForgeCommand> =>
  captured(COMPARE, endpoint).andThen((found) => capture(found, 0).andThen((base) => capture(found, 1).map((head): ForgeCommand => ({ kind: "compare", base, head }))));

const commit = (endpoint: string): Maybe<ForgeCommand> =>
  captured(COMMIT, endpoint).andThen((found) =>
    capture(found, 0).andThen((revision) => capture(found, 1).map((what): ForgeCommand => (what === "status" ? { kind: "commit-status", revision } : { kind: "check-runs", revision }))),
  );

// The Python forge counted any `api` call with "merge" anywhere in an argument as a merge attempt.
// Only the REST route that merges a pull request is one.
const mergeRoute = (endpoint: string): Maybe<ForgeCommand> =>
  captured(MERGE, endpoint).andThen((found) => capture(found, 0).map((number): ForgeCommand => ({ kind: "merge-route", number })));

const fixedRoute = (endpoint: string): Maybe<ForgeCommand> => {
  if (endpoint === REPOSITORY) return Maybe.some({ kind: "repository-view" });
  if (endpoint === "user") return Maybe.some({ kind: "viewer" });
  if (endpoint === `${REPOSITORY}/rules/branches/${MAIN_BRANCH}`) return Maybe.some({ kind: "branch-rules" });
  return Maybe.nothing();
};

/** The command a route stands for, or Nothing for a route the forge does not answer. */
export const commandForRoute = (route: string): Maybe<ForgeCommand> => {
  const endpoint = endpointOf(route);
  return fixedRoute(endpoint)
    .orElse(() => contents(route, endpoint))
    .orElse(() => compare(endpoint))
    .orElse(() => commit(endpoint))
    .orElse(() => mergeRoute(endpoint));
};
