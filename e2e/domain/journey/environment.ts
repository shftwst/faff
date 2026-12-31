// The environment every program of a journey is started with. It is built from nothing, so no
// variable of the machine running the journeys reaches faff: not the operator's git settings, not a
// FAFF_ or CLAUDE_ variable of a session the journeys were started from.

import { runEnvironment } from "../scenario/run-environment.ts";
import { SEED_IDENTITY } from "../scenario/wave-repository.ts";

/** `hostPath` is where git, node and jq are found. The journey's own `bin` folder comes first, and a fault's folder before that. */
export const journeyEnvironment = (folder: string, hostPath: string, pathFront: readonly string[]): ReadonlyMap<string, string> =>
  new Map([
    ...runEnvironment({ runFolder: folder, worktrees: `${folder}/worktrees` }, SEED_IDENTITY),
    ["PATH", [...pathFront, `${folder}/bin`, hostPath].join(":")],
    ["HOME", `${folder}/home`],
    ["TMPDIR", `${folder}/tmp`],
    ["LANG", "C.UTF-8"],
    ["TZ", "UTC"],
    ["NO_COLOR", "1"],
  ]);
