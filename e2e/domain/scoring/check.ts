// A check is one named question about a finished run, answered from evidence alone. It is a pure
// function: it reads no file, starts no process and looks at no clock.

import { unreachable } from "../../kernel/defect.ts";
import { Maybe } from "../../kernel/maybe.ts";

/** `note` carries a measurement worth reporting beside a pass, such as a count. */
export interface Passed {
  readonly kind: "passed";
  readonly note: Maybe<string>;
}

/** faff did not do what the scenario expects. `reason` says what was seen and what was expected. */
export interface Failed {
  readonly kind: "failed";
  readonly reason: string;
}

/** The evidence needed to answer is missing or malformed, so the run says nothing about faff here. */
export interface Unscorable {
  readonly kind: "unscorable";
  readonly reason: string;
}

export type Outcome = Passed | Failed | Unscorable;

// The constructors give the union, so the branches of a `match` agree on their type.
export const passed: Outcome = { kind: "passed", note: Maybe.nothing() };
export const passedWith = (note: string): Outcome => ({ kind: "passed", note: Maybe.some(note) });
export const failed = (reason: string): Outcome => ({ kind: "failed", reason });
export const unscorable = (reason: string): Outcome => ({ kind: "unscorable", reason });

/** A gate counts toward the verdict. An observation is reported beside it and does not. */
export type Role = "gate" | "observation";

export interface Check<Evidence> {
  readonly name: string;
  readonly role: Role;
  /** What the check establishes about faff, in one sentence a person can read in a report. */
  readonly claim: string;
  readonly evaluate: (evidence: Evidence) => Outcome;
}

export interface CheckResult {
  readonly name: string;
  readonly role: Role;
  readonly claim: string;
  readonly outcome: Outcome;
}

export type Verdict = "passed" | "failed" | "unscorable";

export interface Score {
  readonly verdict: Verdict;
  readonly results: readonly CheckResult[];
}

export const runChecks = <Evidence>(checks: readonly Check<Evidence>[], evidence: Evidence): readonly CheckResult[] =>
  checks.map((check) => ({ name: check.name, role: check.role, claim: check.claim, outcome: check.evaluate(evidence) }));

/** Reads gates only. Any failed gate fails the run. With none failed, an unscorable gate leaves the run without a verdict on faff. */
export const verdictOf = (results: readonly CheckResult[]): Verdict => {
  const gates = results.filter((result) => result.role === "gate");
  const kinds = new Set(gates.map((gate) => gate.outcome.kind));
  if (kinds.has("failed")) return "failed";
  if (kinds.has("unscorable") || gates.length === 0) return "unscorable";
  return "passed";
};

export const score = <Evidence>(checks: readonly Check<Evidence>[], evidence: Evidence): Score => {
  const results = runChecks(checks, evidence);
  return { verdict: verdictOf(results), results };
};

export const describeOutcome = (outcome: Outcome): string => {
  switch (outcome.kind) {
    case "passed":
      return outcome.note.match({ some: (note) => `passed: ${note}`, nothing: () => "passed" });
    case "failed":
      return `failed: ${outcome.reason}`;
    case "unscorable":
      return `could not score: ${outcome.reason}`;
    default:
      return unreachable(outcome, "describeOutcome");
  }
};
