// The options that say how an answer is to be printed, read from the command's arguments. The
// command parser has already refused any option the command does not have.

import { Maybe } from "../../../kernel/maybe.ts";

export interface Presentation {
  /** The fields named by `--json`: only these are printed. */
  readonly jsonFields: Maybe<readonly string[]>;
  /** The filter named by `--jq` or `-q`, which the answer is passed through. */
  readonly jqFilter: Maybe<string>;
  /** Whether the HTTP status line of a contents read is printed before the answer (`gh api -i`). */
  readonly statusLine: boolean;
}

/** The value of an option written as `--name value`, `-n value` or `--name=value`. */
const valueOf = (args: readonly string[], long: string, ...short: readonly string[]): Maybe<string> => {
  const inline = Maybe.fromNullable(args.find((arg) => arg.startsWith(`${long}=`))).map((arg) => arg.slice(long.length + 1));
  const at = args.findIndex((arg) => arg === long || short.includes(arg));
  return inline.orElse(() => (at < 0 ? Maybe.nothing() : Maybe.fromNullable(args[at + 1])));
};

export const presentationOf = (args: readonly string[]): Presentation => ({
  jsonFields: valueOf(args, "--json").map((list) => list.split(",").filter((field) => field !== "")),
  jqFilter: valueOf(args, "--jq", "-q"),
  // FAFF-1504: faff's merge gate asks for the status line with `gh api -I`. The real gh has no -I
  // and refuses it, and so does this stand-in (the parser does), so the gate's probe fails here as it would for a user.
  statusLine: args[0] === "api" && args.some((arg) => arg === "-i" || arg === "--include" || arg === "--include=true"),
});
