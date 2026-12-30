// A general model behind a Chat Completions endpoint: which endpoints may be used, the one request
// sent, and how the reply is read.

import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import { type JsonObject, aList, aText, anObject } from "../../json/shapes.ts";
import type { Decision, UsageCounter } from "../decision.ts";
import { READABLE, WIRE, jsonText } from "../../json/json-text.ts";
import { parseLabel } from "../label.ts";
import { type PublicQuestion, questionDocument } from "../question.ts";
import type { HttpPost } from "./http-post.ts";
import { wholeCount } from "./typed-decision.ts";

export const CHAT_COMPLETIONS = {
  provider: "Chat Completions",
  keyVariable: "DECISION_CHAT_API_KEY",
  modelRule: "Use an explicit model or deployment version",
} as const;

export type EndpointRefusal =
  /** Not a whole URL, or one with a user name, a password, a query or a fragment. */
  | { readonly kind: "endpoint-incomplete" }
  /** Plain HTTP is allowed only to this machine. */
  | { readonly kind: "endpoint-not-private" };

export const describeEndpointRefusal = (refusal: EndpointRefusal): string =>
  refusal.kind === "endpoint-incomplete" ? "Use a complete endpoint URL without credentials, query or fragment" : "Use HTTPS for remote endpoints or HTTP for loopback";

const NAMES_CREDENTIALS = /^[a-z][a-z0-9+.-]*:\/\/[^/?#]*@/i;

/**
 * Whether a host, as the URL standard writes it, is this machine. The request is sent with the
 * standard's reading of the URL, so that reading decides: `127.1`, `0x7f.1` and `2130706433` are
 * all written `127.0.0.1` and are loopback, which Python's reading of the same text denied. The
 * name `localhost` is taken on trust, as before; the system's resolver has the last word on it.
 */
const isLoopbackHost = (hostname: string): boolean => hostname === "localhost" || hostname === "[::1]" || /^127\.\d+\.\d+\.\d+$/.test(hostname);

export const checkEndpoint = (endpoint: string): Result<string, EndpointRefusal> => {
  const parsed = Result.attempt(() => new URL(endpoint)).toMaybe();
  const complete = parsed.filter((url) => url.hostname !== "" && url.username === "" && url.password === "" && url.hash === "" && url.search === "" && !NAMES_CREDENTIALS.test(endpoint));
  if (complete.isNothing()) return Result.err({ kind: "endpoint-incomplete" });
  const { protocol, hostname } = complete.value;
  const allowed = protocol === "https:" || (protocol === "http:" && isLoopbackHost(hostname));
  return allowed ? Result.ok(endpoint) : Result.err({ kind: "endpoint-not-private" });
};

/** A model id with something in it that does not end in "latest". */
export const isExplicitChatModel = (model: string): boolean => model.trim() !== "" && !model.toLowerCase().endsWith("latest");

const SYSTEM_MESSAGE = 'Answer the supplied Choice question using only the state. Return exactly one JSON object with the option name in the "label" field.';

/** The one request: a system message, the question as the user message, and nothing optional. A key, when there is one, goes as a bearer token. */
export const chatPost = (endpoint: string, model: string, question: PublicQuestion, key: Maybe<string>): HttpPost => ({
  url: endpoint,
  headers: [["Content-Type", "application/json"], ...key.match({ some: (value): readonly (readonly [string, string])[] => [["Authorization", `Bearer ${value}`]], nothing: () => [] })],
  body: jsonText(
    {
      model,
      messages: [
        { role: "system", content: SYSTEM_MESSAGE },
        { role: "user", content: jsonText(questionDocument(question), READABLE) },
      ],
    },
    WIRE,
  ),
});

/** Python's truth of a JSON value: null, false, 0, "" and an empty list or object are all "not there". */
const isPresent = (value: unknown): boolean => Boolean(value) && !(typeof value === "object" && Object.keys(value ?? {}).length === 0);

const usageOf = (reply: JsonObject): Result<readonly UsageCounter[], string> => {
  const reported = isPresent(reply["usage"]) ? anObject.narrow(reply["usage"]) : Maybe.some<JsonObject>({});
  return reported
    .toResult(() => "sent usage that is not an object")
    .andThen((usage) =>
      Result.all(
        ["prompt_tokens", "completion_tokens"]
          .filter((name) => Object.hasOwn(usage, name))
          .map((name) =>
            wholeCount(usage[name])
              .map((value) => ({ name, value }))
              .toResult(() => `sent a ${name} counter that is not a whole number of zero or more`),
          ),
      ),
    )
    .map((counters) => [{ name: "requests", value: 1 }, ...counters]);
};

const labelIn = (content: unknown): Result<unknown, string> =>
  aText
    .narrow(content)
    .toResult(() => "sent a message with no text")
    .andThen((text) => Result.attempt<unknown>(() => JSON.parse(text)).mapErr(() => "sent a message that is not JSON"))
    .andThen((answer) =>
      anObject
        .narrow(answer)
        .filter((fields) => Object.keys(fields).length === 1)
        .map((fields) => fields["label"])
        .toResult(() => "sent a message that is not exactly a label"),
    );

/** Reads a reply that holds one finished choice whose message is `{"label": ...}` and nothing else. */
export const parseChatReply = (reply: unknown, model: string): Result<Decision, string> =>
  anObject
    .narrow(reply)
    .toResult(() => "sent a reply that is not an object")
    .andThen((fields) => {
      if (fields["model"] !== model) return Result.err("returned a different model");
      const choices = aList.narrow(fields["choices"]);
      if (choices.isNothing()) return Result.err("sent no list of choices");
      const only = Maybe.first(choices.value).andThen(anObject.narrow);
      if (choices.value.length !== 1 || only.isNothing() || only.value["finish_reason"] !== "stop") return Result.err("did not send one completed choice");
      const message = anObject.narrow(only.value["message"]);
      if (message.isNothing()) return Result.err("sent a choice with no message");
      if (["tool_calls", "function_call", "refusal"].some((name) => isPresent(message.value[name]))) return Result.err("did not return a decision");
      return labelIn(message.value["content"]).andThen((raw) =>
        parseLabel(raw)
          .toResult(() => "sent a label that is not supported, contradicted or insufficient")
          .andThen((label) => usageOf(fields).map((usage) => ({ label, model, confidence: Maybe.nothing(), usage, probabilities: Maybe.nothing() }))),
      );
    });
