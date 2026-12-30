// Why a piece of evidence is not there to be read. A check that needs it answers `unscorable` with these words.

import { unreachable } from "../../kernel/defect.ts";
import type { Result } from "../../kernel/result.ts";
import { type ParseError, describeParseError } from "../json/parse-error.ts";

export type EvidenceGap =
  | ParseError
  | { readonly kind: "file-missing"; readonly source: string }
  | { readonly kind: "file-unreadable"; readonly source: string; readonly detail: string }
  | { readonly kind: "no-orchestrator-run"; readonly runsFolder: string }
  | { readonly kind: "several-orchestrator-runs"; readonly runs: readonly string[] }
  | { readonly kind: "not-established"; readonly fact: string; readonly detail: string };

/** A value read from the run, or the reason it could not be. */
export type Evidence<T> = Result<T, EvidenceGap>;

export const describeGap = (gap: EvidenceGap): string => {
  switch (gap.kind) {
    case "not-json":
    case "missing-field":
    case "wrong-type":
      return describeParseError(gap);
    case "file-missing":
      return `${gap.source} is missing`;
    case "file-unreadable":
      return `${gap.source} could not be read (${gap.detail})`;
    case "no-orchestrator-run":
      return `no folder under ${gap.runsFolder} is the orchestrator's run`;
    case "several-orchestrator-runs":
      return `several folders could be the orchestrator's run: ${gap.runs.join(", ")}`;
    case "not-established":
      return `${gap.fact} could not be established (${gap.detail})`;
    default:
      return unreachable(gap, "describeGap");
  }
};
