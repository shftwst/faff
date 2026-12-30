import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import * as chat from "./chat-adapter.ts";
import { io } from "./providers.ts";

function envelope() {
  return { protocol: 1, model: "fixture-v2", packet: {
    question: "Which conclusion follows?", claim: "Output has no trailing spaces.",
    evidence: [{ id: "e1", text: "out = x.rstrip()", oracle: "HIDDEN" }],
    options: Object.fromEntries([...chat.LABELS].sort().map((label) => [label, label])), basis: "HIDDEN",
  } };
}

function reply(fields: Record<string, unknown> = {}) {
  return { model: "fixture-v2", choices: [{ finish_reason: "stop", message: {
    role: "assistant", content: '{"label":"supported"}' } }], ...fields };
}

const refused = (error: unknown) => error instanceof Error && ["ValueError", "ProviderError"].includes(error.name);

test("one post, blind packet, no optional protocol features", async (t) => {
  const sent = t.mock.method(io, "fetch", async () =>
    new Response(JSON.stringify(reply({ usage: { prompt_tokens: 9, completion_tokens: 4 } }))));
  const result = await chat.classify("https://example.test/v1/chat/completions", envelope(), "fixture-key");
  assert.equal(sent.mock.callCount(), 1);
  const [url, init] = sent.mock.calls[0]!.arguments as [string, RequestInit];
  assert.equal(url, "https://example.test/v1/chat/completions");
  assert.equal(init.method, "POST");
  assert.equal(init.redirect, "manual");
  assert.equal((init.headers as Record<string, string>).Authorization, "Bearer fixture-key");
  const body = JSON.parse(init.body as string);
  assert.deepEqual(Object.keys(body).sort(), ["messages", "model"]);
  const content = body.messages[1].content;
  assert.deepEqual(JSON.parse(content), chat.public_question(envelope().packet));
  assert.ok(!content.includes("HIDDEN"));
  assert.equal(result.label, "supported");
  assert.equal(result.confidence, null);
  assert.equal(result.usage.prompt_tokens, 9);
  assert.equal(result.usage.completion_tokens, 4);
});

test("no usage and no key", () => {
  const req = chat.make_request("http://[::1]:8080/v1/chat/completions", envelope(), null);
  assert.ok(!("Authorization" in req.headers));
  assert.deepEqual(chat.parse(reply(), "fixture-v2").usage, { requests: 1 });
});

test("requires correct model and a single completed decision", () => {
  const modified = [
    reply({ model: "other-model" }), reply({ choices: [] }),
    reply({ choices: [{ finish_reason: "length", message: { content: '{"label":"supported"}' } }] }),
    reply({ choices: [{ finish_reason: "stop", message: { content: '{"label":"unknown"}' } }] }),
    reply({ usage: { completion_tokens: -1 } }),
  ];
  for (const response of modified) assert.throws(() => chat.parse(response, "fixture-v2"), refused, JSON.stringify(response));
});

test("no remote plaintext, credentials or redirect", async () => {
  for (const endpoint of ["http://example.test/v1", "https://user:key@example.test/v1",
                          "https://example.test/v1?key=private"]) {
    assert.throws(() => chat.make_request(endpoint, envelope(), "token"), { name: "ValueError" }, endpoint);
  }
  assert.throws(() => new chat.NoRedirect().redirect_request(null, null, 302, "", {}, "https://example.test"),
    { name: "ProviderError" });

  // The Python test stopped at the handler above. This also sends a real request to a local
  // server that redirects, to show the refusal is wired into the request path.
  let requests = 0;
  const server = createServer((_request, response) => {
    requests += 1;
    response.writeHead(302, { Location: "/elsewhere" }).end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1/chat/completions`;
    await assert.rejects(chat.classify(endpoint, envelope()), { name: "ProviderError", message: "Endpoint redirected the request" });
    assert.equal(requests, 1);
  } finally {
    server.close();
  }
});
