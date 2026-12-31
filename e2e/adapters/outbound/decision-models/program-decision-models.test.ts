// The two decision models that start a program: Claude Code, and an adapter program the operator names.

import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { describeDecisionFailure, STDERR_EXCERPT_LIMIT } from "../../../domain/decision-models/decision-failure.ts";
import type { Packet } from "../../../domain/decision-models/packet.ts";
import { claudeCodeInput } from "../../../domain/decision-models/providers/claude-code.ts";
import { publicQuestion } from "../../../domain/decision-models/question.ts";
import { errorOf, valueOf } from "../../../domain/decision-models/testing/samples.ts";
import { Result } from "../../../kernel/result.ts";
import { NodeProcessRunner } from "../node/node-process-runner.ts";
import { ClaudeCodeDecisionModel } from "./claude-code-decision-model.ts";
import { ExternalCommandDecisionModel } from "./external-command-decision-model.ts";
import { NodeDecisionModels } from "./node-decision-models.ts";
import { environmentOf } from "./testing/environment.ts";
import { RecordingProcessRunner } from "./testing/recording-process-runner.ts";

const PACKET: Packet = {
  question: "Which conclusion follows?",
  options: { supported: "evidence confirms it", contradicted: "evidence refutes it", insufficient: "evidence does not decide" },
  claim: "The retry keeps the issue owner.",
  evidence: [{ id: "e1", text: "observed output" }],
};
const OPUS = "claude-opus-5-5";
const CLAUDE_REPLY = JSON.stringify({ subtype: "success", is_error: false, modelUsage: { [OPUS]: {} }, result: "contradicted", num_turns: 1, usage: { input_tokens: 9, output_tokens: 1 } });
const INHERITED = { PATH: "/usr/bin:/bin", HOME: "/home/operator", CLAUDE_CODE_OAUTH_TOKEN: "stub-token", ANTHROPIC_API_KEY: "stub-other-key", TYPESAFE_API_KEY: "stub-other-key" };

const answering = (stdout: string, code = 0, stderr = ""): RecordingProcessRunner => new RecordingProcessRunner(() => Result.ok({ code, stdout, stderr }));

test("Claude Code: one run with no tools, in an empty scratch folder that is gone afterwards, with the token and no other credential", async () => {
  const processes = answering(CLAUDE_REPLY);
  const decision = valueOf(await new ClaudeCodeDecisionModel(processes, environmentOf({ ...INHERITED, CLAUDE_BIN: "/opt/claude/bin/claude" })).decide({ model: OPUS, packet: PACKET }));
  const [started, ...others] = processes.started();
  assert.ok(started !== undefined && others.length === 0);
  const { command } = started;
  assert.equal(command.program, "/opt/claude/bin/claude");
  assert.equal(command.args[command.args.indexOf("--tools") + 1], "");
  assert.equal(command.args[command.args.indexOf("--model") + 1], OPUS);
  assert.equal(command.stdin.unwrapOr(""), claudeCodeInput(publicQuestion(PACKET)));
  assert.equal(command.timeoutMs, 180_000);
  const scratch = command.cwd.unwrapOr("");
  assert.deepEqual(started.workingFolder, []);
  assert.equal(existsSync(scratch), false);
  assert.deepEqual(command.env.unwrapOr({}), {
    PATH: "/usr/bin:/bin", HOME: "/home/operator", CLAUDE_CODE_OAUTH_TOKEN: "stub-token", CLAUDE_CONFIG_DIR: path.join(scratch, "claude"),
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", DISABLE_NON_ESSENTIAL_MODEL_CALLS: "1",
  });
  assert.deepEqual([decision.label, decision.model, decision.usage.map((counter) => counter.name)], ["contradicted", OPUS, ["input_tokens", "output_tokens", "turns", "latency_ms"]]);
});

test("Claude Code: without CLAUDE_BIN the program is `claude`", async () => {
  const processes = answering(CLAUDE_REPLY);
  await new ClaudeCodeDecisionModel(processes, environmentOf(INHERITED)).decide({ model: OPUS, packet: PACKET });
  assert.equal(processes.started()[0]?.command.program, "claude");
});

test("Claude Code: a missing token names the variable, an alias is refused, and no process is started for either", async () => {
  const processes = answering(CLAUDE_REPLY);
  const withoutToken = new ClaudeCodeDecisionModel(processes, environmentOf({ PATH: "/usr/bin", ANTHROPIC_API_KEY: "stub-other-key" }));
  assert.deepEqual(errorOf(await withoutToken.decide({ model: OPUS, packet: PACKET })), { kind: "credential-missing", provider: "the subscription worker", variable: "CLAUDE_CODE_OAUTH_TOKEN" });
  const failure = errorOf(await new ClaudeCodeDecisionModel(processes, environmentOf(INHERITED)).decide({ model: "opus", packet: PACKET }));
  assert.equal(failure.kind, "model-not-pinned");
  assert.equal(processes.started().length, 0);
});

test("Claude Code: a failed run, a missing program, a timeout and an unusable result are each their own failure", async () => {
  const failureOf = async (processes: RecordingProcessRunner) => errorOf(await new ClaudeCodeDecisionModel(processes, environmentOf(INHERITED)).decide({ model: OPUS, packet: PACKET }));
  assert.deepEqual(await failureOf(answering("", 2, "the prompt, echoed")), { kind: "program-failed", program: "Claude Code", ending: { kind: "exit-code", code: 2 }, stderr: "" });
  assert.deepEqual(await failureOf(new RecordingProcessRunner((command) => Result.err({ kind: "program-not-found", program: command.program }))), { kind: "program-missing", program: "claude" });
  assert.deepEqual(await failureOf(new RecordingProcessRunner((command) => Result.err({ kind: "timed-out", program: command.program, afterMs: 180_000, stdout: "", stderr: "partial" }))), { kind: "program-timed-out", program: "Claude Code", afterMs: 180_000, stderr: "" });
  const notJson = await failureOf(answering("not json"));
  assert.deepEqual(notJson.kind === "reply-refused" && notJson.fault.kind === "not-json" ? [notJson.provider, notJson.fault.cause.kind, notJson.fault.cause.source] : [], ["Claude Code", "not-json", "Claude Code"]);
  assert.equal(describeDecisionFailure(notJson), "Claude Code sent a reply that is not JSON");
  assert.deepEqual(await failureOf(answering(CLAUDE_REPLY.replace('"num_turns":1', '"num_turns":3'))), { kind: "reply-refused", provider: "Claude Code", fault: { kind: "not-one-turn" } });
});

test("no key and no token: the three providers as the harness builds them refuse, with no request sent and no process started", async (t) => {
  // Stands in the way of the network for this test: any request the models tried to send would be counted here and go nowhere.
  const sent = t.mock.method(globalThis, "fetch", async () => new Response("{}"));
  const processes = answering(CLAUDE_REPLY);
  const models = new NodeDecisionModels(processes, environmentOf({ PATH: "/usr/bin" }));
  for (const [provider, model] of [["jev", "jev-1.14.0"], ["jev", "jev-latest"], ["openrouter-decisions", "example/decision-1-20260101"], ["openrouter-decisions", "provider/decision-latest"], ["opus", OPUS], ["opus", "opus"]] as const) {
    const failure = errorOf(await models.builtIn(provider).decide({ model, packet: PACKET }));
    assert.ok(failure.kind === "credential-missing" || failure.kind === "model-not-pinned", `${provider} ${model}: ${failure.kind}`);
  }
  assert.equal(sent.mock.callCount(), 0);
  assert.equal(processes.started().length, 0);
});

const node = (script: string): readonly string[] => [process.execPath, "-e", script];
const external = (script: string, timeoutMs = 10_000): ExternalCommandDecisionModel => new ExternalCommandDecisionModel(new NodeProcessRunner(), node(script), timeoutMs);
const ANSWER = `console.log(JSON.stringify({ model: request.model, label: "insufficient", confidence: null, usage: { requests: 1 } }));`;
const READ = `const request = JSON.parse(require("node:fs").readFileSync(0, "utf8"));`;

test("an adapter program gets the protocol, the model and the public packet on standard input, in an empty folder", async () => {
  const script = `${READ}
    const assert = require("node:assert/strict");
    assert.deepEqual(Object.keys(request), ["protocol", "model", "packet"]);
    assert.deepEqual(Object.keys(request.packet), ["question", "options", "claim", "evidence"]);
    assert.deepEqual(require("node:fs").readdirSync("."), []);
    ${ANSWER}`;
  const decision = valueOf(await external(script).decide({ model: "model-version", packet: PACKET }));
  assert.deepEqual([decision.label, decision.model, decision.usage], ["insufficient", "model-version", [{ name: "requests", value: 1 }]]);
});

test("an adapter program that fails is recorded with its exit code and the end of its standard error", async () => {
  const failure = errorOf(await external(`console.error("provider said: quota exceeded for this key"); process.exit(3)`).decide({ model: "m", packet: PACKET }));
  assert.deepEqual(failure, { kind: "program-failed", program: process.execPath, ending: { kind: "exit-code", code: 3 }, stderr: "provider said: quota exceeded for this key" });
});

test("a long standard error is kept only at its end, to a fixed length", async () => {
  const failure = errorOf(await external(`console.error("x".repeat(50000) + " the last words"); process.exit(1)`).decide({ model: "m", packet: PACKET }));
  assert.ok(failure.kind === "program-failed");
  assert.ok(failure.stderr.endsWith("the last words") && failure.stderr.startsWith("[...] "));
  assert.equal(failure.stderr.length, STDERR_EXCERPT_LIMIT + "[...] ".length);
});

test("an adapter program that runs past its time is stopped, and what it had written to standard error is kept", async () => {
  const failure = errorOf(await external(`console.error("waiting on the provider"); setInterval(() => {}, 1000)`, 400).decide({ model: "m", packet: PACKET }));
  assert.deepEqual(failure, { kind: "program-timed-out", program: process.execPath, afterMs: 400, stderr: "waiting on the provider" });
});

test("output that is not JSON, or not a valid decision, is a failure and never an abstention", async () => {
  assert.deepEqual(errorOf(await external(`console.error("warming up"); console.log("ready")`).decide({ model: "m", packet: PACKET })), { kind: "output-not-json", program: process.execPath, stderr: "warming up" });
  assert.deepEqual(errorOf(await external(`console.log("{}")`).decide({ model: "m", packet: PACKET })), { kind: "decision-invalid", error: { kind: "label-invalid" }, stderr: "" });
  assert.deepEqual(errorOf(await external(`${READ} console.log(JSON.stringify({ model: "another", label: "supported" }))`).decide({ model: "m", packet: PACKET })), { kind: "decision-invalid", error: { kind: "model-differs", asked: "m" }, stderr: "" });
});

test("an adapter program that is not installed is program-missing", async () => {
  const model = new ExternalCommandDecisionModel(new NodeProcessRunner(), ["faff-e2e-no-such-adapter"], 1000);
  assert.deepEqual(errorOf(await model.decide({ model: "m", packet: PACKET })), { kind: "program-missing", program: "faff-e2e-no-such-adapter" });
});

const stubClaude = (t: TestContext): string => {
  const folder = mkdtempSync(path.join(tmpdir(), "faff-e2e-claude-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const program = path.join(folder, "claude");
  // Stands in for Claude Code: answers only if it was started as the harness promises.
  writeFileSync(
    program,
    `#!${process.execPath}
const fs = require("node:fs");
const question = JSON.parse(fs.readFileSync(0, "utf8"));
const credentials = Object.keys(process.env).filter((name) => /KEY|TOKEN/.test(name));
const sound = fs.readdirSync(".").length === 0 && credentials.join() === "CLAUDE_CODE_OAUTH_TOKEN" && question.questions.verdict.type === "choice";
const model = process.argv[process.argv.indexOf("--model") + 1];
console.log(JSON.stringify({ subtype: sound ? "success" : "unsound", is_error: false, modelUsage: { [model]: {} }, result: "supported", num_turns: 1, usage: { input_tokens: 5, output_tokens: 1 } }));
`,
  );
  chmodSync(program, 0o755);
  return program;
};

test("Claude Code through a real process: a stand-in program sees an empty folder and only the token", async (t) => {
  const model = new ClaudeCodeDecisionModel(new NodeProcessRunner(), environmentOf({ PATH: process.env["PATH"] ?? "", CLAUDE_BIN: stubClaude(t), CLAUDE_CODE_OAUTH_TOKEN: "stub-token", ANTHROPIC_API_KEY: "stub-other-key", OPENROUTER_API_KEY: "stub-other-key" }));
  assert.equal(valueOf(await model.decide({ model: OPUS, packet: PACKET })).label, "supported");
});
