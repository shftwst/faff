// How long each ticket was claimed in the tracker, from each move to In Progress to the hand-off
// for review or the move to Done that follows it. Overlapping claims show how many builds ran at once.

import { unreachable } from "../../kernel/defect.ts";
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

interface Move {
  readonly status: string;
  readonly at: Instant;
}

/** What is wrong with a ticket's moves between statuses. */
export type ClaimFault =
  | { readonly kind: "reclaimed-after-hand-off" }
  | { readonly kind: "handed-off-no-later-than-claimed" }
  | { readonly kind: "never-handed-off" }
  | { readonly kind: "never-claimed" };

export const describeClaimFault = (fault: ClaimFault): string => {
  switch (fault.kind) {
    case "reclaimed-after-hand-off":
      return `was moved back to ${CLAIMED} after it had been handed off`;
    case "handed-off-no-later-than-claimed":
      return "was handed off no later than it was claimed";
    case "never-handed-off":
      return `was moved to ${CLAIMED} and never to In Review or Done`;
    case "never-claimed":
      return `was never moved to ${CLAIMED}`;
    default:
      return unreachable(fault, "describeClaimFault");
  }
};

interface ClaimScan {
  readonly open: Maybe<Instant>;
  readonly handedOff: boolean;
  readonly claims: readonly Claim[];
  readonly fault: Maybe<ClaimFault>;
}

const afterMove = (scan: ClaimScan, move: Move): ClaimScan => {
  if (scan.fault.isSome()) return scan;
  if (move.status === CLAIMED) {
    // A ticket's status only moves forward: once handed off it never goes back to In Progress
    // (plugin/skills/faff-graft/SKILL.md line 179).
    if (scan.handedOff) return { ...scan, fault: Maybe.some<ClaimFault>({ kind: "reclaimed-after-hand-off" }) };
    return scan.open.isSome() ? scan : { ...scan, open: Maybe.some(move.at) };
  }
  if (!HANDED_OFF.has(move.status)) return scan;
  return scan.open.match({
    nothing: () => ({ ...scan, handedOff: true }),
    some: (from): ClaimScan =>
      move.at <= from
        ? { ...scan, fault: Maybe.some<ClaimFault>({ kind: "handed-off-no-later-than-claimed" }) }
        : { open: Maybe.nothing(), handedOff: true, claims: [...scan.claims, { from, until: move.at }], fault: scan.fault },
  });
};

/**
 * Every claim of the ticket the tracker's log shows. The Python scorer read only the first move to
 * In Progress and the first hand-off, so a ticket claimed a second time while another was in
 * progress went unseen.
 */
export const claimsOf = (tracker: Tracker, issue: Issue): Result<readonly Claim[], ClaimFault> => {
  const moves = acknowledged(tracker)
    .filter((operation) => operation.tool === "update_issue" && operation.resultId.unwrapOr("") === issue.id)
    .flatMap((operation) => operation.arguments.status.match({ some: (status): readonly Move[] => [{ status, at: operation.at }], nothing: () => [] }));
  const scan = moves.reduce<ClaimScan>(afterMove, { open: Maybe.nothing(), handedOff: false, claims: [], fault: Maybe.nothing() });
  if (scan.fault.isSome()) return Result.err(scan.fault.value);
  if (scan.open.isSome()) return Result.err({ kind: "never-handed-off" });
  return scan.claims.length === 0 ? Result.err({ kind: "never-claimed" }) : Result.ok(scan.claims);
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
