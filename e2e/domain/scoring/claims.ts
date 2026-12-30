// How long each ticket was claimed in the tracker, from the move to In Progress to the hand-off
// for review or the move to Done. Overlapping claims show how many builds ran at once.

import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import type { Instant } from "../evidence/instant.ts";
import type { Issue, Tracker } from "../evidence/tracker.ts";
import { acknowledged } from "./tracker-reads.ts";

export interface Claim {
  readonly from: Instant;
  readonly until: Instant;
}

const CLAIMED = "In Progress";
const HANDED_OFF: ReadonlySet<string> = new Set(["In Review", "Done"]);

/** The error says which end of the claim the tracker's log does not show. */
export const claimOf = (tracker: Tracker, issue: Issue): Result<Claim, string> => {
  const moves = acknowledged(tracker)
    .filter((operation) => operation.tool === "update_issue" && operation.resultId.unwrapOr("") === issue.id)
    .flatMap((operation) => operation.arguments.status.match({ some: (status) => [{ status, at: operation.at }], nothing: () => [] }));
  const claimedAt = moves.findIndex((move) => move.status === CLAIMED);
  const claim = Maybe.fromNullable(moves[claimedAt]);
  const handOff = Maybe.fromNullable(moves.slice(claimedAt + 1).find((move) => HANDED_OFF.has(move.status)));
  if (claim.isNothing()) return Result.err(`was never moved to ${CLAIMED}`);
  if (handOff.isNothing()) return Result.err(`was moved to ${CLAIMED} and never to In Review or Done`);
  if (handOff.value.at <= claim.value.at) return Result.err("was handed off no later than it was claimed");
  return Result.ok({ from: claim.value.at, until: handOff.value.at });
};

/** The most claims open at one moment. A claim that ends at the instant another starts does not overlap it. */
export const peakClaims = (claims: readonly Claim[]): number => {
  const changes = claims
    .flatMap((claim) => [
      { at: claim.from, change: 1 },
      { at: claim.until, change: -1 },
    ])
    .toSorted((a, b) => a.at - b.at || a.change - b.change);
  return changes.reduce((state, { change }) => ({ open: state.open + change, peak: Math.max(state.peak, state.open + change) }), { open: 0, peak: 0 }).peak;
};
