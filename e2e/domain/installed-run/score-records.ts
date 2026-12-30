// score.json and workflow.json as the driver writes them after scoring its own run. The layout
// keeps the fields earlier runs wrote (`pass`, `assertions`, `checks`), so a reader of stored runs
// reads new ones too, and adds the verdict, which tells a failed run from one that could not be scored.

import { type FaffBuild, faffBuildDocument } from "../evidence/faff-build.ts";
import type { CheckResult, Outcome, Score } from "../scoring/check.ts";
import type { Document, DocumentValue } from "../json/document.ts";

const hasPassed = (result: CheckResult): boolean => result.outcome.kind === "passed";

const byName = (results: readonly CheckResult[], write: (result: CheckResult) => DocumentValue): Document => Object.fromEntries(results.map((result) => [result.name, write(result)]));

const detailOf = (outcome: Outcome): DocumentValue => (outcome.kind === "passed" ? outcome.note : outcome.reason);

/** Every check, gate or observation, with what it found, and the build of faff that was judged. */
export const scoreDocument = (score: Score, faff: FaffBuild): Document => ({
  pass: score.verdict === "passed",
  verdict: score.verdict,
  faff: faffBuildDocument(faff),
  assertions: byName(score.results, hasPassed),
  details: byName(score.results, (result) => ({ role: result.role, outcome: result.outcome.kind, detail: detailOf(result.outcome), claim: result.claim })),
});

/** The gates alone, which decide the verdict. A gate that could not be scored reads false here and is named in `could_not_score`. */
export const workflowDocument = (score: Score): Document => {
  const gates = score.results.filter((result) => result.role === "gate");
  return {
    pass: score.verdict === "passed",
    verdict: score.verdict,
    checks: byName(gates, hasPassed),
    could_not_score: gates.filter((gate) => gate.outcome.kind === "unscorable").map((gate) => gate.name),
  };
};
