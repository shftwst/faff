// Does the orchestrator's ledger agree with what the run was expected to do, and with its own wave record.

import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import { eventsOf, ledgerOf } from "../../evidence/run-evidence.ts";
import type { Scenario } from "../../scenario/scenario.ts";
import type { TicketKey } from "../../scenario/ticket.ts";
import type { Ledger } from "../../evidence/ledger.ts";
import { type Outcome, failed, passed } from "../check.ts";
import { eventsOfType } from "../timeline.ts";
import { type RunCheck, gravestProblem, notWritten, ownerStatusIs, quoted, requiring, written } from "./support.ts";

const sameTickets = (seen: readonly string[], expected: readonly TicketKey[]): boolean => seen.toSorted().join(" ") === expected.toSorted().join(" ");

const admittedExactly = (ledger: Ledger, built: readonly TicketKey[]): Outcome =>
  ledger.admitted.match({
    nothing: () => notWritten("run-ledger.json has no admitted list"),
    some: (admitted) => (sameTickets(admitted, built) ? passed : failed(`the ledger admitted ${admitted.length === 0 ? "nothing" : admitted.join(", ")}; expected ${built.join(", ")}`)),
  });

// An outcome is written only for an admitted ticket: "Never write an outcome for an unadmitted
// issue" (plugin/skills/faff-beep-boop/SKILL.md line 179), which the command line enforces as
// `outcomes ⊆ admitted` (plugin/skills/faff/bin/lib/run-ledger.js lines 618 to 631). A built ticket
// with no entry in an outcomes map that is there was not recorded as shipped, which is failed.
const outcomesReconciled = (scenario: Scenario, ledger: Ledger, built: readonly TicketKey[]): Outcome =>
  ledger.outcomes.match({
    nothing: () => notWritten("run-ledger.json has no outcomes"),
    some: (outcomes) => {
      const notShipped = Maybe.fromNullable(built.find((ticket) => outcomes.get(ticket) !== scenario.outcomeWhenShipped));
      if (notShipped.isSome()) {
        return failed(`the ledger records ${notShipped.value} as ${quoted(Maybe.fromNullable(outcomes.get(notShipped.value)))}; expected "${scenario.outcomeWhenShipped}"`);
      }
      const unadmitted = ledger.admitted.map((admitted) => [...outcomes.keys()].filter((ticket) => !admitted.includes(ticket))).unwrapOr([]);
      return unadmitted.length === 0 ? passed : failed(`the ledger holds an outcome for ${unadmitted.join(", ")}, which it never admitted`);
    },
  });

// Two fields whose absence has a meaning, so it is failed and not `notWritten`. faff's own readers
// take a ledger with no `discovered_scope_filed` as having filed none
// (plugin/skills/faff/bin/lib/run-wave-consult.js line 130; audit.js line 379). `stop_reason` is
// written only when the run is closed (run-close.js line 230), so a ledger without one was never
// closed, and that the run closed is what this check claims.
const closedAsExpected = (scenario: Scenario, ledger: Ledger): Outcome => {
  const filed = ledger.discoveredScopeFiled.unwrapOr(0);
  if (filed !== scenario.followUpsFiled) return failed(`the ledger counts ${filed} filed follow-ups; expected ${scenario.followUpsFiled}`);
  const closedRight = ledger.stopReason.map((reason) => reason === scenario.stopReasonWhenDone).unwrapOr(false);
  return closedRight ? passed : failed(`the ledger's stop reason is ${quoted(ledger.stopReason)}; expected "${scenario.stopReasonWhenDone}"`);
};

const oneConvergedReconciledLedger = (scenario: Scenario, built: readonly TicketKey[]): RunCheck => ({
  name: "one_converged_reconciled_ledger",
  role: "gate",
  claim:
    `The ledger admitted exactly the tickets to build, records each as ${scenario.outcomeWhenShipped} and holds no outcome for any other ticket, counts ` +
    `${scenario.followUpsFiled} filed follow-up, and closed the run as ${scenario.stopReasonWhenDone} with one run-end event.`,
  evaluate: requiring(
    (evidence) => Result.struct({ ledger: ledgerOf(evidence), events: eventsOf(evidence) }),
    ({ ledger, events }) => {
      const ends = eventsOfType(events, "run-end").length;
      return gravestProblem([
        admittedExactly(ledger, built),
        outcomesReconciled(scenario, ledger, built),
        closedAsExpected(scenario, ledger),
        ownerStatusIs(ledger, scenario.ownerStatusWhenDone),
        ends === 1 ? passed : failed(`the log holds ${ends} run-end events; expected 1`),
      ]);
    },
  ),
});

// The Python check of this name never compared the two reasons: it failed only when the ledger gave
// "queue-drained" or "all-remaining-parked" beside a wave record, and its verdict ignored it. It now
// compares them and is a gate: the run carries the wave consult's token through `run close`, and
// run-done.json holds the consult's saved decision (plugin/skills/faff-beep-boop/SKILL.md lines 224
// and 226), so a ledger that closes with another reason than the last consult gave was closed wrongly.
// The comparison needs both reasons. When either is not there the check is `notWritten`: builds
// before the wave consult wrote no run-done.json, and a ledger that was never closed is failed by
// one_converged_reconciled_ledger.
const ledgerStopReasonAgreesWithLatestWaveRecord: RunCheck = {
  name: "ledger_stop_reason_agrees_with_latest_wave_record",
  role: "gate",
  claim: "The ledger gives the same stop reason as the latest wave's run-done.json.",
  evaluate: requiring(
    (evidence) => Result.struct({ ledger: ledgerOf(evidence), waveRecord: evidence.run.andThen((run) => run.latestWaveRecord) }),
    ({ ledger, waveRecord }) => {
      const record = written(waveRecord, "the latest wave of the run wrote no run-done.json");
      if (record.isErr()) return record.error;
      const { wave } = record.value;
      const recorded = written(record.value.stopReason, `${wave}/run-done.json gives no stop reason`);
      if (recorded.isErr()) return recorded.error;
      const closedWith = written(ledger.stopReason, "run-ledger.json gives no stop reason");
      if (closedWith.isErr()) return closedWith.error;
      return closedWith.value === recorded.value ? passed : failed(`the ledger's stop reason is "${closedWith.value}" and ${wave} recorded "${recorded.value}"`);
    },
  ),
};

export const ledgerChecks = (scenario: Scenario, built: readonly TicketKey[]): readonly RunCheck[] => [
  oneConvergedReconciledLedger(scenario, built),
  ledgerStopReasonAgreesWithLatestWaveRecord,
];
