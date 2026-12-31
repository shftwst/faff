// The chat adapter as a program: an adapter program for the `external` provider that asks a Chat
// Completions endpoint. It reads one request on standard input and prints one decision.
//   chat-adapter --endpoint URL
// Exit codes: 0 with a decision, 1 with no decision and the reason on standard error, 2 wrong arguments.

import { parseArgs } from "node:util";
import type { DecisionModel } from "../../../application/ports/outbound/decision-model.ts";
import { decisionDocument } from "../../../domain/decision-models/decision.ts";
import { describeDecisionFailure } from "../../../domain/decision-models/decision-failure.ts";
import { WIRE, jsonText } from "../../../domain/json/json-text.ts";
import { describeEnvelopeError, parseEnvelope } from "../../../domain/decision-models/providers/external-protocol.ts";
import { parseJson } from "../../../domain/json/parse.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import type { CommandOutput } from "./command.ts";
import { messageOf } from "../../../kernel/thrown.ts";

const endpointIn = (args: readonly string[]): Result<string, string> =>
  Result.attempt(() => parseArgs({ args: [...args], options: { endpoint: { type: "string" } }, strict: true }).values.endpoint)
    .mapErr(messageOf)
    .andThen((endpoint) => Maybe.fromNullable(endpoint).toResult(() => "the following arguments are required: --endpoint"));

const failed = (reason: string): CommandOutput => ({ exitCode: 1, stdout: "", stderr: `chat-adapter: ${reason}\n` });

export class ChatAdapterCommand {
  readonly #modelAt: (endpoint: string) => DecisionModel;

  /** `modelAt` gives the model behind an endpoint. */
  constructor(modelAt: (endpoint: string) => DecisionModel) {
    this.#modelAt = modelAt;
    Object.freeze(this);
  }

  /** `readStandardInput` is called only once the arguments are right, so a wrong command line never waits for input. */
  async run(args: readonly string[], readStandardInput: () => string): Promise<CommandOutput> {
    const endpoint = endpointIn(args);
    if (endpoint.isErr()) return { exitCode: 2, stdout: "", stderr: `chat-adapter: error: ${endpoint.error}\n` };
    const envelope = Result.attempt(readStandardInput)
      .mapErr((thrown) => `standard input could not be read (${messageOf(thrown)})`)
      .andThen((text) => parseJson("standard input", text).mapErr(() => "the request on standard input is not JSON"))
      .andThen((json) => parseEnvelope(json).mapErr(describeEnvelopeError));
    if (envelope.isErr()) return failed(envelope.error);
    const decided = await this.#modelAt(endpoint.value).decide(envelope.value);
    return decided.match({
      ok: (decision) => ({ exitCode: 0, stdout: `${jsonText(decisionDocument(decision), WIRE)}\n`, stderr: "" }),
      err: (failure) => failed(describeDecisionFailure(failure)),
    });
  }
}
