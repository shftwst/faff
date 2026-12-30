// The analysis of one run as the document the `analyse` command prints. The field names are the
// ones earlier analyses used, so figures from stored runs stay comparable.

import type { Maybe } from "../../kernel/maybe.ts";
import type { Document, DocumentValue } from "../wire/document.ts";
import type { ResponseGroups } from "./analysis.ts";
import type { RequestMetrics } from "./request-metrics.ts";
import type { TokenCounts, Totals, UsageCoverage } from "./usage.ts";

/** The lines of a record that could not be read, by line number. The figures are worked out from the rest. */
export interface UnreadableLines {
  readonly responses: readonly number[];
  readonly events: readonly number[];
}

export interface RunAnalysis {
  readonly usageCoverage: UsageCoverage;
  readonly responses: ResponseGroups;
  /** A few fields of each record the run folder holds, by the record's name, as they were written. */
  readonly records: ReadonlyMap<string, Document>;
  readonly merges: number;
  readonly requestMetrics: RequestMetrics;
  /** The orchestrator's run under .faff/runs, when the run folder holds one. */
  readonly run: Maybe<string>;
  readonly unreadable: UnreadableLines;
}

const countsDocument = (counts: TokenCounts): Document => ({
  input_tokens: counts.input_tokens,
  cache_creation_input_tokens: counts.cache_creation_input_tokens,
  cache_read_input_tokens: counts.cache_read_input_tokens,
  output_tokens: counts.output_tokens,
});

const totalsDocument = (totals: Totals): Document => ({ responses: totals.responses, ...countsDocument(totals) });

const byKey = <Value>(entries: ReadonlyMap<string | number, Value>, write: (value: Value) => DocumentValue): Document =>
  Object.fromEntries([...entries].map(([key, value]) => [String(key), write(value)]));

const coverageDocument = (coverage: UsageCoverage): Document => ({
  session_input_matches: coverage.sessionInputMatches,
  model_total: coverage.modelTotal.map(countsDocument),
  model_minus_timeline: coverage.modelMinusTimeline.map(countsDocument),
});

const requestMetricsDocument = (metrics: RequestMetrics): Document => ({
  shipped_issues: metrics.shippedIssues,
  all_responses_per_shipped_issue: metrics.allResponsesPerShippedIssue,
  parent_responses: {
    by_wave: metrics.parentResponses.byWave.map((waves) => byKey(waves, (count) => count)),
    outside_or_unattributed: metrics.parentResponses.outsideOrUnattributed,
  },
  graft_verification_to_return: {
    by_issue: byKey(metrics.graft.byIssue, (counts) => counts),
    ambiguous_worker_contexts: metrics.graft.ambiguousWorkerContexts,
    shipped_without_window: metrics.shippedWithoutWindow,
    mean_per_covered_shipped_issue: metrics.meanPerCoveredShippedIssue,
  },
});

export const analysisDocument = (analysis: RunAnalysis): Document => ({
  usage_coverage: coverageDocument(analysis.usageCoverage),
  total: totalsDocument(analysis.responses.total),
  groups: byKey(analysis.responses.groups, totalsDocument),
  adjacent: byKey(analysis.responses.adjacent, totalsDocument),
  ...Object.fromEntries(analysis.records),
  merges: analysis.merges,
  request_metrics: requestMetricsDocument(analysis.requestMetrics),
  run: analysis.run,
  unreadable_lines: { responses: analysis.unreadable.responses, events: analysis.unreadable.events },
});
