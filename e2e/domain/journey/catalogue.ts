// Every scripted journey, in the order they are reported.

import type { Journey } from "./journey.ts";
import { OVERLAPPING_RUNS } from "./journeys/overlapping-runs.ts";

export const JOURNEYS: readonly Journey[] = [...OVERLAPPING_RUNS];
