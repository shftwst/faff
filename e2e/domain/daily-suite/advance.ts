// What a run does next: the first planned step that has not been dealt with, and whether it is
// run or skipped with a reason.

import { Maybe } from "../../kernel/maybe.ts";
import type { PlannedStep, StepRun } from "./plan.ts";
import type { RunState } from "./run-state.ts";
import type { StepStatus } from "./step.ts";

/** The seven-day token total against its cap. */
export interface TokenBudget {
  readonly used: number;
  readonly cap: number;
}

export const capReached = (budget: TokenBudget): boolean => budget.used >= budget.cap;

export const describeBudget = (budget: TokenBudget): string => `${budget.used} tokens used in the last 7 days, cap ${budget.cap}`;

export type Decision =
  | { readonly kind: "run"; readonly step: PlannedStep; readonly run: StepRun }
  /** Recorded as skipped, with the reason in the step's log. */
  | { readonly kind: "skip"; readonly step: PlannedStep; readonly reason: string; readonly note: string }
  | { readonly kind: "finished" };

export const decide = (state: RunState, budget: TokenBudget): Decision =>
  Maybe.fromNullable(state.steps.find((step) => step.id === state.next)).match({
    nothing: (): Decision => ({ kind: "finished" }),
    some: (step): Decision => {
      if (step.action.kind === "skip") return { kind: "skip", step, reason: step.action.reason, note: step.action.reason };
      const { run } = step.action;
      if (run.paid && capReached(budget)) return { kind: "skip", step, reason: describeBudget(budget), note: "weekly token cap" };
      return { kind: "run", step, run };
    },
  });

/** The state once a step has been recorded. */
export const advanced = (state: RunState, step: PlannedStep, status: StepStatus): RunState => ({ ...state, next: step.id + 1, outcomes: new Map(state.outcomes).set(step.id, status) });

/**
 * What the launcher is told, as fields it reads apart at NUL bytes: `run`, the step's id, its
 * name, its time limit in seconds, its working folder and then its command; or `done` alone.
 */
export const instructionFor = (decision: Decision): Maybe<string> => {
  const fields = (parts: readonly string[]): string => parts.map((part) => `${part}\0`).join("");
  if (decision.kind === "run") return Maybe.some(fields(["run", String(decision.step.id), decision.step.name, String(decision.run.timeoutSeconds), decision.run.workdir, ...decision.run.argv]));
  if (decision.kind === "finished") return Maybe.some(fields(["done"]));
  return Maybe.nothing();
};
