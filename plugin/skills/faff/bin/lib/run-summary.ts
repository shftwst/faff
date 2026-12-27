// ===========================================================================
// === region:factory — run-summary — FAFF-1435: render beep-boop's run summary from the run directory ===
//
// `faff run summary` renders `<run-dir>/summary.md`, the template that used to live as prose in
// faff-beep-boop's Reporting §1. Everything the run dir, the repo config, the install and the forge
// can answer is computed here, in-process: the ledger and events are read directly, economics,
// budget state, install health and the ground-truth divergences come from their owning modules'
// own functions, and PR numbers come from disk records first, then merge-gate's `gh` path. Only
// tracker reads and in-run judgements come from the orchestrator's facts file, and every markdown
// line built from one ends ` _(reported)_`. A missing or malformed facts file, a failed doctor and
// a failed forge read each render a visible line at exit 0; only an unreadable ledger (or one
// missing a core field) exits 2. The command never reads the clock and spawns no faff subprocess.
// ===========================================================================

import { readSiblingCapture } from "./run-sibling-snapshot";
const fs: FsApi = require("node:fs");
const path: PathApi = require("node:path");

// --- Typed views of the JS modules this command composes (no casts: the annotation types `require`). ---

interface FsApi {
  readdirSync(dir: string, options: { withFileTypes: true }): import("node:fs").Dirent[];
  statSync(file: string, options: { throwIfNoEntry: false }): import("node:fs").Stats | undefined;
  readFileSync(file: string | number, encoding: "utf8"): string;
  writeFileSync(file: string, data: string): void;
  renameSync(from: string, to: string): void;
  existsSync(file: string): boolean;
  unlinkSync(file: string): void;
}
interface PathApi {
  join(...parts: string[]): string;
  basename(p: string): string;
  dirname(p: string): string;
  resolve(...parts: string[]): string;
}
type GhResult = { ok: boolean; data: unknown; stderr: string };
interface MergeGateGhApi {
  ghJson(args: string[], cwd?: string): GhResult;
}
type Divergence = { class: string; issue: string | null; detail: string };
type ReconcileResult = { divergences: Divergence[]; consistent: boolean; disposition: string };
interface LocalMergeApi {
  resolveLocalBase(root: string, explicit: null): string | null;
}
interface MergeGateFloorApi {
  gitRun(root: string, args: string[]): { ok: boolean };
}
interface ReconcileApi {
  LEVELS: string[];
  reconcileCore(input: unknown): ReconcileResult;
  validateReconcileInput(input: unknown): string | null;
}
interface EconomicsApi {
  economicsForRun(runDir: string, opts: { root: string; sessionId: string | null; env: { [k: string]: string } }): unknown;
}
interface BudgetApi {
  budgetCheckForRun(runDir: string, opts: { root: string; sessionId: string | null; env: { [k: string]: string }; nowMs: number; resolveUnmetered: unknown; persistWindow: boolean }): unknown;
}
interface BackendsApi {
  unmeteredFleetEngines(cfg: unknown, allow: string[]): string[];
}
type DoctorScanSet = { scanSet: string[]; collapseNotices: string[]; expectCopies: boolean };
interface DoctorApi {
  resolveDoctorScanSet(targetFlag: string | null, pluginRootEnv: string | undefined, home: string, root: string): DoctorScanSet;
  gatherDoctorState(scanSet: string[], collapseNotices: string[], expectCopies: boolean, root: string, targetOverridesPluginRoot: boolean): unknown;
  buildDoctorJson(state: unknown): unknown;
  doctorResultLine(state: unknown): string;
}
interface EventsApi {
  parseJsonlEntries(text: string): unknown[];
}
interface HeartbeatApi {
  readHeartbeatFile(runDir: string): string | null;
}
interface HoldoutApi {
  HOLDOUT_REASON_CODES: string[];
}
interface ContractEvidenceApi {
  rollupNeedsHumanReasons(criteria: unknown[]): { [code: string]: number };
}
interface ConfigCoreApi {
  loadConfig(root: string): unknown[];
  DEFAULTS: { [key: string]: string };
}
interface SharedInfraApi {
  findRoot(): string;
  homeDir(env?: { [k: string]: string | undefined }): string;
}
type ParsedArgs = { values: { [flag: string]: unknown }; errors: unknown[] };
interface ArgvApi {
  parseArgs(argv: string[], spec: unknown): ParsedArgs;
  usageError(errors: unknown[], usage: string): number;
}

const mergeGateGh: MergeGateGhApi = require("./merge-gate-gh");
const reconcileApi: ReconcileApi = require("./reconcile");
const localMerge: LocalMergeApi = require("./merge-gate-local");
const mergeGateFloor: MergeGateFloorApi = require("./merge-gate-floor");
const economicsApi: EconomicsApi = require("./economics");
const budgetApi: BudgetApi = require("./budget");
const backendsApi: BackendsApi = require("./backends");
const doctorApi: DoctorApi = require("./gates-doctor");
const eventsApi: EventsApi = require("./events");
const heartbeatApi: HeartbeatApi = require("./heartbeat");
const holdoutApi: HoldoutApi = require("./holdout-record");
const contractEvidence: ContractEvidenceApi = require("./contract-defs-evidence");
const configCore: ConfigCoreApi = require("./config-core");
const sharedInfra: SharedInfraApi = require("./shared-infra");
const argvApi: ArgvApi = require("./argv");

// --- Untyped-JSON helpers: every read of a ledger, facts or record value goes through these. ---

function isRecord(v: unknown): v is object {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
function field(o: unknown, key: string): unknown {
  return isRecord(o) ? Reflect.get(o, key) : undefined;
}
function str(v: unknown): string | undefined {
  return typeof v === "string" ? v : undefined;
}
function num(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}
function arr(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}
function isStringArray(v: unknown): v is string[] {
  return Array.isArray(v) && v.every((x) => typeof x === "string");
}
function keysOf(o: unknown): string[] {
  return isRecord(o) ? Object.keys(o) : [];
}
function readJson(file: string): unknown {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return undefined; }
}
function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

// --- 4.3 Neutralisation: no string from the facts file (or a tracker- or forge-derived disk string) may
// become markdown structure. Newlines collapse to spaces; a leading block marker is backslash-escaped. ---

const LEADING_BLOCK_MARKER = /^(\s*)(#|`+|~+|>|-|\*|\+|\||\d+\.)/;

function factText(v: unknown): string {
  const s = (typeof v === "string" ? v : v === undefined || v === null ? "" : JSON.stringify(v)).replace(/\r\n|\r|\n/g, " ");
  return s.replace(LEADING_BLOCK_MARKER, (_m: string, sp: string, mark: string) => `${sp}\\${mark}`);
}

const REPORTED = " _(reported)_";

// --- The facts file (§3). format 2; every field optional. ---

const FACTS_TOP_KEYS = ["format", "tracker", "run"];
const FACTS_TRACKER_KEYS = ["titles", "sibling_end_states", "superseded_delivered", "supersession_ticket_states"];
const FACTS_RUN_KEYS = ["gloss", "methodology_findings", "verdicts", "resolve_attempts", "park_records", "reasons", "inferred_deps", "discovered_scope", "follow_ups", "prep_summary", "tidy_log", "waves", "claimed_by_peer"];

interface FactsRead {
  facts: unknown;
  note: string | null;
  unknownKeys: string[];
}

function readFacts(factsPath: string | null): FactsRead {
  if (factsPath === null) return { facts: {}, note: "⚠ could not read facts: no facts file given", unknownKeys: [] };
  let text: string;
  try { text = fs.readFileSync(factsPath, "utf8"); }
  catch (e) { return { facts: {}, note: `⚠ could not read facts: ${factText(errText(e))}`, unknownKeys: [] }; }
  let parsed: unknown;
  try { parsed = JSON.parse(text); }
  catch (e) { return { facts: {}, note: `⚠ could not read facts: invalid JSON (${factText(errText(e))})`, unknownKeys: [] }; }
  if (!isRecord(parsed)) return { facts: {}, note: "⚠ could not read facts: the facts file is not a JSON object", unknownKeys: [] };
  const format = field(parsed, "format");
  if (format !== 2) {
    const why = format === undefined ? "format missing" : `format ${factText(JSON.stringify(format))} is not 2`;
    return { facts: {}, note: `⚠ could not read facts: ${why}`, unknownKeys: [] };
  }
  const unknownKeys: string[] = [];
  for (const k of keysOf(parsed)) if (!FACTS_TOP_KEYS.includes(k)) unknownKeys.push(k);
  for (const k of keysOf(field(parsed, "tracker"))) if (!FACTS_TRACKER_KEYS.includes(k)) unknownKeys.push(`tracker.${k}`);
  for (const k of keysOf(field(parsed, "run"))) if (!FACTS_RUN_KEYS.includes(k)) unknownKeys.push(`run.${k}`);
  return { facts: parsed, note: null, unknownKeys };
}

// --- The ledger (§4.1 step 1). ---

class LedgerFault extends Error {}

function readLedgerStrict(runDir: string): unknown {
  let ledger: unknown;
  try { ledger = JSON.parse(fs.readFileSync(path.join(runDir, "run-ledger.json"), "utf8")); }
  catch (e) { throw new LedgerFault(`cannot read ${path.join(runDir, "run-ledger.json")}: ${errText(e)}`); }
  if (!isRecord(ledger)) throw new LedgerFault("run-ledger.json is not a JSON object");
  if (str(field(field(ledger, "owner"), "started_at")) === undefined) throw new LedgerFault("run-ledger.json has no owner.started_at string");
  if (!isStringArray(field(ledger, "admitted"))) throw new LedgerFault("run-ledger.json admitted is missing or not an array of ids");
  const outcomes = field(ledger, "outcomes");
  if (!isRecord(outcomes) || !Object.values(outcomes).every((v) => typeof v === "string")) throw new LedgerFault("run-ledger.json outcomes is missing or not an id → outcome map");
  return ledger;
}

// An annotation array: absent reads as empty; present but mistyped renders a could-not-read line.
type IdList = { ids: string[]; bad: string | null };
function idList(ledger: unknown, name: string): IdList {
  const v = field(ledger, name);
  if (v === undefined) return { ids: [], bad: null };
  if (isStringArray(v)) return { ids: v, bad: null };
  return { ids: [], bad: `- (could not read ${name}: not an array of issue ids)` };
}

function outcomeEntries(ledger: unknown): Array<[string, string]> {
  const o = field(ledger, "outcomes");
  const out: Array<[string, string]> = [];
  for (const k of keysOf(o)) {
    const v = str(field(o, k));
    if (v !== undefined) out.push([k, v]);
  }
  return out;
}

// --- Dependencies, injectable so tests can stub the forge, the install and the clock-free figures. ---

interface Deps {
  ghJson(args: string[], cwd?: string): GhResult;
  doctor(root: string): { exit: number; resultLine: string };
  economics(runDir: string, root: string, sessionId: string | null): unknown;
  budget(runDir: string, root: string, sessionId: string | null, nowMs: number): unknown;
  methodology(root: string): string | null;
}

// The env handed to the economics and budget functions: the ledger's own measure session, plus only
// the variables that LOCATE transcripts (home and Claude config dir). Never the ambient session id.
function measureEnv(sessionId: string | null): { [k: string]: string } {
  const env: { [k: string]: string } = {};
  for (const k of ["HOME", "USERPROFILE", "CLAUDE_CONFIG_DIR"]) {
    const v = process.env[k];
    if (typeof v === "string" && v !== "") env[k] = v;
  }
  if (sessionId !== null) env["CLAUDE_CODE_SESSION_ID"] = sessionId;
  return env;
}

const THEMATIC_LENS = "faffter-noon-methodology-thematic";

function realDeps(): Deps {
  return {
    ghJson: (args, cwd) => mergeGateGh.ghJson(args, cwd),
    doctor: (root) => {
      const set = doctorApi.resolveDoctorScanSet(null, process.env["CLAUDE_PLUGIN_ROOT"], sharedInfra.homeDir(), root);
      const state = doctorApi.gatherDoctorState(set.scanSet, set.collapseNotices, set.expectCopies, root, false);
      const json = doctorApi.buildDoctorJson(state);
      const exit = num(field(json, "exit")) ?? 0;
      if (field(state, "emptyUnion") === true) return { exit, resultLine: `RESULT: no faff skills found under any of: ${set.scanSet.join(", ")}` };
      return { exit, resultLine: doctorApi.doctorResultLine(state) };
    },
    economics: (runDir, root, sessionId) => economicsApi.economicsForRun(runDir, { root, sessionId, env: measureEnv(sessionId) }),
    budget: (runDir, root, sessionId, nowMs) => budgetApi.budgetCheckForRun(runDir, {
      root, sessionId, env: measureEnv(sessionId), nowMs,
      resolveUnmetered: (cfg: unknown, allow: string[]) => backendsApi.unmeteredFleetEngines(cfg, allow),
      persistWindow: false,
    }),
    // The lens the summary names. An unset slot takes its registered default, as `faff config get` does.
    // The thematic lens has no banner, and a value that is not a skill name names no lens.
    methodology: (root) => {
      const loaded = configCore.loadConfig(root);
      const value = field(field(loaded[0], "slots"), "methodology");
      const lens = value === undefined || value === null ? configCore.DEFAULTS["slots.methodology"] ?? null : str(value) || null;
      return lens === THEMATIC_LENS ? null : lens;
    },
  };
}

// --- Formatting helpers. ---

function fmtTokens(n: unknown): string {
  const v = num(n);
  if (v === undefined) return "?";
  if (Math.abs(v) >= 1e6) return `${(v / 1e6).toFixed(1)}M`;
  if (Math.abs(v) >= 1e3) return `${(v / 1e3).toFixed(1)}K`;
  return String(Math.round(v));
}
function fmtCost(n: unknown): string | null {
  const v = num(n);
  return v === undefined ? null : `$${v.toFixed(2)}`;
}
function utcStamp(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return factText(iso);
  return new Date(ms).toISOString().replace("T", " ").replace(/\.\d+Z$/, "");
}
function fmtDuration(ms: number): string {
  const totalMin = Math.max(0, Math.floor(ms / 60000));
  return `${Math.floor(totalMin / 60)}h ${totalMin % 60}m`;
}
function modeOf(runId: string, ledger: unknown): string {
  const m = /-beepboop-([a-z]+)-[0-9a-f]+$/.exec(runId);
  const token = m && m[1] !== undefined ? m[1] : str(field(ledger, "mode"));
  if (token === undefined) return "(unknown)";
  return token === "list" ? "explicit-list" : factText(token);
}

const INTERVENTION_ORDER = ["continue", "surface", "pause", "correct", "abort"];

// --- The render. ---

interface RenderInput {
  runDir: string;
  factsPath: string | null;
  root: string;
  sessionId: string | null;
}

class Lines {
  out: string[] = [];
  push(line: string): void { this.out.push(line); }
}

const prepRows: Array<[string, string]> = [
  ["refreshed", "Refreshed"], ["promoted", "Promoted"],
  ["promoted_needs_review", "Promoted (needs review, medium confidence)"],
  ["parked", "Parked"], ["errored", "Errored"],
  ["spec_review_held", "Awaiting reviewer availability"], ["spec_review_pending", "Review still running"],
];

// A complete start/done pair counts one prep attempt, including a later re-prep.
function completedPrepCounts(events: unknown[] | null): Map<string, number> | null {
  const pending = new Set<string>();
  const counts = new Map<string, number>();
  for (const event of events ?? []) {
    const kind = field(event, "type");
    if (kind !== "prep-start" && kind !== "prep-done") continue;
    const issue = str(field(event, "issue"));
    if (!issue) return null;
    if (kind === "prep-start") {
      if (pending.has(issue)) return null;
      pending.add(issue);
      continue;
    }
    const outcome = str(field(field(event, "data"), "outcome"));
    if (!pending.delete(issue) || !outcome) return null;
    const key = outcome.replace(/-/g, "_");
    if (!prepRows.some(([k]) => k === key) && key !== "ineligible" && key !== "re_slice_handoff") return null;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts.size && !pending.size ? counts : null;
}

function renderRunSummary(input: RenderInput, deps: Deps): string {
  const runDir = input.runDir;
  const ledger = readLedgerStrict(runDir);
  const runId = str(field(ledger, "run_id")) ?? path.basename(path.resolve(runDir));
  const facts = readFacts(input.factsPath);
  const F = facts.facts;
  const tracker = field(F, "tracker");
  const run = field(F, "run");
  const titles = field(tracker, "titles");
  const gloss = field(run, "gloss");
  const reasons = field(run, "reasons");
  const budgetRec = field(ledger, "budget");
  const sessionId = input.sessionId ?? str(field(budgetRec, "measure_session_id")) ?? null;
  const root = str(field(budgetRec, "measure_root")) ?? input.root;
  const startedAt = str(field(field(ledger, "owner"), "started_at")) ?? "";
  const outcomes = outcomeEntries(ledger);
  const idsWith = (...wanted: string[]): string[] => outcomes.filter(([, o]) => wanted.includes(o)).map(([id]) => id);
  const L = new Lines();

  // Titles and glosses come from the tracker / the run's judgements: reported.
  const titleOf = (id: string): { text: string; reported: boolean } => {
    const t = str(field(titles, id));
    return t === undefined ? { text: "", reported: false } : { text: `: ${factText(t)}`, reported: true };
  };
  const glossOf = (id: string): { text: string; reported: boolean } => {
    const g = str(field(gloss, id));
    return g === undefined ? { text: "", reported: false } : { text: `  ${factText(g)}`, reported: true };
  };
  const reasonOf = (id: string): string | null => {
    const r = str(field(reasons, id));
    return r === undefined ? null : factText(r);
  };
  const label = (line: string, reported: boolean): string => (reported ? line + REPORTED : line);

  // Prefer run-local delivery receipts before querying the forge.
  const forgeFailures: string[] = [];
  const prOf = (id: string): number | null => {
    const record = readJson(path.join(runDir, id, "merge-record.json"));
    const mergedPr = num(field(record, "pr"));
    if (mergedPr === 0 && field(record, "merged") === true) return null; // Local merge records have no hosted PR.
    const fromDisk = mergedPr ?? num(field(readJson(path.join(runDir, id, "landing-loop.json")), "pr"));
    if (fromDisk !== undefined && fromDisk > 0) return fromDisk;
    const checkpoint = readJson(path.join(runDir, id, "post-open.json"));
    if (field(checkpoint, "issue") === id) {
      const pr = str(field(checkpoint, "pr"));
      if (pr !== undefined) {
        try {
          const url = new URL(pr);
          const match = /^\/[^/]+\/[^/]+\/pull\/([1-9]\d*)\/?$/.exec(url.pathname);
          const n = match === null ? NaN : Number(match[1]);
          if (url.protocol === "https:" && Number.isSafeInteger(n)) return n;
        } catch { /* An invalid receipt cannot supply a PR identity. */ }
      }
    }
    const r = deps.ghJson(["pr", "list", "--search", `${id} in:title`, "--state", "all", "--json", "number,headRefName"], input.root);
    if (!r.ok) { forgeFailures.push(`- could not read forge: PR lookup for ${factText(id)}: ${factText(r.stderr || "gh failed")}`); return null; }
    const prefix = id.toLowerCase();
    if (Array.isArray(r.data)) {
      for (const row of r.data) {
        const head = str(field(row, "headRefName"));
        const n = num(field(row, "number"));
        if (head === undefined || n === undefined) continue;
        const branch = head.toLowerCase().replace(/^feature-/, "");
        if (branch.startsWith(prefix) && !/[a-z0-9]/.test(branch.charAt(prefix.length))) return n;
      }
    }
    return null;
  };
  const prSuffix = (id: string): string => {
    const n = prOf(id);
    return n === null ? "" : ` (PR #${n})`;
  };

  // §4.1 step 7a: the facts-problem note, then install health.
  if (facts.note !== null) L.push(facts.note);
  try {
    const d = deps.doctor(input.root);
    // Exit 1 is "install not clean"; exit 2 (nothing installed anywhere) adds no line, as in the prose.
    if (d.exit === 1) L.push(`⚠ INSTALL-HEALTH: ${factText(d.resultLine)} — remediation: run \`faff sync\``);
  } catch (e) {
    L.push(`⚠ could not read install health: ${factText(errText(e))}`);
  }

  // 7b: the methodology line.
  let methodology: string | null = null;
  try { methodology = deps.methodology(input.root); } catch { methodology = null; }
  if (methodology !== null) L.push(`Methodology: ${factText(methodology)}`);

  // 7c: the header.
  let events: unknown[] | null = null;
  try { events = eventsApi.parseJsonlEntries(fs.readFileSync(path.join(runDir, "events.jsonl"), "utf8")); } catch { events = null; }
  const endpoints: number[] = [];
  const hb = heartbeatApi.readHeartbeatFile(runDir);
  if (hb !== null) endpoints.push(Date.parse(hb));
  const lastHb = str(field(field(ledger, "owner"), "last_heartbeat"));
  if (lastHb !== undefined) endpoints.push(Date.parse(lastHb));
  if (events !== null && events.length > 0) {
    const lastTs = str(field(events[events.length - 1], "ts"));
    if (lastTs !== undefined) endpoints.push(Date.parse(lastTs));
  }
  const startMs = Date.parse(startedAt);
  const finite = endpoints.filter((n) => Number.isFinite(n));
  const endMs = finite.length > 0 ? Math.max(...finite) : startMs;
  L.push(`# Beep-Boop Run — ${utcStamp(startedAt)}`);
  L.push(`Mode: ${modeOf(runId, ledger)} · Duration: ${Number.isFinite(startMs) && Number.isFinite(endMs) ? fmtDuration(endMs - startMs) : "?"}`);
  let sentry: string;
  if (events === null) sentry = "Sentry: (events unreadable)";
  else {
    const checkpoints = events.filter((e) => field(e, "type") === "sentry-checkpoint");
    let max = -1;
    for (const c of checkpoints) max = Math.max(max, INTERVENTION_ORDER.indexOf(str(field(field(c, "data"), "intervention")) ?? ""));
    const maxText = max >= 0 ? (INTERVENTION_ORDER[max] ?? "none") : "none";
    sentry = `Sentry: ${checkpoints.length} checkpoints · max intervention: ${maxText}`;
  }
  const waves = num(field(run, "waves"));
  L.push(`${sentry} · Waves: ${waves === undefined ? "?" : String(waves)}${REPORTED}`);
  const warnings = events?.filter((event) => field(event, "type") === "sentry-checkpoint" && isRecord(field(field(event, "data"), "effects_warning"))) ?? [];
  if (warnings.length) {
    const data = field(warnings[warnings.length - 1], "data");
    const { describeEffectsWarning }: { describeEffectsWarning(w: unknown, intervention: unknown): string | null } = require("./run-checkpoint");
    const text = describeEffectsWarning(field(data, "effects_warning"), field(data, "intervention"));
    if (text) L.push(text + (warnings.length > 1 ? ` (latest of ${warnings.length} checkpoints with effects warnings)` : ""));
  }
  const stop = str(field(ledger, "stop_reason"));
  L.push(`Stop reason: ${stop === undefined ? "(not recorded)" : factText(stop)}`);

  // A4: unit economics.
  L.push("");
  L.push("## Unit economics");
  try {
    const econ = deps.economics(runDir, root, sessionId);
    const parts: string[] = [];
    const cost = fmtCost(field(econ, "cost_total"));
    parts.push(`Run spend ${fmtTokens(field(econ, "tokens_total"))} (${factText(str(field(econ, "tokens_source")) ?? "?")})${cost === null ? "" : ` · ${cost}`}`);
    if (field(econ, "zero_ship") === true) parts.push("per shipped — (0 shipped) ⚠ ZERO-SHIP");
    else {
      const ps = field(econ, "cost_per_shipped");
      if (isRecord(ps)) {
        const c = fmtCost(field(ps, "cost_each"));
        parts.push(`per shipped ${fmtTokens(field(ps, "tokens_each"))}${c === null ? "" : ` · ${c}`}`);
      }
    }
    const pa = field(econ, "cost_per_attempt");
    if (isRecord(pa)) parts.push(`per attempt ${fmtTokens(field(pa, "tokens_each"))} (${num(field(pa, "denom")) ?? 0})`);
    const buckets = field(econ, "buckets");
    const bucketText = Array.isArray(buckets) && buckets.length > 0
      ? buckets.map((b) => `${factText(str(field(b, "bucket")) ?? "?")} ${num(field(b, "count")) ?? 0}`).join("·")
      : "no build outcomes this run";
    parts.push(`per bucket ${bucketText}`);
    const perIssue = field(econ, "per_issue");
    if (Array.isArray(perIssue) && perIssue.length > 0) {
      parts.push(`per issue ${perIssue.map((p) => `${factText(str(field(p, "issue")) ?? "?")} ${fmtTokens(field(p, "tokens"))}`).join(", ")}`);
    }
    L.push(parts.join(" · "));
    const warnings = field(econ, "warnings");
    if (isStringArray(warnings)) for (const w of warnings) L.push(`⚠ ${factText(w)}`);
    if (field(field(budgetRec, "metering"), "degraded") === true) L.push("⚠ metering degraded at mint: estimate-only (budget.on_estimate_only: warn)");
  } catch (e) {
    L.push(`Unit economics unavailable (${factText(errText(e))})`);
  }

  // A5: methodology findings, only under the methodology line.
  if (methodology !== null) {
    L.push("");
    L.push(`## Methodology findings${REPORTED}`);
    const mf = field(run, "methodology_findings");
    const findings = field(mf, "findings");
    if (isStringArray(findings) && findings.length > 0) for (const f of findings) L.push(`- ${factText(f)}${REPORTED}`);
    else L.push("- (no methodology findings reported)");
    const prd = str(field(mf, "prd_distance"));
    if (prd !== undefined) L.push(`- PRD-distance: ${factText(prd)}${REPORTED}`);
  }

  // A6: build queue verdicts.
  const verdicts = field(run, "verdicts");
  const admitted = field(ledger, "admitted");
  L.push("");
  L.push("## Build queue verdicts at admission");
  const ff = num(field(verdicts, "fire_and_forget"));
  const lf = num(field(verdicts, "likely_fire"));
  L.push(`- fire-and-forget: ${ff === undefined ? "?" : String(ff)}${REPORTED}`);
  L.push(`- likely-fire: ${lf === undefined ? "?" : String(lf)}${REPORTED}`);
  L.push(`(admitted: ${Array.isArray(admitted) ? admitted.length : 0} total)`);

  const declined = field(ledger, "declined");
  const outcomeById = field(ledger, "outcomes");
  const recordedPeers = keysOf(declined).filter((id) => field(field(declined, id), "reason") === "claimed-by-peer");
  const reportedPeers = field(run, "claimed_by_peer");
  const peerIds = new Set([...idsWith("claimed-by-peer"), ...recordedPeers,
    ...(isStringArray(reportedPeers) ? reportedPeers : [])]);
  const peers = [...peerIds].filter((id) => {
    if (!id.trim()) return false;
    const outcome = field(outcomeById, id);
    if (outcome !== undefined) return outcome === "claimed-by-peer";
    if (arr(admitted).includes(id)) return false;
    const decline = field(declined, id);
    return decline === undefined || field(decline, "reason") === "claimed-by-peer";
  }).sort();
  if (peers.length) {
    L.push("");
    L.push(`## Claimed by peer: ${peers.length}`);
    for (const id of peers) {
      const title = titleOf(id);
      const fromFacts = field(declined, id) === undefined && field(outcomeById, id) === undefined;
      L.push(label(`- ${factText(id)}${title.text}`, title.reported || fromFacts));
    }
  }

  // A7: routed out, by class.
  const routedOut = field(verdicts, "routed_out");
  // A route-out before admission has only a decline record. A later admission,
  // outcome or peer claim supersedes that observation and any stale reported class.
  // A caller can mistakenly write a temporary hold through record-declined.
  // Preserve the hold without telling the operator to resolve a routing failure.
  const heldDeclines = new Map<string, string>();
  for (const id of keysOf(declined)) {
    const reason = field(field(declined, id), "reason");
    if (id.trim() && (reason === "ineligible" || reason === "blocked")) heldDeclines.set(id, reason);
  }
  const routeVisible = (id: string) => {
    const outcome = field(outcomeById, id);
    if (outcome !== undefined) return outcome === "routed-out";
    return !arr(admitted).includes(id) && !heldDeclines.has(id) && field(field(declined, id), "reason") !== "claimed-by-peer";
  };
  const reportedRoutes = new Map<string, unknown[]>();
  for (const cls of keysOf(routedOut)) {
    const rows = arr(field(routedOut, cls)).filter(row => routeVisible(str(field(row, "id")) ?? "?"));
    if (rows.length) reportedRoutes.set(cls, rows);
  }
  const routedClasses = [...reportedRoutes.keys()];
  const declineReasons = new Map<string, string>();
  for (const id of keysOf(declined).sort()) {
    const reason = str(field(field(declined, id), "reason"));
    if (id.trim() && reason?.trim() && routeVisible(id) && field(outcomeById, id) === undefined) declineReasons.set(id, reason);
  }
  const routedLedger = [...idsWith("routed-out"), ...declineReasons.keys()];
  if (routedClasses.length > 0 || routedLedger.length > 0) {
    L.push("");
    L.push("## Routed out (not built — needs human action)");
    const routeLine = (id: string, reported: boolean, detail = declineReasons.get(id)) => {
      const g = glossOf(id);
      const context = g.text ? g : titleOf(id);
      const why = detail === undefined ? "" : ` — ${factText(detail)}`;
      return label(`- ${factText(id)}${context.text}${why}`, reported || context.reported);
    };
    const covered = new Set<string>();
    for (const cls of ["gap-blocked", "circular-blocked", "repeat-parked"].filter((c) => routedClasses.includes(c)).concat(routedClasses.filter((c) => !["gap-blocked", "circular-blocked", "repeat-parked"].includes(c)))) {
      const rows = reportedRoutes.get(cls);
      if (!rows) continue;
      L.push("");
      L.push(`${factText(cls)}${cls === "repeat-parked" ? " ⚠" : ""} (${rows.length})${REPORTED}`);
      for (const row of rows) {
        const id = str(field(row, "id")) ?? "?";
        covered.add(id);
        L.push(routeLine(id, true, str(field(row, "detail"))));
      }
    }
    const rest = routedLedger.filter((id) => !covered.has(id));
    if (rest.length > 0) {
      L.push("");
      L.push(`unclassified (${rest.length})`);
      for (const id of rest) L.push(routeLine(id, false));
    }
  }

  // A8: resolve-attempts.
  const ra = field(run, "resolve_attempts");
  if (isRecord(ra)) {
    L.push("");
    L.push(`## Resolve-attempts (appetite high/full)${REPORTED}`);
    L.push(`- Attempted: ${num(field(ra, "attempted")) ?? "?"} — Succeeded (proceeded with audit trail): ${num(field(ra, "succeeded")) ?? "?"} — Failed (parked): ${num(field(ra, "failed")) ?? "?"}${REPORTED}`);
    const pm = field(ra, "proceeded_medium");
    const rows = Array.isArray(pm) ? pm : [];
    L.push("");
    L.push(`### Proceeded on medium confidence: ${rows.length}${REPORTED}`);
    if (rows.length > 0) L.push("> These shipped autonomously on an inferred answer. The audit-trail comment is on each PR — review before merge if you disagree; faff re-parks on a dissenting comment. Full record in `.faff/calibration/appetite-decisions/`.");
    for (const row of rows) {
      const id = str(field(row, "id")) ?? "?";
      const g = glossOf(id);
      const pr = num(field(row, "pr"));
      L.push(`- ${factText(id)}${g.text} — inferred ${factText(field(row, "inferred"))} from ${factText(field(row, "evidence"))}${pr === undefined ? "" : `; PR #${pr}`} (audit comment posted)${REPORTED}`);
    }
  }

  // A9/A10: shipped, under exactly one subsection (post-merge flagged wins a tie).
  const skipped = idList(ledger, "review_adversarial_skipped");
  const pmUnverified = idList(ledger, "post_merge_verification_unverified");
  const pmFailuresRaw = field(ledger, "post_merge_verification_failures");
  const pmFailures = new Map<string, unknown>();
  let pmFailuresBad: string | null = null;
  if (pmFailuresRaw !== undefined) {
    if (Array.isArray(pmFailuresRaw)) { for (const f of pmFailuresRaw) { const id = str(field(f, "issue")); if (id !== undefined) pmFailures.set(id, f); } }
    else pmFailuresBad = "- (could not read post_merge_verification_failures: not an array)";
  }
  const shipped = idsWith("shipped");
  const flagged = shipped.filter((id) => pmFailures.has(id) || pmUnverified.ids.includes(id));
  // FAFF-1475: the human-only criteria an unattended merge skipped, from the merge record the gate wrote.
  const calledOut = new Map<string, string[]>();
  for (const id of shipped) {
    const raw = field(readJson(path.join(runDir, id, "merge-record.json")), "ac_called_out");
    const ids = Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string" && x !== "") : [];
    if (ids.length > 0) calledOut.set(id, ids);
  }
  const calledOutShipped = shipped.filter((id) => !flagged.includes(id) && calledOut.has(id));
  const skippedShipped = shipped.filter((id) => !flagged.includes(id) && !calledOutShipped.includes(id) && skipped.ids.includes(id));
  const autoMerged = shipped.filter((id) => !flagged.includes(id) && !calledOutShipped.includes(id) && !skippedShipped.includes(id));
  const calledOutNote = (id: string): string => {
    const ids = calledOut.get(id);
    return ids === undefined ? "" : `; also merged unattended with human-only ACs called out: ${ids.map((x) => factText(x)).join(", ")}`;
  };
  const issueLine = (id: string, tail: string, extraReported = false): string => {
    const t = titleOf(id);
    return label(`- ${factText(id)}${t.text}${prSuffix(id)}${tail}`, t.reported || extraReported);
  };
  L.push("");
  L.push(`## Shipped (auto-merged): ${autoMerged.length}`);
  for (const id of autoMerged) L.push(issueLine(id, ""));
  if (calledOutShipped.length > 0) {
    L.push("");
    L.push(`## Shipped (human-only ACs called out): ${calledOutShipped.length}`);
    for (const id of calledOutShipped) L.push(issueLine(id, ` — merged unattended; a person must confirm these criteria: ${(calledOut.get(id) ?? []).map((x) => factText(x)).join(", ")} (merge-record.json: ac_called_out)`));
  }
  if (skipped.bad !== null) L.push(skipped.bad);
  if (skippedShipped.length > 0) {
    L.push("");
    L.push(`## Shipped (adversarial review skipped — chain outage): ${skippedShipped.length}`);
    for (const id of skippedShipped) L.push(issueLine(id, ` — every adversarial backend was unreachable; merged on Phase-1 + AC + CI, WITHOUT a second-opinion pass (ledger: review_adversarial_skipped)${calledOutNote(id)}`));
  }
  if (pmFailures.size > 0 || pmUnverified.ids.length > 0 || pmFailuresBad !== null || pmUnverified.bad !== null) {
    L.push("");
    L.push(`## Shipped (post-merge verification flagged): ${flagged.length}`);
    for (const id of flagged) {
      const f = pmFailures.get(id);
      if (f !== undefined) {
        const sha = str(field(f, "merge_sha"));
        L.push(issueLine(id, ` — merged main HEAD failed its own declared test command on re-run: \`${factText(str(field(f, "command")) ?? "?")}\`${sha === undefined ? "" : ` (sha \`${factText(sha.slice(0, 7))}\`)`}; tracker comment + discovered-scope entry filed, NOT reverted, NOT reopened (ledger: post_merge_verification_failures)${calledOutNote(id)}`));
      } else {
        L.push(issueLine(id, ` — no declared UNIT rung, or a worktree/execution error; verdict unobtainable, not a defect (ledger: post_merge_verification_unverified)${calledOutNote(id)}`));
      }
    }
    if (pmFailuresBad !== null) L.push(pmFailuresBad);
    if (pmUnverified.bad !== null) L.push(pmUnverified.bad);
  }

  // A11: superseded.
  const superseded = idsWith("superseded");
  if (superseded.length > 0) {
    L.push("");
    L.push(`## Superseded (delivered by prior tickets): ${superseded.length}`);
    for (const id of superseded) {
      const t = titleOf(id);
      const rec = readJson(path.join(runDir, id, "supersession.json"));
      const by = field(rec, "superseded_by");
      const tail = isStringArray(by) && by.length > 0
        ? ` — deliverables already on \`main\` via ${by.map((b) => factText(b)).join(", ")} (supersession: \`.faff/runs/${runId}/${id}/supersession.json\`)`
        : " (supersession record missing)";
      L.push(label(`- ${factText(id)}${t.text}${tail}`, t.reported));
    }
  }

  // A12: PR open vs awaiting landing.
  const landing = idList(ledger, "landing_resumable");
  const prOpen = idsWith("pr-open");
  const awaitingLanding = prOpen.filter((id) => landing.ids.includes(id));
  const plainPrOpen = prOpen.filter((id) => !landing.ids.includes(id));
  L.push("");
  L.push(`## PR open for human review: ${plainPrOpen.length}`);
  for (const id of plainPrOpen) { const r = reasonOf(id); L.push(issueLine(id, r === null ? "" : ` — reason: ${r}`, r !== null)); }
  if (landing.bad !== null) L.push(landing.bad);
  if (landing.ids.length > 0) {
    L.push("");
    L.push(`## Awaiting landing (resumable): ${awaitingLanding.length}`);
    for (const id of awaitingLanding) L.push(issueLine(id, " — landing-time budget elapsed mid-CI-wait; PR open, non-draft; a later drain resumes the landing loop via the recovery-claim (ledger: landing_resumable)"));
  }

  // A13/A14: parked, and the build-side review-outage hold.
  const reviewOutage = idList(ledger, "review_outage_pending");
  const parkedAll = idsWith("parked", "parked-window");
  const outageHeld = parkedAll.filter((id) => reviewOutage.ids.includes(id));
  const parkRecords = field(run, "park_records");
  const records: unknown[] = Array.isArray(parkRecords) ? parkRecords : [];
  const prepParks = records.map((r) => str(field(r, "issue_id")))
    .filter((id): id is string => id !== undefined && id.length > 0 &&
      !outcomes.some(([other]) => other === id));
  const parked = [...new Set([...parkedAll, ...prepParks])]
    .filter((id) => !reviewOutage.ids.includes(id));
  L.push("");
  L.push(`## Parked: ${parked.length}${REPORTED}`);
  for (const id of parked) {
    const t = titleOf(id);
    const rec = records.find((r) => field(r, "issue_id") === id);
    const r = reasonOf(id) ?? (rec === undefined ? null : `root cause ${factText(str(field(rec, "root_cause_class")) ?? "?")}`);
    L.push(label(`- ${factText(id)}${t.text}${r === null ? "" : ` — reason: ${r}`}`, t.reported || r !== null));
  }
  const parksJson = JSON.stringify(records);
  let longestRun = 0;
  for (const m of parksJson.match(/`+/g) ?? []) longestRun = Math.max(longestRun, m.length);
  const fence = "`".repeat(Math.max(3, longestRun + 1));
  L.push(`${fence}faff-parks`);
  L.push(parksJson);
  L.push(fence);
  if (reviewOutage.bad !== null) L.push(reviewOutage.bad);
  if (reviewOutage.ids.length > 0) {
    L.push("");
    L.push(`## Awaiting review (adversarial outage): ${outageHeld.length}`);
    for (const id of outageHeld) {
      const t = titleOf(id);
      L.push(label(`- ${factText(id)}${t.text} — review provider unavailable; build held (branch pushed, checkpoint intact); auto-resumes at review next drain (ledger: review_outage_pending)`, t.reported));
    }
  }

  // A15: the prep-side spec-review holds.
  const specHolds: Array<[string, string, string]> = [
    ["spec_review_outage_pending", "Awaiting spec-review (adversarial outage)", "spec-review provider unavailable; spec attached and held; auto-resumes at review next prep drain (ledger: spec_review_outage_pending)"],
    ["spec_review_turn_budget_pending", "Awaiting spec-review (slow fan-out)", "spec-review did not finish this turn; spec attached and held; auto-resumes at review next prep drain (ledger: spec_review_turn_budget_pending)"],
  ];
  for (const [name, heading, tail] of specHolds) {
    const list = idList(ledger, name);
    if (list.bad !== null) { L.push(""); L.push(`## ${heading}`); L.push(list.bad); continue; }
    if (list.ids.length === 0) continue;
    L.push("");
    L.push(`## ${heading}: ${list.ids.length}`);
    for (const id of list.ids) { const t = titleOf(id); L.push(label(`- ${factText(id)}${t.text} — ${tail}`, t.reported)); }
  }

  const heldIds = ["review_outage_pending", "spec_review_outage_pending", "spec_review_turn_budget_pending"]
    .flatMap((name) => idList(ledger, name).ids);
  const unadmitted = [...new Set([...keysOf(reasons), ...heldDeclines.keys()])].filter((id) =>
    !parked.includes(id) && !heldIds.includes(id) && !arr(admitted).includes(id) &&
    !outcomes.some(([other]) => other === id) && (!Object.hasOwn(declined ?? {}, id) || heldDeclines.has(id)));
  if (unadmitted.length > 0) {
    L.push("");
    L.push(label(`## Not admitted: ${unadmitted.length}`, unadmitted.some(id => !heldDeclines.has(id))));
    for (const id of unadmitted) {
      const t = titleOf(id);
      const reason = reasonOf(id);
      const why = reason ?? heldDeclines.get(id) ?? "reason unavailable";
      L.push(label(`- ${factText(id)}${t.text} — ${why}`, t.reported || reason !== null || !heldDeclines.has(id)));
    }
  }

  // A16: errored.
  const errored = idsWith("errored");
  L.push("");
  L.push(`## Errored: ${errored.length}`);
  for (const id of errored) {
    const t = titleOf(id);
    const r = reasonOf(id);
    L.push(label(`- ${factText(id)}${t.text}${r === null ? "" : ` — ${r}`}`, t.reported || r !== null));
  }

  // A17: unreached (budget hit).
  const unreached = idsWith("unreached-budget");
  if (unreached.length > 0) {
    L.push("");
    L.push(`## Unreached (budget hit): ${unreached.length}`);
    let tokensSource = "(tokens_source unknown)";
    let breached: string[] = [];
    try {
      const nowMs = Number.isFinite(endMs) ? endMs : startMs;
      const state = deps.budget(runDir, root, sessionId, nowMs);
      const b = field(state, "breached");
      if (isStringArray(b)) breached = b;
      const ts = str(field(state, "tokens_source"));
      if (ts !== undefined) tokensSource = `tokens_source: ${factText(ts)}`;
    } catch { tokensSource = "(tokens_source unknown)"; }
    for (const id of unreached) { const t = titleOf(id); L.push(label(`- ${factText(id)}${t.text} — admitted to build queue, not dispatched`, t.reported)); }
    if (breached.some((d) => d === "tokens" || d === "cost")) L.push(`- breached: ${breached.map((d) => factText(d)).join(", ")} · ${tokensSource}`);
  }

  // A18: product-incomplete, only when the holdout phase ran (its run record exists).
  const holdout = readJson(path.join(input.root, ".faff", "holdout", `${runId}.json`));
  if (holdout !== undefined) {
    L.push("");
    L.push("## Product-incomplete (holdout escalation)");
    L.push(`- Aggregate: ${factText(str(field(holdout, "aggregate")) ?? "?")} (holdout: \`.faff/holdout/${runId}.json\`)`);
    let counts: { [code: string]: number } = {};
    const fromFile = field(holdout, "needs_human_reasons");
    if (isRecord(fromFile)) { for (const k of keysOf(fromFile)) { const n = num(field(fromFile, k)); if (n !== undefined) counts[k] = n; } }
    else { const criteria = field(holdout, "criteria"); counts = contractEvidence.rollupNeedsHumanReasons(Array.isArray(criteria) ? criteria : []); }
    const envCodes = holdoutApi.HOLDOUT_REASON_CODES.filter((c) => c !== "human-only").concat(["unspecified"]);
    const env = keysOf(counts).filter((k) => envCodes.includes(k));
    const unknown = keysOf(counts).filter((k) => !envCodes.includes(k) && k !== "human-only");
    if (env.length > 0) L.push(`- Environment gaps (fix the env and re-run): ${env.map((k) => `${factText(k)} ${counts[k] ?? 0}`).join(", ")}`);
    if (counts["human-only"] !== undefined) L.push(`- Human-only: ${counts["human-only"]}`);
    if (unknown.length > 0) L.push(`- Unrecognised reason codes: ${unknown.map((k) => `${factText(k)} ${counts[k] ?? 0}`).join(", ")}`);
  }

  // A19: ground-truth divergences from reconcileCore over an input assembled here (§3).
  const ground = groundTruth(runDir, ledger, tracker, deps, outcomes, input.root);
  if (ground.lines.length > 0 || ground.divergences.length > 0) {
    L.push("");
    const suffix = ground.disposition === "needs-human" ? " — ESCALATED" : ground.disposition === "warn" ? " — warn" : "";
    L.push(`## Ground-truth divergences: ${ground.divergences.length}${suffix}`);
    for (const d of ground.divergences) L.push(`- [${factText(d.class)}] ${factText(d.issue ?? "run")}: ${factText(d.detail)}`);
    for (const line of ground.lines) L.push(line);
  }

  // A20: inferred build-order deps.
  const inferred = field(run, "inferred_deps");
  const edges = Array.isArray(field(inferred, "edges")) ? arr(field(inferred, "edges")) : arr(inferred);
  if (edges.length > 0) {
    L.push("");
    L.push(`## Inferred build-order deps: ${edges.length} (run-local — no tracker write)${REPORTED}`);
    for (const e of edges) {
      if (typeof e === "string") { L.push(`- ${factText(e)}${REPORTED}`); continue; }
      const note = str(field(e, "note"));
      L.push(`- ${factText(field(e, "consumer"))} ← ${factText(field(e, "producer"))}${note === undefined ? "" : `: ${factText(note)}`}${REPORTED}`);
    }
    for (const a of arr(field(inferred, "ambiguous"))) {
      L.push(`- Surfaced, not serialised: ${factText(field(a, "id"))}: ${factText(field(a, "text"))}${REPORTED}`);
    }
    for (const c of arr(field(inferred, "cycles"))) {
      L.push(`- Cycle flagged (likely spec error): ${factText(c)}${REPORTED}`);
    }
  }

  // A21: discovered scope.
  const filedCount = num(field(ledger, "discovered_scope_filed"));
  const ds = field(run, "discovered_scope");
  if ((filedCount !== undefined && filedCount > 0) || isRecord(ds)) {
    L.push("");
    L.push(`## Discovered scope (execution-reported): ${filedCount ?? 0} filed`);
    const filed = field(ds, "filed");
    for (const f of Array.isArray(filed) ? filed : []) {
      L.push(`- ${factText(field(f, "from"))} → filed ${factText(field(f, "id"))} (${factText(field(f, "relationship"))}): "${factText(field(f, "title"))}"${REPORTED}`);
    }
    if (isRecord(ds)) {
      const surfaced = field(ds, "surfaced");
      const surfacedRows = Array.isArray(surfaced) ? surfaced : [];
      L.push(`- Deduped (already tracked): ${num(field(ds, "deduped")) ?? 0} — Surfaced only (vague, or low appetite): ${surfacedRows.length}${REPORTED}`);
      for (const s of surfacedRows) L.push(`  - ${factText(field(s, "id"))}: "${factText(field(s, "text"))}" — ${factText(field(s, "why"))}${REPORTED}`);
    }
  }

  // A22: human follow-ups.
  const followUps = field(run, "follow_ups");
  if (isStringArray(followUps) && followUps.length > 0) {
    L.push("");
    L.push(`## Human follow-ups: ${followUps.length}${REPORTED}`);
    for (const f of followUps) L.push(`- ${factText(f)}${REPORTED}`);
  }

  // A23: prep summary and tidy, full mode only.
  if (modeOf(runId, ledger) === "full") {
    const ps = field(run, "prep_summary");
    const counts = completedPrepCounts(events);
    if (counts || isRecord(ps)) {
      const source = counts ? "" : REPORTED;
      L.push("");
      L.push(`## Prep queue summary (full mode only)${source}`);
      for (const [k, name] of prepRows) {
        const value = field(ps, k);
        const reported = isStringArray(value) ? value.length : num(value) ?? 0;
        const total = counts ? counts.get(k) ?? 0 : reported;
        if (!total && k.startsWith("spec_review_")) continue;
        L.push(`- ${name}: ${total}${source}`);
      }
    }
    const tidy = str(field(run, "tidy_log"));
    if (tidy !== undefined) {
      L.push("");
      L.push(`## Tidy findings (full mode only) — see ${factText(tidy)}${REPORTED}`);
    }
  }

  if (forgeFailures.length > 0) {
    L.push("");
    for (const f of forgeFailures) L.push(f);
  }
  if (facts.unknownKeys.length > 0) {
    L.push("");
    L.push(`⚠ facts: unknown key(s) ${facts.unknownKeys.map((k) => factText(k)).join(", ")}`);
  }
  return L.out.join("\n") + "\n";
}

// --- §3 ReconcileInput assembly + §4.1 step 5. ---

type Ground = { divergences: Divergence[]; disposition: string; lines: string[] };

type ReconcileOptions = { root?: string; required?: boolean };

function safeUnit(id: string): boolean {
  return id !== "" && id !== "." && id !== ".." && !/[\\/\0]/.test(id);
}

function readIssueRecord(runDir: string, id: string, file: string): object | null {
  if (!safeUnit(id)) return null;
  const recorded = readJson(path.join(runDir, id, file));
  const issue = field(recorded, "issue");
  return isRecord(recorded) && (issue === undefined || issue === id) ? recorded : null;
}

function assembleReconcileInput(runDir: string, ledger: unknown, tracker: unknown, deps: Pick<Deps, "ghJson">, outcomes: Array<[string, string]>, opts: ReconcileOptions = {}): { input: { [k: string]: unknown } | null; lines: string[] } {
  const lines: string[] = [];
  const shipped = outcomes.filter(([, o]) => o === "shipped").map(([id]) => id);
  const supersededIds = outcomes.filter(([, o]) => o === "superseded").map(([id]) => id);
  const baselinePath = path.join(runDir, "sibling-baseline.json");
  let baseline: ReturnType<typeof readSiblingCapture> = null;
  try { baseline = readSiblingCapture(baselinePath, field(ledger, "run_id")); }
  catch { /* Missing or invalid evidence must never attest coverage. */ }
  if (!opts.required && shipped.length === 0 && supersededIds.length === 0 && baseline === null && !fs.existsSync(baselinePath)) return { input: null, lines };

  const input: { [k: string]: unknown } = { level: field(ledger, "level") };
  const records = shipped.map((id) => {
    const recorded = readIssueRecord(runDir, id, "merge-record.json");
    return { id, recorded, pr: num(field(recorded, "pr")) };
  });
  const prCounts = new Map<number, number>();
  for (const { pr } of records) {
    if (pr !== undefined && pr > 0) prCounts.set(pr, (prCounts.get(pr) ?? 0) + 1);
  }
  let localBase: string | null | undefined;
  input["shipped"] = records.map(({ id, recorded, pr }) => {
    const observed: { [k: string]: unknown } = {};
    const head = str(field(recorded, "head_sha"));
    if (pr !== undefined && (prCounts.get(pr) ?? 0) > 1) {
      lines.push(`- could not read forge: ${factText(id)} PR #${pr}: recorded by multiple shipped issues`);
    } else if (head && pr !== undefined && Number.isSafeInteger(pr) && pr > 0) {
      const fields = opts.required ? "number,state,headRefOid" : "state,headRefOid";
      const r = deps.ghJson(["pr", "view", String(pr), "--json", fields], opts.root);
      const observedHead = str(field(r.data, "headRefOid"));
      if (r.ok && (!opts.required || field(r.data, "number") === pr) && observedHead) {
        observed["pr_merged"] = field(r.data, "state") === "MERGED";
        observed["merged_head_sha"] = observedHead;
      } else {
        const reason = r.ok ? "missing or mismatched PR head evidence" : r.stderr || "gh failed";
        lines.push(`- could not read forge: ${factText(id)} PR #${pr}: ${factText(reason)}`);
      }
    } else if (head && pr === 0 && opts.root && /^[0-9a-f]{40,64}$/i.test(head)) {
      if (localBase === undefined) localBase = localMerge.resolveLocalBase(opts.root, null);
      if (localBase && mergeGateFloor.gitRun(opts.root, ["merge-base", "--is-ancestor", head, localBase]).ok) {
        observed["pr_merged"] = true;
        observed["merged_head_sha"] = head;
      }
    }
    return { issue: id, recorded, observed };
  });

  const delivered = field(tracker, "superseded_delivered");
  const namedDeliveryStates = field(tracker, "supersession_ticket_states");
  if (opts.required || isRecord(tracker)) {
    input["superseded"] = supersededIds.map((id) => {
      const recorded = readIssueRecord(runDir, id, "supersession.json");
      const by = field(recorded, "superseded_by");
      const bound = isStringArray(by) && by.length > 0 && by.every((ticket) => safeUnit(ticket) && field(namedDeliveryStates, ticket) === true);
      const legacy = field(delivered, id);
      const proven = opts.required || isRecord(namedDeliveryStates) ? bound : legacy;
      return { issue: id, recorded, observed: typeof proven === "boolean" ? { all_delivered: proven } : {} };
    });
  }

  const admitted = new Set(arr(field(ledger, "admitted")));
  const ends = field(tracker, "sibling_end_states");
  const missing: string[] = [];
  const boundSiblings: Array<{ issue: string; start_state_terminal: boolean; end_state_terminal: boolean; admitted: boolean }> = [];
  const covered = baseline?.admitted;
  const incomplete = covered && (covered.size !== admitted.size || [...covered].some(id => !admitted.has(id)));
  for (const [id, start] of baseline?.states ?? []) {
    if (admitted.has(id)) continue;
    if (start === null) { missing.push(id); continue; }
    const end = field(field(ends, id), "end_state_terminal");
    if (typeof end !== "boolean") { missing.push(id); continue; }
    boundSiblings.push({ issue: id, start_state_terminal: start, end_state_terminal: end, admitted: false });
  }
  input["siblings"] = boundSiblings;
  if (incomplete) {
    lines.push("- sibling snapshot does not cover the current admissions");
  } else if (baseline === null || baseline.malformed) {
    if (opts.required) lines.push("- could not read sibling baseline: missing, invalid or duplicate entries");
  } else if ((!opts.required && !covered) || missing.length === 0) {
    input["sibling_baseline"] = { captured: true, entry_count: baseline.states.size };
  }

  if (!isRecord(tracker) && (supersededIds.length > 0 || (baseline !== null && baseline.states.size > 0))) {
    lines.push("- could not read tracker observations: superseded and sibling checks not run _(reported input missing)_");
  } else if (missing.length > 0) {
    lines.push(`- could not read tracker observations for sibling(s): ${missing.map((m) => factText(m)).join(", ")}${REPORTED}`);
  }
  return { input, lines };
}

function groundTruth(runDir: string, ledger: unknown, tracker: unknown, deps: Deps, outcomes: Array<[string, string]>, root: string): Ground {
  const { input, lines } = assembleReconcileInput(runDir, ledger, tracker, deps, outcomes, {
    root, required: isRecord(field(tracker, "supersession_ticket_states")),
  });
  if (input === null) return { divergences: [], disposition: "pass", lines };
  const problem = reconcileApi.validateReconcileInput(input);
  if (problem !== null) return { divergences: [], disposition: "pass", lines: [`- could not read reconcile input: ${factText(problem)}`, ...lines] };
  const result = reconcileApi.reconcileCore(input);
  return { divergences: result.divergences, disposition: result.disposition, lines };
}

const RECONCILE_SPEC = {
  flags: {
    "--run-dir": { arity: 1 }, "--facts": { arity: 1 }, "--root": { arity: 1 }, "--json": { arity: 0 },
    "--level": { arity: 1, enum: reconcileApi.LEVELS },
  }, positionals: { min: 0, max: 0 },
};
const RECONCILE_USAGE = "usage: faff run reconcile --run-dir DIR --level L1|L2|L3|L4 [--facts FILE] [--root DIR] [--json]";

function cmdRunReconcile(args: string[], deps: Pick<Deps, "ghJson"> = mergeGateGh): number {
  const { values, errors } = argvApi.parseArgs(args, RECONCILE_SPEC);
  const runDir = str(values["--run-dir"]);
  const level = str(values["--level"]);
  if (errors.length || !runDir || !level) return argvApi.usageError(errors, RECONCILE_USAGE);
  const refuse = (message: string): number => { process.stderr.write(`faff run reconcile: ${message}\n`); return 2; };
  let ledger: unknown;
  try { ledger = readLedgerStrict(runDir); } catch (e) { return refuse(errText(e)); }
  const ledgerLevel = field(ledger, "level");
  if (ledgerLevel !== undefined && ledgerLevel !== level) return refuse("ledger level contradicts --level");
  const root = str(values["--root"]) ?? sharedInfra.findRoot();
  const factsPath = str(values["--facts"]);
  const facts = factsPath ? readFacts(factsPath) : null;
  if (facts?.note) return refuse(facts.note);
  const { input, lines } = assembleReconcileInput(runDir, ledger, field(facts?.facts, "tracker"), deps, outcomeEntries(ledger), { root, required: true });
  if (input === null) return refuse("missing reconciliation input");
  input["level"] = level;
  const problem = reconcileApi.validateReconcileInput(input);
  if (problem !== null) return refuse(problem);
  const result = reconcileApi.reconcileCore(input);
  if (values["--json"]) process.stdout.write(JSON.stringify({ ...result, warnings: lines }) + "\n");
  else {
    process.stdout.write(`run reconcile: ${result.disposition} (level ${level})\n`);
    for (const d of result.divergences) process.stdout.write(`- [${d.class}] ${factText(d.issue ?? "run")}: ${factText(d.detail)}\n`);
    for (const warning of lines) process.stdout.write(warning + "\n");
  }
  return result.consistent ? 0 : 1;
}

// --- The verb. ---

const SUMMARY_SPEC = {
  flags: {
    "--run-dir": { arity: 1 },
    "--facts": { arity: 1 },
    "--root": { arity: 1 },
    "--session-id": { arity: 1 },
    "--out": { arity: 1 },
  },
};
const SUMMARY_USAGE = "usage: faff run summary --run-dir DIR [--facts FILE] [--root DIR] [--session-id ID] [--out FILE]";

function cmdRunSummary(args: string[], deps: Deps = realDeps()): number {
  const { values, errors } = argvApi.parseArgs(args, SUMMARY_SPEC);
  if (errors.length) return argvApi.usageError(errors, SUMMARY_USAGE);
  const runDir = str(values["--run-dir"]);
  if (runDir === undefined || runDir === "") return argvApi.usageError([{ code: "missing-required", detail: "--run-dir DIR is required" }], SUMMARY_USAGE);
  let root: string;
  try { root = str(values["--root"]) ?? sharedInfra.findRoot(); }
  catch (e) { process.stderr.write(`faff run summary: cannot resolve the repo root: ${errText(e)}\n`); return 2; }
  let text: string;
  try {
    text = renderRunSummary({ runDir, factsPath: str(values["--facts"]) ?? null, root, sessionId: str(values["--session-id"]) ?? null }, deps);
  } catch (e) {
    if (e instanceof LedgerFault) { process.stderr.write(`faff run summary: ${e.message}\n`); return 2; }
    throw e;
  }
  const out = str(values["--out"]) ?? path.join(runDir, "summary.md");
  const tmp = `${out}.tmp-${process.pid}`;
  try {
    fs.writeFileSync(tmp, text);
    fs.renameSync(tmp, out);
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch { /* the temp file was never created */ }
    process.stderr.write(`faff run summary: cannot write ${out}: ${errText(e)}\n`);
    return 2;
  }
  process.stdout.write(text);
  return 0;
}

// Keep a large report out of the prompt. Its path is enough for a targeted park lookup.
const INLINE_SUMMARY_BYTES = 8192;

// Read the latest completed summary, even when a newer run directory has no summary.
function cmdReadLatestSummary(args: string[]): number {
  const usage = "usage: faff run read-latest-summary [--root DIR]";
  const { values, errors } = argvApi.parseArgs(args, { flags: { "--root": { arity: 1 } }, positionals: { min: 0, max: 0 } });
  if (errors.length) return argvApi.usageError(errors, usage);
  try {
    const root = str(values["--root"]) ?? sharedInfra.findRoot();
    const runs = path.join(root, ".faff", "runs");
    let latest: string | null = null;
    let newest = -Infinity;
    let bytes = 0;
    if (fs.statSync(runs, { throwIfNoEntry: false })) {
      for (const entry of fs.readdirSync(runs, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const relative = path.join(".faff", "runs", entry.name, "summary.md");
        const info = fs.statSync(path.join(root, relative), { throwIfNoEntry: false });
        if (!info?.isFile()) continue;
        if (info.mtimeMs > newest || (info.mtimeMs === newest && latest !== null && relative > latest)) {
          newest = info.mtimeMs;
          bytes = info.size;
          latest = relative;
        }
      }
    }
    let result: { path: string; summary?: string; bytes?: number } | null = null;
    if (latest !== null) {
      result = { path: latest, bytes };
      if (bytes <= INLINE_SUMMARY_BYTES) {
        const summary = fs.readFileSync(path.join(root, latest), "utf8");
        const actual = Buffer.byteLength(summary);
        result = actual <= INLINE_SUMMARY_BYTES ? { path: latest, summary } : { path: latest, bytes: actual };
      }
    }
    process.stdout.write(JSON.stringify(result) + "\n");
    return 0;
  } catch (error) {
    process.stderr.write(`faff run read-latest-summary: ${errText(error)}\n`);
    return 2;
  }
}

module.exports = { cmdReadLatestSummary, cmdRunReconcile, cmdRunSummary, renderRunSummary, assembleReconcileInput, readFacts, factText, realDeps, LedgerFault };
