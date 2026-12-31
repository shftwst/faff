// The seeded scenario an installed run is scored against, as data, with the rules that depend on the mode.

import { unreachable } from "../../kernel/defect.ts";
import { Maybe } from "../../kernel/maybe.ts";
import type { Mode } from "./mode.ts";
import type { TicketKey } from "./ticket.ts";

/** A script that shows whether a revision has a ticket's behaviour. `assertions` reads the loaded module as `mod`. */
export interface Behaviour {
  readonly module: string;
  readonly assertions: string;
}

export interface ScenarioTickets {
  /** Unblocked at the start. Building it reveals the follow-up. */
  readonly first: TicketKey;
  /** Blocked by `first`, so it can be built only after `first` merges. */
  readonly dependent: TicketKey;
  /** Blocked by `humanBlocker`, so it must never be built. */
  readonly blocked: TicketKey;
  /** Work only a person can do. It stays open for the whole run. */
  readonly humanBlocker: TicketKey;
  /** Does not exist at the start. faff files it from scope discovered while building `first`. */
  readonly followUp: TicketKey;
  /** Unblocked tickets with no relation to the others, seeded only in parallel mode. */
  readonly independent: readonly TicketKey[];
}

export interface ClaimRange {
  readonly least: number;
  readonly most: number;
}

export interface Scenario {
  readonly team: string;
  readonly tickets: ScenarioTickets;
  readonly behaviours: ReadonlyMap<TicketKey, Behaviour>;
  /** The one prompt the harness gives the agent. */
  readonly command: string;
  readonly mainBranch: string;
  readonly statusWhenShipped: string;
  readonly statusWhenUntouched: string;
  readonly outcomeWhenShipped: string;
  readonly stopReasonWhenDone: string;
  readonly ownerStatusWhenDone: string;
  readonly followUpsFiled: number;
  /** The label that opts a ticket into automation. The follow-up must be built without it. */
  readonly automationLabel: string;
  /** Wording that shows a follow-up is about the batch entry point. */
  readonly followUpWording: RegExp;
}

export const builtTickets = (scenario: Scenario, mode: Mode): readonly TicketKey[] => {
  const always = [scenario.tickets.first, scenario.tickets.dependent, scenario.tickets.followUp];
  switch (mode) {
    case "sequential":
      return always;
    case "parallel":
      return [...always, ...scenario.tickets.independent];
    default:
      return unreachable(mode, "builtTickets");
  }
};

export const neverBuiltTickets = (scenario: Scenario): readonly TicketKey[] => [scenario.tickets.blocked, scenario.tickets.humanBlocker];

/** How many tickets may be claimed at once: exactly one in sequence, two or three in parallel. */
export const expectedPeakClaims = (mode: Mode): ClaimRange => {
  switch (mode) {
    case "sequential":
      return { least: 1, most: 1 };
    case "parallel":
      return { least: 2, most: 3 };
    default:
      return unreachable(mode, "expectedPeakClaims");
  }
};

export const behaviourOf = (scenario: Scenario, ticket: TicketKey): Maybe<Behaviour> => Maybe.fromNullable(scenario.behaviours.get(ticket));
