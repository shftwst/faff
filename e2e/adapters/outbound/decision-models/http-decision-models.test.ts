// The three decision models reached over HTTP, each against a stub on 127.0.0.1 with a stub key.
// Nothing here reads a real key or leaves this machine.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { TestContext } from "node:test";
import type { DecisionModel } from "../../../application/ports/outbound/decision-model.ts";
import { type Decision, decisionDocument } from "../../../domain/decision-models/decision.ts";
import { describeDecisionFailure } from "../../../domain/decision-models/decision-failure.ts";
import type { Packet } from "../../../domain/decision-models/packet.ts";
import { chatPost } from "../../../domain/decision-models/providers/chat-completions.ts";
import { decisionPost } from "../../../domain/decision-models/providers/typed-decision.ts";
import { publicQuestion } from "../../../domain/decision-models/question.ts";
import { errorOf, valueOf } from "../../../domain/decision-models/testing/samples.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { ChatCompletionsDecisionModel } from "./chat-completions-decision-model.ts";
import type { Environment } from "./environment.ts";
import { environmentOf } from "./testing/environment.ts";
import { OpenrouterDecisionModel } from "./openrouter-decision-model.ts";
import { type Answer, type Received, type StubEndpoint, json, stubEndpoint } from "./testing/stub-endpoint.ts";
import { TypesafeDecisionModel } from "./typesafe-decision-model.ts";

const PACKET: Packet = {
  question: "Which conclusion follows?",
  options: { supported: "evidence confirms it", contradicted: "evidence refutes it", insufficient: "evidence does not decide" },
  claim: "The result is sorted, déjà vu.",
  evidence: [{ id: "code", text: "return sorted(items)" }],
};
const QUESTION = publicQuestion(PACKET);

const JEV = "jev-1.14.0";
const HOSTED = "example/decision-1-20260101";
const CHAT = "fixture-v2";
const KEYS = environmentOf({ TYPESAFE_API_KEY: "stub-key-typesafe", OPENROUTER_API_KEY: "stub-key-openrouter", DECISION_CHAT_API_KEY: "stub-key-chat" });

const verdict = { type: "choice", choice: "supported", confidence: 0.91, probabilities: { supported: 0.85, insufficient: 0.1, contradicted: 0.05 } };
const REPLIES: Readonly<Record<string, unknown>> = {
  "/v1/systemone": { model: JEV, usage: { input_tokens: 357, output_tokens: 38 }, answers: { verdict } },
  "/api/alpha/decisions": { model: HOSTED, usage: { input_tokens: 44, output_tokens: 6, cost: 0.00012 }, answers: { verdict } },
  "/v1/chat/completions": { model: CHAT, choices: [{ finish_reason: "stop", message: { role: "assistant", content: '{"label":"supported"}' } }], usage: { prompt_tokens: 9, completion_tokens: 4 } },
};

interface Arm {
  readonly name: string;
  readonly path: string;
  readonly model: string;
  readonly at: (origin: string, environment: Environment) => DecisionModel;
  readonly expectedBody: (origin: string) => string;
  readonly authorization: string;
}

const ARMS: readonly Arm[] = [
  { name: "TypeSafe", path: "/v1/systemone", model: JEV, authorization: "Bearer stub-key-typesafe", at: (origin, environment) => new TypesafeDecisionModel(environment, `${origin}/v1/systemone`), expectedBody: (origin) => decisionPost(`${origin}/v1/systemone`, "k", JEV, QUESTION).body },
  { name: "OpenRouter", path: "/api/alpha/decisions", model: HOSTED, authorization: "Bearer stub-key-openrouter", at: (origin, environment) => new OpenrouterDecisionModel(environment, `${origin}/api/alpha/decisions`), expectedBody: (origin) => decisionPost(`${origin}/api/alpha/decisions`, "k", HOSTED, QUESTION).body },
  { name: "Chat Completions", path: "/v1/chat/completions", model: CHAT, authorization: "Bearer stub-key-chat", at: (origin, environment) => new ChatCompletionsDecisionModel(`${origin}/v1/chat/completions`, environment), expectedBody: (origin) => chatPost(`${origin}/v1/chat/completions`, CHAT, QUESTION, Maybe.nothing()).body },
];

const stub = async (t: TestContext, answer: (request: Received) => Answer = (request) => json(REPLIES[request.path] ?? {})): Promise<StubEndpoint> => {
  const endpoint = await stubEndpoint(answer);
  t.after(() => endpoint.close());
  return endpoint;
};

const usageNames = (decision: Decision): readonly string[] => decision.usage.map((counter) => counter.name);

for (const arm of ARMS) {
  test(`${arm.name}: one POST with the key as a bearer token and the question as the body, answered with a timed decision`, async (t) => {
    const endpoint = await stub(t);
    const decision = valueOf(await arm.at(endpoint.origin, KEYS).decide({ model: arm.model, packet: PACKET }));
    const [request, ...others] = endpoint.received();
    assert.ok(request !== undefined && others.length === 0);
    assert.deepEqual([request.method, request.path, request.headers.authorization, request.headers["content-type"]], ["POST", arm.path, arm.authorization, "application/json"]);
    assert.equal(request.body, arm.expectedBody(endpoint.origin));
    assert.deepEqual([decision.label, decision.model], ["supported", arm.model]);
    assert.equal(usageNames(decision).at(-1), "latency_ms");
    assert.deepEqual(Object.keys(decisionDocument(decision)).slice(0, 4), ["label", "model", "confidence", "usage"]);
  });

  test(`${arm.name}: a redirect is refused after exactly one request`, async (t) => {
    const endpoint = await stub(t, (request) => (request.path === "/elsewhere" ? json(REPLIES[arm.path] ?? {}) : { status: 302, headers: { location: "/elsewhere" }, body: "" }));
    const failure = errorOf(await arm.at(endpoint.origin, KEYS).decide({ model: arm.model, packet: PACKET }));
    assert.deepEqual(failure, { kind: "redirected", provider: arm.name });
    assert.deepEqual(endpoint.received().map((request) => request.path), [arm.path]);
  });

  test(`${arm.name}: an HTTP error is reported by its status, with none of the reply and none of the key`, async (t) => {
    const endpoint = await stub(t, () => ({ status: 403, body: "private prompt echoed back" }));
    const failure = errorOf(await arm.at(endpoint.origin, KEYS).decide({ model: arm.model, packet: PACKET }));
    assert.deepEqual(failure, { kind: "http-status", provider: arm.name, status: 403 });
    assert.equal(describeDecisionFailure(failure), `${arm.name} returned HTTP 403`);
    assert.equal(endpoint.received().length, 1);
  });

  test(`${arm.name}: a reply that is not JSON, or is from another model, is refused`, async (t) => {
    const endpoint = await stub(t, (request) => (request.body.includes("refuse-json") ? { status: 200, body: "<html>" } : json({ ...(REPLIES[request.path] as object), model: "another-model" })));
    assert.deepEqual(errorOf(await arm.at(endpoint.origin, KEYS).decide({ model: arm.model, packet: PACKET })), { kind: "reply-refused", provider: arm.name, fault: { kind: "model-differs" } });
    const notJson = errorOf(await arm.at(endpoint.origin, KEYS).decide({ model: arm.model, packet: { ...PACKET, claim: "refuse-json" } }));
    // The parser's own message is kept in the failure as its cause. It quotes the reply, so the words for the run file leave it out.
    assert.deepEqual(notJson.kind === "reply-refused" && notJson.fault.kind === "not-json" ? [notJson.fault.cause.kind, notJson.fault.cause.source] : [], ["not-json", arm.name]);
    assert.equal(describeDecisionFailure(notJson), `${arm.name} sent a reply that is not JSON`);
  });

  test(`${arm.name}: an alias in place of a pinned model is refused before any request`, async (t) => {
    const endpoint = await stub(t);
    const failure = errorOf(await arm.at(endpoint.origin, KEYS).decide({ model: arm.name === "OpenRouter" ? "provider/decision-latest" : "jev-latest", packet: PACKET }));
    assert.equal(failure.kind, "model-not-pinned");
    assert.equal(endpoint.received().length, 0);
  });

  test(`${arm.name}: nothing listening is no response`, async () => {
    const endpoint = await stubEndpoint(() => json({}));
    await endpoint.close();
    const failure = errorOf(await arm.at(endpoint.origin, KEYS).decide({ model: arm.model, packet: PACKET }));
    // The network failure is kept: where the request stopped, whether it was the time limit, and what the system said.
    assert.deepEqual(failure.kind === "no-response" ? [failure.provider, failure.cause.phase, failure.cause.timedOut] : [], [arm.name, "sending", false]);
    assert.match(failure.kind === "no-response" ? failure.cause.detail : "", /^fetch failed: connect ECONNREFUSED /);
    assert.match(describeDecisionFailure(failure), new RegExp(`^${arm.name} request failed while sending \\(fetch failed: connect ECONNREFUSED `));
  });
}

test("TypeSafe and OpenRouter: a missing key is an error that names the variable, and no request is made", async (t) => {
  const endpoint = await stub(t);
  const [typesafe, openrouter] = ARMS;
  assert.ok(typesafe !== undefined && openrouter !== undefined);
  for (const environment of [environmentOf({}), environmentOf({ TYPESAFE_API_KEY: "", OPENROUTER_API_KEY: "" }), environmentOf({ DECISION_CHAT_API_KEY: "stub-key-chat" })]) {
    assert.deepEqual(errorOf(await typesafe.at(endpoint.origin, environment).decide({ model: JEV, packet: PACKET })), { kind: "credential-missing", provider: "TypeSafe", variable: "TYPESAFE_API_KEY" });
    assert.deepEqual(errorOf(await openrouter.at(endpoint.origin, environment).decide({ model: HOSTED, packet: PACKET })), { kind: "credential-missing", provider: "OpenRouter", variable: "OPENROUTER_API_KEY" });
  }
  assert.equal(describeDecisionFailure({ kind: "credential-missing", provider: "TypeSafe", variable: "TYPESAFE_API_KEY" }), "Set TYPESAFE_API_KEY for TypeSafe");
  assert.equal(endpoint.received().length, 0);
});

test("Chat Completions: with no key the request carries no Authorization header", async (t) => {
  const endpoint = await stub(t);
  valueOf(await new ChatCompletionsDecisionModel(`${endpoint.origin}/v1/chat/completions`, new Map()).decide({ model: CHAT, packet: PACKET }));
  assert.equal(endpoint.received()[0]?.headers.authorization, undefined);
});

test("Chat Completions: a short spelling of 127.0.0.1 is loopback, and the request does arrive on this machine", async (t) => {
  const endpoint = await stub(t);
  const decision = valueOf(await new ChatCompletionsDecisionModel(`http://127.1:${endpoint.port}/v1/chat/completions`, KEYS).decide({ model: CHAT, packet: PACKET }));
  assert.equal(decision.label, "supported");
  assert.deepEqual(endpoint.received().map((request) => [request.path, request.headers.host]), [["/v1/chat/completions", `127.0.0.1:${endpoint.port}`]]);
});

test("Chat Completions: plain HTTP to another machine, or an endpoint with credentials or a query, is refused before any request", async () => {
  for (const [endpoint, kind, reason] of [
    ["http://example.test/v1", "endpoint-not-private", "Use HTTPS for remote endpoints or HTTP for loopback"],
    ["https://user:key@example.test/v1", "endpoint-incomplete", "Use a complete endpoint URL without credentials, query or fragment"],
    ["https://example.test/v1?key=private", "endpoint-incomplete", "Use a complete endpoint URL without credentials, query or fragment"],
  ] as const) {
    // These hosts do not resolve; a refusal that comes back as endpoint-refused and not as no-response was made before any request.
    const failure = errorOf(await new ChatCompletionsDecisionModel(endpoint, KEYS).decide({ model: CHAT, packet: PACKET }));
    assert.deepEqual(failure, { kind: "endpoint-refused", refusal: { kind } }, endpoint);
    assert.equal(describeDecisionFailure(failure), reason, endpoint);
  }
});
