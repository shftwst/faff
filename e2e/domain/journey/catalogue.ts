// Every scripted journey, in the order they are reported.

import type { Journey } from "./journey.ts";
import { DISPATCH } from "./journeys/dispatch.ts";
import { MERGE_GATE } from "./journeys/merge-gate.ts";
import { OVERLAPPING_RUNS } from "./journeys/overlapping-runs.ts";
import { PREP } from "./journeys/prep.ts";
import { PULL_REQUEST_MERGE } from "./journeys/pull-request-merge.ts";
import { PULL_REQUEST } from "./journeys/pull-request.ts";
import { RUN_LEDGER } from "./journeys/run-ledger.ts";

export const JOURNEYS: readonly Journey[] = [...OVERLAPPING_RUNS, ...MERGE_GATE, ...DISPATCH, ...RUN_LEDGER, ...PREP, ...PULL_REQUEST, ...PULL_REQUEST_MERGE];
