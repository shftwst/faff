// invocation.json: how the harness started the agent and how the agent's process ended.

import type { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import { type JsonFields, parseDocument } from "../json/parse.ts";
import type { ParseError } from "../json/parse-error.ts";
import { aBoolean, aCount, aText, aTextList, anInteger } from "../json/shapes.ts";

/** Counts of the Stop hook events seen in the agent's session. Hook output is not kept. */
export interface StopHookCounts {
  readonly started: number;
  readonly completed: number;
  readonly errors: number;
  readonly blocks: number;
  readonly terminalBlocks: number;
}

/** Present when the harness reserved the run folder and installed the run owner's Stop hooks. */
export interface RunGuard {
  readonly reservedRunId: Maybe<string>;
  readonly stopHooks: Maybe<StopHookCounts>;
}

export interface Invocation {
  readonly installed: boolean;
  readonly terminal: boolean;
  readonly returnCode: Maybe<number>;
  readonly prompts: readonly string[];
  readonly guard: Maybe<RunGuard>;
  /** The commit of faff the harness installed for the run. */
  readonly revision: Maybe<string>;
}

const parseStopHooks = (fields: JsonFields): Result<StopHookCounts, ParseError> =>
  Result.struct({
    started: fields.required("started", aCount),
    completed: fields.required("completed", aCount),
    errors: fields.required("errors", aCount),
    blocks: fields.required("blocks", aCount),
    terminalBlocks: fields.required("terminal_blocks", aCount),
  });

const parseGuard = (fields: JsonFields): Result<Maybe<RunGuard>, ParseError> =>
  Result.struct({
    guarded: fields.optional("guarded_run", aBoolean),
    reservedRunId: fields.optional("reserved_run_id", aText),
    stopHooks: fields.optionalChild("stop_hooks", parseStopHooks),
  }).map(({ guarded, reservedRunId, stopHooks }) => guarded.filter((isGuarded) => isGuarded).map(() => ({ reservedRunId, stopHooks })));

export const parseInvocation = (source: string, text: string): Result<Invocation, ParseError> =>
  parseDocument(source, text).andThen((fields) =>
    Result.struct({
      installed: fields.required("installed", aBoolean),
      terminal: fields.required("terminal", aBoolean),
      returnCode: fields.optional("returncode", anInteger),
      prompts: fields.required("prompts", aTextList),
      guard: parseGuard(fields),
      revision: fields.optional("revision", aText),
    }),
  );
