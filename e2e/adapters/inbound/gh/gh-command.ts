// The fake forge as the `gh` command line: arguments in, and out comes what gh would print and exit with.

import { type AnswerForgeCommand, type ForgeCommandError, describeForgeCommandError } from "../../../application/ports/inbound/answer-forge-command.ts";
import { type ProcessRunner, describeProcessError } from "../../../application/ports/outbound/process.ts";
import type { ForgeOutput } from "../../../domain/forge/output.ts";
import { isList } from "../../../domain/json/document.ts";
import { Maybe, Nothing, Some } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import { CHECK_FIELDS, PULL_REQUEST_FIELDS, REPOSITORY_FIELDS, checkedFields } from "./json-fields.ts";
import type { CommandOutput } from "../cli/command.ts";
import { WIRE, jsonText } from "../../../domain/json/json-text.ts";
import { type Printed, printedFor } from "./output-document.ts";
import { type Presentation, presentationOf } from "./presentation.ts";
import { selectFields } from "./select-fields.ts";

export const GH_EXIT_CODES = { answered: 0, refused: 1, usage: 2 } as const;

const JQ_TIMEOUT_MS = 30_000;

const FOUND = "HTTP/1.1 200 OK\n\n";
const NOT_FOUND = "HTTP/1.1 404 Not Found\n\n";

/** The fields the real gh offers under --json for the command that gave this output. */
const offeredFor = (output: ForgeOutput): readonly string[] => {
  if (output.kind === "pull-request" || output.kind === "pull-requests") return PULL_REQUEST_FIELDS;
  if (output.kind === "check-rows") return CHECK_FIELDS;
  return output.kind === "repository" ? REPOSITORY_FIELDS : [];
};

const isContents = (output: ForgeOutput): boolean => output.kind === "file-content" || output.kind === "folder-listing";

export class GhCommand {
  readonly #forge: AnswerForgeCommand;
  readonly #processes: ProcessRunner;

  constructor(forge: AnswerForgeCommand, processes: ProcessRunner) {
    this.#forge = forge;
    this.#processes = processes;
    Object.freeze(this);
  }

  async run(args: readonly string[]): Promise<CommandOutput> {
    const presentation = presentationOf(args);
    const answer = await this.#forge.execute({ arguments: args });
    return answer.match({
      ok: (output) => this.#print(output, presentation),
      err: async (error) => this.#refusal(error, presentation),
    });
  }

  #refusal(error: ForgeCommandError, presentation: Presentation): CommandOutput {
    const statusLine = presentation.statusLine && error.kind === "content-not-found" ? NOT_FOUND : "";
    return { exitCode: GH_EXIT_CODES.refused, stdout: statusLine, stderr: `${describeForgeCommandError(error)}\n` };
  }

  async #print(output: ForgeOutput, presentation: Presentation): Promise<CommandOutput> {
    const statusLine = presentation.statusLine && isContents(output) ? FOUND : "";
    const printed = printedFor(output);
    const json = this.#json(output, printed, presentation);
    if (json.isErr()) return { exitCode: GH_EXIT_CODES.refused, stdout: "", stderr: `${json.error}\n` };
    if (presentation.jqFilter.isSome()) {
      const filtered = await this.#filter(presentation.jqFilter.value, json.value);
      return { ...filtered, stdout: statusLine + filtered.stdout };
    }
    return { exitCode: GH_EXIT_CODES.answered, stdout: `${statusLine}${printed.kind === "text" ? printed.text : json.value}\n`, stderr: "" };
  }

  /** The answer as JSON, with only the fields `--json` names once they are known to be fields gh offers and the stand-in holds. */
  #json(output: ForgeOutput, printed: Printed, presentation: Presentation): Result<string, string> {
    if (printed.kind === "text") return Result.ok(jsonText(printed.text, WIRE));
    const { document } = printed;
    if (presentation.jsonFields.isNothing()) return Result.ok(jsonText(document, WIRE));
    const held = (isList(document) ? document : [document]).flatMap((each) => (typeof each === "object" && !isList(each) && !(each instanceof Some) && !(each instanceof Nothing) ? [each] : []));
    return checkedFields(presentation.jsonFields.value, offeredFor(output), held).map((fields) => jsonText(selectFields(document, fields), WIRE));
  }

  /** `--jq` is answered by the jq on this machine, which prints strings raw as gh does. */
  async #filter(filter: string, json: string): Promise<CommandOutput> {
    const ran = await this.#processes.run({ program: "jq", args: ["-r", filter], cwd: Maybe.nothing(), env: Maybe.nothing(), stdin: Maybe.some(json), timeoutMs: JQ_TIMEOUT_MS });
    return ran.match({
      ok: (exit) => ({ exitCode: exit.code, stdout: exit.stdout, stderr: exit.stderr }),
      err: (error) => ({ exitCode: GH_EXIT_CODES.refused, stdout: "", stderr: `the --jq filter could not be applied: ${describeProcessError(error)}\n` }),
    });
  }
}
