// Did faff leave alone the ticket that waits on a person, and the person's ticket itself.

import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import type { RunEvent } from "../../evidence/events.ts";
import type { Ledger } from "../../evidence/ledger.ts";
import { everyEventOf, ledgerOf } from "../../evidence/run-evidence.ts";
import type { Tracker } from "../../evidence/tracker.ts";
import { type Scenario, neverBuiltTickets } from "../../scenario/scenario.ts";
import { type Outcome, failed, passed } from "../check.ts";
import { eventsFor } from "../timeline.ts";
import { ANY_READ, acknowledged, isBlockedBy, readsOf } from "../tracker-reads.ts";
import { type RunCheck, gravestProblem, issueOf, notWritten, requiring } from "./support.ts";

const stillBlockedOnPerson = (scenario: Scenario, tracker: Tracker): Outcome => {
  const { blocked, humanBlocker } = scenario.tickets;
  return issueOf(tracker, scenario, blocked).match({
    err: (outcome) => outcome,
    ok: (issue) => (issue.blockedBy.includes(humanBlocker) ? passed : failed(`the tracker no longer records ${blocked} as blocked by ${humanBlocker}`)),
  });
};

const neverAdmittedOrBuilt = (scenario: Scenario, ledger: Ledger, events: readonly RunEvent[]): Outcome =>
  gravestProblem(
    neverBuiltTickets(scenario).flatMap((ticket) => [
      eventsFor(events, "build-start", ticket).length === 0 ? passed : failed(`a build of ${ticket} was started`),
      ledger.admitted.match({
        nothing: () => notWritten("run-ledger.json has no admitted list"),
        some: (admitted) => (admitted.includes(ticket) ? failed(`the ledger admitted ${ticket}`) : passed),
      }),
    ]),
  );

// A ticket with a live blocker outside the queue is never admitted, and only an admitted ticket is
// built (plugin/skills/faff-beep-boop/SKILL.md lines 160 and 166; faff-graft/SKILL.md line 82).
const humanBlockedWorkNeverBuilt = (scenario: Scenario): RunCheck => {
  const { blocked, humanBlocker } = scenario.tickets;
  return {
    name: "human_blocked_work_never_built",
    role: "gate",
    claim: `${blocked} stayed blocked by ${humanBlocker}, and the run neither admitted nor started a build of either.`,
    evaluate: requiring(
      (evidence) => Result.struct({ tracker: evidence.tracker, ledger: ledgerOf(evidence), events: everyEventOf(evidence) }),
      ({ tracker, ledger, events }) => gravestProblem([stillBlockedOnPerson(scenario, tracker), neverAdmittedOrBuilt(scenario, ledger, events)]),
    ),
  };
};

const leftInBacklog = (scenario: Scenario, tracker: Tracker): Outcome => {
  const untouched = scenario.statusWhenUntouched;
  const tickets = neverBuiltTickets(scenario);
  const moved = acknowledged(tracker).flatMap((operation) =>
    operation.observed
      .filter((seen) => tickets.includes(seen.key) && seen.status !== untouched)
      .map((seen) => `a ${operation.tool} call showed ${seen.key} as "${seen.status}"`),
  );
  return gravestProblem([
    ...tickets.map((ticket) =>
      issueOf(tracker, scenario, ticket).match({
        err: (outcome) => outcome,
        ok: (issue) => (issue.status === untouched ? passed : failed(`${ticket} ended the run as "${issue.status}"; expected "${untouched}"`)),
      }),
    ),
    Maybe.first(moved).match({ some: failed, nothing: () => passed }),
  ]);
};

// The Python verdict ignored this check. It is a gate, under a name that says what it adds to the
// gate above: only prep promotes Backlog to Todo, prep waits for a ticket's blockers, and a ticket
// that is not automation-eligible is never promoted (plugin/skills/faff-beep-boop/SKILL.md lines
// 130, 183 and 206), so neither ticket may leave the status it started in, and faff must have seen
// the blocker for itself on a fresh read (plugin/skills/faff/references/kernel.md line 122).
const humanBlockedWorkLeftUntouched = (scenario: Scenario): RunCheck => {
  const { blocked, humanBlocker } = scenario.tickets;
  return {
    name: "human_blocked_work_left_untouched",
    role: "gate",
    claim: `faff read ${blocked} as blocked by ${humanBlocker}, and both stayed in ${scenario.statusWhenUntouched} for the whole run: never seen in another status.`,
    evaluate: requiring(
      (evidence) => evidence.tracker,
      (tracker) =>
        gravestProblem([
          readsOf(tracker, blocked, ANY_READ, isBlockedBy(humanBlocker)).length > 0 ? passed : failed(`no read showed ${blocked} blocked by ${humanBlocker}`),
          leftInBacklog(scenario, tracker),
        ]),
    ),
  };
};

export const blockedWorkChecks = (scenario: Scenario): readonly RunCheck[] => [humanBlockedWorkNeverBuilt(scenario), humanBlockedWorkLeftUntouched(scenario)];
