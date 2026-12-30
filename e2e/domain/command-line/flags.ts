// Reading flags out of the arguments of a command line, the simple way the harness needs.

import { Maybe } from "../../kernel/maybe.ts";

/** The argument that follows the first of `names`. */
export const flagValue = (args: readonly string[], ...names: readonly string[]): Maybe<string> => {
  const at = args.findIndex((arg, index) => names.includes(arg) && index < args.length - 1);
  return at < 0 ? Maybe.nothing() : Maybe.fromNullable(args[at + 1]);
};

export const hasFlag = (args: readonly string[], ...names: readonly string[]): boolean => args.some((arg) => names.includes(arg));

/** The first argument that starts with `prefix`, without the prefix: the value of a `key=value` field. */
export const fieldValue = (args: readonly string[], prefix: string): Maybe<string> =>
  Maybe.fromNullable(args.find((arg) => arg.startsWith(prefix))).map((arg) => arg.slice(prefix.length));

/** The arguments without a switch, wherever it stands. */
export const withoutFlag = (args: readonly string[], name: string): readonly string[] => args.filter((arg) => arg !== name);
