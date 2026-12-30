// The command line of the tracker program: the one thing it must be told is where its state is.

import path from "node:path";
import type { RunFile } from "../../../application/ports/outbound/run-store.ts";
import { Result } from "../../../kernel/result.ts";

export const TRACKER_USAGE = "usage: fake-tracker --state <tracker.json>\nServes the fake tracker as an MCP server on standard input and output.\n";

/** The state file named by `--state`, or the usage text. */
export const stateFileFrom = (args: readonly string[]): Result<RunFile, string> => {
  const [flag = "", statePath = "", ...extra] = args;
  if (flag !== "--state" || statePath === "" || extra.length > 0) return Result.err(TRACKER_USAGE);
  const absolute = path.resolve(statePath);
  return Result.ok({ runFolder: path.dirname(absolute), path: path.basename(absolute) });
};
