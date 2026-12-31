import assert from "node:assert/strict";
import { test } from "node:test";
import { Maybe } from "../../../kernel/maybe.ts";
import { decisionDocument } from "../decision.ts";
import { COMPACT, jsonText } from "../../json/json-text.ts";
import { publicQuestion, questionDocument } from "../question.ts";
import { errorOf, valueOf } from "../testing/samples.ts";
import { chatPost, checkEndpoint, isExplicitChatModel, parseChatReply } from "./chat-completions.ts";
import { describeReplyFault } from "./reply-fault.ts";

const QUESTION = publicQuestion({ question: "Which conclusion follows?", options: { supported: "s", contradicted: "c", insufficient: "i" }, claim: "Output has no trailing spaces.", evidence: [{ id: "e1", text: "out = x.rstrip()" }] });

test("HTTPS is allowed anywhere, and plain HTTP only to this machine", () => {
  for (const endpoint of ["https://example.test/v1/chat/completions", "http://localhost:8080/v1", "http://127.0.0.1:8080/v1", "http://127.9.9.9/v1", "http://[::1]:8080/v1/chat/completions", "https://127.0.0.1/v1"]) {
    assert.ok(checkEndpoint(endpoint).isOk(), endpoint);
  }
  for (const endpoint of ["http://example.test/v1", "http://10.0.0.5/v1", "http://0.0.0.0/v1", "http://127.0.0.1.example.test/v1", "http://[::2]/v1", "ftp://localhost/v1"]) {
    assert.deepEqual(errorOf(checkEndpoint(endpoint)), { kind: "endpoint-not-private" }, endpoint);
  }
});

test("loopback is judged by the address the request would go to, so short and numeric spellings of 127.0.0.1 count", () => {
  // The URL standard, which sends the request, reads each of these hosts as 127.0.0.1.
  for (const endpoint of ["http://127.1/", "http://127.0.1/v1", "http://0x7f.0.0.1/v1", "http://2130706433/v1"]) {
    assert.equal(new URL(endpoint).hostname, "127.0.0.1", endpoint);
    assert.ok(checkEndpoint(endpoint).isOk(), endpoint);
  }
  // 128.0.0.1 written as one number is not loopback.
  assert.deepEqual(errorOf(checkEndpoint("http://2147483649/v1")), { kind: "endpoint-not-private" });
});

test("an endpoint with credentials, a query or a fragment, or that is not a whole URL, is refused", () => {
  for (const endpoint of ["https://user:key@example.test/v1", "https://user@example.test/v1", "https://@example.test/v1", "https://example.test/v1?key=private", "https://example.test/v1#part", "example.test/v1", "localhost:8080/v1", ""]) {
    assert.deepEqual(errorOf(checkEndpoint(endpoint)), { kind: "endpoint-incomplete" }, endpoint);
  }
});

test("a chat model id must be explicit: something that does not end in latest", () => {
  assert.deepEqual(["fixture-v2", "model:Latest", "gpt-latest", "  ", ""].map(isExplicitChatModel), [true, false, false, false, false]);
});

test("the one request holds the model and two messages, and a key only when there is one", () => {
  const withKey = chatPost("https://example.test/v1/chat/completions", "fixture-v2", QUESTION, Maybe.some("stub-key"));
  assert.deepEqual(withKey.headers, [["Content-Type", "application/json"], ["Authorization", "Bearer stub-key"]]);
  const body = JSON.parse(withKey.body);
  assert.deepEqual(Object.keys(body), ["model", "messages"]);
  assert.deepEqual(body.messages.map((message: { role: string }) => message.role), ["system", "user"]);
  assert.deepEqual(JSON.parse(body.messages[1].content), questionDocument(QUESTION));
  assert.deepEqual(chatPost("http://[::1]:8080/v1", "fixture-v2", QUESTION, Maybe.nothing()).headers, [["Content-Type", "application/json"]]);
});

const reply = (fields: Record<string, unknown> = {}): unknown => ({ model: "fixture-v2", choices: [{ finish_reason: "stop", message: { role: "assistant", content: '{"label":"supported"}' } }], ...fields });
const written = (answer: unknown): string => jsonText(decisionDocument(valueOf(parseChatReply(answer, "fixture-v2"))), COMPACT);

test("a reply with one finished choice that is exactly a label becomes a decision with no confidence", () => {
  assert.equal(written(reply({ usage: { prompt_tokens: 9, completion_tokens: 4 } })), '{"label":"supported","model":"fixture-v2","confidence":null,"usage":{"requests":1,"prompt_tokens":9,"completion_tokens":4}}');
  assert.equal(written(reply()), '{"label":"supported","model":"fixture-v2","confidence":null,"usage":{"requests":1}}');
  assert.equal(written(reply({ usage: null })), '{"label":"supported","model":"fixture-v2","confidence":null,"usage":{"requests":1}}');
});

test("a reply from another model, unfinished, with a tool call, in prose or with bad usage is refused", () => {
  const refused = (fields: Record<string, unknown>) => describeReplyFault(errorOf(parseChatReply(reply(fields), "fixture-v2")));
  const choice = (finish: string, message: Record<string, unknown>) => ({ choices: [{ finish_reason: finish, message }] });
  assert.equal(refused({ model: "other-model" }), "returned a different model");
  assert.equal(refused({ choices: [] }), "did not send one completed choice");
  assert.equal(refused({ choices: "none" }), "sent no list of choices");
  assert.equal(refused(choice("length", { content: '{"label":"supported"}' })), "did not send one completed choice");
  assert.equal(refused(choice("stop", { content: '{"label":"unknown"}' })), "sent a label that is not supported, contradicted or insufficient");
  assert.equal(refused(choice("stop", { content: '{"label":"supported","why":"because"}' })), "sent a message that is not exactly a label");
  assert.equal(refused(choice("stop", { content: "supported" })), "sent a message that is not JSON");
  assert.equal(refused(choice("stop", { content: '{"label":"supported"}', tool_calls: [{ id: "call" }] })), "did not return a decision");
  assert.equal(refused(choice("stop", { content: '{"label":"supported"}', refusal: "I cannot" })), "did not return a decision");
  assert.equal(refused({ usage: { completion_tokens: -1 } }), "sent a completion_tokens counter that is not a whole number of zero or more");
});
