// One step of a run as it is recorded: a line of the run's steps.tsv, in the layout the Python
// suite wrote, and the rule that turns a step's exit code into its status.

import { Maybe } from "../../kernel/maybe.ts";

export const STEP_STATUSES = ["pass", "fail", "warn", "timeout", "skipped", "stale"] as const;
export type StepStatus = (typeof STEP_STATUSES)[number];

export interface StepRecord {
  readonly tier: string;
  readonly name: string;
  readonly status: StepStatus;
  readonly exit: number;
  readonly seconds: number;
}

/** Statuses that fail a run. A warn is an advisory step that failed, and does not. */
export const FAILING: readonly StepStatus[] = ["fail", "timeout"];
/** Statuses of a step that did not judge anything. */
export const NOT_RUN: readonly StepStatus[] = ["skipped", "stale"];

/** How a step's exit code is read. */
export type ExitRule =
  /** 0 passes and anything else fails. */
  | "plain"
  /** A scenario's runner: 3 means it had nothing to run and 4 that the prose it reads is gone at a commit. */
  | "scenario"
  /** An installed run: 5 means its folder holds a secret, which is never softened to a warning. */
  | "installed";

/** `timeout` exits with 124 when it stopped the step, and 137 when it had to kill it. */
const TIMED_OUT: readonly number[] = [124, 137];
export const SCENARIO_NOTHING_TO_RUN = 3;
export const SCENARIO_STALE = 4;
export const INSTALLED_UNSAFE_TO_KEEP = 5;

export const statusOfExit = (exit: number, rule: ExitRule, advisory: boolean): StepStatus => {
  if (exit === 0) return "pass";
  if (TIMED_OUT.includes(exit)) return "timeout";
  if (rule === "scenario" && exit === SCENARIO_NOTHING_TO_RUN) return "skipped";
  if (rule === "scenario" && exit === SCENARIO_STALE) return "stale";
  if (rule === "installed" && exit === INSTALLED_UNSAFE_TO_KEEP) return "fail";
  return advisory ? "warn" : "fail";
};

export const stepLine = (step: StepRecord): string => `${[step.tier, step.name, step.status, step.exit, step.seconds].join("\t")}\n`;

const parseStatus = (text: string): Maybe<StepStatus> => Maybe.fromNullable(STEP_STATUSES.find((status) => status === text));

const wholeNumber = (text: string): Maybe<number> => (/^-?\d+$/.test(text) ? Maybe.some(Number(text)) : Maybe.nothing());

const parseLine = (line: string): Maybe<StepRecord> => {
  const [tier, name, status, exit, seconds, ...extra] = line.split("\t");
  if (extra.length > 0) return Maybe.nothing();
  return Maybe.fromNullable(tier).andThen((tierText) =>
    Maybe.fromNullable(name).andThen((nameText) =>
      Maybe.fromNullable(status).andThen(parseStatus).andThen((statusRead) =>
        Maybe.fromNullable(exit).andThen(wholeNumber).andThen((exitRead) =>
          Maybe.fromNullable(seconds).andThen(wholeNumber).map((secondsRead) => ({ tier: tierText, name: nameText, status: statusRead, exit: exitRead, seconds: secondsRead })),
        ),
      ),
    ),
  );
};

export interface StepLog {
  readonly steps: readonly StepRecord[];
  /** Lines that are not a step, as they were written. A run with one cannot be trusted to have passed. */
  readonly unreadable: readonly string[];
}

export const parseStepLog = (text: string): StepLog => {
  const lines = text.split("\n").filter((line) => line !== "");
  const read = lines.map((line) => ({ line, step: parseLine(line) }));
  return { steps: Maybe.values(read.map((entry) => entry.step)), unreadable: read.filter((entry) => entry.step.isNothing()).map((entry) => entry.line) };
};
