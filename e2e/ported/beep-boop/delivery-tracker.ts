#!/usr/bin/env node
// Disposable stdio MCP tracker and scripted reviewer. All data is confined to --state.
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";

import { dumps, utcNowIso } from "../lib/py.ts";
import { type Obj, ValueError, is_main, key_error, message, with_lock, with_suffix } from "./fake-support.ts";

export interface Options {
  state: string;
  issue?: string;
  title?: string;
  description?: string;
}

export function schema(description: string, properties: Obj, required: string[] = []): Obj {
  return { description, inputSchema: { type: "object", properties, required: [...required], additionalProperties: false } };
}

export const S = { type: "string" };
export const LABELS = { type: "array", items: S };
export const TOOLS: Obj = {
  get_issue: schema("Read a fixture issue by identifier or id, including current labels, status, and attachments.",
    { id: S, includeRelations: { type: "boolean" } }, ["id"]),
  list_issues: schema("List fixture issues, optionally filtering by status, team, or query.",
    { status: S, team: S, query: S, limit: { type: "integer" } }),
  update_issue: schema("Update fixture issue fields. Labels replace the list when provided.",
    { id: S, title: S, description: S, status: S, state: S, labels: LABELS }, ["id"]),
  list_issue_statuses: schema("List workflow statuses.", { team: S }),
  list_issue_labels: schema("List available issue labels.", { team: S }),
  list_comments: schema("Read the issue's comment thread.", { issueId: S }, ["issueId"]),
  create_comment: schema("Append a comment to the issue.", { issueId: S, body: S }, ["issueId", "body"]),
  update_comment: schema("Edit an existing fixture comment.", { id: S, body: S }, ["id", "body"]),
  create_attachment: schema("Attach a spec to the issue. Provide UTF-8 content or base64Content. Every version gets its own id.",
    { issueId: S, filename: S, title: S, content: S, base64Content: S, contentType: S, subtitle: S }, ["issueId", "filename"]),
  list_attachments: schema("List attachment versions, titles and hashes.", { issueId: S }, ["issueId"]),
  get_attachment: schema("Read full attachment text and its digest.", { id: S }, ["id"]),
  submit_spec_review: schema("Send a specific attachment revision to the fixture's independent spec reviewer.",
    { attachmentId: S }, ["attachmentId"]),
};
export const STATES: Record<string, string> = {
  Backlog: "backlog", Todo: "unstarted", "In Progress": "started", "In Review": "started", Done: "completed",
};

/** Tests replace `clock.now` to control the timestamps the tracker writes. */
export const clock = { now: (): string => utcNowIso() };

export function now(): string {
  return clock.now();
}

function sha1_uuid(namespace: string, name: string): string {
  const hash = createHash("sha1").update(Buffer.from(namespace.replaceAll("-", ""), "hex")).update(name).digest();
  hash[6] = (hash[6]! & 0x0f) | 0x50;
  hash[8] = (hash[8]! & 0x3f) | 0x80;
  const hex = hash.subarray(0, 16).toString("hex");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

/** `uuid.uuid5(uuid.NAMESPACE_URL, name)`, so issue ids match the ones the Python fixture gave. */
export function url_uuid(name: string): string {
  return sha1_uuid("6ba7b811-9dad-11d1-80b4-00c04fd430c8", name);
}

export function initial(args: Options): Obj {
  const identifier = args.issue ?? "KIT-17";
  const cut = identifier.lastIndexOf("-");
  const issue = {
    id: url_uuid("qualification/" + identifier), identifier, title: args.title, description: args.description,
    team: cut < 0 ? identifier : identifier.slice(0, cut), status: "Backlog", labels: ["faff-automate"],
  };
  return { issue, comments: [], attachments: [], reviews: [], operations: [] };
}

/** Load the state under a lock, hand it to `fn`, then write it back. Nothing is written when `fn` throws. */
export function store<T>(args: Options, fn: (state: Obj) => T): T {
  mkdirSync(dirname(args.state), { recursive: true });
  return with_lock(with_suffix(args.state, ".lock"), () => {
    const state = existsSync(args.state) ? JSON.parse(readFileSync(args.state, "utf8")) : initial(args);
    const value = fn(state);
    const temp = join(dirname(args.state), `.${randomUUID()}.tmp`);
    writeFileSync(temp, dumps(state, { indent: 2 }) + "\n");
    renameSync(temp, args.state);
    return value;
  });
}

export function select(rows: Obj[], key: string): Obj {
  for (const row of rows) if (row.id === key) return row;
  throw new ValueError("Unknown fixture record: " + key);
}

export function metadata(row: Obj): Obj {
  const { content: _content, ...rest } = row;
  return rest;
}

export function issue_view(state: Obj): Obj {
  const row = state.issue;
  return { ...row, state: row.status, statusType: STATES[row.status], attachments: state.attachments.map(metadata) };
}

export function review(state: Obj, attachment: Obj): Obj {
  const prior = state.reviews.find((r: Obj) => r.sha256 === attachment.sha256);
  if (prior) return prior;
  // The scripted round checks an explicit, machine-verifiable acceptance example.
  // Both Object.is and the exact expected sign distinguish zero from negative zero in JS.
  const acceptance = /Object\.is\(\s*[\w.$]+\(\s*-0\s*\)\s*,\s*-0\s*\)/.test(attachment.content);
  const approved = Boolean(state.reviews.length && acceptance);
  const objections = approved ? [] : [{
    lens: "QA", severity: "major",
    claim: "Preserve JavaScript negative zero. Give a positive acceptance example "
      + "using Object.is(<publicFunction>(-0), -0) that must evaluate to true. Resubmit the revised attachment.",
  }];
  const result = {
    attachmentId: attachment.id, sha256: attachment.sha256, verdict: approved ? "approve" : "revise",
    objections, round: state.reviews.length + 1,
  };
  state.reviews.push(result);
  return result;
}

function is_object(value: unknown): value is Obj {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function has(obj: Obj, key: string): boolean {
  return Object.hasOwn(obj, key);
}

function tool_spec(name: unknown): Obj {
  if (typeof name !== "string" || !has(TOOLS, name)) throw key_error(String(name));
  return TOOLS[name].inputSchema;
}

function decode_base64(text: string): string {
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(text)) throw new ValueError("Only base64 data is allowed");
  if (text.length % 4) throw new ValueError("Incorrect padding");
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(Buffer.from(text, "base64"));
  } catch {
    throw new ValueError("Attachment body is not UTF-8");
  }
}

export function apply(state: Obj, name: string, a: any): any {
  const spec = tool_spec(name);
  if (!is_object(a) || Object.keys(a).some((k) => !has(spec.properties, k)) || spec.required.some((k: string) => !has(a, k))) {
    throw new ValueError(`Invalid arguments for ${name}`);
  }
  for (const [k, v] of Object.entries(a)) {
    const kind = spec.properties[k].type;
    const ok = (kind === "string" && typeof v === "string") || (kind === "boolean" && typeof v === "boolean")
      || (kind === "integer" && Number.isInteger(v))
      || (kind === "array" && Array.isArray(v) && v.every((x) => typeof x === "string"));
    if (!ok) throw new ValueError("Wrong value type for " + k);
  }
  const row = state.issue;
  const key = a.issueId ?? (name === "get_issue" || name === "update_issue" ? a.id : undefined);
  if (key !== undefined && key !== row.identifier && key !== row.id) throw new ValueError("Issue outside fixture");
  if (name === "get_issue") return issue_view(state);
  if (name === "list_issues") {
    const hit = (a.status ?? row.status) === row.status && (a.team ?? row.team) === row.team
      && (row.identifier + " " + row.title + " " + row.description).toLowerCase().includes((a.query ?? "").toLowerCase());
    return { issues: hit && (a.limit ?? 1) > 0 ? [issue_view(state)] : [], pageInfo: { hasNextPage: false } };
  }
  if (name === "update_issue") {
    const status = a.status ?? a.state ?? row.status;
    if (!has(STATES, status)) throw new ValueError("Unknown issue status");
    for (const k of ["title", "description", "labels"]) if (has(a, k)) row[k] = a[k];
    row.status = status;
    return issue_view(state);
  }
  if (name === "list_issue_statuses") return Object.entries(STATES).map(([k, v]) => ({ id: k, name: k, type: v }));
  if (name === "list_issue_labels") {
    return [...new Set([...row.labels, "faff-automate", "faff-claimed"])].sort().map((k) => ({ id: k, name: k }));
  }
  if (name === "list_comments") return state.comments;
  if (name === "create_comment" || name === "update_comment") {
    let obj: Obj;
    if (name === "create_comment") {
      obj = { id: randomUUID(), issueId: row.id, createdAt: now(), author: { id: "fixture-agent", name: "Qualification worker" } };
      state.comments.push(obj);
    } else {
      obj = select(state.comments, a.id);
    }
    obj.body = a.body;
    return obj;
  }
  if (name === "create_attachment") {
    if (has(a, "content") === has(a, "base64Content")) throw new ValueError("Specify exactly one attachment body");
    const body = has(a, "content") ? a.content : decode_base64(a.base64Content);
    const obj = {
      id: randomUUID(), issueId: row.id, createdAt: now(), filename: a.filename, title: a.title ?? a.filename,
      content: body, sha256: createHash("sha256").update(body, "utf8").digest("hex"),
    };
    state.attachments.push(obj);
    return metadata(obj);
  }
  if (name === "list_attachments") return state.attachments.map(metadata);
  if (name === "get_attachment") return select(state.attachments, a.id);
  return review(state, select(state.attachments, a.attachmentId));
}

export function call(args: Options, name: string, params: any): any {
  let failure: string | null = null;
  const value = store(args, (state) => {
    try {
      const result = apply(state, name, params);
      const row: Obj = { tool: name, arguments: params, ok: true, at: now() };
      if (is_object(result)) row.result_id = result.id ?? result.attachmentId ?? null;
      state.operations.push(row);
      return result;
    } catch (err) {
      failure = message(err);
      state.operations.push({ tool: name, arguments: params, ok: false, error: failure, at: now() });
      return undefined;
    }
  });
  if (failure !== null) throw new ValueError(failure);
  return value;
}

export type Call = (args: Options, name: string, params: any) => any;

/** Answer one JSON-RPC request, or return null for a notification. `call_tool` lets the wave tracker reuse the handshake. */
export function rpc(args: Options, request: any, call_tool: Call = call): Obj | null {
  if (!is_object(request)) throw new ValueError("Invalid request");
  const method = request.method;
  if (!has(request, "id")) return null;
  const reply = { jsonrpc: "2.0", id: request.id };
  const params = request.params ?? {};
  if (!is_object(params)) throw new ValueError("Invalid request");
  let result: Obj;
  if (method === "initialize") {
    const supported = ["2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25"];
    const version = params.protocolVersion;
    result = {
      protocolVersion: supported.includes(version) ? version : "2025-06-18",
      capabilities: { tools: {} }, serverInfo: { name: "qualification-tracker", version: "1" },
    };
  } else if (method === "ping") {
    result = {};
  } else if (method === "tools/list") {
    result = { tools: Object.entries(TOOLS).map(([name, definition]) => ({ name, ...definition })) };
  } else if (method === "tools/call") {
    try {
      if (!has(params, "name")) throw key_error("name");
      const value = call_tool(args, params.name, params.arguments ?? {});
      result = { content: [{ type: "text", text: dumps(value) }] };
    } catch (err) {
      if (!(err instanceof ValueError)) throw err;
      result = { isError: true, content: [{ type: "text", text: err.message }] };
    }
  } else {
    return { ...reply, error: { code: -32601, message: "Unknown method" } };
  }
  return { ...reply, result };
}

/** Serve newline-delimited JSON-RPC on stdin and stdout until stdin closes. */
export function serve(args: Options, call_tool: Call = call): void {
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  lines.on("line", (line) => {
    let result: Obj | null;
    try {
      result = rpc(args, JSON.parse(line), call_tool);
    } catch (err) {
      if (!(err instanceof ValueError || err instanceof SyntaxError)) throw err;
      result = { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid request" } };
    }
    if (result) process.stdout.write(dumps(result) + "\n");
  });
}

function usage(text: string): never {
  process.stderr.write(`delivery-tracker.ts: error: ${text}\n`);
  process.exit(2);
}

export function main(argv: string[]): void {
  let values: Obj;
  try {
    ({ values } = parseArgs({
      args: argv,
      options: {
        state: { type: "string" },
        issue: { type: "string", default: "KIT-17" },
        title: { type: "string", default: "Clamp negative retry counts" },
        description: { type: "string", default: "Clamp negative retry counts to zero. Preserve positive counts, zero and the existing public API." },
        init: { type: "boolean", default: false },
        dump: { type: "boolean", default: false },
        call: { type: "string" },
        arguments: { type: "string", default: "{}" },
      },
    }));
  } catch (err) {
    usage(message(err));
  }
  if (!values.state) usage("the following arguments are required: --state");
  if ([values.init, values.dump, values.call !== undefined].filter(Boolean).length > 1) usage("--init, --dump and --call cannot be combined");
  if (values.call !== undefined && !has(TOOLS, values.call)) usage(`argument --call: invalid choice: ${values.call}`);
  const args = values as Options;
  if (values.init || values.dump) {
    process.stdout.write(dumps(store(args, (state) => state)) + "\n");
  } else if (values.call) {
    try {
      const params = JSON.parse(values.arguments === "-" ? readFileSync(0, "utf8") : values.arguments);
      process.stdout.write(dumps(call(args, values.call, params)) + "\n");
    } catch (err) {
      if (!(err instanceof ValueError || err instanceof SyntaxError)) throw err;
      process.stderr.write(err.message + "\n");
      process.exitCode = 1;
    }
  } else {
    serve(args);
  }
}

if (is_main(import.meta.url)) main(process.argv.slice(2));
