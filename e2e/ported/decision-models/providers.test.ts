import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import type { TestContext } from "node:test";
import * as providers from "./providers.ts";
import type { ChildOptions } from "./providers.ts";

const PACKET = {
  claim: "The retry keeps the issue owner.",
  evidence: [{ id: "e1", text: "observed output", grader: "hidden grader" }],
  question: "Which conclusion follows from the evidence?",
  options: { supported: "evidence confirms it", contradicted: "evidence refutes it",
             insufficient: "evidence does not decide" },
  expected: "hidden answer", basis: "hidden oracle",
};
const KEYS = ["OPENROUTER_API_KEY", "TYPESAFE_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_API_KEY"];

function jev_reply(): any {
  return {
    model: providers.JEV_MODEL, usage: { input_tokens: 357, output_tokens: 38 },
    answers: { verdict: { type: "choice", choice: "supported", confidence: 0.91,
                          probabilities: { supported: 0.85, insufficient: 0.1, contradicted: 0.05 } } },
  };
}

function opus_reply(): any {
  return { subtype: "success", is_error: false, modelUsage: { [providers.OPUS_MODEL]: {} },
           result: "contradicted", num_turns: 1,
           usage: { input_tokens: 9, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } };
}

/** Set the provider credentials for one test and put the environment back afterwards. */
function credentials(t: TestContext, values: Record<string, string>): void {
  const saved = KEYS.map((name) => [name, process.env[name]] as const);
  for (const name of KEYS) delete process.env[name];
  Object.assign(process.env, values);
  t.after(() => {
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });
}

const refused = (error: unknown) => error instanceof Error && ["ValueError", "ProviderError"].includes(error.name);

test("jev uses typed question and winning probability", async (t) => {
  credentials(t, { TYPESAFE_API_KEY: "stub-token" });
  const sent = t.mock.method(providers.io, "fetch", async () => new Response(JSON.stringify(jev_reply())));
  const prediction = await providers.predict("jev", providers.JEV_MODEL, PACKET);
  const [url, init] = sent.mock.calls[0]!.arguments as [string, RequestInit];
  const payload = JSON.parse(init.body as string);
  assert.equal(url, "https://api.typesafe.ai/v1/systemone");
  assert.equal((init.headers as Record<string, string>).Authorization, "Bearer stub-token");
  assert.deepEqual(payload.questions.verdict.criteria, PACKET.options);
  assert.ok(!(init.body as string).includes("hidden"));
  assert.equal(prediction.label, "supported");
  assert.equal(prediction.confidence, 0.85);
  assert.equal(prediction.provider_confidence, 0.91);
  assert.equal(prediction.usage.requests, 1);
  assert.equal(prediction.usage.input_tokens, 357);
  assert.ok(!("cache_read_input_tokens" in prediction.usage));
});

test("toolless opus, fresh directory and equivalent question", async (t) => {
  credentials(t, { CLAUDE_CODE_OAUTH_TOKEN: "stub-token", ANTHROPIC_API_KEY: "other-key" });
  const ran = t.mock.method(providers.io, "spawnSync", () =>
    ({ pid: 1, output: [], stdout: JSON.stringify(opus_reply()), stderr: "", status: 0, signal: null }));
  const prediction = await providers.predict("opus", providers.OPUS_MODEL, PACKET);
  const [command, rest, options] = ran.mock.calls[0]!.arguments as [string, string[], ChildOptions];
  const args = [command, ...rest];
  assert.equal(args[args.indexOf("--tools") + 1], "");
  assert.ok(args.includes("--safe-mode"));
  assert.ok(args.includes("--no-session-persistence"));
  assert.equal(options.env!.CLAUDE_CODE_OAUTH_TOKEN, "stub-token");
  assert.ok(!("ANTHROPIC_API_KEY" in options.env!));
  assert.deepEqual(JSON.parse(options.input), providers.public_question(PACKET));
  assert.ok(!options.input.includes("hidden"));
  assert.ok(!existsSync(options.cwd));
  assert.equal(prediction.confidence, null);
  assert.equal(prediction.usage.turns, 1);
});

test("http failure omits provider echo and token", async (t) => {
  credentials(t, { TYPESAFE_API_KEY: "one-secret" });
  const sent = t.mock.method(providers.io, "fetch", async () =>
    new Response("private prompt", { status: 403, statusText: "one-secret" }));
  await assert.rejects(providers.predict("jev", providers.JEV_MODEL, PACKET),
    { name: "ProviderError", message: "TypeSafe returned HTTP 403" });
  assert.equal(sent.mock.callCount(), 1);
});

test("incomplete or inconsistent probabilities refused", () => {
  const distributions = [
    { supported: 1 },
    { supported: 0.1, contradicted: 0.8, insufficient: 0.1 },
    { supported: 0.5, contradicted: 0.5, insufficient: 0.5 },
    { supported: NaN, contradicted: 0.0, insufficient: 0.0 },
  ];
  for (const probabilities of distributions) {
    const reply = jev_reply();
    reply.answers.verdict.probabilities = probabilities;
    assert.throws(() => providers.parse_jev(reply, providers.JEV_MODEL), { name: "ValueError" }, JSON.stringify(probabilities));
  }
});

test("changed model or output refused", () => {
  assert.throws(() => providers.parse_jev(jev_reply(), "jev-1.13.0"), { name: "ProviderError" });
  const changes = [{ modelUsage: { "another-model": {} } }, { result: "Here is my reasoning" },
                   { num_turns: 2 }, { is_error: true }];
  for (const change of changes) {
    assert.throws(() => providers.parse_opus({ ...opus_reply(), ...change }, providers.OPUS_MODEL), refused, JSON.stringify(change));
  }
});

test("reject aliases and missing credentials without dispatch", async (t) => {
  credentials(t, {});
  const sent = t.mock.method(providers.io, "fetch", async () => new Response("{}"));
  const ran = t.mock.method(providers.io, "spawnSync", () => {
    throw new Error("a child process was started");
  });
  for (const [provider, model] of [["jev", "jev-latest"], ["jev", providers.JEV_MODEL],
                                   ["opus", "opus"], ["opus", providers.OPUS_MODEL]] as const) {
    await assert.rejects(providers.predict(provider, model, PACKET), { name: "ProviderError" }, `${provider} ${model}`);
  }
  assert.equal(sent.mock.callCount() + ran.mock.callCount(), 0);
});

test("invalid rubric refused before dispatch", async () => {
  const packet = structuredClone(PACKET) as any;
  delete packet.options.insufficient;
  await assert.rejects(providers.predict("jev", providers.JEV_MODEL, packet), { name: "ValueError" });
});
