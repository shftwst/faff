// An adapter program the operator names. It is started once for each packet in a fresh empty
// folder, reads one request on standard input and prints one decision on standard output. When it
// fails, the end of what it wrote to standard error is kept with the failure.

import type { DecisionModel, DecisionRequest } from "../../../application/ports/outbound/decision-model.ts";
import { type ProcessError, type ProcessRunner, describeProcessError } from "../../../application/ports/outbound/process.ts";
import { type Decision, parseDecision } from "../../../domain/decision-models/decision.ts";
import { type DecisionFailure, stderrExcerpt } from "../../../domain/decision-models/decision-failure.ts";
import { envelopeText } from "../../../domain/decision-models/providers/external-protocol.ts";
import { parseJson } from "../../../domain/json/parse.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import { inScratchFolder } from "./scratch-folder.ts";

const notRun = (error: ProcessError): DecisionFailure => {
  switch (error.kind) {
    case "program-not-found":
      return { kind: "program-missing", program: error.program };
    case "timed-out":
      return { kind: "program-timed-out", program: error.program, afterMs: error.afterMs, stderr: stderrExcerpt(error.stderr) };
    case "killed":
      return { kind: "program-failed", program: error.program, ending: error.signal, stderr: "" };
    case "could-not-start":
      return { kind: "program-not-started", program: error.program, detail: error.detail };
    case "working-folder-missing":
      return { kind: "program-not-started", program: error.program, detail: describeProcessError(error) };
    // No limit is set on what these programs write, so this is not expected here.
    case "output-too-large":
      return { kind: "program-failed", program: error.program, ending: describeProcessError(error), stderr: "" };
  }
};

export class ExternalCommandDecisionModel implements DecisionModel {
  readonly #processes: ProcessRunner;
  readonly #command: readonly string[];
  readonly #timeoutMs: number;

  constructor(processes: ProcessRunner, command: readonly string[], timeoutMs: number) {
    this.#processes = processes;
    this.#command = command;
    this.#timeoutMs = timeoutMs;
    Object.freeze(this);
  }

  async decide(request: DecisionRequest): Promise<Result<Decision, DecisionFailure>> {
    const [program = "", ...args] = this.#command;
    const ran = await inScratchFolder("decision-adapter-", (scratch) =>
      this.#processes.run({ program, args, cwd: Maybe.some(scratch), env: Maybe.nothing(), stdin: Maybe.some(envelopeText(request)), timeoutMs: this.#timeoutMs }),
    );
    return ran
      .mapErr((detail): DecisionFailure => ({ kind: "scratch-folder-failed", detail }))
      .andThen((ended) => ended.mapErr(notRun))
      .andThen((exit) => {
        const stderr = stderrExcerpt(exit.stderr);
        if (exit.code !== 0) return Result.err<DecisionFailure>({ kind: "program-failed", program, ending: `exit code ${exit.code}`, stderr });
        return parseJson(program, exit.stdout)
          .mapErr((): DecisionFailure => ({ kind: "output-not-json", program, stderr }))
          .andThen((answer) => parseDecision(answer, request.model).mapErr((error): DecisionFailure => ({ kind: "decision-invalid", error, stderr })));
      });
  }
}
