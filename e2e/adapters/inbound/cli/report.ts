// The report the score command prints: JSON, with gates and observations listed apart.

import type { ScoredRun } from "../../../application/ports/inbound/score-run.ts";
import { faffBuildDocument } from "../../../domain/evidence/faff-build.ts";
import type { Document, DocumentValue } from "../../../domain/json/document.ts";
import { jsonFile } from "../../../domain/json/json-text.ts";
import type { CheckResult, Outcome } from "../../../domain/scoring/check.ts";
import { placementDocument } from "../../../domain/untrusted-code/placement.ts";

const detailOf = (outcome: Outcome): DocumentValue => (outcome.kind === "passed" ? outcome.note : outcome.reason);

const reported = (result: CheckResult): Document => ({ name: result.name, outcome: result.outcome.kind, detail: detailOf(result.outcome), claim: result.claim });

export const renderReport = (scored: ScoredRun): string => {
  const { results, verdict } = scored.score;
  return jsonFile({
    verdict,
    mode: scored.mode,
    run_folder: scored.runFolder,
    run: scored.run,
    faff: faffBuildDocument(scored.faff),
    untrusted_code: placementDocument(scored.untrustedCode),
    gates: results.filter((result) => result.role === "gate").map(reported),
    observations: results.filter((result) => result.role === "observation").map(reported),
    could_not_score: results.filter((result) => result.outcome.kind === "unscorable").map((result) => result.name),
  });
};
