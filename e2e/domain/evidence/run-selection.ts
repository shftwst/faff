// Which folder under .faff/runs is the unattended run being scored.

import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import type { Scenario } from "../scenario/scenario.ts";
import type { EventLog } from "./events.ts";
import type { Evidence } from "./gap.ts";
import type { Ledger } from "./ledger.ts";

/** A folder under .faff/runs that holds a run ledger. */
export interface RunCandidate {
  readonly name: string;
  readonly ledger: Evidence<Ledger>;
  readonly events: Evidence<EventLog>;
}

const ORCHESTRATOR_EVENTS: ReadonlySet<string> = new Set(["issue-admitted", "tidy-done", "discovered-scope-filed"]);

const logsOrchestratorWork = (candidate: RunCandidate): boolean =>
  candidate.events.map((log) => log.events.some((event) => ORCHESTRATOR_EVENTS.has(event.type))).unwrapOr(() => false);

const admittedTheChain = (candidate: RunCandidate, scenario: Scenario): boolean =>
  candidate.ledger
    .map((ledger) => ledger.admitted.map((admitted) => admitted.includes(scenario.tickets.first) && admitted.includes(scenario.tickets.dependent)).unwrapOr(false))
    .unwrapOr(() => false);

/** A prep or build session can open a run folder of its own. Only the orchestrator admits tickets, tidies and files scope. */
export const isOrchestratorRun = (candidate: RunCandidate, scenario: Scenario): boolean =>
  candidate.name.toLowerCase().includes("beep") || logsOrchestratorWork(candidate) || admittedTheChain(candidate, scenario);

// The Python used two rules: its scorer took the one folder that passed the test above, and its
// outcome report took the one folder with "beep" in its name. This is now the only rule.
export const selectOrchestratorRun = (runsFolder: string, candidates: readonly RunCandidate[], scenario: Scenario): Evidence<RunCandidate> => {
  const [first, ...others] = candidates.filter((candidate) => isOrchestratorRun(candidate, scenario));
  return Maybe.fromNullable(first).match({
    nothing: () => Result.err({ kind: "no-orchestrator-run", runsFolder }),
    some: (run) => (others.length === 0 ? Result.ok(run) : Result.err({ kind: "several-orchestrator-runs", runs: [run, ...others].map((candidate) => candidate.name) })),
  });
};
