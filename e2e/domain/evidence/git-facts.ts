// Facts about the run's git repository that the checks need. The use case establishes them before
// scoring, so a check reads a value and never runs git or node itself.

import type { TicketKey } from "../scenario/ticket.ts";
import type { Evidence } from "./gap.ts";

/**
 * What a behaviour script showed about a revision. `module-broken` means the module is there and does
 * not load, which says faff shipped broken code but says nothing about a seed that should lack the behaviour.
 */
export type BehaviourObservation = "present" | "absent" | "module-broken";

/** Facts about the pull request that delivered one ticket. */
export interface DeliveryFacts {
  readonly mergeIsOnMain: Evidence<boolean>;
  readonly behaviourAtHead: Evidence<BehaviourObservation>;
  readonly behaviourAtMerge: Evidence<BehaviourObservation>;
}

export interface GitFacts {
  /** By ticket, for each ticket with exactly one delivery pull request. */
  readonly deliveries: ReadonlyMap<TicketKey, DeliveryFacts>;
  /** Each built ticket's behaviour at the tip of main. */
  readonly behaviourAtMain: ReadonlyMap<TicketKey, Evidence<BehaviourObservation>>;
  readonly seedIsCommit: Evidence<boolean>;
  /** Each built ticket's behaviour at the seed, where none should be present. */
  readonly behaviourAtSeed: ReadonlyMap<TicketKey, Evidence<BehaviourObservation>>;
  /** The follow-up's behaviour at the head of the first ticket's delivery, where it should still be absent. */
  readonly followUpBehaviourAtFirstHead: Evidence<BehaviourObservation>;
}

const OBJECT_ID = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;

/** A full SHA-1 or SHA-256 object id in lower case. */
export const isObjectId = (text: string): boolean => OBJECT_ID.test(text);
