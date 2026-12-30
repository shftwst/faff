import assert from "node:assert/strict";
import { test } from "node:test";
import type { DecisionModel, DecisionRequest } from "../../../application/ports/outbound/decision-model.ts";
import type { Decision } from "../../../domain/decision-models/decision.ts";
import type { DecisionFailure } from "../../../domain/decision-models/decision-failure.ts";
import { decision } from "../../../domain/decision-models/testing/samples.ts";
import { Result } from "../../../kernel/result.ts";
import { ChatAdapterCommand } from "./chat-adapter-command.ts";

const REQUEST = JSON.stringify({
  protocol: 1,
  model: "fixture-v2",
  packet: {
    question: "Which conclusion follows?", claim: "Output has no trailing spaces.", basis: "HIDDEN",
    evidence: [{ id: "e1", text: "out = x.rstrip()", oracle: "HIDDEN" }],
    options: { supported: "s", contradicted: "c", insufficient: "i" },
  },
});

interface Asked {
  readonly endpoint: string;
  readonly request: DecisionRequest;
}

const answering = (answer: Result<Decision, DecisionFailure>): { readonly command: ChatAdapterCommand; readonly asked: Asked[] } => {
  const asked: Asked[] = [];
  const modelAt = (endpoint: string): DecisionModel => ({ decide: async (request) => (asked.push({ endpoint, request }), answer) });
  return { command: new ChatAdapterCommand(modelAt), asked };
};

const DECIDED = Result.ok<Decision, DecisionFailure>(decision("supported", { model: "fixture-v2", usage: [{ name: "requests", value: 1 }, { name: "latency_ms", value: 12 }] }));

test("one request in, one decision out on a single line, and the model is shown only the public packet", async () => {
  const { command, asked } = answering(DECIDED);
  const output = await command.run(["--endpoint", "http://127.0.0.1:8080/v1/chat/completions"], () => REQUEST);
  assert.deepEqual(output, { exitCode: 0, stdout: '{"label": "supported", "model": "fixture-v2", "confidence": null, "usage": {"requests": 1, "latency_ms": 12}}\n', stderr: "" });
  assert.deepEqual(asked.map((each) => [each.endpoint, each.request.model]), [["http://127.0.0.1:8080/v1/chat/completions", "fixture-v2"]]);
  assert.ok(!JSON.stringify(asked).includes("HIDDEN"));
});

test("wrong arguments exit 2 without reading standard input or asking the model", async () => {
  const { command, asked } = answering(DECIDED);
  let reads = 0;
  const read = (): string => {
    reads += 1;
    return REQUEST;
  };
  assert.deepEqual(await command.run([], read), { exitCode: 2, stdout: "", stderr: "chat-adapter: error: the following arguments are required: --endpoint\n" });
  assert.equal((await command.run(["--endpoint", "http://127.0.0.1/v1", "--stream"], read)).exitCode, 2);
  assert.deepEqual([reads, asked.length], [0, 0]);
});

test("a request that is not JSON, of another protocol or without a whole packet exits 1 and asks nothing", async () => {
  const { command, asked } = answering(DECIDED);
  const run = (input: string) => command.run(["--endpoint", "http://127.0.0.1/v1"], () => input);
  assert.deepEqual(await run("not json"), { exitCode: 1, stdout: "", stderr: "chat-adapter: the request on standard input is not JSON\n" });
  assert.deepEqual(await run(REQUEST.replace('"protocol":1', '"protocol":2')), { exitCode: 1, stdout: "", stderr: "chat-adapter: Unknown suite protocol\n" });
  assert.equal((await run('{"protocol":1,"model":"m","packet":{}}')).exitCode, 1);
  assert.equal(asked.length, 0);
});

test("a failure exits 1 with its reason on standard error, where the harness keeps it", async () => {
  const { command } = answering(Result.err({ kind: "http-status", provider: "Chat Completions", status: 429 }));
  assert.deepEqual(await command.run(["--endpoint", "http://127.0.0.1/v1"], () => REQUEST), { exitCode: 1, stdout: "", stderr: "chat-adapter: Chat Completions returned HTTP 429\n" });
});

test("standard input that cannot be read exits 1 with the reason, and asks nothing", async () => {
  const { command, asked } = answering(DECIDED);
  const closed = (): string => {
    throw new Error("EAGAIN: resource temporarily unavailable, read");
  };
  assert.deepEqual(await command.run(["--endpoint", "http://127.0.0.1/v1"], closed), { exitCode: 1, stdout: "", stderr: "chat-adapter: standard input could not be read (EAGAIN: resource temporarily unavailable, read)\n" });
  assert.equal(asked.length, 0);
});
