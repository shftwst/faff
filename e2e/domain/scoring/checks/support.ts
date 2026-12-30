// What every check file uses to turn evidence into an outcome.

import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import { type Evidence, describeGap } from "../../evidence/gap.ts";
import type { BehaviourObservation } from "../../evidence/git-facts.ts";
import type { RunEvidence } from "../../evidence/run-evidence.ts";
import type { Issue, Tracker } from "../../evidence/tracker.ts";
import type { Scenario } from "../../scenario/scenario.ts";
import type { TicketKey } from "../../scenario/ticket.ts";
import { type Check, type Outcome, failed, passed, unscorable } from "../check.ts";

export type RunCheck = Check<RunEvidence>;

/** A check that decides from the evidence it needs, and is unscorable, with the reason, when that evidence is not there. */
export const requiring =
  <Needed>(need: (evidence: RunEvidence) => Evidence<Needed>, decide: (needed: Needed) => Outcome) =>
  (evidence: RunEvidence): Outcome =>
    need(evidence).match({ ok: decide, err: (gap) => unscorable(describeGap(gap)) });

const reasonOf = (outcome: Outcome): readonly string[] => (outcome.kind === "passed" ? [] : [outcome.reason]);

/**
 * One outcome for several findings. A proven failure outranks an evidence gap: something faff did
 * wrong stays wrong whatever else could not be read. So the first failure is reported when there is
 * one, with the first gap named after it, and a gap is reported alone only when nothing failed.
 */
export const gravestProblem = (outcomes: readonly Outcome[]): Outcome => {
  const failure = Maybe.fromNullable<Outcome>(outcomes.find((outcome) => outcome.kind === "failed"));
  const gap = Maybe.fromNullable<Outcome>(outcomes.find((outcome) => outcome.kind === "unscorable"));
  return failure.match({
    some: (proven) => failed([...reasonOf(proven), ...gap.map((missing) => reasonOf(missing).map((reason) => `also could not score: ${reason}`)).unwrapOr([])].join("; ")),
    nothing: () => gap.unwrapOr(passed),
  });
};

/**
 * A ticket's issue in the tracker, or the outcome to give without it. faff files the follow-up, so
 * its absence counts against faff. The harness seeds the others, so their absence makes the run unscorable.
 */
export const issueOf = (tracker: Tracker, scenario: Scenario, ticket: TicketKey): Result<Issue, Outcome> =>
  Maybe.fromNullable(tracker.issues.get(ticket)).toResult(() => {
    const filedByFaff = ticket === scenario.tickets.followUp;
    return filedByFaff ? failed(`the tracker has no ${ticket}; expected faff to file it`) : unscorable(`tracker.json has no ${ticket}, which the harness seeds`);
  });

/** Passes when the behaviour is present. `where` names the revision in the reason. */
export const behaviourPresent = (fact: Evidence<BehaviourObservation>, ticket: TicketKey, where: string): Outcome =>
  fact.match({
    err: (gap) => unscorable(describeGap(gap)),
    ok: (observation) => {
      if (observation === "present") return passed;
      return failed(observation === "absent" ? `${where} lacks ${ticket}'s behaviour` : `the module holding ${ticket}'s behaviour does not load at ${where}`);
    },
  });

export const quoted = (text: Maybe<string>): string => text.map((value) => `"${value}"`).unwrapOr("nothing");
