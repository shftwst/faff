// Which process a lock belongs to. A process id alone can be given out again after its process has
// ended, so the identity also carries when the process started, where the machine can say (Linux,
// through /proc). Where it cannot, the identity is the process id alone.

import { readFileSync } from "node:fs";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import { isRunning } from "./running-process.ts";

export interface ProcessIdentity {
  readonly processId: number;
  /** The kernel's start time of the process, in clock ticks since boot. Nothing where the machine does not give one. */
  readonly startedAt: Maybe<string>;
}

/** The 22nd field of /proc/<pid>/stat. The fields are counted from after the program's name, which may itself hold spaces and brackets. */
const startTimeOf = (processId: number): Maybe<string> =>
  Result.attempt(() => readFileSync(`/proc/${processId}/stat`, "utf8"))
    .toMaybe()
    .andThen((stat) => Maybe.fromNullable(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19]))
    .filter((ticks) => /^\d+$/.test(ticks));

export const thisProcess = (): ProcessIdentity => ({ processId: process.pid, startedAt: startTimeOf(process.pid) });

/**
 * Whether the process that had this identity is still running. A process with the same id that
 * started at another time is a different process, so the one asked about has ended.
 */
export const isStillRunning = (identity: ProcessIdentity): boolean => {
  if (!isRunning(identity.processId)) return false;
  const startedNow = startTimeOf(identity.processId);
  return identity.startedAt.isNothing() || startedNow.isNothing() || identity.startedAt.value === startedNow.value;
};
