// What a journey's run says, once its known-fault mark is taken into account, and what a set of
// journeys says together.
//
// A run of a journey ends one of three ways: it held, it broke (faff did the wrong thing at a named
// step) or it was not run (it could not be set up, which says nothing about faff). The mark turns
// two of those into two more:
//
//   | the run            | no mark   | marked as waiting on a ticket                      |
//   | held               | held      | now-holds: the fault is fixed, the mark must go    |
//   | broke at the mark  | broken    | known-broken: the fault the ticket describes       |
//   | broke elsewhere    | broken    | broken: a second fault, which the mark does not cover |
//   | not run            | not-run   | not-run                                            |

import type { Maybe } from "../../kernel/maybe.ts";
import type { KnownFault } from "./journey.ts";

/** One expectation faff did not meet: the step, what faff was held to, and what was seen. */
export interface Failure {
  readonly step: string;
  readonly claim: string;
  readonly seen: string;
}

/** How a run ended, without the reason a run that was not run carries. */
export type Ended = { readonly kind: "held" } | { readonly kind: "broken"; readonly step: string } | { readonly kind: "not-run" };

export const STATUSES = ["held", "known-broken", "broken", "now-holds", "not-run"] as const;

export type Status = (typeof STATUSES)[number];

export const statusOf = (waitsOn: Maybe<KnownFault>, ended: Ended): Status => {
  if (ended.kind === "not-run") return "not-run";
  if (ended.kind === "held") return waitsOn.isSome() ? "now-holds" : "held";
  return waitsOn.filter((fault) => fault.step === ended.step).isSome() ? "known-broken" : "broken";
};

/**
 * `passed`: every journey held or broke only where a ticket says it will. `broken`: faff did the
 * wrong thing somewhere, or a marked fault is fixed and its mark is still there. `could-not-run`:
 * nothing is known to be wrong, and at least one journey could not be set up.
 */
export type SuiteVerdict = "passed" | "broken" | "could-not-run";

export const suiteVerdict = (statuses: readonly Status[]): SuiteVerdict => {
  if (statuses.some((status) => status === "broken" || status === "now-holds")) return "broken";
  return statuses.includes("not-run") ? "could-not-run" : "passed";
};

/** The line the suite fails with when a marked journey holds. */
export const staleMark = (journey: string, fault: KnownFault): string => `this journey is marked as waiting on ${fault.ticket} and now holds: remove the mark (${journey})`;
