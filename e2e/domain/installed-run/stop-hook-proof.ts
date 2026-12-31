// The proof a guarded run leaves that the Stop checks ran: counts of the hook events in the
// session, and nothing the hooks printed. The scorer judges the counts (domain/scoring/stop-hooks.ts).

import { unreachable } from "../../kernel/defect.ts";
import type { StopHookCounts } from "../evidence/invocation.ts";
import type { SessionEntry, StopHookEvent } from "../session/session-entry.ts";
import { STOP_CHECKS } from "./run-guard.ts";

interface Tally {
  readonly started: ReadonlySet<string>;
  readonly finished: ReadonlySet<string>;
  readonly errors: number;
  /** For each hook that finished with a readable decision, in order: whether it blocked the stop. */
  readonly blocked: readonly boolean[];
}

const EMPTY: Tally = { started: new Set(), finished: new Set(), errors: 0, blocked: [] };

const withErrors = (tally: Tally, errors: number): Tally => ({ ...tally, errors: tally.errors + errors });
const inError = (tally: Tally): Tally => withErrors(tally, 1);

const afterStart = (tally: Tally, hookId: string): Tally => ({ ...(tally.started.has(hookId) ? inError(tally) : tally), started: new Set([...tally.started, hookId]) });

/** A hook that finishes must have started and not finished before, exit cleanly, and either say nothing or block. */
const afterFinish = (tally: Tally, hookId: string, event: StopHookEvent): Tally => {
  if (!tally.started.has(hookId) || tally.finished.has(hookId)) return inError(tally);
  const finished = { ...withErrors(tally, event.endedCleanly ? 0 : 1), finished: new Set([...tally.finished, hookId]) };
  switch (event.decision) {
    case "missing":
    case "unreadable":
      return inError(finished);
    case "other":
      return { ...inError(finished), blocked: [...finished.blocked, false] };
    case "silent":
      return { ...finished, blocked: [...finished.blocked, false] };
    case "block":
      return { ...finished, blocked: [...finished.blocked, true] };
    default:
      return unreachable(event.decision, "afterFinish");
  }
};

const counted = (tally: Tally, event: StopHookEvent): Tally =>
  event.hookId.match({
    nothing: () => inError(tally),
    some: (hookId) => (event.phase === "started" ? afterStart(tally, hookId) : afterFinish(tally, hookId, event)),
  });

const blocks = (decisions: readonly boolean[]): number => decisions.filter((blocked) => blocked).length;

/** Counts the Stop hook events of one session. Events of any other session, such as a worker's, are left out. */
export const stopHookCounts = (entries: readonly SessionEntry[], sessionId: string): StopHookCounts => {
  const ours = entries.flatMap((entry) => (entry.kind === "stop-hook" && entry.sessionId.map((id) => id === sessionId).unwrapOr(false) ? [entry] : []));
  const tally = ours.reduce(counted, EMPTY);
  return {
    started: tally.started.size,
    completed: tally.finished.size,
    errors: tally.errors,
    blocks: blocks(tally.blocked),
    terminalBlocks: blocks(tally.blocked.slice(-STOP_CHECKS.length)),
  };
};
