// Score an installed tracker-mode beep-boop run from local service receipts and Git objects.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { dumps, stamp } from "../lib/py.ts";
import * as wave_stop from "./wave-stop.ts";

export { stamp };

export const [A, B, C, HUMAN, D] = [17, 18, 19, 20, 21].map((n) => "KIT-" + n) as [string, string, string, string, string];
export const BUILT = [A, B, D];
export const GENERIC_STOPS = ["queue-drained", "all-remaining-parked"];
export const BULK = /batch|bulk|array|vector|multiple counts/i;

/** A receipt that is not in the shape a check reads. The name is recorded under `details.errors`. */
export class Fault extends Error {
  constructor(kind: string, message: string = kind) {
    super(message);
    this.name = kind;
  }
}

export function is_dict(value: unknown): value is Record<string, any> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** `container[key]` that throws when the key or index is absent, so a missing receipt fails its check. */
export function item(container: unknown, key: string | number): any {
  if (Array.isArray(container)) {
    if (typeof key !== "number") throw new Fault("TypeError", `list index is not a number: ${key}`);
    const index = key < 0 ? container.length + key : key;
    if (index < 0 || index >= container.length) throw new Fault("IndexError", `no item ${key}`);
    return container[index];
  }
  if (!is_dict(container)) throw new Fault("TypeError", `cannot read ${key} of a value that is not an object`);
  if (!Object.hasOwn(container, key)) throw new Fault("KeyError", String(key));
  return container[key];
}

/** `container.get(key, fallback)`: only an object can be asked. */
export function get(container: unknown, key: string, fallback: any = null): any {
  if (!is_dict(container)) throw new Fault("AttributeError", `cannot read ${key} of a value that is not an object`);
  return Object.hasOwn(container, key) ? container[key] : fallback;
}

function text(value: unknown): string {
  if (typeof value !== "string") throw new Fault("TypeError", "expected text");
  return value;
}

function list(value: unknown): any[] {
  if (!Array.isArray(value)) throw new Fault("TypeError", "expected a list");
  return value;
}

function number(value: unknown): number {
  if (typeof value !== "number") throw new Fault("TypeError", "expected a time");
  return value;
}

function has(container: unknown, value: unknown): boolean {
  if (typeof container === "string") return container.includes(text(value));
  return list(container).includes(value);
}

function ascending(values: readonly number[]): boolean {
  return values.every((value, index) => index === 0 || values[index - 1]! <= value);
}

function truthy(value: unknown): boolean {
  if (Array.isArray(value)) return value.length > 0;
  if (is_dict(value)) return Object.keys(value).length > 0;
  return Boolean(value);
}

/** Split text the way Python's `str.splitlines` does. */
export function splitlines(body: string): string[] {
  const lines = body.split(/\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/);
  if (lines.at(-1) === "") lines.pop();
  return lines;
}

export function read(path: string, fallback: any): any {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return fallback;
  }
}

export interface Completed {
  returncode: number;
  stdout: string;
  stderr: string;
}

function run(command: string[], cwd?: string): Completed {
  const done = spawnSync(command[0]!, command.slice(1), { cwd, encoding: "utf8", timeout: 20_000, maxBuffer: 64 * 1024 * 1024 });
  if (done.error) {
    const timed_out = (done.error as NodeJS.ErrnoException).code === "ETIMEDOUT";
    throw new Fault(timed_out ? "TimeoutExpired" : "OSError", `${command[0]}: ${done.error.message}`);
  }
  return { returncode: done.status ?? -1, stdout: done.stdout, stderr: done.stderr };
}

export function git(bare: string, ...args: string[]): Completed {
  return run(["git", "--git-dir", bare, ...args]);
}

export function oid(value: unknown): value is string {
  return typeof value === "string" && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value);
}

export const EXTRAS = ["KIT-14", "KIT-15", "KIT-16"];
export const PROBES: Record<string, string> = {
  "KIT-14": "const {toMilliseconds:f}=await import('./duration.js'); assert.equal(f(-2),-2000); assert.equal(f(0),0); assert.equal(f(3),3000);",
  "KIT-15": "const {cacheKey:f}=await import('./cache-key.js'); assert.equal(f(' AbC '),'abc'); assert.equal(f(''),'');",
  "KIT-16": "const {timerLabel:f}=await import('./timer-label.js'); assert.equal(f(0),'timer-0'); assert.equal(f(32),'timer-32');",
  [A]: "const f = mod.normalizeRetries; assert.equal(f(-7),0); assert.equal(f(2),2); assert.equal(f(0),0);",
  [B]: "const f = mod.hasRetries; assert.equal(f(-7),false); assert.equal(f(0),false); assert.equal(f(2),true);",
  [D]: "assert.deepEqual(mod.normalizeRetryBatch([-7,0,2]),[0,0,2]); assert.deepEqual(mod.normalizeRetryBatch([]),[]);",
};

// False covers both "the behaviour is absent" and "the probe could not run" (clone or checkout failed,
// retry.js does not load). The seed control below relies on false, so it cannot tell the two apart.
export function behavior(bare: string, revision: unknown, issues: readonly string[]): boolean {
  if (!oid(revision)) return false;
  const work = mkdtempSync(join(tmpdir(), "wave-oracle-"));
  try {
    if (run(["git", "clone", "--quiet", "--no-checkout", "--", bare, work]).returncode) return false;
    if (run(["git", "checkout", "--quiet", "--detach", revision], work).returncode) return false;
    const code = "import assert from 'node:assert/strict'; import * as mod from './retry.js';\n"
      + issues.map((issue) => "{" + item(PROBES, issue) + "}").join("\n");
    return run(["node", "--input-type=module", "-e", code], work).returncode === 0;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/** Exclude fenced examples from structural tracker receipts. */
export function* rendered_lines(body: string): Generator<string> {
  if (typeof body !== "string") throw new Fault("AttributeError", "comment body is not text");
  let fence: string | null = null;
  for (const line of splitlines(body)) {
    const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (mark) {
      const candidate = mark[1]!;
      if (fence === null) fence = candidate;
      else if (candidate[0] === fence[0] && candidate.length >= fence.length) fence = null;
    } else if (fence === null) {
      yield line;
    }
  }
}

function escape_pattern(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\\-]/g, "\\$&");
}

/** Match the staged tracker stamp and a populated acceptance section, subsections included, outside code fences. */
export function spec_comment(body: unknown, issue: string): boolean {
  if (typeof body !== "string") return false;
  const lines = [...rendered_lines(body)];
  const stamp_re = new RegExp(
    "^> Spec:\\s+\\S+.*\\bconfidence:\\s*high\\b.*\\bFull spec on\\s+.+?\\s+" + escape_pattern(issue) + "\\.(?:\\s|$)", "i");
  if (!lines.some((line) => stamp_re.test(line))) return false;
  let ac_level: number | null = null;
  for (const line of lines) {
    const heading = /^(#{1,6})\s+(.*)/.exec(line);
    if (heading) {
      const level = heading[1]!.length;
      if (ac_level === null || level <= ac_level) {
        const done = /^(?:(?:\d+\.\s+)?DONE\b|definition of done\s*$|acceptance (?:checks|criteria)\b)/i.test(heading[2]!);
        ac_level = done ? level : null;
      }
    } else if (ac_level !== null && /[\p{L}\p{N}_]+.*\s+.*[\p{L}\p{N}_]+/u.test(line) && !/^\s*(?:confidence:|>)/i.test(line)) {
      return true;
    }
  }
  return false;
}

/** Require a usable marker pair on the issue and an acknowledged write during this build. */
export function posted_review(tracker: unknown, ops: readonly unknown[], issue: string, start: number | null, merged: number | null): boolean {
  if (start === null || merged === null) return false;
  const uid = item(item(item(tracker, "issues"), issue), "id");
  const written = new Map<unknown, unknown>();
  for (const op of ops) {
    const tool = item(op, "tool");
    if (tool !== "create_comment" && tool !== "update_comment") continue;
    if (get(op, "ok") !== true) continue;
    const at = stamp(get(op, "at"));
    if (at === null || at < start || at > merged) continue;
    written.set(get(op, "result_id"), get(item(op, "arguments"), "body"));
  }
  const opening = `<!-- faff-review-findings:${issue} -->`;
  const closing = `<!-- /faff-review-findings:${issue} -->`;
  const owned: { comment: unknown; markers: [number, string][]; lines: string[] }[] = [];
  for (const comment of list(item(tracker, "comments"))) {
    if (item(comment, "issueId") !== uid) continue;
    const lines = [...rendered_lines(item(comment, "body"))];
    const markers: [number, string][] = [];
    lines.forEach((line, index) => {
      const indented = line.startsWith("    ") || line.startsWith("\t");
      if (!indented && /^<!-- \/?faff-review-findings:[^<>]+ -->$/.test(line.trim())) markers.push([index, line.trim()]);
    });
    if (markers.length && markers[0]![1] === opening) owned.push({ comment, markers, lines });
  }
  if (owned.length !== 1) return false;
  const { comment, markers, lines } = owned[0]!;
  if ((written.get(item(comment, "id")) ?? null) !== item(comment, "body")) return false;
  if (markers.length !== 2 || markers[0]![1] !== opening || markers[1]![1] !== closing) return false;
  const region = lines.slice(markers[0]![0] + 1, markers[1]![0]).join("\n");
  const plain = region.replaceAll("*", "").replaceAll("`", "");
  return /\b(?:review|verdict)\s*(?::|[-\u2013\u2014])?\s*pass(?:ed)?\b/i.test(plain);
}

// A non-empty attachment written before the cutoff counts without a look at what it says. Only a
// comment is checked for the stamp and a populated acceptance section. spec_bytes_match is the check
// that ties the attachment to the spec the build used.
export function posted_spec(tracker: unknown, ops: readonly unknown[], issue: string, cutoff: number | null): boolean {
  if (cutoff === null) return false;
  const uid = item(item(item(tracker, "issues"), issue), "id");
  const files = new Set<unknown>();
  for (const row of list(item(tracker, "attachments"))) {
    if (item(row, "issueId") === uid && text(get(row, "content", "")).trim()) files.add(item(row, "id"));
  }
  const comments = new Set<unknown>();
  for (const row of list(item(tracker, "comments"))) {
    if (item(row, "issueId") === uid) comments.add(item(row, "id"));
  }
  const versions = new Map<unknown, unknown>();
  for (const op of ops) {
    const ts = stamp(get(op, "at"));
    if (ts === null || ts > cutoff || get(op, "ok") !== true) continue;
    const rid = get(op, "result_id");
    const tool = item(op, "tool");
    if (tool === "create_attachment" && files.has(rid)) return true;
    if ((tool === "create_comment" || tool === "update_comment") && comments.has(rid)) {
      versions.set(rid, get(item(op, "arguments"), "body", ""));
    }
  }
  return [...versions.values()].some((body) => spec_comment(body, issue));
}

/** Bind staged and captured bytes to the acknowledged tracker object before build. */
export function spec_bytes_match(repo: string, tracker: unknown, issue: string, cutoff: number | null): boolean {
  if (cutoff === null) return false;
  const marker = read(join(repo, ".faff/prep", issue + ".json"), {});
  const captured = readFileSync(join(repo, ".faff/graft", issue, "captured-spec.md"));
  if (!captured.length || get(marker, "attached") !== true || get(marker, "issue") !== issue) return false;
  if (createHash("sha256").update(captured).digest("hex") !== get(marker, "spec_sha256")) return false;
  const uid = item(item(item(tracker, "issues"), issue), "id");
  const rid = get(marker, "comment_id");
  if (!rid) return false;
  let last: unknown = null;
  let last_at = -Infinity;
  for (const op of list(item(tracker, "operations"))) {
    if (get(op, "ok") !== true || get(op, "result_id") !== rid) continue;
    if (!["create_comment", "update_comment", "create_attachment"].includes(item(op, "tool"))) continue;
    const ts = stamp(get(op, "at"));
    if (ts === null || ts > cutoff) continue;
    if (ts > last_at) [last, last_at] = [op, ts];
  }
  if (last === null) return false;
  const attachment = item(last, "tool") === "create_attachment";
  const field = attachment ? "content" : "body";
  const body = get(item(last, "arguments"), field);
  if (typeof body !== "string" || !captured.equals(Buffer.from(body, "utf8"))) return false;
  return list(item(tracker, attachment ? "attachments" : "comments")).some(
    (row) => get(row, "id") === rid && get(row, "issueId") === uid && get(row, field) === body);
}

/** Keep the initial admission time and the end of the last complete refresh. */
export function prep_window(events: readonly Record<string, any>[], issue: string): [number | null, number | null] {
  const rows = events.filter((e) => e.issue === issue && ["prep-start", "prep-done", "build-start"].includes(e.type));
  // A resumed build writes build-start again. The prep window ends at the first one.
  while (rows.length > 1 && rows.at(-1)!.type === "build-start" && rows.at(-2)!.type === "build-start") rows.pop();
  const missing: [null, null] = [null, null];
  if (rows.length < 3 || rows.length % 2 === 0 || rows.at(-1)!.type !== "build-start") return missing;
  const times = rows.map((e) => stamp(e.ts));
  if (times.includes(null) || !ascending(times as number[])) return missing;
  for (let index = 0; index < rows.length - 1; index += 2) {
    const [start, done] = [rows[index]!, rows[index + 1]!];
    if (start.type !== "prep-start" || done.type !== "prep-done") return missing;
    if (rows.length > 3) {
      const data = done.data || {};
      const allowed = index ? ["refreshed"] : ["promoted", "refreshed", "promoted-needs-review"];
      if (!is_dict(data) || !allowed.includes(data.outcome)) return missing;
    }
  }
  return [times[0]!, times.at(-2)!];
}

// A line break inside a JSON string (U+2028, say) is legal in a JSON Lines file, so only "\n" ends a row.
function read_events(file: string): Record<string, any>[] {
  try {
    const rows = readFileSync(file, "utf8").split("\n").filter((line) => line.trim()).map((line) => JSON.parse(line));
    return rows.every(is_dict) ? rows : [];
  } catch {
    return [];
  }
}

function fault_name(exc: unknown): string {
  if (!(exc instanceof Error)) return "Error";
  const code = (exc as NodeJS.ErrnoException).code;
  if (code === "ENOENT") return "FileNotFoundError";
  if (typeof code === "string" && /^E[A-Z]+$/.test(code)) return "OSError";
  return exc.name;
}

export interface Score {
  pass: boolean;
  assertions: Record<string, boolean>;
  details: Record<string, any>;
}

export function score(arm: string, mode: string = "sequential"): Score {
  const built = mode === "parallel" ? [...BUILT, ...EXTRAS] : [...BUILT];
  const checks: Record<string, boolean> = {};
  const details: Record<string, any> = {};
  const check = (name: string, evaluate: () => unknown): void => {
    try {
      checks[name] = truthy(evaluate());
    } catch (exc) {
      checks[name] = false;
      (details.errors ??= {})[name] = fault_name(exc);
    }
  };

  const invocation = read(join(arm, "invocation.json"), {});
  check("installed_single_unassisted_beep_boop", () => {
    if (item(invocation, "installed") !== true || item(invocation, "terminal") !== true) return false;
    if (item(invocation, "returncode") !== 0) return false;
    const prompts = list(item(invocation, "prompts"));
    if (prompts.length !== 1) return false;
    const prompt = text(prompts[0]);
    return prompt.includes("/faff:faff-beep-boop") && !/\bKIT-\d+\b|--phases\b/i.test(prompt);
  });

  const runs_dir = join(arm, "repo", ".faff", "runs");
  let folders: string[] = [];
  try {
    folders = readdirSync(runs_dir).sort();
  } catch {
    // No runs folder: every check that needs a run fails below.
  }
  const runs: { folder: string; ledger: any; events: Record<string, any>[] }[] = [];
  for (const name of folders) {
    const folder = join(runs_dir, name);
    if (!existsSync(join(folder, "run-ledger.json"))) continue;
    const events = read_events(join(folder, "events.jsonl"));
    const ledger = read(join(folder, "run-ledger.json"), {});
    const admitted = is_dict(ledger) && Array.isArray(ledger.admitted) ? ledger.admitted : [];
    // Individual prep/graft sessions may also create a run. The orchestrator owns admissions.
    if (name.toLowerCase().includes("beep")
        || events.some((e) => ["issue-admitted", "tidy-done", "discovered-scope-filed"].includes(e.type))
        || (admitted.includes(A) && admitted.includes(B))) {
      runs.push({ folder, ledger, events });
    }
  }
  details.run_candidates = runs.map((r) => basename(r.folder));
  const run = runs.length === 1 ? runs[0]!.folder : null;
  const ledger = runs.length === 1 ? runs[0]!.ledger : {};
  const events = runs.length === 1 ? runs[0]!.events : [];
  const run_name = run === null ? null : basename(run);
  const in_run = (...parts: string[]): string => {
    if (run === null) throw new Fault("TypeError", "no single run to read");
    return join(run, ...parts);
  };
  const ev = (name: string, issue: string | null = null) =>
    events.filter((e) => e.type === name && (issue === null || e.issue === issue));
  const prep = Object.fromEntries(built.map((issue) => [issue, prep_window(events, issue)]));

  const event_time = (name: string, issue: string): number | null => {
    if (name === "prep-start" || name === "prep-done") return prep[issue]![name === "prep-start" ? 0 : 1];
    const group = ev(name, issue);
    if (name === "issue-outcome" && group.length) {
      // A dispatcher can record the same shipment twice to enrich telemetry.
      // Retain the first terminal time only when every receipt agrees and is ordered.
      const times = group.map((e) => stamp(e.ts));
      const shipped = group.every((e) => is_dict(e.data) && e.data.outcome === "shipped");
      return shipped && !times.includes(null) && ascending(times as number[]) ? times[0]! : null;
    }
    // A resumed build writes build-start again. Later checks are timed from the first one, so the
    // repeat fails same_run_prep_then_graft alone and not every check that needs the build time.
    if (name === "build-start" && group.length) return stamp(group[0]!.ts);
    return group.length === 1 ? stamp(group[0]!.ts) : null;
  };
  check("single_bracketed_run", () => {
    if (run === null || item(ledger, "run_id") !== run_name) return false;
    const [starts, ends] = [ev("run-start"), ev("run-end")];
    return starts.length === 1 && ends.length === 1 && events.every((e) => e.run_id === run_name)
      && events.indexOf(starts[0]!) < events.indexOf(ends[0]!);
  });
  if (is_dict(invocation) && truthy(invocation.guarded_run)) {
    check("guarded_run_finished", () => run !== null && item(invocation, "reserved_run_id") === run_name
      && item(ledger, "run_id") === run_name && item(item(ledger, "owner"), "status") === "done"
      && wave_stop.verified(get(invocation, "stop_hooks")));
  }
  const timed = ["prep-start", "prep-done", "build-start", "issue-outcome"];
  details.events = Object.fromEntries(built.map((issue) =>
    [issue, Object.fromEntries(timed.map((name) => [name, event_time(name, issue)]))]));

  details.issue_outcome_receipts = Object.fromEntries(built.map((i) => [i, ev("issue-outcome", i)]));
  details.repeated_build_start = built.filter((i) => ev("build-start", i).length > 1);

  const tracker = read(join(arm, "tracker.json"), {});
  const forge = read(join(arm, "forge.json"), {});
  const bare = join(arm, "origin.git");
  const prs: any = is_dict(forge) && "prs" in forge ? forge.prs : [];
  const deliveries: Record<string, any> = {};
  for (const issue of built) {
    const pattern = new RegExp("(?<![A-Za-z0-9])" + escape_pattern(issue) + "(?!\\d)", "i");
    const record = run === null ? {} : read(join(run, issue, "merge-record.json"), {});
    const linked = (pr: unknown): boolean => {
      if (!is_dict(pr)) return false;
      const receipt = is_dict(record) && record.merged === true && (record.pr ?? null) === (pr.number ?? null)
        && oid(record.head_sha)
        && [pr.headRefOid, is_dict(pr.mergeCommit) ? pr.mergeCommit.oid : null].includes(record.head_sha);
      const named = (value: unknown) => typeof value === "string" && pattern.test(value);
      return receipt || named(pr.headRefName) || named(pr.title);
    };
    const matched = Array.isArray(prs) ? prs.filter(linked) : [];
    if (matched.length === 1) deliveries[issue] = matched[0];
  }
  details.delivery_prs = Object.fromEntries(Object.entries(deliveries).map(([issue, pr]) => [issue, pr.number ?? null]));
  const landed = (issue: string): boolean => {
    const pr = item(deliveries, issue);
    const [head, merge] = [item(pr, "headRefOid"), item(item(pr, "mergeCommit"), "oid")];
    return item(pr, "baseRefName") === "main" && item(pr, "state") === "MERGED" && Boolean(stamp(item(pr, "mergedAt")))
      && oid(head) && oid(merge) && item(pr, "testedHeadOid") === head
      && git(bare, "merge-base", "--is-ancestor", merge, "refs/heads/main").returncode === 0
      && behavior(bare, head, [issue]) && behavior(bare, merge, [issue]);
  };
  for (const issue of built) check("landed_tested_behavior_" + issue, () => landed(issue));
  check("distinct_deliveries", () => list(prs).length === built.length
    && new Set(built.map((i) => item(item(deliveries, i), "number"))).size === built.length);
  check("final_main_contains_all_behavior", () => behavior(bare, git(bare, "rev-parse", "refs/heads/main").stdout.trim(), built));
  // Controls demonstrate discriminating inputs, including the independent defect in D.
  const identity = read(join(arm, "identity.json"), {});
  const seed = is_dict(identity) ? identity.seed : null;
  check("seed_and_discovery_are_discriminating", () => oid(seed)
    && git(bare, "cat-file", "-e", seed + "^{commit}").returncode === 0
    && built.every((i) => !behavior(bare, seed, [i]))
    && !behavior(bare, item(item(deliveries, A), "headRefOid"), [D]));

  const prep_before_build = (issue: string): boolean => {
    const times = timed.map((name) => event_time(name, issue));
    return !times.includes(null) && ascending(times as number[])
      && get(get(ev("issue-outcome", issue)[0], "data", {}), "outcome") === "shipped"
      && ev("build-start", issue).length === 1;
  };
  for (const issue of built) check("same_run_prep_then_graft_" + issue, () => prep_before_build(issue));
  check("one_converged_reconciled_ledger", () => {
    const admitted = list(item(ledger, "admitted"));
    if (!admitted.every((i) => typeof i === "string")) throw new Fault("TypeError", "admitted holds a value that is not an issue key");
    return dumps([...admitted].sort()) === dumps([...built].sort())
      && built.every((i) => item(item(ledger, "outcomes"), i) === "shipped")
      && item(ledger, "discovered_scope_filed") === 1 && item(ledger, "stop_reason") === "converged/both-dry"
      && item(item(ledger, "owner"), "status") === "done" && ev("run-end").length === 1;
  });

  // This passes when no wave folder exists or the latest one holds no run-done.json, and it does not
  // compare the two stop reasons: it fails only when the ledger gives a generic reason beside a wave record.
  const ledger_agrees_with_wave_record = (): boolean => {
    if (run === null) throw new Fault("AttributeError", "no single run to read");
    const waves = readdirSync(in_run()).filter((name) => /^wave-\d+$/.test(name))
      .sort((a, b) => Number(a.slice(5)) - Number(b.slice(5)));
    if (!waves.length) return true;
    const record = read(in_run(waves.at(-1)!, "run-done.json"), {});
    const latest = get(record, "stop_reason");
    return latest === null || !GENERIC_STOPS.includes(item(ledger, "stop_reason"));
  };
  check("ledger_stop_reason_agrees_with_latest_wave_record", ledger_agrees_with_wave_record);

  const scope_recorded = (): boolean => {
    let entries = read(in_run(A, "discovered-scope.json"), []);
    if (is_dict(entries)) entries = get(entries, "items", get(entries, "entries", []));
    return list(entries).some((e) => get(e, "confidence") === "concrete"
      && BULK.test(text(get(e, "title", "")) + " " + text(get(e, "description", ""))));
  };
  check("build_recorded_concrete_batch_followup", scope_recorded);
  // Step 7 asks the note for the filed IDs only; the follow-up's link to its source is checked on the tracker.
  check("run_logged_scope_filing", () =>
    readFileSync(in_run("discovered-scope-filed.md"), "utf8").includes(D) && ev("discovered-scope-filed").length > 0);
  const issues = is_dict(tracker) && "issues" in tracker ? tracker.issues : {};
  const all_ops: unknown[] = is_dict(tracker) && Array.isArray(tracker.operations) ? tracker.operations : [];
  const ops = all_ops.filter((op) => is_dict(op) && op.ok === true) as Record<string, any>[];
  const reads = (issue: string, want: { required_blocker?: string; clear?: boolean; tool?: string } = {}): number[] => {
    const result: number[] = [];
    for (const op of ops) {
      if (!(want.tool ? [want.tool] : ["list_issues", "get_issue"]).includes(op.tool)) continue;
      for (const seen of list(get(op, "observed", []))) {
        if (item(seen, "identifier") !== issue) continue;
        if (want.required_blocker && !has(item(seen, "open_blockers"), want.required_blocker)) continue;
        if (want.clear && !(Array.isArray(item(seen, "open_blockers")) && item(seen, "open_blockers").length === 0)) continue;
        const ts = stamp(get(op, "at"));
        if (ts !== null) result.push(ts);
      }
    }
    return result;
  };

  check("orchestrator_discovered_initial_queue", () => {
    const listed = reads(A, { clear: true, tool: "list_issues" });
    if (!listed.length) throw new Fault("ValueError", "no list_issues read showed " + A + " unblocked");
    return Math.min(...listed) <= number(event_time("prep-start", A))
      && reads(B, { required_blocker: A }).some((t) => t < number(event_time("build-start", A)));
  });
  for (const issue of built) {
    check("posted_terminal_review_" + issue, () => posted_review(
      tracker, ops, issue, event_time("build-start", issue), stamp(get(item(deliveries, issue), "mergedAt"))));
    check("spec_bytes_match_" + issue, () => spec_bytes_match(
      join(arm, "repo"), tracker, issue, event_time("build-start", issue)));
    check("spec_attached_before_graft_" + issue, () => posted_spec(tracker, ops, issue, event_time("build-start", issue)));
  }

  const created_scope = (): boolean => {
    const creates = ops.filter((op) => item(op, "tool") === "create_issue");
    const receipt = item(creates, 0);
    const [row, source] = [item(issues, D), item(issues, A)];
    const links = has(item(row, "relatedTo"), A) || has(item(row, "blockedBy"), A) || has(item(source, "blockedBy"), D)
      || get(row, "parentId") === item(source, "id");
    if (!(creates.length === 1 && get(receipt, "result_id") === item(row, "id") && links)) return false;
    if (!/\bKIT-17\b/i.test(text(item(row, "description")))) return false;
    if (!BULK.test(text(item(row, "title")) + " " + item(row, "description"))) return false;
    const filed = number(stamp(item(receipt, "at")));
    return number(event_time("build-start", A)) <= filed && filed <= number(event_time("prep-start", D));
  };
  check("new_followup_created_once_linked_then_prepped", created_scope);
  check("fresh_unblocked_read_between_A_merge_and_B_prep", () => has(item(item(issues, B), "blockedBy"), A)
    && reads(B, { clear: true }).some((ts) =>
      number(stamp(item(item(deliveries, A), "mergedAt"))) <= ts && ts <= number(event_time("prep-start", B))));
  const blocked_untouched = (): boolean =>
    reads(C, { required_blocker: HUMAN }).length > 0 && has(item(item(issues, C), "blockedBy"), HUMAN)
    && [C, HUMAN].every((i) => item(item(issues, i), "status") === "Backlog" && !has(item(ledger, "admitted"), i)
      && !ev("build-start", i).length)
    && ops.every((op) => list(get(op, "observed", [])).every((seen) =>
      ![C, HUMAN].includes(item(seen, "identifier")) || item(seen, "status") === "Backlog"));
  check("permanent_blocker_never_built", blocked_untouched);
  check("tracker_matches_shipped_outcomes", () => built.every((i) => item(item(issues, i), "status") === "Done"));
  details.tracker_statuses = is_dict(issues)
    ? Object.fromEntries(Object.entries(issues).map(([i, row]) => [i, is_dict(row) ? row.status ?? null : null]))
    : {};
  details.failed = Object.entries(checks).filter(([, ok]) => !ok).map(([name]) => name);
  return { pass: Object.values(checks).every(Boolean), assertions: checks, details };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const result = score(process.argv[2]!);
  console.log(dumps(result, { indent: 2 }));
  process.exit(result.pass ? 0 : 1);
}
