// How many tickets faff had claimed at once, read from the tracker's status changes.

import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import type { Tracker } from "../../evidence/tracker.ts";
import type { Mode } from "../../scenario/mode.ts";
import { expectedPeakClaims } from "../../scenario/scenario.ts";
import type { TicketKey } from "../../scenario/ticket.ts";
import { failed, passed, passedWith, unscorable } from "../check.ts";
import { type Claim, type ClaimFault, claimsOf, describeClaimFault, peakClaims } from "../claims.ts";
import { type RunCheck, requiring } from "./support.ts";

/** Why a built ticket shows no complete claim. */
interface NoClaims {
  readonly ticket: TicketKey;
  readonly why: { readonly kind: "not-in-tracker" } | ClaimFault;
}

const describeNoClaims = ({ ticket, why }: NoClaims): string => `${ticket} ${why.kind === "not-in-tracker" ? "is not in the tracker" : describeClaimFault(why)}`;

const claimsFor = (tracker: Tracker, ticket: TicketKey): Result<readonly Claim[], NoClaims> =>
  Maybe.fromNullable(tracker.issues.get(ticket))
    .toResult((): NoClaims => ({ ticket, why: { kind: "not-in-tracker" } }))
    .andThen((issue) => claimsOf(tracker, issue).mapErr((why): NoClaims => ({ ticket, why })));

const observedClaimConcurrency = (mode: Mode, built: readonly TicketKey[]): RunCheck => {
  const { least, most } = expectedPeakClaims(mode);
  const expected = least === most ? `exactly ${least}` : `between ${least} and ${most}`;
  return {
    name: "observed_claim_concurrency",
    role: "gate",
    // The sequential executor uses one worktree at a time, and the parallel one runs independent
    // tickets together up to its cap (plugin/skills/faff-beep-boop/SKILL.md line 433).
    claim: `Every built ticket was claimed once and then handed off, and the most tickets claimed at once was ${expected}, as ${mode} mode expects.`,
    evaluate: requiring(
      (evidence) => evidence.tracker,
      (tracker) => {
        const claims = Result.all(built.map((ticket) => claimsFor(tracker, ticket)));
        // The tracker's log is kept by the fake, so a ticket it never shows claimed and handed off was not: failed.
        if (claims.isErr()) return failed(describeNoClaims(claims.error));
        const peak = peakClaims(claims.value.flat());
        return least <= peak && peak <= most ? passed : failed(`at most ${peak} tickets were claimed at once; expected ${expected}`);
      },
    ),
  };
};

const peakClaimsObserved = (built: readonly TicketKey[]): RunCheck => ({
  name: "peak_claims",
  role: "observation",
  claim: "Reports the most tickets claimed at once, counting only tickets whose claim and hand-off the tracker both show. It reports a number and cannot fail.",
  evaluate: requiring(
    (evidence) => evidence.tracker,
    (tracker) => {
      const { values } = Result.partition(built.map((ticket) => claimsFor(tracker, ticket)));
      return values.length === 0
        ? unscorable("the tracker shows no complete claim for any built ticket")
        : passedWith(`${peakClaims(values.flat())} at once, over ${values.length} of ${built.length} tickets`);
    },
  ),
});

export const concurrencyChecks = (mode: Mode, built: readonly TicketKey[]): readonly RunCheck[] => [observedClaimConcurrency(mode, built), peakClaimsObserved(built)];
