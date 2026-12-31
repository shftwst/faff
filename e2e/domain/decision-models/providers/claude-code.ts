// Claude Code as an Opus arm: one headless turn with no tools, the question on standard input, and
// a JSON result on standard output. This holds the command, the environment and the reading of the result.

import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import { aText, anObject } from "../../json/shapes.ts";
import type { Decision } from "../decision.ts";
import { READABLE, jsonText } from "../../json/json-text.ts";
import { parseLabel } from "../label.ts";
import { type PublicQuestion, questionDocument } from "../question.ts";
import { tokenCounts } from "./token-counts.ts";
import type { ReplyFault } from "./reply-fault.ts";

export const CLAUDE_CODE = {
  provider: "Claude Code",
  tokenVariable: "CLAUDE_CODE_OAUTH_TOKEN",
  programVariable: "CLAUDE_BIN",
  defaultProgram: "claude",
  modelRule: "Use a versioned Opus model such as claude-opus-5-5",
  timeoutMs: 180_000,
} as const;

export const isVersionedOpusModel = (model: string): boolean => /^claude-opus-\d+-\d+(?:-\d{8})?$/.test(model);

const SYSTEM_PROMPT = "Answer the supplied Choice question using only the state. Return exactly one option name.";

/** The arguments after the program's name. `--tools ""` leaves the model no tool. */
export const claudeCodeArguments = (model: string): readonly string[] => [
  "-p", "--safe-mode", "--no-session-persistence", "--strict-mcp-config", "--tools", "",
  "--output-format", "json", "--model", model, "--effort", "medium", "--system-prompt", SYSTEM_PROMPT,
];

export const claudeCodeInput = (question: PublicQuestion): string => jsonText(questionDocument(question), READABLE);

const PASSED_ON = ["PATH", "HOME", "USER", "LANG", "TMPDIR", "SSL_CERT_FILE", "NODE_EXTRA_CA_CERTS"] as const;

/**
 * The whole environment of the run: the few inherited variables it needs to start, the token, a
 * configuration folder of its own, and the switches that stop traffic the answer does not need.
 * Nothing else is inherited, so no other credential reaches it.
 */
export const claudeCodeEnvironment = (inherited: (name: string) => Maybe<string>, token: string, configFolder: string): Readonly<Record<string, string>> => ({
  ...Object.fromEntries(PASSED_ON.flatMap((name) => inherited(name).match({ some: (value): readonly (readonly [string, string])[] => [[name, value]], nothing: () => [] }))),
  CLAUDE_CODE_OAUTH_TOKEN: token,
  CLAUDE_CONFIG_DIR: configFolder,
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
  DISABLE_NON_ESSENTIAL_MODEL_CALLS: "1",
});

/** Reads the JSON result of one run. */
export const parseClaudeCodeReply = (reply: unknown, model: string): Result<Decision, ReplyFault> =>
  anObject
    .narrow(reply)
    .toResult((): ReplyFault => ({ kind: "not-an-object" }))
    .andThen((fields) => {
      const flaggedAsError = Maybe.fromNullable(fields["is_error"]).filter((flag) => flag !== false).isSome();
      if (flaggedAsError || fields["subtype"] !== "success") return Result.err<ReplyFault>({ kind: "unsuccessful-result" });
      const models = anObject.narrow(fields["modelUsage"]).map((usage) => Object.keys(usage));
      if (models.isNothing() || models.value.length !== 1 || models.value[0] !== model) return Result.err<ReplyFault>({ kind: "models-differ" });
      if (fields["num_turns"] !== 1) return Result.err<ReplyFault>({ kind: "not-one-turn" });
      return aText
        .narrow(fields["result"])
        .andThen((text) => parseLabel(text.trim()))
        .toResult((): ReplyFault => ({ kind: "label-invalid" }))
        .andThen((label) => tokenCounts(fields["usage"]).map((tokens) => ({ label, model, confidence: Maybe.nothing(), usage: [...tokens, { name: "turns", value: 1 }], probabilities: Maybe.nothing() })));
    });
