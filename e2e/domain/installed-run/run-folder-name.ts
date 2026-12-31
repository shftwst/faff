// The name of a run folder when the operator names none: the mode and the time the run began, to the microsecond.

import type { Mode } from "../scenario/mode.ts";
import { timestampOf } from "../time/timestamp.ts";

/** For example sequential-20261230T101500123456Z. */
export const runFolderName = (mode: Mode, epochMs: number): string => {
  const utc = timestampOf(epochMs).replace(/\+00:00$/, "");
  const toTheMicrosecond = utc.includes(".") ? utc : `${utc}.000000`;
  return `${mode}-${toTheMicrosecond.replace(/[-:.]/g, "")}Z`;
};
