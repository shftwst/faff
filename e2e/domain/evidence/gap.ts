// Why a piece of evidence is not there to be read. A check that needs it answers `unscorable` with these words.

import { unreachable } from "../../kernel/defect.ts";
import type { Result } from "../../kernel/result.ts";
import { type ProbeError, describeProbeError } from "../failure/behaviour-probe.ts";
import { type GitError, describeGitError } from "../failure/git-repository.ts";
import type { StoreError } from "../failure/run-store.ts";
import { type ParseError, describeParseError } from "../json/parse-error.ts";

/** What stood in the way of a fact: git or the behaviour probe failed, or the records do not hold it, which `reason` says in words. */
export type Obstacle =
  | { readonly kind: "git-failed"; readonly cause: GitError }
  | { readonly kind: "probe-failed"; readonly cause: ProbeError }
  | { readonly kind: "not-recorded"; readonly reason: string };

const describeObstacle = (obstacle: Obstacle): string => {
  switch (obstacle.kind) {
    case "git-failed":
      return describeGitError(obstacle.cause);
    case "probe-failed":
      return describeProbeError(obstacle.cause);
    case "not-recorded":
      return obstacle.reason;
    default:
      return unreachable(obstacle, "describeObstacle");
  }
};

export type EvidenceGap =
  | ParseError
  | { readonly kind: "file-missing"; readonly source: string }
  | { readonly kind: "file-unreadable"; readonly source: string; readonly detail: string }
  | { readonly kind: "no-orchestrator-run"; readonly runsFolder: string }
  | { readonly kind: "several-orchestrator-runs"; readonly runs: readonly string[] }
  | { readonly kind: "not-established"; readonly fact: string; readonly obstacle: Obstacle };

/** A read of the run folder that failed, as the gap it leaves in the evidence. */
export const gapFor = (error: StoreError): EvidenceGap =>
  error.kind === "not-found" ? { kind: "file-missing", source: error.path } : { kind: "file-unreadable", source: error.path, detail: error.detail };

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
      return `${gap.fact} could not be established (${describeObstacle(gap.obstacle)})`;
    default:
      return unreachable(gap, "describeGap");
  }
};
