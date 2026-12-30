// Summarise an instrumented run. Pass one or more run directories.
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { dumps } from "../lib/py.ts";
import { instant, request_metrics } from "./request-metrics.ts";
import type { LedgerEvent, Response } from "./request-metrics.ts";
import { MODEL_COUNTERS, complete_counts, markers, model_receipt } from "./response-timeline.ts";
import type { Call, Row } from "./response-timeline.ts";

type Obj = Record<string, any>;
type Totals = Record<string, number>;
type Loaded = Response & { usage: Totals };

export const CLASSES = Object.values(MODEL_COUNTERS);
export const SHARED = new Set([14, 15, 16, 17, 18].map((i) => `KIT-${i}`));

interface SavedTool {
  tool: string;
  parent_tool_use_id?: string | null;
  input: Obj;
}

export function load_responses(path: string, saved_tools: SavedTool[] | null = null): Loaded[] {
  const messages = new Map<string, Loaded>();
  const ordered = new Map<string | null, [string | null, Call]>();
  for (const line of readFileSync(path, "utf8").split("\n")) {
    if (!line) continue;
    const row = JSON.parse(line) as Row;
    if (!messages.has(row.response)) messages.set(row.response, { ...row, tools: {}, usage: {} });
    const msg = messages.get(row.response)!;
    for (const call of row.tools) {
      msg.tools[call.id as string] = call;
      ordered.set(call.id, [row.parent, call]);
    }
    for (const [key, value] of Object.entries(row.usage)) msg.usage[key] = Math.max(msg.usage[key] ?? 0, value);
  }
  // Backfill old timelines only when stream-order names and dispatch parents
  // agree for every call. Parallel responses can interleave content blocks.
  const calls = [...ordered.values()];
  if (
    saved_tools?.length &&
    saved_tools.length === calls.length &&
    calls.every(([parent, call], i) => (parent ?? null) === (saved_tools[i]!.parent_tool_use_id ?? null) && call.name === saved_tools[i]!.tool)
  ) {
    calls.forEach(([, call], i) => Object.assign(call, markers(call.name, saved_tools[i]!.input.command ?? "")));
  }
  return [...messages.values()];
}

export function aggregate(rows: { usage: Totals }[]): Totals {
  const totals: Totals = { responses: rows.length };
  for (const k of CLASSES) totals[k] = rows.reduce((sum, r) => sum + (r.usage[k] ?? 0), 0);
  return totals;
}

/** Compare independent counters without adding overlapping receipts. */
export function usage_coverage(rows: { parent?: string | null; usage: Totals }[], session: Obj) {
  const model_usage = model_receipt(session.model_usage);
  let reported: Totals | null = null;
  let delta: Totals | null = null;
  let match: "both" | "parent" | "timeline" | "neither" | null = null;
  if (model_usage) {
    const models = Object.values(model_usage);
    reported = Object.fromEntries(Object.entries(MODEL_COUNTERS).map(([key, field]) => [field, models.reduce((sum, v) => sum + v[key]!, 0)]));
    if (rows.length && rows.every((r) => complete_counts(r.usage, CLASSES))) {
      const observed = aggregate(rows);
      delta = Object.fromEntries(CLASSES.map((k) => [k, reported![k]! - observed[k]!]));
    }
  }

  const inputs = ["input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens"];
  const receipt = session.usage;
  if (rows.length && complete_counts(receipt, inputs) && rows.every((r) => complete_counts(r.usage, inputs))) {
    const parent = aggregate(rows.filter((r) => !r.parent));
    const timeline = aggregate(rows);
    const same_parent = inputs.every((k) => parent[k] === receipt[k]);
    const same_timeline = inputs.every((k) => timeline[k] === receipt[k]);
    if (same_parent) match = same_timeline ? "both" : "parent";
    else match = same_timeline ? "timeline" : "neither";
  }
  return { session_input_matches: match, model_total: reported, model_minus_timeline: delta };
}

const PHASE_BY_EVENT: Record<string, string> = {
  "prep-start": "prep",
  "issue-admitted": "admission",
  "build-start": "build",
  "discovered-scope-filed": "discovery/re-entry",
  "run-end": "close",
};

const TRACKER_READS = ["mcp__qualification-tracker__get_issue", "mcp__qualification-tracker__list_comments", "mcp__qualification-tracker__list_issues"];
const TASK_TOOLS = ["TaskCreate", "TaskUpdate", "TaskList", "TaskGet"];
const BOOKKEEPING = ["sentry", "checkpoint", "heartbeat", "run-ledger", "decision-capture"];

function classify(c: Call): string | null {
  if (TRACKER_READS.includes(c.name!)) return "tracker reads";
  if (TASK_TOOLS.includes(c.name!)) return "task bookkeeping";
  if (c.name === "Read") return "file reads";
  if (c.name === "Bash" && c.categories.some((tag) => BOOKKEEPING.includes(tag))) return "workflow bookkeeping";
  return null;
}

function is_dir(path: string): boolean {
  return statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false;
}

// Python took whichever matching run folder the file system listed first. The names are sorted
// here so that a fixture holding more than one such run gives the same answer every time.
function find_ledger(arm: string): string | null {
  const runs = join(arm, "repo/.faff/runs");
  if (!is_dir(runs)) return null;
  for (const name of readdirSync(runs).sort()) {
    const ledger = join(runs, name, "events.jsonl");
    if (name.includes("beep") && existsSync(ledger)) return ledger;
  }
  return null;
}

function scope_of(keys: Set<string>): string {
  const only = (issue: string) => keys.size === 1 && keys.has(issue);
  if (keys.size && [...keys].every((k) => SHARED.has(k))) return "shared";
  if (only("KIT-21")) return "extra";
  if (only("KIT-19") || only("KIT-20")) return "blocked";
  return "mixed/unassigned";
}

export function analyze(arm: string): Obj {
  const session = join(arm, "session.json");
  const saved: Obj = existsSync(session) ? JSON.parse(readFileSync(session, "utf8")) : {};
  const rows = load_responses(join(arm, "responses.jsonl"), saved.tools);
  const ledger = find_ledger(arm);
  const phases: [number, string][] = [];
  const events: LedgerEvent[] = [];
  if (ledger) {
    for (const line of readFileSync(ledger, "utf8").split("\n")) {
      if (!line) continue;
      const event = JSON.parse(line) as LedgerEvent;
      events.push(event);
      const phase = PHASE_BY_EVENT[event.type];
      if (phase) phases.push([instant(event.ts), phase]);
    }
  }
  const owners = new Map<string | null, Loaded>();
  for (const r of rows) for (const c of Object.values(r.tools)) if (c.name === "Task" || c.name === "Agent") owners.set(c.id, r);
  const grouped: Record<string, Loaded[]> = {};
  const opportunities: Record<string, Loaded[]> = {};
  const previous = new Map<string | null, string>();
  for (const r of rows) {
    const actor = r.parent ? "worker" : "parent";
    const ts = instant(r.at);
    const phase = phases.findLast(([at]) => at <= ts)?.[1] ?? "startup";
    const calls = Object.values(r.tools);
    const keys = new Set(calls.flatMap((c) => c.issues));
    let ancestor = r;
    const seen = new Set<string>();
    while (ancestor.parent && owners.has(ancestor.parent) && !seen.has(ancestor.parent)) {
      const dispatch = ancestor.parent;
      seen.add(dispatch);
      ancestor = owners.get(dispatch)!;
      for (const issue of ancestor.tools[dispatch]!.issues) keys.add(issue);
    }
    for (const group of ["role/" + actor, "phase/" + phase + "/" + actor, "scope/" + scope_of(keys)]) (grouped[group] ??= []).push(r);
    // Consecutive responses in one model context with homogeneous call types.
    // These are screening candidates, not proof the underlying operations can be fused.
    const kinds = new Set(calls.map(classify));
    const kind = kinds.size === 1 ? [...kinds][0] ?? null : null;
    const current = JSON.stringify([kind, phase]);
    if (kind && previous.get(r.parent) === current) (opportunities[kind] ??= []).push(r);
    previous.set(r.parent, current);
  }
  const totals = (groups: Record<string, Loaded[]>) => Object.fromEntries(Object.entries(groups).map(([k, v]) => [k, aggregate(v)]));
  const result: Obj = { usage_coverage: usage_coverage(rows, saved), total: aggregate(rows), groups: totals(grouped), adjacent: totals(opportunities) };
  const kept = ["pass", "checks", "turns", "usage", "model_usage", "revision", "terminal", "returncode", "run_metrics"];
  for (const file of ["workflow", "session", "invocation"]) {
    const f = join(arm, file + ".json");
    if (!existsSync(f)) continue;
    const obj = JSON.parse(readFileSync(f, "utf8"));
    result[file] = Object.fromEntries(kept.filter((k) => k in obj).map((k) => [k, obj[k]]));
  }
  const forge = JSON.parse(readFileSync(join(arm, "forge.json"), "utf8"));
  result.merges = forge.prs.filter((pr: Obj) => pr.state === "MERGED").length;
  const run = ledger ? dirname(ledger) : null;
  const recorded = run
    ? readdirSync(run)
        .filter((name) => /^wave-[1-9][0-9]*$/.test(name) && is_dir(join(run, name)))
        .map((name) => Number(name.slice(5)))
        .sort((a, b) => a - b)
    : [];
  const ledger_file = run ? join(run, "run-ledger.json") : null;
  const outcomes: Obj = ledger_file && existsSync(ledger_file) ? JSON.parse(readFileSync(ledger_file, "utf8")).outcomes ?? {} : {};
  const shipped = Object.keys(outcomes).filter((issue) => outcomes[issue] === "shipped");
  result.request_metrics = request_metrics(rows, events, recorded, shipped);
  return result;
}

const USAGE = "usage: analyze-responses.ts [-h] arms [arms ...]";

export function main(argv: string[] = process.argv.slice(2)): number {
  if (argv.includes("-h") || argv.includes("--help")) {
    console.log(USAGE + "\n\nSummarise an instrumented run. Pass one or more run directories.");
    return 0;
  }
  const unknown = argv.find((arg) => arg.startsWith("-"));
  if (!argv.length || unknown) {
    console.error(USAGE + "\nanalyze-responses.ts: error: " + (unknown ? "unrecognized arguments: " + unknown : "the following arguments are required: arms"));
    return 2;
  }
  console.log(dumps(Object.fromEntries(argv.map((p) => [basename(resolve(p)), analyze(p)])), { indent: 2 }));
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = main();
