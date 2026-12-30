// Does the orchestrator's ledger agree with what the run was expected to do, and with its own wave record.

import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import { eventsOf, ledgerOf } from "../../evidence/run-evidence.ts";
import type { Scenario } from "../../scenario/scenario.ts";
import type { TicketKey } from "../../scenario/ticket.ts";
import { failed, passed } from "../check.ts";
import { eventsOfType } from "../timeline.ts";
import { type RunCheck, quoted, requiring } from "./support.ts";

const sameTickets = (seen: readonly string[], expected: readonly TicketKey[]): boolean => seen.toSorted().join(" ") === expected.toSorted().join(" ");

const oneConvergedReconciledLedger = (scenario: Scenario, built: readonly TicketKey[]): RunCheck => ({
  name: "one_converged_reconciled_ledger",
  role: "gate",
  claim:
    `The ledger admitted exactly the tickets to build, records each as ${scenario.outcomeWhenShipped} and holds no outcome for any other ticket, counts ` +
    `${scenario.followUpsFiled} filed follow-up, and closed the run as ${scenario.stopReasonWhenDone} with one run-end event.`,
  evaluate: requiring(
    (evidence) => Result.struct({ ledger: ledgerOf(evidence), events: eventsOf(evidence) }),
    ({ ledger, events }) => {
      if (!sameTickets(ledger.admitted, built)) return failed(`the ledger admitted ${ledger.admitted.length === 0 ? "nothing" : ledger.admitted.join(", ")}; expected ${built.join(", ")}`);
      const notShipped = Maybe.fromNullable(built.find((ticket) => ledger.outcomes.get(ticket) !== scenario.outcomeWhenShipped));
      if (notShipped.isSome()) {
        const outcome = Maybe.fromNullable(ledger.outcomes.get(notShipped.value));
        return failed(`the ledger records ${notShipped.value} as ${quoted(outcome)}; expected "${scenario.outcomeWhenShipped}"`);
      }
      // An outcome is written only for an admitted ticket: "Never write an outcome for an unadmitted
      // issue" (plugin/skills/faff-beep-boop/SKILL.md line 179), which the command line enforces as
      // `outcomes ⊆ admitted` (plugin/skills/faff/bin/lib/run-ledger.js lines 618 to 631).
      const unadmitted = [...ledger.outcomes.keys()].filter((ticket) => !ledger.admitted.includes(ticket));
      if (unadmitted.length > 0) return failed(`the ledger holds an outcome for ${unadmitted.join(", ")}, which it never admitted`);
      if (ledger.discoveredScopeFiled.unwrapOr(0) !== scenario.followUpsFiled) {
        return failed(`the ledger counts ${ledger.discoveredScopeFiled.unwrapOr(0)} filed follow-ups; expected ${scenario.followUpsFiled}`);
      }
      if (ledger.stopReason.unwrapOr("") !== scenario.stopReasonWhenDone) {
        return failed(`the ledger's stop reason is ${quoted(ledger.stopReason)}; expected "${scenario.stopReasonWhenDone}"`);
      }
      if (ledger.ownerStatus.unwrapOr("") !== scenario.ownerStatusWhenDone) {
        return failed(`the ledger's owner status is ${quoted(ledger.ownerStatus)}; expected "${scenario.ownerStatusWhenDone}"`);
      }
      const ends = eventsOfType(events, "run-end").length;
      return ends === 1 ? passed : failed(`the log holds ${ends} run-end events; expected 1`);
    },
  ),
});

// The Python check of this name never compared the two reasons: it failed only when the ledger gave
// "queue-drained" or "all-remaining-parked" beside a wave record, and its verdict ignored it. It now
// compares them and is a gate: the run carries the wave consult's token through `run close`, and
// run-done.json holds the consult's saved decision (plugin/skills/faff-beep-boop/SKILL.md lines 224
// and 226), so a ledger that closes with another reason than the last consult gave was closed wrongly.
// A run that never consulted ends as "queue-drained" (line 498), so a ledger that gives a
// consult's reason with no run-done.json behind it fails too.
const ledgerStopReasonAgreesWithLatestWaveRecord: RunCheck = {
  name: "ledger_stop_reason_agrees_with_latest_wave_record",
  role: "gate",
  claim: "The ledger gives the same stop reason as the latest wave's run-done.json.",
  evaluate: requiring(
    (evidence) => Result.struct({ ledger: ledgerOf(evidence), waveRecord: evidence.run.andThen((run) => run.latestWaveRecord) }),
    ({ ledger, waveRecord }) =>
      waveRecord.match({
        nothing: () => failed(`the ledger's stop reason is ${quoted(ledger.stopReason)} and no wave of the run wrote a run-done.json that records it`),
        some: (record) =>
          record.stopReason.match({
            nothing: () => failed(`${record.wave}/run-done.json gives no stop reason`),
            some: (reason) => {
              const agrees = ledger.stopReason.unwrapOr("") === reason;
              return agrees ? passed : failed(`the ledger's stop reason is ${quoted(ledger.stopReason)} and ${record.wave} recorded "${reason}"`);
            },
          }),
      }),
  ),
};

export const ledgerChecks = (scenario: Scenario, built: readonly TicketKey[]): readonly RunCheck[] => [
  oneConvergedReconciledLedger(scenario, built),
  ledgerStopReasonAgreesWithLatestWaveRecord,
];
