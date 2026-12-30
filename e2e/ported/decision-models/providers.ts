// Built-in blind-inference adapters. Only fields from the public packet go on the wire.

import { spawnSync } from "node:child_process";
import type { SpawnSyncReturns } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { constants, tmpdir } from "node:os";
import { join } from "node:path";
import { dumps } from "../lib/py.ts";
import { isclose, is_dict, item, KeyError, loads, named_error, same_members, truthy, ValueError } from "./python.ts";
import type { Dict } from "./python.ts";

export const JEV_MODEL = "jev-1.14.0";
export const OPUS_MODEL = "claude-opus-5-5";
export const JEV_URL = "https://api.typesafe.ai/v1/systemone";
export const LABELS = new Set(["supported", "contradicted", "insufficient"]);
export const TOKEN_KEYS = ["input_tokens", "output_tokens", "cache_read_input_tokens", "cache_creation_input_tokens"];

/** Message safe to record without exposing prompts or authentication data. */
export class ProviderError extends Error {
  name = "ProviderError";
}

export class HTTPError extends Error {
  name = "HTTPError";
  code: number;

  constructor(code: number) {
    super(`HTTP Error ${code}`);
    this.code = code;
  }
}

export interface PostRequest {
  url: string;
  method: "POST";
  headers: Record<string, string>;
  body: string;
}

export interface ChildOptions {
  cwd: string;
  env?: Record<string, string>;
  input: string;
  encoding: "utf8";
  timeout: number;
  killSignal: "SIGKILL";
  maxBuffer: number;
}

/** The two ways out of this process. Tests replace them, as the Python tests patched urllib and subprocess. */
export const io = {
  fetch: (url: string, init: RequestInit): Promise<Response> => fetch(url, init),
  spawnSync: (command: string, args: string[], options: ChildOptions): SpawnSyncReturns<string> =>
    spawnSync(command, args, options),
};

export function public_question(packet: Dict): Dict {
  if (!same_members(Object.keys(item(packet, "options")), LABELS)) {
    throw new ValueError("Expected all three evidence choices");
  }
  const state = {
    claim: item(packet, "claim"),
    evidence: (item(packet, "evidence") as Dict[]).map((row) => ({ id: item(row, "id"), text: item(row, "text") })),
  };
  return {
    state: dumps(state, { ensureAscii: false, separators: [",", ":"] }),
    questions: { verdict: { type: "choice", instructions: item(packet, "question"), criteria: packet.options } },
  };
}

function whole_count(value: unknown): value is number {
  // JSON.parse cannot tell 5 from 5.0, so a whole-valued float passes here where Python refused it.
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function unit_interval(value: unknown): value is number {
  return typeof value === "number" && value >= 0 && value <= 1;
}

export function token_counts(usage: unknown): Record<string, number> {
  if (!is_dict(usage) || !("input_tokens" in usage) || !("output_tokens" in usage)) {
    throw new ValueError("Missing token counters");
  }
  const counts: Record<string, number> = {};
  for (const key of TOKEN_KEYS) {
    if (key in usage) {
      if (!whole_count(usage[key])) throw new ValueError("Invalid token counter");
      counts[key] = usage[key];
    }
  }
  return counts;
}

export function choice_probabilities(answer: Dict): Record<string, number> {
  const label = item(answer, "choice");
  const probabilities = item(answer, "probabilities");
  if (item(answer, "type") !== "choice" || !LABELS.has(label) || !is_dict(probabilities)
      || !same_members(Object.keys(probabilities), LABELS)) {
    throw new ValueError("Incomplete choice");
  }
  const values: unknown[] = Object.values(probabilities);
  if (!values.every(unit_interval)) throw new ValueError("Invalid probabilities");
  if (!isclose(values.reduce((sum, p) => sum + p, 0), 1, 0.001)) throw new ValueError("Invalid probability total");
  if (probabilities[label] !== Math.max(...values)) throw new ValueError("Choice and probabilities disagree");
  return probabilities;
}

export function parse_jev(reply: Dict, model: string): Dict {
  if (item(reply, "model") !== model) throw new ProviderError("TypeSafe returned a different model");
  const answer = item(item(reply, "answers"), "verdict");
  const label = item(answer, "choice");
  const probabilities = choice_probabilities(answer);
  const provider_confidence = item(answer, "confidence");
  if (!unit_interval(provider_confidence)) throw new ValueError("Invalid TypeSafe confidence");
  return {
    label, confidence: probabilities[label], probabilities, provider_confidence, model,
    usage: { ...token_counts(item(reply, "usage")), requests: 1 },
  };
}

export class NoRedirect {
  redirect_request(..._args: unknown[]): never {
    throw new ProviderError("Endpoint redirected the request");
  }
}

/** Send one POST and return the response text. A redirect is refused and a status outside 200 to 299 is an HTTPError, as with urllib. */
export async function open_request(req: PostRequest, timeout_seconds: number): Promise<string> {
  let response: Response;
  try {
    response = await io.fetch(req.url, {
      method: req.method, headers: req.headers, body: req.body, redirect: "manual",
      signal: AbortSignal.timeout(timeout_seconds * 1000),
    });
  } catch {
    throw named_error("URLError", "request failed or timed out");
  }
  if ([301, 302, 303, 307, 308].includes(response.status) && response.headers.has("location")) {
    await response.body?.cancel();
    new NoRedirect().redirect_request();
  }
  if (response.status < 200 || response.status >= 300) {
    await response.body?.cancel();
    throw new HTTPError(response.status);
  }
  try {
    return await response.text();
  } catch {
    throw named_error("URLError", "request failed or timed out");
  }
}

export async function post_decision(url: string, key_name: string, provider: string, model: string, question: Dict): Promise<any> {
  const key = process.env[key_name];
  if (!key) throw new ProviderError(`Set ${key_name} for ${provider}`);
  const req: PostRequest = {
    url, method: "POST", body: dumps({ model, ...question }),
    headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
  };
  let text: string;
  try {
    text = await open_request(req, 90);
  } catch (failure) {
    if (failure instanceof HTTPError) throw new ProviderError(`${provider} returned HTTP ${failure.code}`);
    if (failure instanceof ProviderError) throw failure;
    throw new ProviderError(`${provider} request failed or timed out`);
  }
  return loads(text);
}

export async function jev_call(model: string, question: Dict): Promise<Dict> {
  if (!/^jev-\d+\.\d+\.\d+$/.test(model)) throw new ValueError("Use a versioned TypeSafe model such as jev-1.14.0");
  const reply = await post_decision(JEV_URL, "TYPESAFE_API_KEY", "TypeSafe", model, question);
  return parse_jev(reply, model);
}

export async function openrouter_decision(model: string, question: Dict): Promise<Dict> {
  if (!/^[a-z0-9.-]+\/[a-z0-9._-]+$/.test(model) || model.endsWith("-latest") || model.endsWith("/latest")) {
    throw new ValueError("Use a canonical decision model ID");
  }
  const reply = await post_decision("https://openrouter.ai/api/alpha/decisions", "OPENROUTER_API_KEY",
    "OpenRouter", model, question);
  if (item(reply, "model") !== model) throw new ProviderError("OpenRouter returned a different model");
  const answer = item(item(reply, "answers"), "verdict");
  if (item(answer, "type") !== "choice" || !LABELS.has(item(answer, "choice"))) throw new ValueError("Invalid decision");
  const usage: Record<string, number> = { requests: 1 };
  const metering = truthy(reply.usage) ? item(reply, "usage") : {};
  if (!is_dict(metering)) throw new TypeError("usage is not an object");
  for (const field of ["input_tokens", "output_tokens"]) {
    if (field in metering) {
      if (!whole_count(metering[field])) throw new ValueError("Invalid token count");
      usage[field] = metering[field];
    }
  }
  if ("cost" in metering) {
    const value = metering.cost;
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0) throw new ValueError("Invalid cost");
    usage.cost_usd = value;
  }
  const label = answer.choice;
  const result: Dict = { model, label, confidence: null, usage };
  if (answer.probabilities !== null && answer.probabilities !== undefined) {
    const probabilities = choice_probabilities(answer);
    result.probabilities = probabilities;
    result.confidence = probabilities[label];
  }
  return result;
}

export function parse_opus(reply: Dict, model: string): Dict {
  if (truthy(reply.is_error) || item(reply, "subtype") !== "success") {
    throw new ProviderError("Claude Code returned an unsuccessful result");
  }
  if (!same_members(Object.keys(item(reply, "modelUsage")), [model])) {
    throw new ProviderError("Claude Code returned a different or additional model");
  }
  if (item(reply, "num_turns") !== 1) throw new ProviderError("Claude Code did not finish in a single turn");
  const label = (item(reply, "result") as string).trim();
  if (!LABELS.has(label)) throw new ValueError("Claude Code returned an invalid label");
  return { label, confidence: null, model, usage: { ...token_counts(item(reply, "usage")), turns: 1 } };
}

/** Python's `returncode`: the exit status, or the negative signal number when a signal ended the process. */
export function return_code(result: SpawnSyncReturns<string>): number {
  if (result.status !== null) return result.status;
  return -(constants.signals[result.signal as keyof typeof constants.signals] ?? 1);
}

export async function opus_call(model: string, question: Dict): Promise<Dict> {
  if (!/^claude-opus-\d+-\d+(?:-\d{8})?$/.test(model)) {
    throw new ValueError("Use a versioned Opus model such as claude-opus-5-5");
  }
  const token = process.env.CLAUDE_CODE_OAUTH_TOKEN;
  if (!token) throw new ProviderError("Run in the subscription worker with CLAUDE_CODE_OAUTH_TOKEN");
  const args = [
    process.env.CLAUDE_BIN || "claude", "-p", "--safe-mode",
    "--no-session-persistence", "--strict-mcp-config", "--tools", "",
    "--output-format", "json", "--model", model, "--effort", "medium",
    "--system-prompt", "Answer the supplied Choice question using only the state. Return exactly one option name.",
  ];
  const scratch = mkdtempSync(join(tmpdir(), "decision-model-"));
  let result: SpawnSyncReturns<string>;
  try {
    const env: Record<string, string> = {};
    for (const name of ["PATH", "HOME", "USER", "LANG", "TMPDIR", "SSL_CERT_FILE", "NODE_EXTRA_CA_CERTS"]) {
      const value = process.env[name];
      if (value !== undefined) env[name] = value;
    }
    Object.assign(env, {
      CLAUDE_CODE_OAUTH_TOKEN: token, CLAUDE_CONFIG_DIR: join(scratch, "claude"),
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", DISABLE_NON_ESSENTIAL_MODEL_CALLS: "1",
    });
    result = io.spawnSync(args[0]!, args.slice(1), {
      cwd: scratch, env, input: dumps(question, { ensureAscii: false }), encoding: "utf8",
      timeout: 180_000, killSignal: "SIGKILL", maxBuffer: 2 ** 30,
    });
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  if (result.error) {
    const code = (result.error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") {
      throw new ProviderError("Claude Code executable missing; set CLAUDE_BIN or use the subscription worker");
    }
    if (code === "ETIMEDOUT") throw new ProviderError("Claude Code timed out");
    throw result.error;
  }
  if (return_code(result)) throw new ProviderError(`Claude Code exited with status ${return_code(result)}`);
  return parse_opus(loads(result.stdout), model);
}

const CALLS: Record<string, (model: string, question: Dict) => Promise<Dict>> = {
  jev: jev_call, opus: opus_call, "openrouter-decisions": openrouter_decision,
};

export async function predict(provider: string, model: string, packet: Dict): Promise<Dict> {
  const question = public_question(packet);
  if (!Object.hasOwn(CALLS, provider)) throw new KeyError(`'${provider}'`);
  const started = performance.now();
  let result: Dict;
  try {
    result = await CALLS[provider]!(model, question);
  } catch (failure) {
    if (failure instanceof ProviderError) throw failure;
    if (failure instanceof ValueError || failure instanceof KeyError || failure instanceof TypeError) {
      throw new ProviderError("Invalid provider model, usage or response format");
    }
    throw failure;
  }
  result.usage.latency_ms = Math.round(performance.now() - started);
  return result;
}
