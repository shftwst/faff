// What the application offers during a study: collect one arm's answers into its run file,
// picking up where an earlier collection stopped.

import { unreachable } from "../../../kernel/defect.ts";
import type { Maybe } from "../../../kernel/maybe.ts";
import type { Result } from "../../../kernel/result.ts";
import { type ArmMismatch, type Provider, describeArmMismatch } from "../../../domain/decision-models/arm.ts";
import { type DecisionFailure, describeDecisionFailure } from "../../../domain/decision-models/decision-failure.ts";
import { type ManifestError, describeManifestError } from "../../../domain/decision-models/manifest.ts";
import { type ParseError, describeParseError } from "../../../domain/json/parse-error.ts";
import { describeRunRecordStoreError, type RunRecordStoreError } from "../../../domain/failure/run-record-store.ts";
import { type ArmSourcesError, describeArmSourcesError } from "../../../domain/failure/arm-sources.ts";
import { describeStudyFileError, type StudyFileError } from "../../../domain/failure/study-files.ts";

export interface RunArmRequest {
  readonly packetsPath: string;
  /** The arm's run file. It is created when missing and resumed when present. */
  readonly outPath: string;
  readonly provider: Provider;
  readonly model: string;
  /** For the external provider: the adapter program's command line, as a JSON list of text. */
  readonly command: Maybe<string>;
  /** Tells apart two arms whose files are the same, such as a changed deployment behind one endpoint. */
  readonly adapterRevision: Maybe<string>;
  /** How long an adapter program may take over one packet. */
  readonly timeoutSeconds: number;
  /** The operator's word that packets with a failed or unfinished attempt may be asked again. */
  readonly retryFailed: boolean;
}

export interface ArmProgress {
  readonly completed: number;
  readonly attempts: number;
}

export type RunArmError =
  | { readonly kind: "packets-unreadable"; readonly cause: StudyFileError }
  | { readonly kind: "packets-not-json"; readonly cause: ParseError }
  | ManifestError
  | { readonly kind: "model-missing" }
  | { readonly kind: "command-required" }
  | { readonly kind: "command-not-allowed" }
  | { readonly kind: "timeout-not-positive" }
  | { readonly kind: "arm-sources-unreadable"; readonly cause: ArmSourcesError }
  /** Another process is collecting into this run file. Nothing was asked. */
  | { readonly kind: "run-file-held"; readonly path: string }
  | { readonly kind: "run-file-unusable"; readonly cause: RunRecordStoreError }
  /** The run file was not started by this arm, so it is left as it is. */
  | { readonly kind: "run-file-of-another-arm"; readonly path: string; readonly mismatch: ArmMismatch }
  | { readonly kind: "retry-needs-authority"; readonly packetId: string; readonly earlierAttempts: number }
  /** The model gave no usable answer. The attempt is on record as failed, and the answers before it are kept. */
  | { readonly kind: "model-failed"; readonly packetId: string; readonly failure: DecisionFailure };

export const describeRunArmError = (error: RunArmError): string => {
  switch (error.kind) {
    case "packets-unreadable":
      return describeStudyFileError(error.cause);
    case "packets-not-json":
      return describeParseError(error.cause);
    case "manifest-malformed":
    case "packet-hash-mismatch":
      return describeManifestError(error);
    case "model-missing":
      return "model identifier is required";
    case "command-required":
      return "external provider requires --command as a JSON argv array";
    case "command-not-allowed":
      return "--command is only valid for external adapters";
    case "timeout-not-positive":
      return "timeout must be positive";
    case "arm-sources-unreadable":
      return describeArmSourcesError(error.cause);
    case "run-file-held":
      return `another process owns this run file (${error.path})`;
    case "run-file-unusable":
      return describeRunRecordStoreError(error.cause);
    case "run-file-of-another-arm":
      return `${error.path}: ${describeArmMismatch(error.mismatch)}`;
    case "retry-needs-authority":
      return `previous attempt incomplete or failed on ${error.packetId.slice(0, 12)}; use --retry-failed to authorize a retry`;
    case "model-failed":
      return `adapter failed on ${error.packetId.slice(0, 12)} (${describeDecisionFailure(error.failure)}); inspect adapter configuration before retrying`;
    default:
      return unreachable(error, "describeRunArmError");
  }
};

export interface RunArm {
  execute(request: RunArmRequest): Promise<Result<ArmProgress, RunArmError>>;
}
