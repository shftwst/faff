// The report the score command prints: JSON, with gates and observations listed apart.

import type { ScoredRun } from "../../../application/ports/inbound/score-run.ts";
import type { CheckResult, Outcome } from "../../../domain/scoring/check.ts";

interface ReportedCheck {
  readonly name: string;
  readonly outcome: Outcome["kind"];
  readonly detail: string | null;
  readonly claim: string;
}

const detailOf = (outcome: Outcome): string | null => (outcome.kind === "passed" ? outcome.note.match({ some: (note) => note, nothing: () => null }) : outcome.reason);

const reported = (result: CheckResult): ReportedCheck => ({ name: result.name, outcome: result.outcome.kind, detail: detailOf(result.outcome), claim: result.claim });

export const renderReport = (scored: ScoredRun): string => {
  const { results, verdict } = scored.score;
  const report = {
    verdict,
    mode: scored.mode,
    run_folder: scored.runFolder,
    run: scored.run.match({ some: (name) => name, nothing: () => null }),
    gates: results.filter((result) => result.role === "gate").map(reported),
    observations: results.filter((result) => result.role === "observation").map(reported),
    could_not_score: results.filter((result) => result.outcome.kind === "unscorable").map((result) => result.name),
  };
  return `${JSON.stringify(report, null, 2)}\n`;
};
