import assert from "node:assert/strict";
import { test } from "node:test";
import { describeLabelGatewayError } from "../../../application/ports/outbound/label-gateway.ts";
import { OPTIONS, decisionRequest } from "../../../domain/daily-suite/labels.ts";
import { type Answer, type StubEndpoint, json, stubEndpoint } from "../decision-models/testing/stub-endpoint.ts";
import { HttpLabelGateway, NoLabelGateway } from "./http-label-gateway.ts";

const REPLY = { answers: { q: { probabilities: { yes: 0.9, no: 0.1 } } } };

const withStub = async (t: { after: (cleanup: () => Promise<void>) => void }, answers: readonly Answer[]): Promise<StubEndpoint> => {
  let served = 0;
  const stub = await stubEndpoint(() => answers[Math.min(served++, answers.length - 1)] ?? json({}));
  t.after(() => stub.close());
  return stub;
};
const gateway = (stub: StubEndpoint, busyWaitsMs: readonly number[] = [1, 1, 1]) => new HttpLabelGateway({ baseUrl: `${stub.origin}/`, key: "gateway-key", busyWaitsMs });
const BODY = decisionRequest("tev", "the state", OPTIONS);

test("a question is posted to the decision route with the key, and the reply is read as it came", async (t) => {
  const stub = await withStub(t, [json(REPLY)]);
  assert.deepEqual((await gateway(stub).ask(BODY)).unwrapOr(() => ({})), REPLY);
  const [request] = stub.received();
  assert.deepEqual([request?.method, request?.path, request?.headers["x-api-key"], request?.headers["authorization"], request?.headers["content-type"]], ["POST", "/v1/systemone", "gateway-key", "Bearer gateway-key", "application/json"]);
  assert.deepEqual(JSON.parse(request?.body ?? "{}"), { model: "tev", state: "the state", questions: { q: { type: "choice", instructions: JSON.parse(request?.body ?? "{}").questions.q.instructions, criteria: { yes: OPTIONS[0]?.meaning, no: OPTIONS[1]?.meaning } } } });
});

test("a busy gateway is asked again, and one that stays busy is given up on after the waits", async (t) => {
  for (const status of [429, 502, 503]) {
    const recovering = await withStub(t, [{ status, body: "loading" }, { status, body: "loading" }, json(REPLY)]);
    assert.equal((await gateway(recovering).ask(BODY)).isOk(), true, String(status));
    assert.equal(recovering.received().length, 3);
  }
  const busy = await withStub(t, [{ status: 503, body: "loading" }]);
  assert.equal((await gateway(busy).ask(BODY)).match({ ok: () => "", err: describeLabelGatewayError }), "the gateway answered 503 on each of 4 attempts");
  assert.equal(busy.received().length, 4);
});

test("any other refusal, a redirect, a reply that is not a JSON object, and no answer at all are each told apart", async (t) => {
  const errorOf = async (answers: readonly Answer[]): Promise<string> => (await gateway(await withStub(t, answers)).ask(BODY)).match({ ok: () => "answered", err: describeLabelGatewayError });
  assert.equal(await errorOf([{ status: 401, body: "no" }]), "the gateway answered 401");
  assert.equal(await errorOf([{ status: 302, headers: { location: "http://elsewhere.invalid/" }, body: "" }]), "the gateway answered 302");
  assert.match(await errorOf([{ status: 200, body: "not json" }]), /^the gateway's reply could not be read \(/);
  assert.equal(await errorOf([json([1, 2])]), "the gateway's reply could not be read (it is not a JSON object)");
  const gone = await withStub(t, [json(REPLY)]);
  await gone.close();
  assert.match((await gateway(gone).ask(BODY)).match({ ok: () => "answered", err: describeLabelGatewayError }), /^the gateway did not answer \(/);
  assert.equal((await new NoLabelGateway().ask()).match({ ok: () => "", err: describeLabelGatewayError }), "the gateway did not answer (LOCAL_BASE_URL is not set)");
});
