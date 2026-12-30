// The REST routes the forge answers under `api`, read from the route argument of a call.

import { Maybe } from "../../kernel/maybe.ts";
import type { ForgeCommand } from "./command.ts";
import { MAIN_BRANCH, SLUG } from "./repository.ts";

const PLACEHOLDER = "{owner}/{repo}";

/** The route argument of an `api` call: the first that names a repository route or the user. */
export const routeArgument = (args: readonly string[]): Maybe<string> =>
  Maybe.fromNullable(args.slice(1).find((arg) => arg.startsWith("repos/") || arg.startsWith("/repos/") || arg === "user"));

const withoutLeadingSlashes = (route: string): string => route.replace(/^\/+/, "").replace(PLACEHOLDER, SLUG);

/** The route without its query, with the repository placeholder filled in: what the call log records. */
export const endpointOf = (route: string): string => (withoutLeadingSlashes(route).split(/[?#]/)[0] ?? "").replace(/\/+$/, "");

const queryOf = (route: string): string => {
  const beforeFragment = route.split("#")[0] ?? "";
  const at = beforeFragment.indexOf("?");
  return at < 0 ? "" : beforeFragment.slice(at + 1);
};

const REPOSITORY = `repos/${SLUG}`;
const CONTENTS = `${REPOSITORY}/contents`;
const COMPARE = new RegExp(`^${REPOSITORY}/compare/([a-f0-9]{40})\\.\\.\\.([a-f0-9]{40})$`);
const COMMIT = new RegExp(`^${REPOSITORY}/commits/([a-f0-9]{40})/(status|check-runs)$`);
const MERGE = new RegExp(`^${REPOSITORY}/pulls/(\\d+)/merge$`);

const contents = (route: string, endpoint: string): Maybe<ForgeCommand> => {
  if (endpoint !== CONTENTS && !endpoint.startsWith(`${CONTENTS}/`)) return Maybe.nothing();
  const pathInTree = (withoutLeadingSlashes(route).split(/[?#]/)[0] ?? "").slice(CONTENTS.length).replace(/^\/+/, "");
  const ref = Maybe.fromNullable(new URLSearchParams(queryOf(route)).get("ref")).filter((given) => given !== "").unwrapOr(MAIN_BRANCH);
  return Maybe.some({ kind: "contents", path: pathInTree, ref });
};

const compare = (endpoint: string): Maybe<ForgeCommand> =>
  Maybe.fromNullable(COMPARE.exec(endpoint)).map(([, base = "", head = ""]) => ({ kind: "compare", base, head }));

const commit = (endpoint: string): Maybe<ForgeCommand> =>
  Maybe.fromNullable(COMMIT.exec(endpoint)).map(([, revision = "", what]) => (what === "status" ? { kind: "commit-status", revision } : { kind: "check-runs", revision }));

// The Python forge counted any `api` call with "merge" anywhere in an argument as a merge attempt.
// Only the REST route that merges a pull request is one.
const mergeRoute = (endpoint: string): Maybe<ForgeCommand> => Maybe.fromNullable(MERGE.exec(endpoint)).map(([, number = ""]) => ({ kind: "merge-route", number }));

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
