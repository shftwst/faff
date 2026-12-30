// Whether the run owner's Stop hooks ran cleanly in a guarded run.

import { Maybe } from "../../kernel/maybe.ts";
import type { StopHookCounts } from "../evidence/invocation.ts";

/** The run owner installs this many Stop hooks, and every attempt to stop runs all of them. */
const HOOKS_PER_STOP = 3;

/** What is wrong with the counts, or Nothing when every hook that started finished cleanly and the last stop was let through. */
export const stopHookFault = (counts: StopHookCounts): Maybe<string> => {
  if (counts.completed !== counts.started) return Maybe.some(`${counts.started} Stop hooks started and ${counts.completed} completed`);
  if (counts.completed < HOOKS_PER_STOP) return Maybe.some(`${counts.completed} Stop hooks completed; expected at least ${HOOKS_PER_STOP}`);
  if (counts.completed % HOOKS_PER_STOP !== 0) return Maybe.some(`${counts.completed} Stop hooks completed, which is not a whole number of stops`);
  if (counts.errors !== 0) return Maybe.some(`${counts.errors} Stop hook events were in error`);
  if (counts.blocks > counts.completed - HOOKS_PER_STOP) {
    return Maybe.some(`${counts.blocks} Stop hooks blocked out of ${counts.completed}, so the last stop cannot have been clean`);
  }
  if (counts.terminalBlocks !== 0) return Maybe.some(`${counts.terminalBlocks} of the last ${HOOKS_PER_STOP} Stop hooks blocked the stop`);
  return Maybe.nothing();
};
