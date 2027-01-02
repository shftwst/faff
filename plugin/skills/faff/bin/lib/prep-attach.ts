// === region:factory — prep-attach — FAFF-1406: prep stages, confirms and parks its spec attach through one command ===
// `faff prep attach` replaces the stamp, tier, marker and readiness ritual faff-prep used to perform in
// prose. Stage writes the `.faff/prep/<ISSUE>.json` attach-state marker before any step that can fail,
// stamps the spec under its H1, writes the `build-tier:` line, runs the spec-readiness fold, and either
// hands back the stamped file to post (tracker mode) or writes the git-only store and closes the marker.
// Confirm closes the marker after the agent's tracker post, and only while the staged file still hashes
// to the staged digest. Park records `disposition: "parked"`. Each call prints one typed token. The
// command never touches the tracker, makes an LLM call, or consults a decision kernel.
// ===========================================================================
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { parseArgs, usageError } = require("./argv");
const { findRoot, dig } = require("./shared-infra");
const { loadConfig, DEFAULTS } = require("./config-core");
const { extractSpecFeatures, tier, DEFAULT_PREP_PARAMS } = require("./tier");
const { computeSpecReadiness } = require("./contract-defs-review");
const { bundledSlotStatus } = require("./validate-adapters");
const { resolveFaffVersion } = require("./faff-version");
const { harnessIdentify } = require("./harness");
const { admissibleVerdict, dodClassify, parseScenarios, parseDoneChecklist, parseHumanMarker } = require("./admissibility");

const { parseLocalAcId } = require("./ac-id");
const { mintAcIds }: {
  mintAcIds(specText: string, previousText: string | null): { text: string; minted: { line: number; id: string }[]; violations: string[] };
} = require("./ac-id-mint");

type SourcePreservation = { status: "stale" } | { status: "unavailable"; reason: "not-captured" } | { status: "checked"; source_sha256: string; human_ac_ids: string[] };

// The typed token one call prints, plus whatever the token carries.
type PrepExtras = {
  review_state?: ReviewState; superseded_review?: { comment_id: string | null; confirmed: boolean; covers_sha256: string | null };
  warnings?: string[]; removed_spec_review_lines?: string[];
  reason?: string; violations?: string[]; ac_ids_minted?: number; post_body?: string; body_path?: string; spec_sha256?: string; confidence?: string; build_tier?: string;
  admissibility?: Admissibility; admissibility_line?: string; source_preservation?: SourcePreservation;
};
// FAFF-1443: the lights-out admissibility result stage records on every ready-to-post or attached spec.
// Exactly these three keys, with these types, on every path, so a consumer can refuse on
// `admissible !== true` without a null guard.
type Admissibility = { admissible: boolean; reasons: string[]; scenarios_prose: string[] };
// The verdict and classify functions stage uses; tests substitute a throwing classify for the fault path.
type AdmissibilityImpl = {
  verdict(text: string): unknown; classify(text: string): unknown; countScenarios(text: string): unknown;
};
export type PrepResult = { issue: string; token: string } & PrepExtras;

type ReviewState = "current" | "superseded" | "none";
type ReviewReceipt = {
  path: string; sha256: string; kind?: "comment"; parts?: ReviewEvidencePart[]; comment_id?: string; confirmed_at?: string;
  covers_sha256?: string | null; carried_from_sha256?: string;
};
type SupersededReview = { receipt: ReviewReceipt; confirmed: boolean; superseded_at: string; staged_sha256: string };
type Owner = { session_id?: string; run_dir?: string; pid?: number };
interface ReviewEvidencePart { path: string; sha256: string; comment_id?: string }
type StageMarker = {
  issue: string; spec_produced: true; attached: boolean; mode: string; ts: string; owner: Owner;
  harness: string; model: string; faff_version: string;
  spec_sha256?: string; body_path?: string; attached_at?: string; admissibility?: Admissibility;
  source_sha256?: string; source_preservation?: SourcePreservation;
  request_window?: PrepWindow;
  approval_stage?: { fresh: boolean; gate_history: number | null; include_body: boolean; prep_mode: string };
  review_evidence?: ReviewReceipt;
  review_state?: ReviewState;
  superseded_reviews?: SupersededReview[];
  content_sha256?: string;
  review_round_floor?: number;
  reviewed_attachment?: { draft_comment_id?: string; prepared_sha256: string; staged_sha256: string; confidence: string; build_tier: string; admissibility_line: string };
};
// An open marker survives readiness retries. The owner digest lets a different session dispose
// of the spec without assigning either conversation's requests to the other.
type PrepWindow = { id: string; since: string; spec_path_digest: string; owner_digest: string | null; until?: string; disposition?: string };
function prepWindow(value: unknown): value is PrepWindow {
  return isRecord(value) && typeof value.id === "string" && /^[a-f0-9-]{36}$/.test(value.id)
    && typeof value.since === "string" && Number.isFinite(Date.parse(value.since))
    && typeof value.spec_path_digest === "string"
    && (value.owner_digest === null || typeof value.owner_digest === "string");
}

// A marker as read back from disk: any JSON object carrying `spec_produced: true`.
type StoredMarker = { [k: string]: unknown };

const isRecord = (v: unknown): v is StoredMarker => typeof v === "object" && v !== null && !Array.isArray(v);

// `v[k]` for a value of unknown shape, with JavaScript's own semantics: a primitive reads through its
// wrapper, and null or undefined throws the TypeError the plain property read would.
function prop(v: unknown, k: string): unknown {
  if (v === null || v === undefined) throw new TypeError(`Cannot read properties of ${v} (reading '${k}')`);
  return Reflect.get(Object(v), k);
}

type PrepDeps = {
  withMarkerLock?<T>(issue: string, work: () => T): T;
  readText(p: string): string;
  readBytes(p: string): Buffer;
  writeText(p: string, t: string): void;
  writeTextAtomic(p: string, t: string, mode?: number): void;
  readJson(p: string): unknown;
  writeJsonAtomic(p: string, obj: unknown): void;
  identity(): { harness: string; model: string };
  version(): string;
  config(): { producer: string; tracker: string };
  today(): string;
  now(): string;
  env: { [k: string]: string | undefined };
  pid: number;
  admissibility?: AdmissibilityImpl;
};

type StageOpts = {
  issue: string; specPath: string; mode: string; gitOnly: boolean; gateHistory: number | null;
  extractionPath: string | null; sourceSha?: string; stageOnApproval?: boolean; includeBody?: boolean; fresh?: boolean; reviewed?: boolean; root: string;
};

const ISSUE_RE = /^[A-Za-z][A-Za-z0-9]*-[0-9]+$/;
const TOKENS = ["ready-to-post", "attached", "invalid", "needs-judgement", "parked", "errored"];
const CONFIDENCE = ["high", "medium", "low"];
const READINESS_INFO = "faff-contract:spec-readiness";
// Splitting on LF preserves the original bytes, including a possible trailing CR.
const FENCE_LINE = /^ {0,3}(`{3,}|~{3,})(.*)\r?$/;
const TRACKER_NAMES: { [k: string]: string } = { linear: "Linear", github: "GitHub", jira: "Jira" };

const ATTACH_SPEC = {
  flags: {
    "--assessment": { arity: 1 }, "--issue": { arity: 1 }, "--spec": { arity: 1 }, "--stage-on-approval": { arity: 0 }, "--include-body": { arity: 0 }, "--mode": { arity: 1 }, "--git-only": { arity: 0 },
    "--source-sha": { arity: 1 }, "--reviewed": { arity: 0 }, "--fresh": { arity: 0 }, "--gate-history": { arity: 1 }, "--extraction": { arity: 1 }, "--confirm": { arity: 0 },
    "--posted-comment": { arity: 1 }, "--reviewed-spec": { arity: 1 }, "--review-comment-id": { arity: 1 }, "--comment-id": { arity: 1 }, "--park": { arity: 0 }, "--root": { arity: 1 }, "--json": { arity: 0 },
  },
  positionals: { min: 0, max: 0 },
};
const ATTACH_USAGE = [
  "usage: faff prep attach --issue ID --spec FILE --mode interactive|autonomous [--source-sha SHA256] [--stage-on-approval] [--include-body --json] [--git-only] [--reviewed] [--fresh] [--gate-history N] [--extraction FILE] [--assessment FILE] [--root DIR] [--json]",
  "       faff prep attach --issue ID --confirm --comment-id ID [--reviewed-spec FILE --review-comment-id ID [--posted-comment FILE]] [--root DIR] [--json]",
  "       faff prep attach --issue ID --park [--root DIR] [--json]",
  "       faff prep source --issue ID (--description FILE | --description-json FILE) [--root DIR] --json",
].join("\n");

// ---------------------------------------------------------------------------
// Pure helpers.
// ---------------------------------------------------------------------------
const sha256 = (buf: string | Buffer): string => crypto.createHash("sha256").update(buf).digest("hex");
const result = (issue: string, token: string, extra?: PrepExtras): PrepResult => ({ issue, token, ...extra });
const errored = (issue: string, reason: string, extra?: PrepExtras): PrepResult => result(issue, "errored", { reason, ...extra });

// For each line, whether it sits inside (or opens or closes) a fenced code block.
export function fenceMask(lines: string[]): boolean[] {
  const mask = new Array<boolean>(lines.length).fill(false);
  let open: string | null = null;
  lines.forEach((line, i) => {
    const m = FENCE_LINE.exec(line);
    const fence = m ? m[1] : undefined; // both groups always participate in a match
    const info = m ? m[2] : undefined;
    if (open) {
      mask[i] = true;
      if (fence !== undefined && fence[0] === open[0] && fence.length >= open.length && (info ?? "").trim() === "") open = null;
    } else if (fence !== undefined) {
      mask[i] = true;
      open = fence;
    }
  });
  return mask;
}

// Index of the last standalone `confidence:` line outside fences, or -1.
function confidenceLineIndex(lines: string[], mask: boolean[]): number {
  let idx = -1;
  lines.forEach((line, i) => { if (!mask[i] && /^confidence:\s*\S+\s*$/i.test(line)) idx = i; });
  return idx;
}

// The stamp's confidence token: exactly high, medium or low (lowercased), else "unknown".
function stampConfidence(text: string): string {
  const lines = text.split("\n");
  const i = confidenceLineIndex(lines, fenceMask(lines));
  const found = i < 0 ? undefined : lines[i];
  if (found === undefined) return "unknown";
  const tok = found.replace(/^confidence:\s*/i, "").trim().toLowerCase();
  return CONFIDENCE.includes(tok) ? tok : "unknown";
}

function trackerName(raw: unknown): string {
  const v = String(raw == null ? "" : raw).trim();
  if (!v) return "";
  return TRACKER_NAMES[v.toLowerCase()] || v.charAt(0).toUpperCase() + v.slice(1);
}

function stampLine({ producer, date, mode, harness, model, version, confidence, tracker, issue, gitOnly }: {
  producer: string; date: string; mode: string; harness: string; model: string; version: string;
  confidence: string; tracker: string; issue: string; gitOnly: boolean;
}): string {
  const tail = gitOnly ? "" : ` Full spec on ${tracker} ${issue}.`;
  return `> Spec: ${producer} · ${date} · ${mode} · ${harness}/${model} · faff ${version} · confidence: ${confidence}.${tail}`;
}

// Insert or replace the stamp directly under the H1. Returns null when there is no H1 outside fences.
function applyStamp(text: string, line: string): string | null {
  const lines = text.split("\n");
  const mask = fenceMask(lines);
  const h1 = lines.findIndex((l, i) => !mask[i] && /^# /.test(l));
  if (h1 < 0) return null;
  let next = h1 + 1;
  while (next < lines.length && (lines[next] ?? "").trim() === "") next++;
  if (next < lines.length && !mask[next] && (lines[next] ?? "").startsWith("> Spec:")) lines[next] = line;
  else lines.splice(h1 + 1, 0, "", line);
  return lines.join("\n");
}

// Remove every `build-tier:` line outside fences, insert one after the standalone confidence line (else
// after the stamp), and fill it with the tier computed over that very text. The value changes no feature
// `extractSpecFeatures` reads, so `faff tier` on the written file prints the same value.
function applyTier(text: string, gateHistory: number | null): { text: string; tier: string } {
  let lines = text.split("\n");
  let mask = fenceMask(lines);
  lines = lines.filter((l, i) => mask[i] || !/^build-tier:/.test(l));
  mask = fenceMask(lines);
  let at = confidenceLineIndex(lines, mask);
  if (at < 0) at = lines.findIndex((l, i) => !mask[i] && l.startsWith("> Spec:"));
  lines.splice(at + 1, 0, "build-tier: mechanical");
  const draft = lines.join("\n");
  const features = extractSpecFeatures(draft);
  if (gateHistory != null) features.gate_history = gateHistory;
  const t: string = tier(features, DEFAULT_PREP_PARAMS);
  lines[at + 1] = `build-tier: ${t}`;
  return { text: lines.join("\n"), tier: t };
}

// FAFF-1443: the advisory lights-out admissibility result over `text`, and the value of its retained
// line. The line carries only fixed vocabulary (the verdict word, failing check ids and `scenarios:<n>`
// unit ids), never spec text, so a spec cannot forge a verdict inside it. Any fault reads refused-shaped:
// `admissible: false` and the `unknown` line. It never changes a stage token.
const ADMISSIBILITY_LINE_CAP = 300;
const DEFAULT_ADMISSIBILITY: AdmissibilityImpl = {
  verdict: (text) => admissibleVerdict(text, true),
  classify: (text) => dodClassify(text),
  countScenarios: (text) => parseScenarios(text),
};

const isStringArray = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");

function computeAdmissibility(text: string, impl: AdmissibilityImpl): { admissibility: Admissibility; line: string } {
  try {
    const verdict = impl.verdict(text);
    const classified = impl.classify(text);
    const admissible = prop(verdict, "admissible");
    const reasons = prop(verdict, "reasons");
    const checks = prop(verdict, "checks");
    const criteria = prop(classified, "criteria");
    if (typeof admissible !== "boolean" || !isStringArray(reasons) || !Array.isArray(checks) || !Array.isArray(criteria)) {
      throw new Error("admissibility verdict or classification has an unexpected shape");
    }
    const units = criteria.filter((c) => prop(c, "source") === "scenarios");
    const prose: string[] = [];
    for (const c of units) {
      if (prop(c, "class") !== "prose") continue;
      const id = prop(c, "id");
      if (typeof id !== "string") throw new Error("a Scenarios unit has no id");
      prose.push(id);
    }
    const proseTail = prose.length ? `prose scenarios: ${prose.join(", ")}` : "";
    let line: string;
    if (admissible) line = proseTail ? `admissible — ${proseTail}` : "admissible";
    else {
      const failing: string[] = [];
      for (const c of checks) {
        if (prop(c, "pass") === true) continue;
        const id = prop(c, "id");
        if (typeof id !== "string") throw new Error("an admissibility check has no id");
        if (id !== "R1.scenarios") { failing.push(id); continue; }
        const k = impl.countScenarios(text);
        if (typeof k !== "number") throw new Error("the scenario count is not a number");
        failing.push(units.length === 0 ? "R1.scenarios (no Scenarios units)" : `R1.scenarios (${k} of ${units.length} units count)`);
      }
      if (failing.length === 0) failing.push("unparseable");
      line = `refused — ${failing.join(", ")}${proseTail ? `; ${proseTail}` : ""}`;
    }
    return { admissibility: { admissible, reasons: [...reasons], scenarios_prose: prose }, line };
  } catch (e) {
    const message = e && typeof prop(e, "message") === "string" ? prop(e, "message") : String(e);
    return {
      admissibility: { admissible: false, reasons: [`admissibility check failed: ${message}`], scenarios_prose: [] },
      line: "unknown — check failed",
    };
  }
}

// Remove every `admissibility:` line outside fences (a line-start match, so prose or a DONE item that
// merely contains the word is untouched), compute the result over the remaining text, and insert one
// line directly after the `build-tier:` line, capped at ADMISSIBILITY_LINE_CAP characters.
function applyAdmissibility(text: string, impl: AdmissibilityImpl = DEFAULT_ADMISSIBILITY): { text: string; admissibility: Admissibility; line: string } {
  let lines = text.split("\n");
  let mask = fenceMask(lines);
  lines = lines.filter((l, i) => mask[i] || !/^admissibility:/.test(l));
  const { admissibility, line } = computeAdmissibility(lines.join("\n"), impl);
  let full = `admissibility: ${line}`;
  if (full.length > ADMISSIBILITY_LINE_CAP) full = `${full.slice(0, ADMISSIBILITY_LINE_CAP - 1)}…`;
  mask = fenceMask(lines);
  let at = lines.findIndex((l, i) => !mask[i] && /^build-tier:/.test(l));
  if (at < 0) at = lines.findIndex((l, i) => !mask[i] && l.startsWith("> Spec:"));
  lines.splice(at + 1, 0, full);
  return { text: lines.join("\n"), admissibility, line: full.slice("admissibility: ".length) };
}

// The bodies of every `faff-contract:spec-readiness` fence outside other fences.
function readinessFences(text: string): { body: string; start: number; end: number }[] {
  const lines = text.split("\n");
  const blocks: { body: string; start: number; end: number }[] = [];
  let start = 0;
  let open: string | null = null;
  let body: string[] | null = null;
  for (const [i, line] of lines.entries()) {
    const m = FENCE_LINE.exec(line);
    const fence = m ? m[1] : undefined; // both groups always participate in a match
    const info = m ? m[2] : undefined;
    if (open) {
      if (fence !== undefined && fence[0] === open[0] && fence.length >= open.length && (info ?? "").trim() === "") {
        if (body) blocks.push({ body: body.join("\n"), start, end: i });
        open = null; body = null;
      } else if (body) body.push(line);
    } else if (fence !== undefined) {
      open = fence;
      body = (info ?? "").trim() === READINESS_INFO ? [] : null;
      start = i + 1;
    }
  }
  return blocks;
}

function readinessBlocks(text: string): string[] {
  return readinessFences(text).map((fence) => fence.body);
}

// ---------------------------------------------------------------------------
// Procedures over injected dependencies.
// ---------------------------------------------------------------------------
const markerPath = (root: string, issue: string): string => path.join(root, ".faff", "prep", `${issue}.json`);
const confirmedSourcePath = (root: string, issue: string): string => path.join(root, ".faff", "prep", `${issue}.confirmed.md`);

const sourcePath = (root: string, issue: string): string => path.join(root, ".faff", "prep", `${issue}.source.json`);

function sourceHumanIds(description: string): string[] {
  const lines = description.split(/\r?\n/);
  const mask = fenceMask(lines);
  const ids: string[] = [];
  for (const [i, line] of lines.entries()) {
    if (mask[i]) continue;
    const item = /^\s*[-*+]\s+\[[ xX]\]\s+(.*)$/.exec(line);
    if (!item) continue;
    const parsed = parseLocalAcId(item[1]?.trim());
    if (!parsed.local || !parseHumanMarker(parsed.text).human_only) continue;
    if (ids.includes(parsed.local)) throw new Error("duplicate source human AC id");
    ids.push(parsed.local);
  }
  return ids;
}

function sourceBinding(root: string, issue: string, expected: unknown, deps: PrepDeps): SourcePreservation {
  let snapshot: unknown;
  try { snapshot = JSON.parse(deps.readBytes(sourcePath(root, issue)).toString("utf8")); }
  catch (error) {
    if (expected === undefined && isRecord(error) && error.code === "ENOENT") return { status: "unavailable", reason: "not-captured" };
    throw new Error("source-unavailable-or-stale");
  }
  if (!isRecord(snapshot) || snapshot.issue !== issue || typeof snapshot.description !== "string" ||
      typeof snapshot.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(snapshot.sha256) ||
      sha256(snapshot.description) !== snapshot.sha256 || (expected !== undefined && expected !== snapshot.sha256)) {
    throw new Error("source-unavailable-or-stale");
  }
  return { status: "checked", source_sha256: snapshot.sha256, human_ac_ids: sourceHumanIds(snapshot.description) };
}

function missingSourceHumanIds(text: string, source: SourcePreservation): string[] {
  if (source.status !== "checked") return [];
  const rows = parseDoneChecklist(text).map((item: string) => parseLocalAcId(item));
  return source.human_ac_ids.filter(id => {
    const matches = rows.filter((row: { local: string | null }) => row.local === id);
    return matches.length !== 1 || !parseHumanMarker(matches[0].text).human_only;
  });
}

function decodeDescription(text: string): string {
  const invalid = new Error("expected one UTF-8 JSON string for --description-json");
  let value: unknown;
  try { value = JSON.parse(text); }
  catch { throw invalid; }
  if (typeof value !== "string" || Buffer.from(value, "utf8").toString("utf8") !== value) throw invalid;
  return value;
}

function captureSource(args: string[], depsOverride?: PrepDeps): number {
  const parsed = parseArgs(args, { flags: { "--issue": { arity: 1 }, "--description": { arity: 1 }, "--description-json": { arity: 1 }, "--root": { arity: 1 }, "--json": { arity: 0 } }, positionals: { min: 0, max: 0 } });
  const { values, errors } = parsed;
  const issue = values["--issue"];
  const encoded = values["--description-json"] !== undefined;
  const file = encoded ? values["--description-json"] : values["--description"];
  if (errors.length || !issue || !ISSUE_RE.test(issue) || !file || (encoded && values["--description"] !== undefined) || !values["--json"]) {
    return usageError(errors, ATTACH_USAGE);
  }
  const root = path.resolve(values["--root"] || findRoot());
  const deps = depsOverride || defaultDeps(root);
  const apply = (): void => {
    let bytes: Buffer;
    try { bytes = deps.readBytes(file); }
    catch (error) {
      // A caller can mistake the description itself for its path. Keep the argument out of the receipt.
      const code = isRecord(error) && typeof error.code === "string" ? ` (${error.code})` : "";
      throw new Error(`${encoded ? "--description-json" : "--description"} requires a readable UTF-8 file path${code}`);
    }
    const text = bytes.toString("utf8");
    if (!Buffer.from(text, "utf8").equals(bytes)) throw new Error("source description must be UTF-8");
    const description = encoded ? decodeDescription(text) : text;
    const humanAcIds = sourceHumanIds(description);
    const digest = sha256(Buffer.from(description, "utf8"));
    deps.writeTextAtomic(sourcePath(root, issue), JSON.stringify({ issue, sha256: digest, description }) + "\n", 0o600);
    const marker = readStagedMarker(root, issue, deps);
    if (marker && marker.source_sha256 !== digest) {
      deps.writeJsonAtomic(markerPath(root, issue), { ...marker, attached: false, source_preservation: { status: "stale" } });
    }
    console.log(JSON.stringify({ issue, token: "source-captured", source_sha256: digest, human_ac_ids: humanAcIds }));
  };
  try { if (deps.withMarkerLock) deps.withMarkerLock(issue, apply); else apply(); return 0; }
  catch (e) { emit(errored(issue, `source-capture-failed: ${e instanceof Error ? e.message : String(e)}`), true); return 2; }
}

// ---------------------------------------------------------------------------
// FAFF-1575: which review receipt covers which text.
// ---------------------------------------------------------------------------
const HISTORY_UNREADABLE = "review-history-unreadable: the spec-review folder exists but cannot be read";
const NEVER_CONFIRMED = "approval superseded before its reviewed spec and evidence were confirmed";
const NEVER_PUBLISHED = "review evidence superseded before it was published";
const UNCOVERED = "review-evidence-uncovered: no review round covers the prep record's current text; run a review round, then collate again";

// sha256 of a staged spec without the lines prep rewrites itself (stamp, build-tier, admissibility) and
// the exact approval line. Call it only on stage output, where those lines carry no author text.
export function contentDigest(text: string): string {
  const lines = text.split("\n");
  const mask = fenceMask(lines);
  const skip = new Set<number>();
  const h1 = lines.findIndex((l, i) => !mask[i] && /^# /.test(l));
  if (h1 >= 0) {
    let next = h1 + 1;
    while (next < lines.length && (lines[next] ?? "").trim() === "") next++;
    if (next < lines.length && !mask[next] && (lines[next] ?? "").startsWith("> Spec:")) skip.add(next);
  }
  lines.forEach((l, i) => {
    if (!mask[i] && (/^build-tier:/.test(l) || /^admissibility:/.test(l) || /^spec-review: approve\r?$/.test(l))) skip.add(i);
  });
  return sha256(lines.filter((_, i) => !skip.has(i)).join("\n"));
}

// Highest round number among the named record kinds in a spec-review folder. A missing folder has none.
function newestRound(dir: string, kinds: string[]): number {
  let names: string[];
  try { names = fs.readdirSync(dir); }
  catch (e) {
    if (isRecord(e) && e.code === "ENOENT") return 0;
    throw new Error(HISTORY_UNREADABLE);
  }
  const wanted = new RegExp(`^(?:${kinds.join("|")})-(\\d+)\\.json$`);
  return names.reduce((n, name) => Math.max(n, Number(wanted.exec(name)?.[1] ?? 0)), 0);
}

const reviewDirOf = (root: string, issue: string, env: PrepDeps["env"]): string =>
  path.resolve(root, require("./spec-review-pin").specReviewDir(issue, env.FAFF_RUN_DIR));

const asState = (v: unknown): ReviewState => (v === "current" || v === "superseded" ? v : "none");
const isSupersededReview = (v: unknown): v is SupersededReview =>
  isRecord(v) && validReviewReceipt(v.receipt) && typeof v.confirmed === "boolean" && typeof v.superseded_at === "string" && typeof v.staged_sha256 === "string";
const historyOf = (m: unknown): SupersededReview[] => (isRecord(m) && Array.isArray(m.superseded_reviews) ? m.superseded_reviews.filter(isSupersededReview) : []);
const isReviewedAttachment = (v: unknown): v is NonNullable<StageMarker["reviewed_attachment"]> =>
  isRecord(v) && ["prepared_sha256", "staged_sha256", "confidence", "build_tier", "admissibility_line"].every((k) => typeof v[k] === "string") &&
  (v.draft_comment_id === undefined || typeof v.draft_comment_id === "string");

// The last confirmed text of an attached tracker marker, when its retained copy still hashes to spec_sha256.
function confirmedText(root: string, issue: string, m: StoredMarker, deps: PrepDeps): string | null {
  if (m.attached !== true || m.confirmed_source !== true || typeof m.spec_sha256 !== "string") return null;
  try {
    const bytes = deps.readBytes(confirmedSourcePath(root, issue));
    return sha256(bytes) === m.spec_sha256 ? bytes.toString("utf8") : null;
  } catch { return null; }
}

function retainedText(root: string, issue: string, deps: PrepDeps): string | null {
  try { return deps.readBytes(confirmedSourcePath(root, issue)).toString("utf8"); } catch { return null; }
}

// The marker's text: the first of the body file and the confirmed copy that hashes to spec_sha256.
function markerText(root: string, issue: string, m: StoredMarker, deps: PrepDeps): string | null {
  if (typeof m.spec_sha256 !== "string") return null;
  const files = [typeof m.body_path === "string" ? m.body_path : null, confirmedSourcePath(root, issue)];
  for (const file of files) {
    if (file === null) continue;
    try {
      const bytes = deps.readBytes(file);
      if (sha256(bytes) === m.spec_sha256) return bytes.toString("utf8");
    } catch { /* try the next file */ }
  }
  return null;
}

const hasApprovalLine = (text: string): boolean => text.split("\n").some((l) => /^spec-review:\s*(approve|accept)/.test(l.trim()));

function sameOwnerSafe(m: unknown, env: PrepDeps["env"]): boolean {
  try { return samePrepOwner(m, env); } catch { return false; }
}

type ReviewDecision = {
  state: ReviewState; receipt?: ReviewReceipt; supersede?: { receipt: ReviewReceipt; confirmed: boolean; warning?: string };
  floor: number; keptReviewedAttachment: boolean;
};

// What a plain stage does with the earlier receipt, judged on the final staged text.
function decideReview(a: { existing: StoredMarker | null; text: string; finalSha: string; specPath: string; root: string; issue: string; deps: PrepDeps }): ReviewDecision {
  const { existing, text, deps } = a;
  const contentSha = contentDigest(text);
  const history = historyOf(existing);
  const priorFloor = existing && typeof existing.review_round_floor === "number" ? existing.review_round_floor : 0;
  let before: string | null = null;
  if (existing) {
    const readable = markerText(a.root, a.issue, existing, deps);
    before = typeof existing.content_sha256 === "string" ? existing.content_sha256 : readable === null ? null : contentDigest(readable);
  }
  const floor = before !== null && before === contentSha ? priorFloor : newestRound(reviewDirOf(a.root, a.issue, deps.env), ["round", "decision"]);
  const out = (state: ReviewState, rest: Partial<ReviewDecision> = {}): ReviewDecision => ({ state, floor, keptReviewedAttachment: false, ...rest });
  const r = existing?.review_evidence;
  if (!existing || !validReviewReceipt(r)) return out(history.length ? "superseded" : "none");

  const confirmed = confirmedText(a.root, a.issue, existing, deps);
  const covered: string | null = Object.hasOwn(r, "covers_sha256") ? r.covers_sha256 ?? null : confirmed === null ? null : contentDigest(confirmed);
  if (r.kind !== "comment" && !r.comment_id) {
    if (path.resolve(a.specPath) === existing.body_path && a.finalSha === existing.spec_sha256) {
      return { state: asState(existing.review_state), floor, receipt: r, keptReviewedAttachment: true };
    }
    return out("superseded", { supersede: { receipt: r, confirmed: false, warning: NEVER_CONFIRMED } });
  }
  if (covered === contentSha) return out("current", { receipt: { ...r, covers_sha256: contentSha } });
  const seenText = r.comment_id ? retainedText(a.root, a.issue, deps) : null;
  if (seenText !== null && hasApprovalLine(seenText)) {
    const seen = contentDigest(seenText);
    if (seen === covered || seen === r.carried_from_sha256) {
      const { classifyRefresh } = require("./spec-refresh-carry");
      const { makeMoveCheck } = require("./spec-review");
      if (classifyRefresh(seenText, text, makeMoveCheck(a.root)).carry === true) {
        return { state: "current", floor: priorFloor, keptReviewedAttachment: false,
          receipt: { ...r, covers_sha256: contentSha, carried_from_sha256: r.carried_from_sha256 ?? seen } };
      }
    }
  }
  if (!r.comment_id) return out("superseded", { supersede: { receipt: r, confirmed: false, warning: NEVER_PUBLISHED } });
  return out("superseded", { supersede: { receipt: r, confirmed: true } });
}

// Remove every `spec-review:` line outside fences. The next approval writes its own.
function dropSpecReviewLines(source: string): { text: string; removed: string[] } {
  const lines = source.split("\n");
  const mask = fenceMask(lines);
  const removed: string[] = [];
  const kept = lines.filter((l, i) => {
    if (mask[i] || !l.startsWith("spec-review:")) return true;
    removed.push(l.replace(/\r$/, ""));
    return false;
  });
  return { text: kept.join("\n"), removed };
}

function stage(opts: StageOpts, deps: PrepDeps): PrepResult {
  const { issue, specPath, mode, gitOnly, gateHistory, extractionPath, root } = opts;
  let source: string;
  try { source = deps.readText(specPath); } catch (e) { return errored(issue, `spec-unreadable: ${prop(e, "code") || prop(e, "message")}`); }

  const mp = markerPath(root, issue);
  const existing = deps.readJson(mp);
  let preservation: SourcePreservation;
  const expectedSource = opts.sourceSha ?? (isRecord(existing) ? existing.source_sha256 : undefined);
  try { preservation = sourceBinding(root, issue, expectedSource, deps); }
  catch (e) { return errored(issue, e instanceof Error ? e.message : "source-unavailable-or-stale"); }
  if (opts.reviewed && preservation.status === "checked" && (!isRecord(existing) || existing.source_sha256 !== preservation.source_sha256)) {
    return errored(issue, "source-unavailable-or-stale");
  }
  const sourceAsRead = source;
  const minting = opts.reviewed ? null : mintAcIds(source, retainedText(root, issue, deps));
  if (minting !== null && minting.violations.length === 0) source = minting.text;
  const acIdsMinted = minting?.minted.length ?? 0;
  const missingHuman = missingSourceHumanIds(sourceAsRead, preservation);
  const preparedSha = opts.reviewed ? sha256(source) : null;
  let reviewEvidence: StageMarker["review_evidence"];
  if (opts.reviewed && missingHuman.length === 0) {
    try {
      const { checkReviewedStage } = require("./reviewed-attachment");
      const next = checkReviewedStage(root, issue, specPath, source, gitOnly, existing, deps.env.FAFF_SESSION_ID || "", deps.env.FAFF_RUN_DIR);
      reviewEvidence = next.details?.review_evidence;
      if (next.action === "attached") return result(issue, "attached", { ...next.details, spec_sha256: sha256(source), source_preservation: preservation, review_state: asState(isRecord(existing) ? existing.review_state : undefined) });
      if (next.action === "reconcile") return result(issue, "needs-judgement", { ...next.details, reason: "reconcile-tracker-post", body_path: path.resolve(specPath), spec_sha256: sha256(source), source_preservation: preservation });
    } catch (e) { return errored(issue, "stale-reviewed-attachment: " + (e instanceof Error ? e.message : String(e))); }
  }
  if (gitOnly && existing && prop(existing, "disposition") === "parked") return result(issue, "needs-judgement", { reason: "git-only-marker-parked" });

  const id = deps.identity();
  const version = deps.version();
  const owner: Owner = {};
  if (deps.env.FAFF_SESSION_ID) owner.session_id = deps.env.FAFF_SESSION_ID;
  if (deps.env.FAFF_RUN_DIR) owner.run_dir = deps.env.FAFF_RUN_DIR;
  owner.pid = deps.pid;
  const marker: StageMarker = {
    issue, spec_produced: true, attached: false, mode: gitOnly ? "git-only" : "tracker", ts: deps.now(),
    owner, harness: id.harness, model: id.model, faff_version: version,
    ...(preservation.status === "checked" ? { source_sha256: preservation.source_sha256 } : {}),
    ...(missingHuman.length === 0 ? { source_preservation: preservation } : {}),
  };
  if (!deps.env.FAFF_RUN_DIR && !deps.env.FAFF_SESSION_ID) {
    const sid = deps.env.CLAUDE_CODE_SESSION_ID;
    const ownerDigest = sid ? sha256(sid) : null;
    const specPathDigest = sha256(path.resolve(specPath));
    const prior = isRecord(existing) && existing.attached === false && existing.disposition !== "parked" ? existing.request_window : null;
    marker.request_window = prepWindow(prior) && prior.owner_digest === ownerDigest && prior.spec_path_digest === specPathDigest
      ? prior : { id: crypto.randomUUID(), since: marker.ts, spec_path_digest: specPathDigest, owner_digest: ownerDigest };
  }
  if (isRecord(existing) && Object.hasOwn(existing, "review_evidence")) {
    if (!validReviewReceipt(existing.review_evidence)) return errored(issue, "review-comment-receipt-invalid");
    if (samePrepOwner(existing, deps.env)) marker.review_evidence = existing.review_evidence;
    else if (!existing.review_evidence.comment_id) return errored(issue, "review publication has no matching prep owner");
  }
  const ownedExisting = isRecord(existing) && sameOwnerSafe(existing, deps.env) ? existing : null;
  const foreignOwner = !opts.reviewed && isRecord(existing) && ownedExisting === null;
  if (ownedExisting) {
    if (historyOf(ownedExisting).length) marker.superseded_reviews = historyOf(ownedExisting);
    if (typeof ownedExisting.review_round_floor === "number") marker.review_round_floor = ownedExisting.review_round_floor;
    if (typeof ownedExisting.content_sha256 === "string") marker.content_sha256 = ownedExisting.content_sha256;
  }
  // A plain stage never leaves the early marker reading "current": its text is not yet judged.
  marker.review_state = opts.reviewed ? asState(ownedExisting?.review_state)
    : ownedExisting && (marker.review_evidence || marker.superseded_reviews) ? "superseded" : "none";
  try { deps.writeJsonAtomic(mp, marker); } catch (e) { return errored(issue, `marker-unwritable: ${prop(e, "code") || prop(e, "message")}`); }

  if (minting !== null && minting.violations.length) return result(issue, "invalid", { reason: "ac-ids", violations: minting.violations });
  if (missingHuman.length) return result(issue, "invalid", { reason: "source-human-acs-not-preserved", violations: missingHuman });

  let cfg: { producer: string; tracker: string };
  try { cfg = deps.config(); } catch (e) { return errored(issue, `config-unreadable: ${prop(e, "message")}`); }
  const blocks = readinessFences(source);
  const block = blocks[0];
  let embedded: unknown;
  if (blocks.length === 1 && block) {
    try { embedded = JSON.parse(block.body); } catch { /* handled by the readiness fold below */ }
  }
  const reviewed = isRecord(embedded) && Object.hasOwn(embedded, "self_review") ? embedded : null;
  if (opts.fresh && bundledSlotStatus(cfg.producer, "spec") === "bundled" && !reviewed) {
    return errored(issue, "fresh bundled spec requires self_review in a single valid readiness block");
  }
  let confidence = stampConfidence(source);
  if (reviewed && block) {
    if (extractionPath) return errored(issue, "cannot override a reviewed readiness block with --extraction");
    const fold = computeSpecReadiness(reviewed);
    if (fold.failLoud) return errored(issue, `readiness-fail-loud: ${fold.failLoud}`);
    const lines = source.split("\n");
    const mask = fenceMask(lines);
    const ratingLines = lines.filter((line, index) => !mask[index] && /^confidence:/i.test(line));
    if (ratingLines.length !== 1 || confidence !== reviewed.confidence) {
      return errored(issue, "expected one confidence line matching the reviewed readiness block");
    }
    if (confidence !== fold.contractData.confidence) {
      confidence = fold.contractData.confidence;
      embedded = { ...reviewed, confidence };
      lines[confidenceLineIndex(lines, mask)] = `confidence: ${confidence}`;
      lines.splice(block.start, block.end - block.start, JSON.stringify(embedded));
      source = lines.join("\n");
    }
  }
  const line = stampLine({
    producer: cfg.producer, date: deps.today(), mode, harness: id.harness, model: id.model, version,
    confidence, tracker: cfg.tracker, issue, gitOnly,
  });
  // Tier, then the admissibility line, then tier again over the final line count: the line adds one line
  // and `spec_lines` is a tier feature, so the recorded tier is the one `faff tier` prints on the file.
  const render = (src: string) => {
    const stamped = applyStamp(src, line);
    if (stamped === null) return null;
    const withLine = applyAdmissibility(applyTier(stamped, gateHistory).text, deps.admissibility || DEFAULT_ADMISSIBILITY);
    return { adm: withLine, tiered: applyTier(withLine.text, gateHistory) };
  };
  const first = render(source);
  if (first === null) return result(issue, "invalid", { reason: "no-h1", confidence });
  let { adm, tiered } = first;
  let text = tiered.text;
  let common = { confidence, build_tier: tiered.tier };
  let success = { ...common, source_preservation: preservation, admissibility: adm.admissibility, admissibility_line: adm.line };
  const writeBack = (): void => deps.writeText(specPath, text);

  if (blocks.length > 1) return errored(issue, "multiple-readiness-blocks", common);
  let extraction = embedded;
  if (extractionPath) {
    try { extraction = JSON.parse(deps.readText(extractionPath)); } catch { return errored(issue, "extraction-unparseable", common); }
    if (isRecord(extraction) && Object.hasOwn(extraction, "self_review")) return errored(issue, "self_review belongs in the producer readiness block", common);
  } else if (!block) {
    try { writeBack(); } catch (e) { return errored(issue, `spec-unwritable: ${prop(e, "code") || prop(e, "message")}`, common); }
    return result(issue, "needs-judgement", { reason: "no-readiness-block", ac_ids_minted: acIdsMinted, ...common });
  } else if (embedded === undefined) {
    return errored(issue, "readiness-block-unparseable", common);
  }
  if (!isRecord(extraction)) return errored(issue, "readiness-extraction-not-an-object", common);
  const fold = computeSpecReadiness({ ...extraction, provenance_present: /^> Spec:/m.test(text) });
  if (fold.failLoud) return errored(issue, `readiness-fail-loud: ${fold.failLoud}`, common);
  const violations: string[] = [...fold.contractData.violations];
  if (confidence === "unknown") violations.push("confidence line missing or not one of high, medium, low");
  if (violations.length) {
    try { writeBack(); } catch (e) { return errored(issue, `spec-unwritable: ${prop(e, "code") || prop(e, "message")}`, common); }
    return result(issue, "invalid", { violations, ac_ids_minted: acIdsMinted, ...common });
  }

  let decision: ReviewDecision | undefined;
  let removedLines: string[] = [];
  if (!opts.reviewed && !foreignOwner) {
    try { decision = decideReview({ existing: ownedExisting, text, finalSha: sha256(Buffer.from(text, "utf8")), specPath, root, issue, deps }); }
    catch (e) { return errored(issue, e instanceof Error ? e.message : String(e), common); }
    if (decision.state === "superseded" && !decision.keptReviewedAttachment) {
      const dropped = dropSpecReviewLines(source);
      const again = dropped.removed.length ? render(dropped.text) : null;
      if (again) {
        ({ adm, tiered } = again);
        text = tiered.text;
        common = { confidence, build_tier: tiered.tier };
        success = { ...common, source_preservation: preservation, admissibility: adm.admissibility, admissibility_line: adm.line };
        removedLines = dropped.removed;
      }
    }
  }
  try { writeBack(); } catch (e) { return errored(issue, `spec-unwritable: ${prop(e, "code") || prop(e, "message")}`, common); }
  const digest = sha256(Buffer.from(text, "utf8"));
  const bodyPath = path.resolve(specPath);
  marker.spec_sha256 = digest;
  if (opts.stageOnApproval && !extractionPath) {
    marker.approval_stage = { fresh: Boolean(opts.fresh), gate_history: gateHistory, include_body: Boolean(opts.includeBody), prep_mode: mode };
  }
  const contentSha = contentDigest(text);
  if (!foreignOwner) marker.content_sha256 = contentSha;
  const extras: PrepExtras = { ac_ids_minted: acIdsMinted };
  if (opts.reviewed) {
    if (reviewEvidence) marker.review_evidence = { ...reviewEvidence, covers_sha256: contentSha };
    marker.review_state = "current";
  } else if (decision) {
    const warnings: string[] = [];
    if (removedLines.length) warnings.push(`removed unbacked spec-review lines: ${removedLines.length}`);
    delete marker.review_evidence;
    marker.review_state = decision.state;
    marker.review_round_floor = decision.floor;
    if (decision.receipt) marker.review_evidence = decision.receipt;
    if (decision.keptReviewedAttachment && isRecord(existing) && isReviewedAttachment(existing.reviewed_attachment)) {
      marker.reviewed_attachment = existing.reviewed_attachment;
    }
    if (decision.supersede) {
      const { receipt, confirmed, warning } = decision.supersede;
      marker.superseded_reviews = [...historyOf(marker), { receipt, confirmed, superseded_at: deps.now(), staged_sha256: digest }];
      extras.superseded_review = { comment_id: receipt.comment_id ?? null, confirmed, covers_sha256: receipt.covers_sha256 ?? null };
      if (warning) warnings.push(warning);
    }
    if (removedLines.length) extras.removed_spec_review_lines = removedLines;
    if (warnings.length) extras.warnings = warnings;
  }
  if (!foreignOwner) marker.review_round_floor ??= 0;
  extras.review_state = marker.review_state;
  if (preparedSha) {
    marker.reviewed_attachment = { prepared_sha256: preparedSha, staged_sha256: digest, ...common, admissibility_line: adm.line };
    // The reviewed body can be a new post or an edit in place. Remember the
    // original ID only when its last acknowledged bytes differ from this stage.
    if (!gitOnly && isRecord(existing) && existing.spec_sha256 !== digest && typeof existing.comment_id === "string") {
      marker.reviewed_attachment.draft_comment_id = existing.comment_id;
    }
  }
  marker.body_path = bodyPath;
  marker.admissibility = adm.admissibility;
  if (gitOnly) {
    try { deps.writeTextAtomic(path.join(root, ".faff", "specs", `${issue}.md`), text); } catch (e) { return errored(issue, `store-unwritable: ${prop(e, "code") || prop(e, "message")}`, common); }
    marker.attached = true;
    marker.attached_at = deps.now();
    if (marker.request_window) closeWindow(marker.request_window, "attached", marker.attached_at);
  }
  try { deps.writeJsonAtomic(mp, marker); } catch (e) { return errored(issue, `marker-unwritable: ${prop(e, "code") || prop(e, "message")}`, common); }
  if (gitOnly) return result(issue, "attached", { spec_sha256: digest, ...success, ...extras });
  return result(issue, "ready-to-post", { body_path: bodyPath, spec_sha256: digest, ...(opts.includeBody ? { post_body: text } : {}), ...success, ...extras });
}

function readStagedMarker(root: string, issue: string, deps: PrepDeps): StoredMarker | null {
  const m = deps.readJson(markerPath(root, issue));
  return isRecord(m) && m.spec_produced === true ? m : null;
}

function confirm(opts: { issue: string; commentId: string; root: string; reviewedPath?: string; reviewCommentId?: string; postedComment?: string }, deps: PrepDeps): PrepResult {
  const { issue, commentId, root } = opts;
  const m = readStagedMarker(root, issue, deps);
  if (!m) return errored(issue, "no-staged-spec");
  let preservation: SourcePreservation;
  try {
    preservation = sourceBinding(root, issue, m.source_sha256, deps);
    if (preservation.status === "checked" && m.source_sha256 !== preservation.source_sha256) throw new Error("source-unavailable-or-stale");
  }
  catch (e) { return errored(issue, e instanceof Error ? e.message : "source-unavailable-or-stale"); }
  let body: Buffer | null;
  try { body = typeof m.body_path === "string" ? deps.readBytes(m.body_path) : null; } catch { body = null; }
  if (!body || typeof m.spec_sha256 !== "string" || sha256(body) !== m.spec_sha256) return errored(issue, "spec-changed-since-stage");
  if (Object.hasOwn(m, "review_evidence")) {
    if (!isRecord(m.review_evidence)) return errored(issue, "review-comment-receipt-invalid");
    const receipt = m.review_evidence;
    const paired = receipt.kind !== "comment";
    if (!paired && opts.reviewCommentId !== undefined) return errored(issue, "standalone-review-requires-confirm-comment");
    if (paired && !receipt.comment_id) {
      if (!opts.reviewedPath || !opts.reviewCommentId?.trim() || opts.reviewCommentId === commentId) return errored(issue, "review-comment-unconfirmed: pass the distinct evidence post ID with --review-comment-id");
    } else {
      if (paired && opts.reviewCommentId !== undefined && receipt.comment_id !== opts.reviewCommentId) return errored(issue, "review-comment-receipt-changed");
      if (m.review_state === "superseded") return errored(issue, "review-evidence-superseded: the marker reads superseded but still holds a review receipt; restage");
      if (!Object.hasOwn(receipt, "covers_sha256")) return errored(issue, "review-evidence-unbound: restage the spec so prep can record whether the earlier review covers it");
      if (receipt.covers_sha256 === null || receipt.covers_sha256 !== contentDigest(body.toString("utf8"))) return errored(issue, "review-evidence-stale: the review receipt does not cover the staged text; restage");
    }
  } else if (opts.reviewCommentId) return errored(issue, "no-pending-review-comment");
  if (opts.reviewedPath || m.reviewed_attachment) {
    if (!commentId.trim() || commentId !== commentId.trim() || opts.reviewCommentId !== opts.reviewCommentId?.trim()) {
      return errored(issue, "review-comment-receipt-invalid");
    }
    if (!opts.reviewedPath || path.resolve(opts.reviewedPath) !== m.body_path || m.mode !== "tracker") return errored(issue, "stale-reviewed-attachment: expected tracker body");
    try {
      const { checkReviewedStage } = require("./reviewed-attachment");
      const state = checkReviewedStage(root, issue, opts.reviewedPath, body.toString("utf8"), false, m, deps.env.FAFF_SESSION_ID || "", deps.env.FAFF_RUN_DIR);
      const draft = isRecord(m.reviewed_attachment) && m.reviewed_attachment.draft_comment_id;
      if (opts.postedComment) {
        const post = deps.readJson(opts.postedComment);
        if (!isRecord(post) || post.id !== commentId || typeof post.body !== "string" || !body.equals(Buffer.from(post.body, "utf8"))) {
          return errored(issue, "posted-comment-mismatch: expected the returned comment ID and exact staged body");
        }
      }
      if (state.action === "attached" && m.comment_id === commentId) return result(issue, "attached", { spec_sha256: m.spec_sha256, source_preservation: preservation, review_state: asState(m.review_state) });
      if (state.action !== "reconcile") return errored(issue, "stale-reviewed-attachment: expected pending tracker post");
      if (draft && draft === opts.reviewCommentId) return errored(issue, "draft-comment-id: use the evidence post ID for --review-comment-id");
      if (draft && draft === commentId && !opts.postedComment) {
        return errored(issue, "draft-comment-id: use the reviewed post ID or supply the in-place edit result as --posted-comment FILE with {id,body}");
      }
    } catch (e) { return errored(issue, "stale-reviewed-attachment: " + (e instanceof Error ? e.message : String(e))); }
  }
  // Producers may remove their temporary output as soon as the tracker post is confirmed.
  // Bind a retained copy to this marker only after verifying the exact staged bytes.
  if (m.mode === "tracker") {
    try { deps.writeTextAtomic(confirmedSourcePath(root, issue), body.toString("utf8"), 0o600); }
    catch (e) { return errored(issue, `confirmed-source-unwritable: ${prop(e, "code") || prop(e, "message")}`); }
  }
  const reviewState = asState(m.review_state);
  const next = { ...m, review_state: reviewState, ...(isRecord(m.review_evidence) && opts.reviewCommentId ? { review_evidence: { ...m.review_evidence, comment_id: opts.reviewCommentId, confirmed_at: deps.now() } } : {}), attached: true, ...(m.mode === "tracker" ? { confirmed_source: true } : {}), comment_id: commentId, attached_at: deps.now() };
  closeWindow(m.request_window, "attached", next.attached_at);
  try { deps.writeJsonAtomic(markerPath(root, issue), next); } catch (e) { return errored(issue, `marker-unwritable: ${prop(e, "code") || prop(e, "message")}`); }
  return result(issue, "attached", { spec_sha256: m.spec_sha256, source_preservation: preservation, review_state: reviewState });
}

function park(opts: { issue: string; root: string }, deps: PrepDeps): PrepResult {
  const { issue, root } = opts;
  const m = readStagedMarker(root, issue, deps);
  if (!m) return errored(issue, "no-staged-spec");
  closeWindow(m.request_window, "parked", deps.now());
  try { deps.writeJsonAtomic(markerPath(root, issue), { ...m, disposition: "parked" }); } catch (e) { return errored(issue, `marker-unwritable: ${prop(e, "code") || prop(e, "message")}`); }
  return result(issue, "parked");
}

// ---------------------------------------------------------------------------
// Impure shell: the real dependencies. Tests substitute fakes.
// ---------------------------------------------------------------------------
// Run under the prep marker lock. First disposition wins, including an unavailable reading.
// This is an observed session interval. Unrelated work in that interval can be present.
function closeWindow(window: unknown, disposition: string, until: string): void {
  if (prepWindow(window) && !window.until) {
    window.until = until;
    window.disposition = disposition;
  }
}

function finishPrepWindow(root: string, res: PrepResult, deps: PrepDeps): void {
  if (deps.env.FAFF_RUN_DIR || deps.env.FAFF_SESSION_ID || !["attached", "parked"].includes(res.token)) return;
  const marker = readStagedMarker(root, res.issue, deps);
  const window = marker?.request_window;
  if (!prepWindow(window) || !window.until) return;
  const dir = path.join(root, ".faff", "prep", "requests", window.id);
  const file = path.join(dir, "prep-request-metrics.json");
  if (fs.existsSync(file)) return;
  const sid = deps.env.CLAUDE_CODE_SESSION_ID;
  const until = window.until;
  const {collectRunRequestMetrics} = require("./run-request-metrics");
  const report = collectRunRequestMetrics({runDir: dir, root, since: window.since, until,
    sessionId: sid && window.owner_digest === sha256(sid) ? sid : null, env: deps.env});
  const receipt = { ...report, kind: "standalone-prep-attach", issue: res.issue, invocation_id: window.id,
    coverage_scope: "session activity between first attach stage and disposition; pre-stage prep excluded",
    since: window.since, until, disposition: window.disposition };
  fs.mkdirSync(dir, {recursive: true, mode: 0o700});
  const temp = file + "." + crypto.randomUUID();
  try {
    fs.writeFileSync(temp, JSON.stringify(receipt) + "\n", {mode: 0o600, flag: "wx"});
    fs.renameSync(temp, file);
  } finally { fs.rmSync(temp, {force: true}); }
}

function atomicWrite(p: string, data: string, mode?: number): void {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = path.join(path.dirname(p), `.${path.basename(p)}.${crypto.randomUUID()}.tmp`);
  try {
    fs.writeFileSync(tmp, data, { mode, flag: "wx" });
    fs.renameSync(tmp, p);
  } finally { fs.rmSync(tmp, { force: true }); }
}

function defaultDeps(root: string): PrepDeps {
  return {
    withMarkerLock: (issue, work) => {
      const file = markerPath(root, issue);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      return require("./fs-lock").withFileLock(file + ".lock", work);
    },
    readText: (p) => fs.readFileSync(p, "utf8"),
    readBytes: (p) => fs.readFileSync(p),
    writeText: (p, t) => fs.writeFileSync(p, t),
    writeTextAtomic: (p, t, mode) => atomicWrite(p, t, mode),
    readJson: (p): unknown => { try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return null; } },
    writeJsonAtomic: (p, obj) => atomicWrite(p, JSON.stringify(obj) + "\n"),
    identity: () => { try { const id = harnessIdentify({ root }); return { harness: id.harness || "unknown", model: id.model || "unknown" }; } catch { return { harness: "unknown", model: "unknown" }; } },
    version: () => { try { return resolveFaffVersion().version || "unknown"; } catch { return "unknown"; } },
    config: () => {
      const [data] = loadConfig(root);
      return { producer: dig(data, "slots.spec") || DEFAULTS["slots.spec"], tracker: trackerName(dig(data, "tracking.tracker")) };
    },
    today: () => { const d = new Date(); const p = (n: number): string => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; },
    now: () => new Date().toISOString(),
    env: process.env,
    pid: process.pid,
  };
}

// ---------------------------------------------------------------------------
// CLI.
// ---------------------------------------------------------------------------
// `admissibility_line` is the text-mode detail only; the JSON result carries the `admissibility` object.
function emit(res: PrepResult, json: boolean): void {
  const { admissibility_line: admissibilityLine, ...shown } = res;
  if (json) { console.log(JSON.stringify(shown)); return; }
  const bits = [
    res.body_path && `post ${res.body_path}`, res.violations && res.violations.join("; "),
    admissibilityLine && `admissibility: ${admissibilityLine}`,
  ].filter(Boolean);
  console.log(`prep attach ${res.issue}: ${res.token}${res.reason ? `:${res.reason}` : ""}${bits.length ? ` (${bits.join("; ")})` : ""}`);
}

function validReviewParts(parts: unknown): boolean {
  return parts === undefined || (Array.isArray(parts) && parts.length >= 2 && parts.every((p) => isRecord(p) &&
    typeof p.path === "string" && typeof p.sha256 === "string" && /^[a-f0-9]{64}$/.test(p.sha256) &&
    (p.comment_id === undefined || (typeof p.comment_id === "string" && Boolean(p.comment_id.trim())))));
}

function reviewParts(parts: unknown): ReviewEvidencePart[] | null {
  if (!Array.isArray(parts) || !validReviewParts(parts)) return null;
  const out: ReviewEvidencePart[] = [];
  for (const p of parts) {
    if (!isRecord(p) || typeof p.path !== "string" || typeof p.sha256 !== "string") return null;
    out.push(typeof p.comment_id === "string" ? { path: p.path, sha256: p.sha256, comment_id: p.comment_id } : { path: p.path, sha256: p.sha256 });
  }
  return out;
}

function validReviewReceipt(value: unknown): value is NonNullable<StageMarker["review_evidence"]> {
  return isRecord(value) && typeof value.path === "string" && typeof value.sha256 === "string" &&
    /^[a-f0-9]{64}$/.test(value.sha256) && (value.kind === undefined || value.kind === "comment") && validReviewParts(value.parts) &&
    ((value.comment_id === undefined && value.confirmed_at === undefined) ||
      (typeof value.comment_id === "string" && Boolean(value.comment_id.trim()) &&
       typeof value.confirmed_at === "string" && Number.isFinite(Date.parse(value.confirmed_at))));
}

function samePrepOwner(m: unknown, env: NodeJS.ProcessEnv): boolean {
  if (!isRecord(m) || !isRecord(m.owner)) return false;
  if ((m.owner.session_id ?? "") !== (env.FAFF_SESSION_ID || "")) return false;
  if ((m.owner.run_dir ? fs.realpathSync(String(m.owner.run_dir)) : "") !==
      (env.FAFF_RUN_DIR ? fs.realpathSync(env.FAFF_RUN_DIR) : "")) return false;
  if (!env.FAFF_SESSION_ID && !env.FAFF_RUN_DIR && isRecord(m.request_window)) {
    return m.request_window.owner_digest === (env.CLAUDE_CODE_SESSION_ID ? sha256(env.CLAUDE_CODE_SESSION_ID) : null);
  }
  return true;
}

function reviewCommentMarker(root: string, issue: string, deps: PrepDeps): StoredMarker {
  const m = deps.readJson(markerPath(root, issue));
  if (!isRecord(m) || m.issue !== issue || m.spec_produced !== true || m.disposition === "parked" || !samePrepOwner(m, deps.env)) {
    throw new Error("review publication has no matching prep owner");
  }
  return m;
}

// The content digest of the marker's text when the evidence covers the folder's newest round and that
// round is newer than the marker's floor. Evidence that does not parse is left to the evidence writer to refuse.
function standaloneCoverage(root: string, issue: string, m: StoredMarker, file: string, text: string, deps: PrepDeps): string | null {
  const floor = typeof m.review_round_floor === "number" ? m.review_round_floor : 0;
  try {
    const newest = newestRound(path.dirname(file), ["decision"]);
    if (newest <= floor) return null;
    let rounds: unknown = newest;
    try { rounds = require("./evidence-collate").parseSpecReviewComment(text).rounds_total; } catch { /* the writer refuses it */ }
    if (rounds !== newest) return null;
    const bytes = markerText(root, issue, m, deps);
    return bytes === null ? null : contentDigest(bytes);
  } catch { return null; }
}

const partFileName = (file: string, index: number): string => file.replace(/\.md$/, "") + `.part-${index}.md`;

interface PartsPlan { limit: number; parts: string[] }

// The split of the whole comment when the tracker's limit is known and the comment is over the part budget.
// A bad limit throws CommentLimitError; a comment that cannot be split throws EvidenceRefusal.
function planReviewParts(root: string, text: string): PartsPlan | null {
  const { trackerCommentLimit, splitEvidenceComment, PART_MARGIN } = require("./evidence-parts");
  const limit: number | null = trackerCommentLimit(loadConfig(root)[0]);
  if (limit === null || text.length <= limit - PART_MARGIN) return null;
  const split = splitEvidenceComment(text, limit - PART_MARGIN);
  if (!split.ok) throw new (require("./evidence-collate").EvidenceRefusal)(split.error);
  return { limit, parts: split.value };
}

function removeStalePartFiles(file: string, keep: number): void {
  const dir = path.dirname(file);
  const stem = path.basename(file).replace(/\.md$/, "");
  for (const name of fs.readdirSync(dir)) {
    const index = new RegExp(`^${stem.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\.part-([0-9]+)\\.md$`).exec(name)?.[1];
    if (index !== undefined && Number(index) > keep) fs.rmSync(path.join(dir, name), { force: true });
  }
}

function reviewPartsResult(token: string, file: string, whole: string, receipt: ReviewEvidencePart[], lengths: number[], limit: number) {
  return { token, body_path: file, sha256: sha256(whole), parts: receipt.map((p, i) => ({ part: i + 1, body_path: p.path, sha256: p.sha256, length: lengths[i] })), limit };
}

export function prepareReviewComment(root: string, issue: string, file: string, text: string, expected?: unknown, standalone = false, publish?: () => void, covers?: string) {
  const deps = defaultDeps(root);
  const work = () => {
    const m = reviewCommentMarker(root, issue, deps);
    if (expected !== undefined && JSON.stringify(m) !== JSON.stringify(expected)) throw new Error("prep marker changed during review");
    const prior = m.review_evidence;
    if (standalone && m.mode === "tracker" && isRecord(prior) && prior.kind !== "comment" && !prior.comment_id) {
      throw new Error("reviewed attachment pending: use prep attach --confirm with --reviewed-spec, --comment-id and --review-comment-id");
    }
    const coverage = standalone && m.mode === "tracker" ? standaloneCoverage(root, issue, m, file, text, deps) : null;
    if (standalone && m.mode === "tracker" && coverage === null) throw new Error(UNCOVERED);
    const plan = standalone && m.mode === "tracker" ? planReviewParts(root, text) : null;
    if (publish) publish();
    if (deps.readText(file) !== text) throw new Error("prepared review comment changed");
    if (m.mode === "git-only") return { token: "embed", body_path: file, sha256: sha256(text) };
    if (m.mode !== "tracker") throw new Error("review publication requires a tracker or git-only prep");
    const receipt: ReviewReceipt = { path: file, sha256: sha256(text) };
    if (standalone) receipt.kind = "comment";
    const covered = standalone ? coverage : covers;
    if (covered !== undefined) receipt.covers_sha256 = covered;
    const bound = standalone ? { review_state: "current", content_sha256: m.content_sha256 ?? coverage } : {};
    if (plan) {
      receipt.parts = plan.parts.map((part, i) => ({ path: partFileName(file, i + 1), sha256: sha256(part) }));
      plan.parts.forEach((part, i) => deps.writeTextAtomic(partFileName(file, i + 1), part, 0o600));
      removeStalePartFiles(file, plan.parts.length);
      const lengths = plan.parts.map((part) => part.length);
      const sameParts = isRecord(prior) && Array.isArray(prior.parts) && JSON.stringify(prior.parts.map((p: ReviewEvidencePart) => [p.path, p.sha256])) === JSON.stringify(receipt.parts.map((p) => [p.path, p.sha256]));
      if (isRecord(prior) && sameParts && prior.path === receipt.path && prior.sha256 === receipt.sha256 && prior.kind === receipt.kind) {
        if (prior.comment_id !== undefined || prior.confirmed_at !== undefined) {
          const priorParts = reviewParts(prior.parts);
          const recorded = (priorParts ?? []).map((p) => p.comment_id);
          if (priorParts === null || !validReviewReceipt(prior) || !recorded.every((id) => typeof id === "string" && id.trim()) || typeof prior.comment_id !== "string" || typeof prior.confirmed_at !== "string") throw new Error("review comment receipt is malformed");
          return { ...reviewPartsResult("posted", file, text, receipt.parts, lengths, plan.limit), comment_id: prior.comment_id, comment_ids: recorded };
        }
        return reviewPartsResult("ready-to-post-parts", file, text, receipt.parts, lengths, plan.limit);
      }
      deps.writeJsonAtomic(markerPath(root, issue), { ...m, review_evidence: receipt, ...bound });
      return reviewPartsResult("ready-to-post-parts", file, text, receipt.parts, lengths, plan.limit);
    }
    if (standalone) removeStalePartFiles(file, 0);
    if (isRecord(prior) && prior.path === receipt.path && prior.sha256 === receipt.sha256 && prior.kind === receipt.kind && prior.parts === undefined) {
      if (prior.comment_id !== undefined) {
        if (typeof prior.comment_id !== "string" || !prior.comment_id.trim() || typeof prior.confirmed_at !== "string" || !Number.isFinite(Date.parse(prior.confirmed_at))) throw new Error("review comment receipt is malformed");
        return { token: "posted", body_path: file, sha256: receipt.sha256, comment_id: prior.comment_id };
      }
      if (prior.confirmed_at !== undefined) throw new Error("review comment receipt is malformed");
      return { token: "ready-to-post", body_path: file, sha256: receipt.sha256 };
    }
    deps.writeJsonAtomic(markerPath(root, issue), { ...m, review_evidence: receipt, ...bound });
    return { token: "ready-to-post", body_path: file, sha256: receipt.sha256 };
  };
  return deps.withMarkerLock ? deps.withMarkerLock(issue, work) : work();
}

function confirmReviewParts(root: string, issue: string, m: StoredMarker, receipt: Record<string, unknown>, file: string, ids: string[], deps: PrepDeps) {
  const missing = "prepared review comment is missing or changed";
  const parts = reviewParts(receipt.parts);
  if (parts === null) throw new Error(missing);
  if (ids.length !== parts.length) throw new Error(`review comment is prepared as ${parts.length} parts: give ${parts.length} --comment-id values, one per part in part order`);
  if (receipt.path !== file || typeof receipt.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(receipt.sha256) ||
      ids.some((id) => !id.trim() || id === m.comment_id) || new Set(ids).size !== ids.length) throw new Error(missing);
  const texts: string[] = [];
  for (const part of parts) {
    let bytes: Buffer;
    try { bytes = deps.readBytes(part.path); } catch { throw new Error(missing); }
    if (sha256(bytes) !== part.sha256) throw new Error(missing);
    texts.push(bytes.toString("utf8"));
  }
  const joined = require("./evidence-parts").joinEvidenceParts(texts);
  if (!joined.ok || sha256(joined.value) !== receipt.sha256) throw new Error(missing);
  const recorded = parts.map((p) => p.comment_id);
  if (receipt.comment_id !== undefined) {
    if (recorded.some((id, i) => id !== ids[i]) || typeof receipt.confirmed_at !== "string" || !Number.isFinite(Date.parse(receipt.confirmed_at))) throw new Error("review comment receipt changed");
    return { token: "posted", comment_id: ids[0], comment_ids: ids, sha256: receipt.sha256 };
  }
  if (receipt.confirmed_at !== undefined) throw new Error("review comment receipt is malformed");
  const confirmed = { ...receipt, parts: parts.map((p, i) => ({ ...p, comment_id: ids[i] })), comment_id: ids[0], confirmed_at: deps.now() };
  deps.writeJsonAtomic(markerPath(root, issue), { ...m, review_evidence: confirmed });
  return { token: "posted", comment_id: ids[0], comment_ids: ids, sha256: receipt.sha256 };
}

export function confirmReviewComment(root: string, issue: string, file: string, commentIds: string | string[]) {
  const deps = defaultDeps(root);
  const ids = Array.isArray(commentIds) ? commentIds : [commentIds];
  const work = () => {
    const m = reviewCommentMarker(root, issue, deps);
    const receipt = m.review_evidence;
    if (m.mode === "tracker" && isRecord(receipt) && receipt.kind === "comment" && receipt.parts !== undefined && validReviewParts(receipt.parts)) {
      return confirmReviewParts(root, issue, m, receipt, file, ids, deps);
    }
    const commentId = ids[0] ?? "";
    if (ids.length !== 1) throw new Error("this review comment is one comment: give exactly one --comment-id");
    if (m.mode !== "tracker" || !isRecord(receipt) || receipt.kind !== "comment" || receipt.path !== file ||
        typeof receipt.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(receipt.sha256) || !commentId.trim() || commentId === m.comment_id ||
        sha256(deps.readBytes(file)) !== receipt.sha256) throw new Error("prepared review comment is missing or changed");
    if (receipt.comment_id !== undefined) {
      if (receipt.comment_id !== commentId || typeof receipt.confirmed_at !== "string" || !Number.isFinite(Date.parse(receipt.confirmed_at))) throw new Error("review comment receipt changed");
      return { token: "posted", comment_id: commentId, sha256: receipt.sha256 };
    }
    if (receipt.confirmed_at !== undefined) throw new Error("review comment receipt is malformed");
    deps.writeJsonAtomic(markerPath(root, issue), { ...m, review_evidence: { ...receipt, comment_id: commentId, confirmed_at: deps.now() } });
    return { token: "posted", comment_id: commentId, sha256: receipt.sha256 };
  };
  return deps.withMarkerLock ? deps.withMarkerLock(issue, work) : work();
}

export function validApprovalStage(opts: unknown): opts is NonNullable<StageMarker["approval_stage"]> {
  return isRecord(opts) && (opts.prep_mode === "interactive" || opts.prep_mode === "autonomous") &&
    typeof opts.fresh === "boolean" && typeof opts.include_body === "boolean" &&
    (opts.gate_history === null || (typeof opts.gate_history === "number" && Number.isSafeInteger(opts.gate_history) && opts.gate_history >= 0));
}

// Called after the approved decision and its proof are durable. Propagate the
// ordinary stage token; tracker acknowledgement remains a separate operation.
export function stageOnApproval(root: string, issue: string, specPath: string, gitOnly: boolean): PrepResult | undefined {
  const deps = defaultDeps(root);
  const apply = () => {
    const marker = readStagedMarker(root, issue, deps);
    const opts = marker?.approval_stage;
    if (!validApprovalStage(opts)) return undefined;
    const { admissibility_line: _, ...result } = stage({ issue, specPath, root, reviewed: true, gitOnly, mode: opts.prep_mode,
      fresh: opts.fresh, gateHistory: opts.gate_history, includeBody: opts.include_body, extractionPath: null }, deps);
    return result;
  };
  try { return deps.withMarkerLock ? deps.withMarkerLock(issue, apply) : apply(); }
  catch (e) { return errored(issue, `approval-stage-failed: ${e instanceof Error ? e.message : String(e)}`); }
}

function cmdPrep(args: string[], depsOverride?: PrepDeps): number {
  if (args[0] === "source") return captureSource(args.slice(1), depsOverride);
  if (args[0] !== "attach") return usageError([{ code: "bad-value", detail: "expected the verb attach" }], ATTACH_USAGE);
  const { values, errors } = parseArgs(args.slice(1), ATTACH_SPEC);
  if (errors.length) return usageError(errors, ATTACH_USAGE);
  const bad = (detail: string, flag?: string): number => usageError([{ code: "bad-value", flag, detail }], ATTACH_USAGE);
  const issue: string | undefined = values["--issue"];
  if (!issue) return usageError([{ code: "missing-value", detail: "--issue required" }], ATTACH_USAGE);
  if (!ISSUE_RE.test(issue)) return bad(`--issue must match ${ISSUE_RE.source}`, "--issue");
  const modes = ["--spec", "--confirm", "--park"].filter((f) => values[f] !== undefined);
  if (modes.length !== 1) return bad("exactly one of --spec, --confirm and --park is required");
  if (values["--include-body"] && !values["--json"]) return bad("--include-body requires --json");
  const stageOnly = ["--source-sha", "--stage-on-approval", "--include-body", "--mode", "--git-only", "--reviewed", "--fresh", "--gate-history", "--extraction", "--assessment"].filter((f) => values[f] !== undefined);
  if (modes[0] !== "--spec" && stageOnly.length) return bad(`${stageOnly.join(", ")} only apply with --spec`);
  if (values["--reviewed-spec"] !== undefined && (modes[0] !== "--confirm" || !values["--reviewed-spec"])) return bad("--reviewed-spec FILE requires --confirm", "--reviewed-spec");
  if (values["--review-comment-id"] !== undefined && (modes[0] !== "--confirm" || !values["--reviewed-spec"])) return bad("--review-comment-id requires --confirm --reviewed-spec", "--review-comment-id");
  if (values["--posted-comment"] !== undefined && (!values["--posted-comment"] || modes[0] !== "--confirm" || !values["--reviewed-spec"])) return bad("--posted-comment FILE requires --confirm --reviewed-spec", "--posted-comment");
  if (modes[0] !== "--confirm" && values["--comment-id"] !== undefined) return bad("--comment-id only applies with --confirm", "--comment-id");

  if (values["--source-sha"] !== undefined && !/^[a-f0-9]{64}$/.test(values["--source-sha"])) return bad("--source-sha must be a SHA256 digest", "--source-sha");
  if (values["--assessment"]) {
    try {
      const gate = require("./verification-assessment").assessmentReviewGate(values["--assessment"]);
      if (gate) { console.log(JSON.stringify({token:"needs-revision",...gate}));return 1; }
    } catch (error) { return bad(`invalid AC assessment: ${error instanceof Error ? error.message : String(error)}`, "--assessment"); }
  }
  if (values["--stage-on-approval"] && values["--reviewed"]) return bad("--stage-on-approval applies to the initial stage");
  let gateHistory: number | null = null;
  if (modes[0] === "--spec") {
    if (values["--mode"] !== "interactive" && values["--mode"] !== "autonomous") return bad("--mode must be interactive or autonomous", "--mode");
    if (values["--gate-history"] !== undefined) {
      if (!/^[0-9]+$/.test(values["--gate-history"])) return bad("--gate-history must be a non-negative integer", "--gate-history");
      gateHistory = Number(values["--gate-history"]);
    }
  }
  if (modes[0] === "--confirm" && !values["--comment-id"]) return usageError([{ code: "missing-value", flag: "--comment-id", detail: "--confirm requires --comment-id" }], ATTACH_USAGE);

  const root = path.resolve(values["--root"] || findRoot());
  const deps = depsOverride || defaultDeps(root);
  const apply = (): PrepResult => {
    if (modes[0] === "--spec") {
      return stage({ issue, ...(values["--source-sha"] ? { sourceSha: values["--source-sha"] } : {}), specPath: values["--spec"], mode: values["--mode"], gitOnly: !!values["--git-only"], stageOnApproval: !!values["--stage-on-approval"], includeBody: !!values["--include-body"], fresh: !!values["--fresh"], reviewed: !!values["--reviewed"], gateHistory, extractionPath: values["--extraction"] || null, root }, deps);
    }
    if (modes[0] === "--confirm") return confirm({ issue, commentId: values["--comment-id"], reviewedPath: values["--reviewed-spec"], reviewCommentId: values["--review-comment-id"], postedComment: values["--posted-comment"], root }, deps);
    return park({ issue, root }, deps);
  };
  const withReceipt = (): PrepResult => {
    const res = apply();
    if (!depsOverride) {
      try { finishPrepWindow(root, res, deps); }
      catch { process.stderr.write("faff prep: attachment request metrics could not be saved\n"); }
    }
    return res;
  };
  let res: PrepResult;
  try { res = deps.withMarkerLock ? deps.withMarkerLock(issue, withReceipt) : withReceipt(); } catch (e) { res = errored(issue, `unexpected: ${e && prop(e, "message") ? prop(e, "message") : e}`); }
  if (!depsOverride && !deps.env.FAFF_RUN_DIR && !deps.env.FAFF_SESSION_ID && ["attached","parked"].includes(res.token)) {
    try {
      const marker = readStagedMarker(root, issue, deps);
      if (typeof marker?.ts === "string") {
        const until = res.token === "attached" && typeof marker.attached_at === "string" ? marker.attached_at : deps.now();
        require("./run-timing").finishPrepTiming(root, issue, marker.ts, until);
      }
    } catch { process.stderr.write("faff prep: attachment timing unavailable\n"); }
  }
  emit(res, !!values["--json"]);
  return res.token === "errored" ? 2 : 0;
}

module.exports = {
  ISSUE_RE, TOKENS, fenceMask, contentDigest, validApprovalStage, stampConfidence, trackerName, stampLine, applyStamp, applyTier, applyAdmissibility, readinessBlocks, readinessFences,
  markerPath, confirmedSourcePath, prepareReviewComment, confirmReviewComment, stage, stageOnApproval, confirm, park, defaultDeps, cmdPrep,
};
