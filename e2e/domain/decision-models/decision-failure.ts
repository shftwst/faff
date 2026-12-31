// Why a decision model gave no usable answer for a packet. The description is written into the run
// file's attempt and shown to the operator. It never holds a key, a request body or a provider's
// reply; it may hold the end of an adapter program's standard error.

import { unreachable } from "../../kernel/defect.ts";
import { type ProcessError, describeProcessError } from "../failure/process.ts";
import { type DecisionError, describeDecisionError } from "./decision.ts";
import { type EndpointRefusal, describeEndpointRefusal } from "./providers/chat-completions.ts";
import { type ReplyFault, describeReplyFault } from "./providers/reply-fault.ts";

export type DecisionFailure =
  | { readonly kind: "credential-missing"; readonly provider: string; readonly variable: string }
  /** The model id is an alias or is not in the form the provider pins a version with. */
  | { readonly kind: "model-not-pinned"; readonly provider: string; readonly rule: string }
  | { readonly kind: "endpoint-refused"; readonly refusal: EndpointRefusal }
  /** The request failed before an answer came, or ran out of time. `cause` says which, and what the network layer said. */
  | { readonly kind: "no-response"; readonly provider: string; readonly cause: NoResponse }
  | { readonly kind: "http-status"; readonly provider: string; readonly status: number }
  | { readonly kind: "redirected"; readonly provider: string }
  /** The provider answered, and the answer is not a decision this harness accepts. `fault` names what was wrong, never the content. */
  | { readonly kind: "reply-refused"; readonly provider: string; readonly fault: ReplyFault }
  | { readonly kind: "program-missing"; readonly program: string }
  | { readonly kind: "program-not-started"; readonly program: string; readonly cause: ProcessError }
  | { readonly kind: "program-timed-out"; readonly program: string; readonly afterMs: number; readonly stderr: string }
  | { readonly kind: "program-failed"; readonly program: string; readonly ending: ProgramEnding; readonly stderr: string }
  | { readonly kind: "output-not-json"; readonly program: string; readonly stderr: string }
  | { readonly kind: "decision-invalid"; readonly error: DecisionError; readonly stderr: string }
  | { readonly kind: "scratch-folder-failed"; readonly detail: string };

/** A request that got no answer. `phase` is where it stopped, and `detail` is what the network layer said, which names the host and never the request. */
export interface NoResponse {
  readonly phase: "sending" | "reading";
  readonly timedOut: boolean;
  readonly detail: string;
}

/** How a program that did not give an answer ended: with a failing exit code, by a signal, or stopped by the harness for the reason in `cause`. */
export type ProgramEnding =
  | { readonly kind: "exit-code"; readonly code: number }
  | { readonly kind: "signal"; readonly signal: string }
  | { readonly kind: "stopped"; readonly cause: ProcessError };

const describeProgramEnding = (ending: ProgramEnding): string => {
  switch (ending.kind) {
    case "exit-code":
      return `exit code ${ending.code}`;
    case "signal":
      return ending.signal;
    case "stopped":
      return describeProcessError(ending.cause);
    default:
      return unreachable(ending, "describeProgramEnding");
  }
};

const describeNoResponse = (provider: string, cause: NoResponse): string =>
  cause.timedOut ? `${provider} request timed out while ${cause.phase} (${cause.detail})` : `${provider} request failed while ${cause.phase} (${cause.detail})`;

export const STDERR_EXCERPT_LIMIT = 2000;

/** The end of what a program wrote to standard error, where its last words are, cut to a fixed length. */
export const stderrExcerpt = (stderr: string): string => {
  const trimmed = stderr.trim();
  return trimmed.length <= STDERR_EXCERPT_LIMIT ? trimmed : `[...] ${trimmed.slice(trimmed.length - STDERR_EXCERPT_LIMIT)}`;
};

const said = (stderr: string): string => (stderr === "" ? "; it wrote nothing to standard error" : `; standard error ended: ${stderr}`);

export const describeDecisionFailure = (failure: DecisionFailure): string => {
  switch (failure.kind) {
    case "credential-missing":
      return `Set ${failure.variable} for ${failure.provider}`;
    case "model-not-pinned":
      return `${failure.provider}: ${failure.rule}`;
    case "endpoint-refused":
      return describeEndpointRefusal(failure.refusal);
    case "no-response":
      return describeNoResponse(failure.provider, failure.cause);
    case "http-status":
      return `${failure.provider} returned HTTP ${failure.status}`;
    case "redirected":
      return `${failure.provider} endpoint redirected the request`;
    case "reply-refused":
      return `${failure.provider} ${describeReplyFault(failure.fault)}`;
    case "program-missing":
      return `${failure.program} is not installed or not on PATH`;
    case "program-not-started":
      return `${failure.program} could not start (${failure.cause.kind === "could-not-start" ? failure.cause.detail : describeProcessError(failure.cause)})`;
    case "program-timed-out":
      return `${failure.program} timed out after ${failure.afterMs / 1000} seconds${said(failure.stderr)}`;
    case "program-failed":
      return `${failure.program} ended with ${describeProgramEnding(failure.ending)}${said(failure.stderr)}`;
    case "output-not-json":
      return `${failure.program} printed something that is not JSON${said(failure.stderr)}`;
    case "decision-invalid":
      return `${describeDecisionError(failure.error)}${failure.stderr === "" ? "" : said(failure.stderr)}`;
    case "scratch-folder-failed":
      return `a scratch folder could not be made (${failure.detail})`;
    default:
      return unreachable(failure, "describeDecisionFailure");
  }
};
