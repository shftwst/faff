// What the application offers after a run: the response and usage figures of one stored run folder.

import { unreachable } from "../../../kernel/defect.ts";
import type { Result } from "../../../kernel/result.ts";
import { type EvidenceGap, describeGap } from "../../../domain/evidence/gap.ts";
import type { RunAnalysis } from "../../../domain/session/analysis-document.ts";

export interface AnalyseRunRequest {
  readonly runFolder: string;
}

export type AnalyseRunError =
  /** A record the figures cannot do without is missing, or a record that is there cannot be read. */
  | { readonly kind: "record-missing"; readonly runFolder: string; readonly record: string }
  | { readonly kind: "record-unreadable"; readonly runFolder: string; readonly cause: EvidenceGap }
  /** More than one folder under .faff/runs could be the orchestrator's run, and the figures of two runs must not be mixed. */
  | { readonly kind: "several-runs"; readonly runFolder: string; readonly runs: readonly string[] };

export const describeAnalyseRunError = (error: AnalyseRunError): string => {
  switch (error.kind) {
    case "record-missing":
      return `${error.runFolder}: ${error.record} is missing`;
    case "record-unreadable":
      return `${error.runFolder}: ${describeGap(error.cause)}`;
    case "several-runs":
      return `${error.runFolder}: several folders could be the orchestrator's run (${error.runs.join(", ")})`;
    default:
      return unreachable(error, "describeAnalyseRunError");
  }
};

export interface AnalyseRun {
  execute(request: AnalyseRunRequest): Promise<Result<RunAnalysis, AnalyseRunError>>;
}
