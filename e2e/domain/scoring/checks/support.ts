// What every check file uses to turn evidence into an outcome.

import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import { type Evidence, describeGap } from "../../evidence/gap.ts";
import type { BehaviourObservation } from "../../evidence/git-facts.ts";
import type { RunEvent } from "../../evidence/events.ts";
import type { Instant } from "../../evidence/instant.ts";
import type { Ledger } from "../../evidence/ledger.ts";
import type { RunEvidence } from "../../evidence/run-evidence.ts";
import type { Issue, Tracker } from "../../evidence/tracker.ts";
import type { Scenario } from "../../scenario/scenario.ts";
import type { TicketKey } from "../../scenario/ticket.ts";
import { type Check, type Outcome, failed, passed, unscorable } from "../check.ts";
import { type PrepWindow, describePrepWindowFault, firstBuildStart, prepWindow } from "../timeline.ts";

export type RunCheck = Check<RunEvidence>;

/** A check that decides from the evidence it needs, and is unscorable, with the reason, when that evidence is not there. */
export const requiring =
  <Needed>(need: (evidence: RunEvidence) => Evidence<Needed>, decide: (needed: Needed) => Outcome) =>
  (evidence: RunEvidence): Outcome =>
    need(evidence).match({ ok: decide, err: (gap) => unscorable(describeGap(gap)) });

/**
 * The rule for something a check looks for and does not find. It is stated here once and every
 * check follows it.
 *
 * - A record or field faff writes that is absent means the run cannot be judged on that point. The
 *   check answers `notWritten`, which is unscorable, names what is missing and says the run's build
 *   of faff may not write it. Older builds wrote fewer records, and a run is not failed for that.
 * - A record that is present and says the wrong thing is failed.
 * - An absence is failed in the one check whose claim is that the thing exists: no run folder, no
 *   run-start or run-end, no prep or build event, no spec on the ticket, no review comment, no
 *   merge record for a merged pull request, no record or filing of discovered scope. Any other
 *   check that needed the same thing only to judge something else answers `notWritten`.
 * - The tracker and the forge are logged by the fakes whichever build of faff ran. Something
 *   missing there is something faff did not do, so it is failed and never `notWritten`.
 *
 * Within one check a proven failure still outranks a gap (`gravestProblem`).
 */
export const notWritten = (missing: string): Outcome => unscorable(`${missing}; the run's build of faff may not write it, so the run cannot be judged on this point`);

/**
 * An event a current build does write is missing, and this check needed it only for its time. The
 * check whose claim is that the step happened fails on the absence, so this one does not blame the build.
 */
export const noEventToTime = (missing: string): Outcome => unscorable(`${missing}, so this point has no time to be judged against; the check on the step itself reports the missing event`);

/** A field of a record, or `notWritten` naming it when the record lacks it. */
export const written = <T>(field: Maybe<T>, missing: string): Result<T, Outcome> => field.toResult(() => notWritten(missing));

/** For a check that needs a ticket's build-start only for its time. same_run_prep_then_graft is the check that fails a ticket without one. */
export const noBuildStart = (ticket: TicketKey): Outcome => noEventToTime(`${ticket} has no build-start event`);

/** The time a ticket's first build started, or `noBuildStart`. */
export const buildStartOf = (events: readonly RunEvent[], ticket: TicketKey): Result<Instant, Outcome> => firstBuildStart(events, ticket).toResult(() => noBuildStart(ticket));

/**
 * A ticket's prep window for a check that needs only its times. Events that are there and out of
 * shape are failed. A ticket with no prep or build event at all is `notWritten` here, and failed by
 * same_run_prep_then_graft.
 */
export const prepWindowOf = (events: readonly RunEvent[], ticket: TicketKey): Result<PrepWindow, Outcome> =>
  prepWindow(events, ticket).mapErr((fault) => (fault.kind === "no-prep-events" ? noEventToTime(`${ticket} has no prep or build event`) : failed(`${ticket}: ${describePrepWindowFault(fault)}`)));

/** The mint writes the owner's status in every ledger, so a ledger without one is not in a shape this scorer knows. */
export const ownerStatusIs = (ledger: Ledger, expected: string): Outcome =>
  ledger.ownerStatus.match({
    nothing: () => notWritten("run-ledger.json has no owner status"),
    some: (status) => (status === expected ? passed : failed(`the ledger's owner status is "${status}"; expected "${expected}"`)),
  });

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
