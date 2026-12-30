// The flags that say how an answer is to be printed, read from the command's arguments.

import { flagValue, hasFlag } from "../../../domain/command-line/flags.ts";
import type { Maybe } from "../../../kernel/maybe.ts";

export interface Presentation {
  /** The fields named by `--json`: only these are printed. */
  readonly jsonFields: Maybe<readonly string[]>;
  /** The filter named by `--jq` or `-q`, which the answer is passed through. */
  readonly jqFilter: Maybe<string>;
  /** Whether the HTTP status line of a contents read is printed before the answer. */
  readonly statusLine: boolean;
}

export const presentationOf = (args: readonly string[]): Presentation => ({
  jsonFields: flagValue(args, "--json").map((list) => list.split(",").filter((field) => field !== "")),
  jqFilter: flagValue(args, "--jq", "-q"),
  // FAFF-1504: the real gh rejects -I. faff's merge gate probes its anchor with `gh api -I`, and the
  // Python forge answered it as -i. That is kept until the gate is fixed, so the probe still works here.
  statusLine: hasFlag(args, "-i", "--include", "-I"),
});
