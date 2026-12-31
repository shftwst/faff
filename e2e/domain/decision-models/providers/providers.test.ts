import assert from "node:assert/strict";
import { test } from "node:test";
import { Maybe } from "../../../kernel/maybe.ts";
import { decisionDocument } from "../decision.ts";
import { COMPACT, jsonText } from "../../json/json-text.ts";
import { parsePacket } from "../packet.ts";
import { publicQuestion, questionDocument } from "../question.ts";
import { errorOf, valueOf } from "../testing/samples.ts";
import { claudeCodeArguments, claudeCodeEnvironment, claudeCodeInput, isVersionedOpusModel, parseClaudeCodeReply } from "./claude-code.ts";
import { envelopeText, parseEnvelope } from "./external-protocol.ts";
import { isCanonicalOpenrouterModel, parseOpenrouterReply } from "./openrouter.ts";
import { decisionPost } from "./typed-decision.ts";
import { isVersionedTypesafeModel, parseTypesafeReply } from "./typesafe.ts";
import { describeReplyFault } from "./reply-fault.ts";

// A packet as a careless file might hold it: every field that could tell the answer is marked HIDDEN.
const RAW_PACKET = {
  claim: "The retry keeps the issue owner, déjà vu.",
  evidence: [{ id: "e1", text: "observed output", grader: "HIDDEN" }],
  question: "Which conclusion follows from the evidence?",
  options: { supported: "evidence confirms it", contradicted: "evidence refutes it", insufficient: "evidence does not decide" },
  expected: "HIDDEN",
  basis: "HIDDEN",
};
const PACKET = parsePacket(RAW_PACKET).unwrapOr({ question: "", options: { supported: "", contradicted: "", insufficient: "" }, claim: "", evidence: [] });
const QUESTION = publicQuestion(PACKET);
const written = (decision: Parameters<typeof decisionDocument>[0]): string => jsonText(decisionDocument(decision), COMPACT);

test("the question holds the claim and evidence as compact JSON, the instructions and the options, and nothing hidden", () => {
  assert.equal(QUESTION.state, '{"claim":"The retry keeps the issue owner, déjà vu.","evidence":[{"id":"e1","text":"observed output"}]}');
  assert.deepEqual(questionDocument(QUESTION), {
    state: QUESTION.state,
    questions: { verdict: { type: "choice", instructions: RAW_PACKET.question, criteria: RAW_PACKET.options } },
  });
  assert.ok(!JSON.stringify(questionDocument(QUESTION)).includes("HIDDEN"));
});

test("a packet needs all three options and no fourth", () => {
  assert.ok(parsePacket({ ...RAW_PACKET, options: { supported: "s", contradicted: "c" } }).isNothing());
  assert.ok(parsePacket({ ...RAW_PACKET, options: { ...RAW_PACKET.options, unsure: "u" } }).isNothing());
  assert.ok(parsePacket({ ...RAW_PACKET, evidence: [{ id: "e1" }] }).isNothing());
});

test("a typed-decision request is a POST body of the model then the question, ASCII only, with the key as a bearer token", () => {
  const post = decisionPost("https://provider.example/v1/decide", "stub-key", "jev-1.14.0", QUESTION);
  assert.deepEqual(post.headers, [["Authorization", "Bearer stub-key"], ["Content-Type", "application/json"]]);
  assert.equal(post.url, "https://provider.example/v1/decide");
  assert.equal(
    post.body,
    '{"model": "jev-1.14.0", "state": "{\\"claim\\":\\"The retry keeps the issue owner, d\\u00e9j\\u00e0 vu.\\",\\"evidence\\":[{\\"id\\":\\"e1\\",\\"text\\":\\"observed output\\"}]}", ' +
      '"questions": {"verdict": {"type": "choice", "instructions": "Which conclusion follows from the evidence?", ' +
      '"criteria": {"supported": "evidence confirms it", "contradicted": "evidence refutes it", "insufficient": "evidence does not decide"}}}}',
  );
  assert.ok(!post.body.includes("HIDDEN"));
});

const typesafeReply = (verdict: Record<string, unknown> = {}, more: Record<string, unknown> = {}): unknown => ({
  model: "jev-1.14.0",
  usage: { input_tokens: 357, output_tokens: 38 },
  answers: { verdict: { type: "choice", choice: "supported", confidence: 0.91, probabilities: { supported: 0.85, insufficient: 0.1, contradicted: 0.05 }, ...verdict } },
  ...more,
});

test("TypeSafe accepts a versioned model id and nothing looser", () => {
  assert.deepEqual(["jev-1.14.0", "jev-latest", "jev-1.14", "jev-1.14.0-beta", "other-1.0.0"].map(isVersionedTypesafeModel), [true, false, false, false, false]);
});

test("a TypeSafe reply becomes a decision whose confidence is the probability of its choice, not the provider's own figure", () => {
  assert.equal(
    written(valueOf(parseTypesafeReply(typesafeReply(), "jev-1.14.0"))),
    '{"label":"supported","model":"jev-1.14.0","confidence":0.85,"usage":{"input_tokens":357,"output_tokens":38,"requests":1},"probabilities":{"supported":0.85,"insufficient":0.1,"contradicted":0.05}}',
  );
});

test("a TypeSafe reply that is not a sound decision is refused, with the reason and none of the content", () => {
  const refused = (reply: unknown) => describeReplyFault(errorOf(parseTypesafeReply(reply, "jev-1.14.0")));
  assert.deepEqual(errorOf(parseTypesafeReply(typesafeReply(), "jev-1.13.0")), { kind: "model-differs" });
  assert.equal(refused([]), "sent a reply that is not an object");
  assert.equal(refused({ model: "jev-1.14.0" }), "sent no verdict answer");
  assert.equal(refused(typesafeReply({ type: "text" })), "sent a verdict that is not a choice of supported, contradicted or insufficient");
  assert.equal(refused(typesafeReply({ choice: "unsure" })), "sent a verdict that is not a choice of supported, contradicted or insufficient");
  for (const probabilities of [{ supported: 1 }, { supported: 0.1, contradicted: 0.8, insufficient: 0.1 }, { supported: 0.5, contradicted: 0.5, insufficient: 0.5 }, null]) {
    assert.match(refused(typesafeReply({ probabilities })), /^sent probabilities that are not a distribution/, JSON.stringify(probabilities));
  }
  assert.equal(refused(typesafeReply({ confidence: 1.5 })), "sent a confidence that is not a number from 0 to 1");
  assert.equal(refused(typesafeReply({}, { usage: { input_tokens: 1 } })), "sent no input and output token counters");
  assert.equal(refused(typesafeReply({}, { usage: { input_tokens: 1.5, output_tokens: 1 } })), "sent a input_tokens counter that is not a whole number of zero or more");
  assert.equal(refused(typesafeReply({}, { usage: { input_tokens: true, output_tokens: 1 } })), "sent a input_tokens counter that is not a whole number of zero or more");
});

const MODEL = "example/decision-1-20260101";
const openrouterReply = (more: Record<string, unknown> = {}, verdict: Record<string, unknown> = {}): unknown => ({
  model: MODEL,
  answers: { verdict: { type: "choice", choice: "supported", confidence: 0.57, probabilities: { supported: 0.8, contradicted: 0.15, insufficient: 0.05 }, ...verdict } },
  ...more,
});

test("OpenRouter accepts a canonical model id and no alias", () => {
  assert.deepEqual([MODEL, "provider/decision-latest", "provider/latest", "Provider/Model", "no-slash"].map(isCanonicalOpenrouterModel), [true, false, false, false, false]);
});

test("an OpenRouter reply keeps the provider's metering: tokens when given, and cost as cost_usd", () => {
  assert.equal(
    written(valueOf(parseOpenrouterReply(openrouterReply({ usage: { input_tokens: 44, output_tokens: 6, cost: 0.00012 } }), MODEL))),
    '{"label":"supported","model":"example/decision-1-20260101","confidence":0.8,"usage":{"requests":1,"input_tokens":44,"output_tokens":6,"cost_usd":0.00012},"probabilities":{"supported":0.8,"contradicted":0.15,"insufficient":0.05}}',
  );
});

test("an OpenRouter choice without probabilities has no confidence, and unknown usage stays unknown", () => {
  for (const usage of [undefined, null, {}]) {
    const decision = valueOf(parseOpenrouterReply(openrouterReply(usage === undefined ? {} : { usage }, { probabilities: null }), MODEL));
    assert.equal(written(decision), '{"label":"supported","model":"example/decision-1-20260101","confidence":null,"usage":{"requests":1}}');
  }
});

test("an OpenRouter reply with another model, a broken distribution or bad metering is refused", () => {
  const refused = (reply: unknown) => describeReplyFault(errorOf(parseOpenrouterReply(reply, MODEL)));
  assert.equal(refused(openrouterReply({ model: "other/decision-1" })), "returned a different model");
  assert.match(refused(openrouterReply({}, { probabilities: { supported: 0.8 } })), /^sent probabilities/);
  assert.equal(refused(openrouterReply({ usage: { cost: -1 } })), "sent a cost that is not a number of zero or more");
  assert.equal(refused(openrouterReply({ usage: { input_tokens: true } })), "sent a input_tokens counter that is not a whole number of zero or more");
  assert.equal(refused(openrouterReply({ usage: "none" })), "sent usage that is not an object");
});

const OPUS = "claude-opus-5-5";
const claudeReply = (more: Record<string, unknown> = {}): unknown => ({
  subtype: "success", is_error: false, modelUsage: { [OPUS]: {} }, result: " contradicted\n", num_turns: 1,
  usage: { input_tokens: 9, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
  ...more,
});

test("Claude Code is asked for a versioned Opus model, with no tools and no saved session", () => {
  assert.deepEqual([OPUS, "claude-opus-5-5-20261001", "opus", "claude-opus-latest", "claude-sonnet-5-5"].map(isVersionedOpusModel), [true, true, false, false, false]);
  const args = claudeCodeArguments(OPUS);
  assert.equal(args[args.indexOf("--tools") + 1], "");
  assert.equal(args[args.indexOf("--model") + 1], OPUS);
  for (const flag of ["-p", "--safe-mode", "--no-session-persistence", "--strict-mcp-config"]) assert.ok(args.includes(flag), flag);
  assert.deepEqual(JSON.parse(claudeCodeInput(QUESTION)), questionDocument(QUESTION));
  assert.ok(claudeCodeInput(QUESTION).includes("déjà") && !claudeCodeInput(QUESTION).includes("HIDDEN"));
});

test("Claude Code's environment holds the token and the few variables it needs to start, and no other credential", () => {
  const inherited: Readonly<Record<string, string>> = { PATH: "/bin", HOME: "/home/op", ANTHROPIC_API_KEY: "stub-other", TYPESAFE_API_KEY: "stub-other" };
  const environment = claudeCodeEnvironment((name) => Maybe.fromNullable(inherited[name]), "stub-token", "/scratch/claude");
  assert.deepEqual(environment, {
    PATH: "/bin", HOME: "/home/op", CLAUDE_CODE_OAUTH_TOKEN: "stub-token", CLAUDE_CONFIG_DIR: "/scratch/claude",
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", DISABLE_NON_ESSENTIAL_MODEL_CALLS: "1",
  });
});

test("a Claude Code result becomes a decision with no confidence, its tokens and one turn", () => {
  assert.equal(
    written(valueOf(parseClaudeCodeReply(claudeReply(), OPUS))),
    '{"label":"contradicted","model":"claude-opus-5-5","confidence":null,"usage":{"input_tokens":9,"output_tokens":1,"cache_read_input_tokens":0,"cache_creation_input_tokens":0,"turns":1}}',
  );
});

test("a Claude Code result from another model, in more turns, in prose or marked as an error is refused", () => {
  const refused = (more: Record<string, unknown>) => describeReplyFault(errorOf(parseClaudeCodeReply(claudeReply(more), OPUS)));
  assert.equal(refused({ modelUsage: { "another-model": {} } }), "returned a different or additional model");
  assert.equal(refused({ modelUsage: { [OPUS]: {}, "claude-haiku-5": {} } }), "returned a different or additional model");
  assert.equal(refused({ result: "Here is my reasoning" }), "returned an invalid label");
  assert.equal(refused({ num_turns: 2 }), "did not finish in a single turn");
  assert.equal(refused({ is_error: true }), "returned an unsuccessful result");
  assert.equal(refused({ subtype: "error_max_turns" }), "returned an unsuccessful result");
  assert.equal(refused({ usage: {} }), "sent no input and output token counters");
});

test("an adapter program is sent the protocol, the model and the packet's four public fields, ASCII only", () => {
  const text = envelopeText({ model: "model-version", packet: PACKET });
  assert.equal(
    text,
    '{"protocol": 1, "model": "model-version", "packet": {"question": "Which conclusion follows from the evidence?", ' +
      '"options": {"supported": "evidence confirms it", "contradicted": "evidence refutes it", "insufficient": "evidence does not decide"}, ' +
      '"claim": "The retry keeps the issue owner, d\\u00e9j\\u00e0 vu.", "evidence": [{"id": "e1", "text": "observed output"}]}}',
  );
  assert.deepEqual(valueOf(parseEnvelope(JSON.parse(text))), { model: "model-version", packet: PACKET });
});

test("a request read by an adapter program drops hidden fields, and a wrong request is refused by kind", () => {
  assert.deepEqual(valueOf(parseEnvelope({ protocol: 1, model: "m", packet: RAW_PACKET })).packet, PACKET);
  assert.deepEqual(errorOf(parseEnvelope("text")), { kind: "envelope-not-an-object" });
  assert.deepEqual(errorOf(parseEnvelope({ protocol: 2, model: "m", packet: RAW_PACKET })), { kind: "protocol-unknown" });
  assert.deepEqual(errorOf(parseEnvelope({ protocol: true, model: "m", packet: RAW_PACKET })), { kind: "protocol-unknown" });
  assert.deepEqual(errorOf(parseEnvelope({ protocol: 1, packet: RAW_PACKET })), { kind: "model-missing" });
  assert.deepEqual(errorOf(parseEnvelope({ protocol: 1, model: "m", packet: { claim: "c" } })), { kind: "packet-malformed" });
});
