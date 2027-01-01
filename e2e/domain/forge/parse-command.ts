// Turns the arguments of one call into a command, or says why the stand-in does not answer them.
// Every option is checked against the options the real gh has for that command (gh 2.104.0).

import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import type { BodySource, ForgeCommand, Invocation, ListedState, MergeStrategy } from "./command.ts";
import { commandForRoute, endpointOf, routeArgument } from "./endpoint.ts";
import type { ForgeError } from "./forge-error.ts";
import { selectionOf } from "./graphql-selection.ts";
import { inheritedQueryCommand, inheritedQueryOf, keyed } from "./inherited-anchor-query.ts";
import { type OptionSpec, type Options, flag, notModelled, notModelledValued, readOptions, valued } from "./options.ts";
import { MAIN_BRANCH, OWNER, REPOSITORY_NAME, SLUG } from "./repository.ts";

const unsupported = (args: readonly string[]): ForgeError => ({ kind: "unsupported-operation", arguments: args.slice(0, 3) });
const notModelledHere = (what: string): ForgeError => ({ kind: "not-modelled", what });

const REPO = valued("--repo", "-R");
const PRINTING: readonly OptionSpec[] = [valued("--json"), valued("--jq", "-q"), notModelledValued("--template", "-t"), notModelled("--web", "-w")];

const API: readonly OptionSpec[] = [
  flag("--include", "-i"),
  valued("--jq", "-q"),
  // Every answer of the stand-in is one page, so asking for all pages changes nothing.
  flag("--paginate"),
  valued("--raw-field", "-f"),
  valued("--field", "-F"),
  valued("--method", "-X"),
  notModelledValued("--header", "-H"),
  notModelledValued("--template", "-t"),
  notModelledValued("--preview", "-p"),
  notModelledValued("--input"),
  notModelledValued("--hostname"),
  notModelledValued("--cache"),
  notModelled("--slurp"),
  notModelled("--silent"),
  notModelled("--verbose"),
];
const REPO_VIEW: readonly OptionSpec[] = [...PRINTING, notModelledValued("--branch", "-b")];
const AUTH_STATUS: readonly OptionSpec[] = [notModelledValued("--hostname", "-h"), notModelled("--show-token", "-t"), notModelled("--active", "-a"), notModelledValued("--json"), notModelledValued("--jq", "-q")];
const PR_VIEW: readonly OptionSpec[] = [...PRINTING, REPO, notModelled("--comments", "-c")];
const PR_LIST: readonly OptionSpec[] = [
  ...PRINTING,
  REPO,
  valued("--state", "-s"),
  valued("--head", "-H"),
  valued("--base", "-B"),
  valued("--search", "-S"),
  valued("--limit", "-L"),
  notModelledValued("--app"),
  notModelledValued("--assignee", "-a"),
  notModelledValued("--author", "-A"),
  notModelledValued("--label", "-l"),
  notModelled("--draft", "-d"),
];
// The one check is always finished and always required, so watching and narrowing to required checks change nothing.
const PR_CHECKS: readonly OptionSpec[] = [...PRINTING, REPO, flag("--watch"), valued("--interval", "-i"), flag("--required"), flag("--fail-fast")];
const PR_READY: readonly OptionSpec[] = [REPO, notModelled("--undo")];
const PR_CREATE: readonly OptionSpec[] = [
  REPO,
  valued("--title", "-t"),
  valued("--body", "-b"),
  valued("--body-file", "-F"),
  valued("--head", "-H"),
  valued("--base", "-B"),
  flag("--draft", "-d"),
  ...[["--assignee", "-a"], ["--label", "-l"], ["--milestone", "-m"], ["--project", "-p"], ["--reviewer", "-r"], ["--template", "-T"], ["--recover"]].map((names) => notModelledValued(...names)),
  ...[["--dry-run"], ["--editor", "-e"], ["--fill", "-f"], ["--fill-first"], ["--fill-verbose"], ["--no-maintainer-edit"], ["--web", "-w"]].map((names) => notModelled(...names)),
];
const PR_MERGE: readonly OptionSpec[] = [
  REPO,
  flag("--squash", "-s"),
  flag("--merge", "-m"),
  flag("--delete-branch", "-d"),
  valued("--match-head-commit"),
  // The fixture repository does not allow a rebase merge.
  notModelled("--rebase", "-r"),
  notModelled("--admin"),
  notModelled("--auto"),
  notModelled("--disable-auto"),
  notModelledValued("--author-email", "-A"),
  notModelledValued("--body", "-b"),
  notModelledValued("--body-file", "-F"),
  notModelledValued("--subject", "-t"),
];

/** The stand-in serves one repository, so a command may name that one and no other. */
const inThisRepository = (options: Options): Result<Options, ForgeError> =>
  options.value("--repo").match({
    nothing: () => Result.ok(options),
    some: (named) => (named === SLUG ? Result.ok(options) : Result.err(notModelledHere(`a repository other than ${SLUG} (--repo ${named})`))),
  });

const GRAPHQL_VARIABLES: readonly string[] = ["query", "number", "owner", "repo"];

/** The call posts one query: it is not paginated and its method is POST. */
const postedOnce = (options: Options): Result<Options, ForgeError> => {
  if (options.has("--paginate")) return Result.err({ kind: "option-not-modelled", command: "api graphql", option: "--paginate" });
  if (options.value("--method").unwrapOr("POST").toUpperCase() !== "POST") return Result.err(notModelledHere("gh api graphql with a method other than POST"));
  return Result.ok(options);
};

/** One pull request by number, with whatever of it the query selects. */
const landing = (options: Options, fields: readonly string[]): Result<ForgeCommand, ForgeError> => {
  const stray = Maybe.fromNullable(fields.find((field) => !GRAPHQL_VARIABLES.some((key) => field.startsWith(`${key}=`))));
  if (stray.isSome()) return Result.err(notModelledHere(`the GraphQL variable in ${stray.value}`));
  const posted = postedOnce(options);
  if (posted.isErr()) return Result.err(posted.error);
  if (!["{owner}", OWNER].includes(keyed(fields, "owner").unwrapOr(OWNER)) || !["{repo}", REPOSITORY_NAME].includes(keyed(fields, "repo").unwrapOr(REPOSITORY_NAME)))
    return Result.err(notModelledHere(`a GraphQL query about a repository other than ${SLUG}`));
  return Result.struct({
    selection: keyed(fields, "query")
      .toResult(() => notModelledHere("gh api graphql without a query"))
      .andThen((query) => selectionOf(query).mapErr(notModelledHere)),
    number: keyed(fields, "number")
      .filter((text) => /^\d+$/.test(text))
      .toResult(() => notModelledHere("a GraphQL query without a whole number in its number variable")),
  }).map(({ selection, number }): ForgeCommand => ({ kind: "landing-query", number, selection }));
};

/** The GraphQL call: one of the merge gate's four reads of an inherited anchor, or else a pull request by number. */
const graphql = (options: Options): Result<ForgeCommand, ForgeError> => {
  const fields = [...options.values("--raw-field"), ...options.values("--field")];
  return keyed(fields, "query")
    .andThen(inheritedQueryOf)
    .match({
      some: (query) => postedOnce(options).andThen(() => inheritedQueryCommand(query, fields)),
      nothing: () => landing(options, fields),
    });
};

const rest = (route: string, options: Options, args: readonly string[]): Result<ForgeCommand, ForgeError> => {
  if (options.values("--raw-field").length + options.values("--field").length > 0) return Result.err(notModelledHere("request fields on a REST route (gh would send them as a POST)"));
  const method = options.value("--method").unwrapOr("GET").toUpperCase();
  // The merge route is refused whatever the method, and the refusal counts as a merge attempt. Every other route is a read.
  return commandForRoute(route)
    .toResult(() => unsupported(args))
    .andThen((command) => (method === "GET" || command.kind === "merge-route" ? Result.ok(command) : Result.err(notModelledHere(`gh api with the method ${method}`))));
};

/** The real gh takes exactly one endpoint. */
const api = (args: readonly string[]): Result<ForgeCommand, ForgeError> =>
  readOptions("api", args.slice(1), API).andThen((options) =>
    Maybe.first(options.positionals)
      .filter(() => options.positionals.length === 1)
      .toResult(() => unsupported(args))
      .andThen((route) => (route === "graphql" ? graphql(options) : rest(route, options, args))),
  );

const bodySource = (options: Options): BodySource =>
  options.value("--body-file").match({
    some: (path): BodySource => (path === "-" ? { kind: "standard-input" } : { kind: "file", path }),
    nothing: (): BodySource => ({ kind: "inline", text: options.value("--body").unwrapOr("") }),
  });

/** The first argument that is not an option names the pull request. */
const selector = (options: Options): Maybe<string> => Maybe.first(options.positionals);

const LISTED_STATES: readonly ListedState[] = ["OPEN", "CLOSED", "MERGED", "ALL"];
const DEFAULT_LIMIT = 30;

const listedState = (options: Options): Result<ListedState, ForgeError> => {
  const given = options.value("--state").unwrapOr("open");
  return Maybe.fromNullable(LISTED_STATES.find((state) => state.toLowerCase() === given)).toResult(() => ({ kind: "invalid-state", given }));
};

const limit = (options: Options): Result<number, ForgeError> =>
  options.value("--limit").match({
    nothing: () => Result.ok(DEFAULT_LIMIT),
    some: (given) => (/^[1-9]\d*$/.test(given) ? Result.ok(Number(given)) : Result.err<ForgeError>({ kind: "invalid-limit", given })),
  });

const IN_TITLE = / in:title$/;

/** Only the search faff makes is modelled: words to find in the title. */
const titleWords = (options: Options): Result<Maybe<string>, ForgeError> =>
  options.value("--search").match({
    nothing: () => Result.ok(Maybe.nothing()),
    some: (search) => (IN_TITLE.test(search) ? Result.ok(Maybe.some(search.replace(IN_TITLE, ""))) : Result.err(notModelledHere(`--search other than "<text> in:title" (${search})`))),
  });

/** The real gh, when it cannot ask, needs the caller to choose how to merge. */
const strategy = (options: Options): Result<MergeStrategy, ForgeError> => {
  if (options.has("--squash") && options.has("--merge")) return Result.err(notModelledHere("a merge with both --squash and --merge"));
  if (!options.has("--squash") && !options.has("--merge")) return Result.err({ kind: "merge-strategy-required" });
  return Result.ok(options.has("--squash") ? "squash" : "merge");
};

const pullRequest = (args: readonly string[]): Result<ForgeCommand, ForgeError> => {
  const read = (specs: readonly OptionSpec[]): Result<Options, ForgeError> => readOptions(args.slice(0, 2).join(" "), args.slice(2), specs).andThen(inThisRepository);
  switch (args[1]) {
    case "create":
      return read(PR_CREATE).map((options) => ({
        kind: "pr-create",
        head: options.value("--head"),
        base: options.value("--base").unwrapOr(MAIN_BRANCH),
        title: options.value("--title"),
        body: bodySource(options),
        isDraft: options.has("--draft"),
      }));
    case "list":
      return read(PR_LIST).andThen((options) =>
        Result.struct({ state: listedState(options), titleWords: titleWords(options), limit: limit(options) }).map((found) => ({ kind: "pr-list", head: options.value("--head"), base: options.value("--base"), ...found })),
      );
    case "view":
      return read(PR_VIEW).map((options) => ({ kind: "pr-view", selector: selector(options) }));
    case "ready":
      return read(PR_READY).map((options) => ({ kind: "pr-ready", selector: selector(options) }));
    case "checks":
      return read(PR_CHECKS).map((options) => ({ kind: "pr-checks", selector: selector(options), asJson: options.value("--json").isSome() }));
    case "merge":
      return read(PR_MERGE).andThen((options) =>
        strategy(options).map((chosen) => ({ kind: "pr-merge", selector: selector(options), matchHeadCommit: options.value("--match-head-commit"), strategy: chosen, deleteBranch: options.has("--delete-branch") })),
      );
    default:
      return Result.err(unsupported(args));
  }
};

const repositoryView = (args: readonly string[]): Result<ForgeCommand, ForgeError> =>
  readOptions("repo view", args.slice(2), REPO_VIEW).andThen((options) =>
    selector(options)
      .filter((named) => named !== SLUG)
      .match({
        some: (named) => Result.err(notModelledHere(`a repository other than ${SLUG} (${named})`)),
        nothing: () => Result.ok<ForgeCommand, ForgeError>({ kind: "repository-view" }),
      }),
  );

export const parseCommand = (args: readonly string[]): Result<ForgeCommand, ForgeError> => {
  const group = Maybe.fromNullable(args[0]).unwrapOr("");
  const action = Maybe.fromNullable(args[1]).unwrapOr("");
  if (group === "auth" && action === "status") return readOptions("auth status", args.slice(2), AUTH_STATUS).map(() => ({ kind: "auth-status" }));
  if (group === "repo" && action === "view") return repositoryView(args);
  if (group === "api") return api(args);
  if (group === "pr") return pullRequest(args);
  return Result.err(unsupported(args));
};

export const invocationOf = (args: readonly string[]): Invocation => ({
  operation: args.slice(0, 2),
  endpoint: args[0] === "api" ? routeArgument(args).map(endpointOf).filter((endpoint) => endpoint !== "") : Maybe.nothing(),
});
