// The comparison as the `compare` command prints it: JSON with the field names the Python study
// used, so earlier reports and new ones read alike. A rate whose denominator was zero is null.
// Numbers are written as JavaScript writes them: a whole-valued rate is 1 or 0 where Python wrote 1.0 or 0.0.

import { armDocument } from "../../../domain/decision-models/arm.ts";
import type { Comparison, Panel, SplitReport, Usage } from "../../../domain/decision-models/comparison.ts";
import { type UsageCounter, usageDocument } from "../../../domain/decision-models/decision.ts";
import { orderedDocument } from "../../../domain/json/json-text.ts";
import type { Routing, Summary } from "../../../domain/decision-models/statistics.ts";
import type { Document } from "../../../domain/json/document.ts";

const summaryDocument = (summary: Summary): Document => ({
  cases: summary.cases,
  correct: summary.correct,
  accuracy: summary.accuracy,
  multiclass_brier: summary.multiclassBrier,
  cases_with_probabilities: summary.casesWithProbabilities,
  confusion_expected_by_predicted: { supported: { ...summary.confusion.supported }, contradicted: { ...summary.confusion.contradicted }, insufficient: { ...summary.confusion.insufficient } },
  false_clearances: summary.falseClearances,
  false_clear_rate_among_unproved: summary.falseClearRateAmongUnproved,
  error_rate_among_clearances: summary.errorRateAmongClearances,
});

const countersDocument = (counters: readonly UsageCounter[]): Document => usageDocument(counters);

const usageReport = (usage: Usage): Document => ({
  totals_on_success: countersDocument(usage.totalsOnSuccess),
  cases_reporting_each_counter: countersDocument(usage.casesReportingEachCounter),
  recorded_attempts: usage.recordedAttempts,
  failed_or_incomplete_attempts: usage.failedOrIncompleteAttempts,
});

const routingDocument = (routing: Routing): Document => ({
  first_stage_retained: routing.firstStageRetained,
  fallback_required: routing.fallbackRequired,
  retained_fraction: routing.retainedFraction,
  first_stage_false_clearances: routing.firstStageFalseClearances,
  paired_outcome: summaryDocument(routing.pairedOutcome),
});

const panelDocument = (panel: Panel): Document => ({
  a: summaryDocument(panel.a),
  b: summaryDocument(panel.b),
  paired_correctness: orderedDocument(panel.pairedCorrectness.map((count) => [count.outcome, count.cases])),
});

const splitDocument = (report: SplitReport): Document => ({
  panels: orderedDocument(report.panels.map((panel) => [panel.name, panelDocument(panel)])),
  usage_a: usageReport(report.usageA),
  usage_b: usageReport(report.usageB),
  disagreement_ids: report.disagreementIds,
  simulated_a_then_b: routingDocument(report.simulatedAThenB),
  simulated_b_then_a: routingDocument(report.simulatedBThenA),
});

export const comparisonDocument = (comparison: Comparison): Document => ({
  a: armDocument(comparison.a),
  b: armDocument(comparison.b),
  threshold: comparison.threshold,
  splits: orderedDocument(comparison.splits.map((report) => [report.split, splitDocument(report)])),
});
