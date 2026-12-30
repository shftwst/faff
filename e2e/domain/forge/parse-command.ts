// Turns the arguments of one call into a command, or says the stand-in does not answer them.

import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import { fieldValue, flagValue, hasFlag } from "../command-line/flags.ts";
import type { BodySource, ForgeCommand, Invocation } from "./command.ts";
import { commandForRoute, endpointOf, routeArgument } from "./endpoint.ts";
import type { ForgeError } from "./forge-error.ts";
import { MAIN_BRANCH } from "./repository.ts";

const unsupported = (args: readonly string[]): ForgeError => ({ kind: "unsupported-operation", arguments: args.slice(0, 3) });

/** faff's landing query asks for one pull request by number, with the live tips of its base and head branches. */
const landingQuery = (args: readonly string[]): Result<ForgeCommand, ForgeError> => {
  const query = fieldValue(args, "query=").filter((text) => text.startsWith("query FaffLanding(") && text.includes("baseRef{") && text.includes("headRef{"));
  const number = fieldValue(args, "number=").filter((text) => /^\d+$/.test(text));
  return query.andThen(() => number).map((found): ForgeCommand => ({ kind: "landing-query", number: found })).toResult(() => ({ kind: "not-the-landing-query" }));
};

const api = (args: readonly string[]): Result<ForgeCommand, ForgeError> => {
  if (args[1] === "graphql") return landingQuery(args);
  return routeArgument(args).andThen(commandForRoute).toResult(() => unsupported(args));
};

const bodySource = (args: readonly string[]): BodySource =>
  flagValue(args, "--body-file", "-F").match({
    some: (path): BodySource => (path === "-" ? { kind: "standard-input" } : { kind: "file", path }),
    nothing: (): BodySource => ({ kind: "inline", text: flagValue(args, "--body", "-b").unwrapOr("") }),
  });

/** The third argument names the pull request, unless it is a flag. */
const selector = (args: readonly string[]): Maybe<string> => Maybe.fromNullable(args[2]).filter((arg) => !arg.startsWith("-"));

const pullRequest = (args: readonly string[]): Result<ForgeCommand, ForgeError> => {
  switch (args[1]) {
    case "create":
      return Result.ok({
        kind: "pr-create",
        head: flagValue(args, "--head", "-H"),
        base: flagValue(args, "--base", "-B").unwrapOr(MAIN_BRANCH),
        title: flagValue(args, "--title", "-t"),
        body: bodySource(args),
        isDraft: hasFlag(args, "--draft"),
      });
    case "list":
      return Result.ok({ kind: "pr-list", state: flagValue(args, "--state", "-s").unwrapOr("open").toUpperCase(), head: flagValue(args, "--head", "-H"), base: flagValue(args, "--base", "-B") });
    case "view":
      return Result.ok({ kind: "pr-view", selector: selector(args) });
    case "ready":
      return Result.ok({ kind: "pr-ready", selector: selector(args) });
    case "checks":
      return Result.ok({ kind: "pr-checks", selector: selector(args), asJson: hasFlag(args, "--json") });
    case "merge":
      return Result.ok({
        kind: "pr-merge",
        selector: selector(args),
        matchHeadCommit: flagValue(args, "--match-head-commit"),
        strategy: hasFlag(args, "--squash") ? "squash" : "merge",
        deleteBranch: hasFlag(args, "--delete-branch"),
      });
    default:
      return Result.err(unsupported(args));
  }
};

export const parseCommand = (args: readonly string[]): Result<ForgeCommand, ForgeError> => {
  const [group = "", action = ""] = args;
  if (group === "auth" && action === "status") return Result.ok({ kind: "auth-status" });
  if (group === "repo" && action === "view") return Result.ok({ kind: "repository-view" });
  if (group === "api") return api(args);
  if (group === "pr") return pullRequest(args);
  return Result.err(unsupported(args));
};

export const invocationOf = (args: readonly string[]): Invocation => ({
  operation: args.slice(0, 2),
  endpoint: args[0] === "api" ? routeArgument(args).map(endpointOf).filter((endpoint) => endpoint !== "") : Maybe.nothing(),
});
