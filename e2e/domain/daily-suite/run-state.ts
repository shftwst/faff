// A run in progress, as the suite keeps it in the run folder between calls from the launcher: what
// is under test, the plan, how far the plan has got, and how each step that ran ended.

import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import type { Document } from "../json/document.ts";
import { type JsonFields, parseDocument } from "../json/parse.ts";
import type { ParseError } from "../json/parse-error.ts";
import { type Shape, aBoolean, aCount, aText, aTextList, anInteger, anObject } from "../json/shapes.ts";
import type { Mark, PlannedStep, StepAction, StepRun, UsageSource } from "./plan.ts";
import { type ExitRule, STEP_STATUSES, type StepStatus } from "./step.ts";

export const RUN_STATE_FILE = "run-state.json";
export const STEP_LOG_FILE = "steps.tsv";

export interface RunContext {
  /** The pull request under test, when the run is not against main. */
  readonly candidate: Maybe<string>;
  /** The commit under test. Nothing when the run could not check one out. */
  readonly commit: Maybe<string>;
  /** For a pull request: its base, which its sizes are measured against. A run against main has none. */
  readonly control: Maybe<string>;
  /** What was checked, in words, when the run is for a pull request. */
  readonly note: Maybe<string>;
  /** The tiers the launcher asked for, as it named them; none named means every tier that is due. Nothing when the run's state could not be read. */
  readonly tiers: Maybe<readonly string[]>;
}

export interface RunState {
  readonly context: RunContext;
  readonly steps: readonly PlannedStep[];
  /** The id of the step that comes up next. */
  readonly next: number;
  /** The status of each step that has been recorded, by id. */
  readonly outcomes: ReadonlyMap<number, StepStatus>;
}

const runDocument = (run: StepRun): Document => ({
  timeout_seconds: run.timeoutSeconds,
  workdir: run.workdir,
  argv: run.argv,
  exit_rule: run.exitRule,
  advisory: run.advisory,
  paid: run.paid,
  usage: run.usage,
  marks: run.marks.map((mark) => ({ file: mark.file, value: mark.value, when: mark.when })),
  remove_after: run.removeAfter,
  remove_when_unsafe: run.removeWhenUnsafe,
});

export const runStateDocument = (state: RunState): Document => ({
  candidate: state.context.candidate,
  commit: state.context.commit,
  control: state.context.control,
  note: state.context.note,
  tiers: state.context.tiers,
  next: state.next,
  outcomes: Object.fromEntries([...state.outcomes].map(([id, status]) => [String(id), status])),
  steps: state.steps.map((step) => ({
    id: step.id,
    tier: step.tier,
    name: step.name,
    ...(step.action.kind === "skip" ? { skip: step.action.reason } : { run: runDocument(step.action.run) }),
  })),
});

const oneOf = <T extends string>(choices: readonly T[], expected: string): Shape<T> => ({
  expected,
  narrow: (value) => Maybe.fromNullable(choices.find((choice) => choice === value)),
});

const EXIT_RULES: readonly ExitRule[] = ["plain", "scenario", "installed"];
const USAGE_SOURCES: readonly UsageSource[] = ["scenario", "installed"];
const anExitRule = oneOf(EXIT_RULES, "an exit rule");
const aUsageSource = oneOf(USAGE_SOURCES, "a usage source");
const aMarkCondition = oneOf<Mark["when"]>(["always", "judged"], "always or judged");
const aStatus = oneOf(STEP_STATUSES, "a step status");

const parseMark = (fields: JsonFields): Result<Mark, ParseError> => Result.struct({ file: fields.required("file", aText), value: fields.required("value", aText), when: fields.required("when", aMarkCondition) });

const parseRun = (fields: JsonFields): Result<StepRun, ParseError> =>
  Result.struct({
    timeoutSeconds: fields.required("timeout_seconds", aCount),
    workdir: fields.required("workdir", aText),
    argv: fields.required("argv", aTextList),
    exitRule: fields.required("exit_rule", anExitRule),
    advisory: fields.required("advisory", aBoolean),
    paid: fields.required("paid", aBoolean),
    usage: fields.optional("usage", aUsageSource),
    marks: fields.children("marks", parseMark),
    removeAfter: fields.required("remove_after", aTextList),
    removeWhenUnsafe: fields.required("remove_when_unsafe", aTextList),
  });

const parseAction = (fields: JsonFields): Result<StepAction, ParseError> =>
  fields.optional("skip", aText).andThen((skipped) =>
    skipped.match({
      some: (reason): Result<StepAction, ParseError> => Result.ok({ kind: "skip", reason }),
      nothing: () => fields.child("run", parseRun).map((run): StepAction => ({ kind: "run", run })),
    }),
  );

const parseStep = (fields: JsonFields): Result<PlannedStep, ParseError> =>
  Result.struct({ id: fields.required("id", aCount), tier: fields.required("tier", aText), name: fields.required("name", aText), action: parseAction(fields) });

const statusesById: Shape<ReadonlyMap<number, StepStatus>> = {
  expected: "an object of step statuses by id",
  narrow: (value) =>
    anObject.narrow(value).andThen((object) => {
      const pairs = Object.entries(object).flatMap(([id, status]) => aStatus.narrow(status).filter(() => /^\d+$/.test(id)).match({ some: (read) => [[Number(id), read] as const], nothing: () => [] }));
      return pairs.length === Object.keys(object).length ? Maybe.some(new Map(pairs)) : Maybe.nothing();
    }),
};

export const parseRunState = (source: string, text: string): Result<RunState, ParseError> =>
  parseDocument(source, text).andThen((fields) =>
    Result.struct({
      candidate: fields.optional("candidate", aText),
      commit: fields.optional("commit", aText),
      control: fields.optional("control", aText),
      note: fields.optional("note", aText),
      tiers: fields.optional("tiers", aTextList),
      next: fields.required("next", anInteger),
      outcomes: fields.required("outcomes", statusesById),
      steps: fields.children("steps", parseStep),
    }).map(({ next, outcomes, steps, ...context }) => ({ context, steps, next, outcomes })),
  );
