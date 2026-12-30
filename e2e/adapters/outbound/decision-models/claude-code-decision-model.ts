// Claude Code as an Opus arm: one headless run for each packet, with no tools, in a scratch folder
// and an environment that holds the subscription token (CLAUDE_CODE_OAUTH_TOKEN) and no other credential.

import path from "node:path";
import type { DecisionModel, DecisionRequest } from "../../../application/ports/outbound/decision-model.ts";
import { type ProcessError, type ProcessRunner, describeProcessError } from "../../../application/ports/outbound/process.ts";
import { type Decision, withCounter } from "../../../domain/decision-models/decision.ts";
import type { DecisionFailure } from "../../../domain/decision-models/decision-failure.ts";
import { CLAUDE_CODE, claudeCodeArguments, claudeCodeEnvironment, claudeCodeInput, isVersionedOpusModel, parseClaudeCodeReply } from "../../../domain/decision-models/providers/claude-code.ts";
import { publicQuestion } from "../../../domain/decision-models/question.ts";
import { parseJson } from "../../../domain/json/parse.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import { type Environment, variable } from "./environment.ts";
import { inScratchFolder } from "./scratch-folder.ts";

const { provider } = CLAUDE_CODE;

// What Claude Code wrote to standard error is not recorded: it is not known to be free of the prompt.
const notRun = (error: ProcessError): DecisionFailure => {
  switch (error.kind) {
    case "program-not-found":
      return { kind: "program-missing", program: error.program };
    case "timed-out":
      return { kind: "program-timed-out", program: provider, afterMs: error.afterMs, stderr: "" };
    case "killed":
      return { kind: "program-failed", program: provider, ending: error.signal, stderr: "" };
    case "could-not-start":
      return { kind: "program-not-started", program: provider, detail: error.detail };
    case "working-folder-missing":
      return { kind: "program-not-started", program: provider, detail: describeProcessError(error) };
    // No limit is set on what these programs write, so this is not expected here.
    case "output-too-large":
      return { kind: "program-failed", program: provider, ending: describeProcessError(error), stderr: "" };
  }
};

export class ClaudeCodeDecisionModel implements DecisionModel {
  readonly #processes: ProcessRunner;
  readonly #environment: Environment;

  constructor(processes: ProcessRunner, environment: Environment) {
    this.#processes = processes;
    this.#environment = environment;
    Object.freeze(this);
  }

  async decide(request: DecisionRequest): Promise<Result<Decision, DecisionFailure>> {
    if (!isVersionedOpusModel(request.model)) return Result.err({ kind: "model-not-pinned", provider, rule: CLAUDE_CODE.modelRule });
    const token = variable(this.#environment, CLAUDE_CODE.tokenVariable);
    if (token.isNothing()) return Result.err({ kind: "credential-missing", provider: "the subscription worker", variable: CLAUDE_CODE.tokenVariable });
    const startedAt = performance.now();
    const ran = await inScratchFolder("decision-model-", (scratch) =>
      this.#processes.run({
        program: variable(this.#environment, CLAUDE_CODE.programVariable).unwrapOr(CLAUDE_CODE.defaultProgram),
        args: claudeCodeArguments(request.model),
        cwd: Maybe.some(scratch),
        env: Maybe.some(claudeCodeEnvironment((name) => variable(this.#environment, name), token.value, path.join(scratch, "claude"))),
        stdin: Maybe.some(claudeCodeInput(publicQuestion(request.packet))),
        timeoutMs: CLAUDE_CODE.timeoutMs,
      }),
    );
    return ran
      .mapErr((detail): DecisionFailure => ({ kind: "scratch-folder-failed", detail }))
      .andThen((ended) => ended.mapErr(notRun))
      .andThen((exit) => (exit.code === 0 ? Result.ok(exit.stdout) : Result.err<DecisionFailure>({ kind: "program-failed", program: provider, ending: `exit code ${exit.code}`, stderr: "" })))
      .andThen((stdout) => parseJson(provider, stdout).mapErr((): DecisionFailure => ({ kind: "reply-refused", provider, reason: "printed something that is not JSON" })))
      .andThen((reply) => parseClaudeCodeReply(reply, request.model).mapErr((reason): DecisionFailure => ({ kind: "reply-refused", provider, reason })))
      .map((decision) => withCounter(decision, "latency_ms", Math.round(performance.now() - startedAt)));
  }
}
