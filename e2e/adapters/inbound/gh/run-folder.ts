// Where the forge finds the run it serves: the environment variable the fixture sets for the run.

import path from "node:path";
import { Maybe } from "../../../kernel/maybe.ts";
import type { Result } from "../../../kernel/result.ts";

export const RUN_FOLDER_VARIABLE = "QUAL_ARM";

export const RUN_FOLDER_USAGE = `gh (the faff test forge): ${RUN_FOLDER_VARIABLE} is not set. It must name the run folder the fixture built, which holds forge.json and origin.git.\n`;

// The Python forge failed with an uncaught error when the variable was missing. It is a usage error.
export const runFolderFrom = (environment: Readonly<Record<string, string | undefined>>): Result<string, string> =>
  Maybe.fromNullable(environment[RUN_FOLDER_VARIABLE])
    .filter((folder) => folder !== "")
    .map((folder) => path.resolve(folder))
    .toResult(() => RUN_FOLDER_USAGE);
