import assert from "node:assert/strict";
import { test } from "node:test";
import type { TestContext } from "node:test";
import * as providers from "./providers.ts";

const MODEL = "example/decision-1-20260101";
const PACKET = {
  question: "Which conclusion follows?", claim: "The result is sorted.",
  evidence: [{ id: "code", text: "return sorted(items)", basis: "HIDDEN" }],
  options: Object.fromEntries([...providers.LABELS].sort().map((label) => [label, label])), expected: "HIDDEN",
};
const KEYS = ["OPENROUTER_API_KEY", "TYPESAFE_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN"];

function decision(fields: Record<string, unknown> = {}): any {
  return { model: MODEL, answers: { verdict: {
    type: "choice", choice: "supported", confidence: 0.57,
    probabilities: { supported: 0.8, contradicted: 0.15, insufficient: 0.05 },
  } }, ...fields };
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

/** Stands where the Python tests patched `post_decision`: the provider answers with `body`. */
function answers(t: TestContext, body: () => unknown) {
  credentials(t, { OPENROUTER_API_KEY: "test-key" });
  return t.mock.method(providers.io, "fetch", async () => new Response(JSON.stringify(body())));
}

test("blinded request and provider metering", async (t) => {
  const sent = answers(t, () => decision({ usage: { input_tokens: 44, output_tokens: 6, cost: 0.00012 } }));
  const result = await providers.predict("openrouter-decisions", MODEL, PACKET);
  assert.equal(sent.mock.callCount(), 1);
  const [url, init] = sent.mock.calls[0]!.arguments as [string, RequestInit];
  assert.equal(url, "https://openrouter.ai/api/alpha/decisions");
  assert.equal((init.headers as Record<string, string>).Authorization, "Bearer test-key");
  assert.deepEqual(JSON.parse(init.body as string), { model: MODEL, ...providers.public_question(PACKET) });
  assert.ok(!(init.body as string).includes("HIDDEN"));
  assert.equal(result.confidence, 0.8);
  assert.equal(result.usage.cost_usd, 0.00012);
  assert.equal(result.usage.input_tokens, 44);
  assert.equal(result.usage.requests, 1);
});

test("choice without probabilities keeps unknowns", async (t) => {
  const reply = decision();
  delete reply.answers.verdict.probabilities;
  answers(t, () => reply);
  const result = await providers.predict("openrouter-decisions", MODEL, PACKET);
  assert.equal(result.confidence, null);
  assert.ok(!("probabilities" in result));
  assert.ok(!("cost_usd" in result.usage));
});

test("invalid usage, model and malformed distribution", async (t) => {
  const bad_probabilities = decision();
  bad_probabilities.answers.verdict.probabilities = { supported: 0.8 };
  let reply: unknown;
  answers(t, () => reply);
  for (reply of [decision({ model: "other/decision-1" }), bad_probabilities, decision({ usage: { cost: -1 } }),
                 decision({ usage: { input_tokens: true } })]) {
    await assert.rejects(providers.predict("openrouter-decisions", MODEL, PACKET), { name: "ProviderError" },
      JSON.stringify(reply));
  }
});

test("missing credentials and unpinned alias", async (t) => {
  credentials(t, {});
  const sent = t.mock.method(providers.io, "fetch", async () => new Response("{}"));
  for (const model of [MODEL, "provider/decision-latest"]) {
    await assert.rejects(providers.predict("openrouter-decisions", model, PACKET), { name: "ProviderError" }, model);
  }
  assert.equal(sent.mock.callCount(), 0);
});
