// Single-request external adapter for a configured Chat Completions endpoint.

import { readFileSync } from "node:fs";
import { isIP } from "node:net";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { dumps } from "../lib/py.ts";
import { HTTPError, LABELS, NoRedirect, open_request, ProviderError, public_question } from "./providers.ts";
import type { PostRequest } from "./providers.ts";
import { is_dict, item, loads, same_members, truthy, ValueError } from "./python.ts";
import type { Dict } from "./python.ts";

export { LABELS, NoRedirect, ProviderError, public_question };

export function validate_endpoint(endpoint: string): void {
  let url: URL | null = null;
  try {
    url = new URL(endpoint);
  } catch {
    // An unreadable address has no host and is refused below.
  }
  const credentials = /^[a-z][a-z0-9+.-]*:\/\/[^/?#]*@/i.test(endpoint);
  if (!url || !url.hostname || credentials || url.hash || url.search) {
    throw new ValueError("Use a complete endpoint URL without credentials, query or fragment");
  }
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  const local = host === "localhost" || (isIP(host) === 4 && host.startsWith("127.")) || host === "::1";
  if (url.protocol !== "https:" && !(local && url.protocol === "http:")) {
    throw new ValueError("Use HTTPS for remote endpoints or HTTP for loopback");
  }
}

export function make_request(endpoint: string, envelope: Dict, key: string | null | undefined): PostRequest {
  validate_endpoint(endpoint);
  if (item(envelope, "protocol") !== 1) throw new ValueError("Unknown suite protocol");
  const model = item(envelope, "model");
  if (typeof model !== "string" || !model.trim() || model.toLowerCase().endsWith("latest")) {
    throw new ValueError("Use an explicit model or deployment version");
  }
  const question = public_question(item(envelope, "packet"));
  const messages = [
    { role: "system", content: "Answer the supplied Choice question using only the state. "
                               + 'Return exactly one JSON object with the option name in the "label" field.' },
    { role: "user", content: dumps(question, { ensureAscii: false }) },
  ];
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (key) headers.Authorization = "Bearer " + key;
  return { url: endpoint, method: "POST", headers, body: dumps({ model, messages }) };
}

export function parse(reply: Dict, model: string): Dict {
  if (item(reply, "model") !== model) throw new ProviderError("Chat Completions returned a different model");
  const choices = item(reply, "choices");
  if (!Array.isArray(choices)) throw new TypeError("choices is not a list");
  if (choices.length !== 1 || item(choices[0], "finish_reason") !== "stop") {
    throw new ProviderError("Expected one completed Chat Completions choice");
  }
  const message = item(choices[0], "message");
  if (!is_dict(message)) throw new TypeError("message is not an object");
  if (truthy(message.tool_calls) || truthy(message.function_call) || truthy(message.refusal)) {
    throw new ProviderError("Chat Completions did not return a decision");
  }
  const answer = loads(item(message, "content"));
  if (!is_dict(answer) || !same_members(Object.keys(answer), ["label"]) || !LABELS.has(answer.label)) {
    throw new ValueError("Invalid decision from Chat Completions");
  }
  const usage: Record<string, number> = { requests: 1 };
  const native = truthy(reply.usage) ? reply.usage : {};
  if (!is_dict(native)) throw new TypeError("usage is not an object");
  for (const field of ["prompt_tokens", "completion_tokens"]) {
    if (field in native) {
      const n = native[field];
      // JSON.parse cannot tell 4 from 4.0, so a whole-valued float passes here where Python refused it.
      if (typeof n !== "number" || !Number.isInteger(n) || n < 0) throw new ValueError("Invalid usage counter");
      usage[field] = n;
    }
  }
  return { label: answer.label, model, confidence: null, usage };
}

export async function classify(endpoint: string, envelope: Dict, key: string | null = null): Promise<Dict> {
  const req = make_request(endpoint, envelope, key);
  const start = performance.now();
  const answer = parse(loads(await open_request(req, 90)), envelope.model);
  answer.usage.latency_ms = Math.round(performance.now() - start);
  return answer;
}

export async function main(argv: string[] = process.argv.slice(2)): Promise<number> {
  let endpoint: string | undefined;
  try {
    endpoint = parseArgs({ args: argv, options: { endpoint: { type: "string" } } }).values.endpoint;
  } catch (failure) {
    console.error(`chat-adapter.ts: error: ${failure instanceof Error ? failure.message : failure}`);
    return 2;
  }
  if (endpoint === undefined) {
    console.error("chat-adapter.ts: error: the following arguments are required: --endpoint");
    return 2;
  }
  let result: Dict;
  try {
    result = await classify(endpoint, loads(readFileSync(0, "utf8")), process.env.DECISION_CHAT_API_KEY);
  } catch (failure) {
    if (failure instanceof HTTPError) {
      console.error(`Chat Completions returned HTTP ${failure.code}`);
    } else {
      console.error(`Chat adapter failed (${failure instanceof Error ? failure.name : "Error"})`);
    }
    return 1;
  }
  console.log(dumps(result));
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = await main();
}
