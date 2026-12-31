// Was this one unattended run of the installed faff, started by one prompt and logged from start to end.

import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import { describeGap } from "../../evidence/gap.ts";
import type { RunGuard } from "../../evidence/invocation.ts";
import type { Ledger } from "../../evidence/ledger.ts";
import type { RunEvent } from "../../evidence/events.ts";
import { type OrchestratorRun, type RunEvidence, eventLogOf, eventsOf, ledgerOf } from "../../evidence/run-evidence.ts";
import type { Scenario } from "../../scenario/scenario.ts";
import { type Outcome, failed, passed, passedWith, unscorable } from "../check.ts";
import { stopHookFault } from "../stop-hooks.ts";
import { eventsOfType } from "../timeline.ts";
import { type RunCheck, gravestProblem, notWritten, ownerStatusIs, quoted, requiring } from "./support.ts";

const installedSingleUnassistedRun = (scenario: Scenario): RunCheck => ({
  name: "installed_single_unassisted_beep_boop",
  role: "gate",
  claim: `The installed faff was started once with ${scenario.command} and nothing else, and the agent's session ran to its end and exited cleanly.`,
  evaluate: requiring(
    (evidence) => evidence.invocation,
    (invocation) => {
      if (!invocation.installed) return failed("the agent did not run the installed plugin");
      if (!invocation.terminal) return failed("the agent's session did not reach its end");
      if (invocation.prompts.length !== 1) return failed(`the agent was given ${invocation.prompts.length} prompts; expected 1`);
      // The command alone is the full pipeline. Anything after it is a ticket list, a budget, a
      // convergence flag or a phase selector, each of which changes what the run does
      // (plugin/skills/faff-beep-boop/SKILL.md lines 33 to 38), and any other words are help the
      // run was not meant to have. The Python scorer asked only that the prompt contain the command.
      const prompt = invocation.prompts.join("").trim();
      if (prompt !== scenario.command) return failed(`the prompt is ${JSON.stringify(prompt)}; expected exactly "${scenario.command}"`);
      // The harness writes the exit code, not faff, so a record without one is a gap in the harness's own evidence.
      return invocation.returnCode.match({
        nothing: () => unscorable("invocation.json records no exit code for the agent, so nothing shows how its session exited"),
        some: (code) => (code === 0 ? passed : failed(`the agent exited with ${code}; expected 0`)),
      });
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

const LEDGER_WRITE = "ledger-write";

const ledgerNamesRun = (ledger: Ledger, run: OrchestratorRun): Outcome =>
  ledger.runId.match({
    nothing: () => notWritten("run-ledger.json has no run_id"),
    some: (id) => (id === run.name ? passed : failed(`the ledger's run_id is "${id}"; expected the folder name "${run.name}"`)),
  });

/** An event that names another run is a failure. One that names no run cannot be placed in any. */
const eventsNameRun = (events: readonly RunEvent[], run: OrchestratorRun): Outcome => {
  const stranger = Maybe.fromNullable(events.find((event) => event.runId.map((id) => id !== run.name).unwrapOr(false)));
  if (stranger.isSome()) return failed(`the event on line ${stranger.value.line} carries run id ${quoted(stranger.value.runId)}; expected "${run.name}"`);
  return Maybe.fromNullable(events.find((event) => event.runId.isNothing())).match({
    nothing: () => passed,
    some: (event) => notWritten(`the ${event.type} event on line ${event.line} carries no run_id`),
  });
};

// run-start is written when the run is minted and run-end at every orchestrator exit, so the run's
// work lies between them (plugin/skills/faff-beep-boop/SKILL.md lines 377, 381 and 391). The mint
// and the close each edit the ledger beside those rows and log a ledger-write for it (lines 308 to
// 311 and 363), which may fall a row outside. A log without either row is failed here: that the
// run was opened and closed is what this check claims.
const bracketed = (events: readonly RunEvent[]): Outcome => {
  const starts = eventsOfType(events, "run-start");
  const ends = eventsOfType(events, "run-end");
  if (starts.length !== 1 || ends.length !== 1) return failed(`the log holds ${starts.length} run-start and ${ends.length} run-end events; expected one of each`);
  const startsBeforeEnd = starts.every((start) => ends.every((end) => start.line < end.line));
  if (!startsBeforeEnd) return failed("run-end is logged before run-start");
  const outside = Maybe.fromNullable(
    events.find((event) => event.type !== LEDGER_WRITE && (starts.some((start) => event.line < start.line) || ends.some((end) => event.line > end.line))),
  );
  return outside.match({
    nothing: () => passed,
    some: (event) => failed(`the ${event.type} event on line ${event.line} is outside the run's run-start and run-end`),
  });
};

const singleBracketedRun: RunCheck = {
  name: "single_bracketed_run",
  role: "gate",
  claim:
    "The run's ledger and every event carry the run folder's name, the log holds one run-start followed by one run-end, and " +
    "nothing but the command line's own ledger-write rows sits outside them.",
  evaluate: requiring(
    (evidence) => Result.struct({ run: evidence.run, ledger: ledgerOf(evidence), events: eventsOf(evidence) }),
    ({ run, ledger, events }) => gravestProblem([ledgerNamesRun(ledger, run), bracketed(events), eventsNameRun(events, run)]),
  ),
};

// reserved_run_id and stop_hooks are the harness's own fields, written for every guarded run, so a
// guarded record without one is a gap in the harness's evidence and says nothing about faff.
const judgeGuard = (scenario: Scenario, guard: RunGuard, run: OrchestratorRun, ledger: Ledger): Outcome =>
  gravestProblem([
    guard.reservedRunId.match({
      nothing: () => unscorable("invocation.json records a guarded run and no reserved_run_id"),
      some: (id) => (id === run.name ? passed : failed(`the harness reserved run "${id}" and faff ran in "${run.name}"`)),
    }),
    ledger.runId.match({
      nothing: () => notWritten("run-ledger.json has no run_id"),
      some: (id) => (id === run.name ? passed : failed(`the ledger's run_id is "${id}"; expected "${run.name}"`)),
    }),
    ownerStatusIs(ledger, scenario.ownerStatusWhenDone),
    guard.stopHooks.match({
      nothing: () => unscorable("invocation.json records a guarded run and no Stop hook counts"),
      some: (counts) => stopHookFault(counts).match({ some: failed, nothing: () => passed }),
    }),
  ]);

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
