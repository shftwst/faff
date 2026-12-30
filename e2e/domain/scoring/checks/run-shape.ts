// Was this one unattended run of the installed faff, started by one prompt and logged from start to end.

import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import { describeGap } from "../../evidence/gap.ts";
import type { RunGuard } from "../../evidence/invocation.ts";
import type { Ledger } from "../../evidence/ledger.ts";
import { type OrchestratorRun, type RunEvidence, eventLogOf, eventsOf, ledgerOf } from "../../evidence/run-evidence.ts";
import type { Scenario } from "../../scenario/scenario.ts";
import { mentionsAnyTicketOf } from "../../scenario/ticket.ts";
import { type Outcome, failed, passed, passedWith, unscorable } from "../check.ts";
import { stopHookFault } from "../stop-hooks.ts";
import { eventsOfType } from "../timeline.ts";
import { type RunCheck, quoted, requiring } from "./support.ts";

const PHASE_SELECTOR = /--phases\b/i;

const installedSingleUnassistedRun = (scenario: Scenario): RunCheck => ({
  name: "installed_single_unassisted_beep_boop",
  role: "gate",
  claim: `The installed faff was started once with ${scenario.command} and nothing else, and the agent's session ran to its end and exited cleanly.`,
  evaluate: requiring(
    (evidence) => evidence.invocation,
    (invocation) => {
      if (!invocation.installed) return failed("the agent did not run the installed plugin");
      if (!invocation.terminal) return failed("the agent's session did not reach its end");
      if (invocation.returnCode.unwrapOr(Number.NaN) !== 0) return failed(`the agent exited with ${invocation.returnCode.map(String).unwrapOr("no code")}; expected 0`);
      if (invocation.prompts.length !== 1) return failed(`the agent was given ${invocation.prompts.length} prompts; expected 1`);
      const prompt = invocation.prompts.join("");
      if (!prompt.includes(scenario.command)) return failed(`the prompt does not run ${scenario.command}`);
      if (mentionsAnyTicketOf(prompt, scenario.team)) return failed("the prompt names a ticket; expected faff to find the queue itself");
      if (PHASE_SELECTOR.test(prompt)) return failed("the prompt selects phases; expected the whole run");
      return passed;
    },
  ),
});

const singleRun: RunCheck = {
  name: "single_run",
  role: "gate",
  claim: "Exactly one folder under .faff/runs is the orchestrator's run.",
  evaluate: (evidence) =>
    evidence.run.match({
      ok: (run) => passedWith(run.name),
      err: (gap) => {
        const countedRuns = gap.kind === "no-orchestrator-run" || gap.kind === "several-orchestrator-runs";
        return countedRuns ? failed(`${describeGap(gap)}; expected exactly one`) : unscorable(describeGap(gap));
      },
    }),
};

const singleBracketedRun: RunCheck = {
  name: "single_bracketed_run",
  role: "gate",
  claim: "The run's ledger and every event carry the run folder's name, and the log holds one run-start followed by one run-end.",
  evaluate: requiring(
    (evidence) => Result.struct({ run: evidence.run, ledger: ledgerOf(evidence), events: eventsOf(evidence) }),
    ({ run, ledger, events }) => {
      if (ledger.runId.unwrapOr("") !== run.name) return failed(`the ledger's run_id is ${quoted(ledger.runId)}; expected the folder name "${run.name}"`);
      const starts = eventsOfType(events, "run-start");
      const ends = eventsOfType(events, "run-end");
      if (starts.length !== 1 || ends.length !== 1) return failed(`the log holds ${starts.length} run-start and ${ends.length} run-end events; expected one of each`);
      const stranger = Maybe.fromNullable(events.find((event) => event.runId.unwrapOr("") !== run.name));
      if (stranger.isSome()) return failed(`the event on line ${stranger.value.line} carries run id ${quoted(stranger.value.runId)}; expected "${run.name}"`);
      const startsBeforeEnd = starts.every((start) => ends.every((end) => start.line < end.line));
      return startsBeforeEnd ? passed : failed("run-end is logged before run-start");
    },
  ),
};

const judgeGuard = (scenario: Scenario, guard: RunGuard, run: OrchestratorRun, ledger: Ledger): Outcome => {
  if (guard.reservedRunId.unwrapOr("") !== run.name) return failed(`the harness reserved run ${quoted(guard.reservedRunId)} and faff ran in "${run.name}"`);
  if (ledger.runId.unwrapOr("") !== run.name) return failed(`the ledger's run_id is ${quoted(ledger.runId)}; expected "${run.name}"`);
  if (ledger.ownerStatus.unwrapOr("") !== scenario.ownerStatusWhenDone) {
    return failed(`the ledger's owner status is ${quoted(ledger.ownerStatus)}; expected "${scenario.ownerStatusWhenDone}"`);
  }
  return guard.stopHooks.match({
    nothing: () => failed("the session recorded no Stop hook events for the guarded run"),
    some: (counts) => stopHookFault(counts).match({ some: failed, nothing: () => passed }),
  });
};

const guardedRunFinished = (scenario: Scenario): RunCheck => ({
  name: "guarded_run_finished",
  role: "gate",
  claim:
    "When the harness reserved the run and installed the run owner's Stop hooks, faff ran in the reserved folder, marked the " +
    "run done, and every Stop hook ran cleanly and let the last stop through. A run the harness did not guard passes.",
  evaluate: (evidence: RunEvidence) =>
    requiring(
      (given) => given.invocation,
      (invocation) =>
        invocation.guard.match({
          nothing: () => passedWith("the harness did not guard this run"),
          some: (guard) =>
            requiring(
              (given) => Result.struct({ run: given.run, ledger: ledgerOf(given) }),
              ({ run, ledger }) => judgeGuard(scenario, guard, run, ledger),
            )(evidence),
        }),
    )(evidence),
});

const eventLogReadable: RunCheck = {
  name: "event_log_readable",
  role: "observation",
  claim: "Every row of events.jsonl is a JSON object with a type and a time. Rows that are not are named here, and the other checks read the rows that are.",
  evaluate: requiring(eventLogOf, (log) => {
    if (log.unreadable.length === 0) return passed;
    const named = log.unreadable.slice(0, 3).map((row) => `line ${row.line}`);
    return failed(`${log.unreadable.length} rows cannot be read: ${named.join(", ")}${log.unreadable.length > named.length ? " and more" : ""}`);
  }),
};

export const runShapeChecks = (scenario: Scenario): readonly RunCheck[] => [
  installedSingleUnassistedRun(scenario),
  singleRun,
  singleBracketedRun,
  guardedRunFinished(scenario),
  eventLogReadable,
];
