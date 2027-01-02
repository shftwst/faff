// ===========================================================================
// === region:factory — pr-open — FAFF-1416: graft Step 9b's PR opening as one command ===
//
// `faff pr open` runs the ordered PR-opening sequence graft's Step 9b used to describe in prose and
// returns one typed token for the skill to route. The order is the safety property: the review
// verdict is `pass`, the body is sanitized and checked, the anchor is minted, committed and pushed,
// and only then does `faff pr-create` open the PR. Every refusal that can be decided before the push
// is decided before the push.
//
// It composes the existing commands and changes none of them: `faff pr-create` stays the sole
// `gh pr create` path and keeps verifying a grant it did not mint; `faff events anchor`, `faff bundle
// publish`, `faff evidence write`, `faff effects declare|observe` and `faff commissaire effect
// declare|authorize|observe` are spawned as they are; the pr-body sanitizer and checker run
// in-process. Commissaire is reached only through its existing verbs. The command never writes the
// tracker: on `opened` / `already-open` it returns the In Review transition as a descriptor.
//
// Exit codes: 0 opened / already-open / no-op; 1 refused; 2 errored; 3 needs-human.
// ===========================================================================

import { existsSync, mkdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
const { atomicWriteJSON } = require("./spec-review-pin");
const { withFileLock } = require("./fs-lock");

import { createHash } from "node:crypto";
const fs: FsApi = require("node:fs");
const os: OsApi = require("node:os");
const path: PathApi = require("node:path");
const childProcess: ChildProcessApi = require("node:child_process");

// --- Typed views of the modules this command composes (no casts: the annotation types `require`). ---

interface FsApi {
  readFileSync(file: string | number, encoding: "utf8"): string;
  writeFileSync(file: string, data: string): void;
  unlinkSync(file: string): void;
  mkdtempSync(prefix: string): string;
  rmSync(file: string, opts: { recursive?: boolean; force?: boolean }): void;
}
interface OsApi { tmpdir(): string }
interface PathApi {
  basename(p: string): string;
  join(...parts: string[]): string;
  resolve(...parts: string[]): string;
}
interface SpawnSyncResult { status: number | null; stdout: string | null; stderr: string | null; error?: Error | undefined }
interface ChildProcessApi {
  spawnSync(cmd: string, args: string[], opts: { cwd?: string; input?: string; encoding: "utf8"; timeout?: number; env?: NodeJS.ProcessEnv }): SpawnSyncResult;
}
interface ParsedArgs { values: { [flag: string]: unknown }; positionals: string[]; errors: unknown[] }
interface ArgvApi {
  parseArgs(argv: string[], spec: unknown): ParsedArgs;
  usageError(errors: unknown[], usage: string): number;
}
interface GhApi { runGh(args: string[], opts: { timeout?: number }): SpawnSyncResult }
interface FloorApi {
  readReviewVerdict(runDir: string, issue: string, options: { forPublication: true }): string;
  readReviewState(runDir: string, issue: string, options: { forPublication: true }): { lines: string[] };
  resolveUnattended(level: string, cfg: unknown): boolean;
}
interface SharedInfraApi { mainWorktreeRoot(root: string): string | null }
interface ConfigApi { loadConfig(root: string): unknown[] }
type PrReferenceOptions = { closing?: boolean; deliveryScopeSha256?: string };
interface PrBodyApi {
  sanitizePrBody(body: string, target: string, options?: PrReferenceOptions): string;
  checkPrBody(body: string, target: string, options?: PrReferenceOptions): { ok: boolean; violations: unknown[] };
}
interface EvidenceApi {
  renderDeliveryScopeDocument(scope: unknown): string;
  renderAcChecklistDocument(doc: unknown, issue: string, ratification?: { checklistBytes: Buffer; fileBytes: Buffer | null; eventsBytes: Buffer | null }): { block: string } | { refused: string[] };
}
interface EventsApi { validateAnchorGenesis(runDir: string): { valid: boolean; code?: string | undefined } }
interface TrustContext { transport: string; base_ref: string }
interface EffectsApi {
  makeTrustContext(opts: { transport: string; repo_dir: string; base_ref: string; resolve_slug: boolean }): TrustContext;
  resolvePrCreateGrantDetail(runDir: string, issue: string, base: string, ctx: TrustContext): { state: string };
}
interface MergeAuthorizeApi {
  deriveGrantInputs(runDir: string, issue: string, at: { cwd: string; repo: string | null; headSha: string }): GrantInputs;
}

const { evidenceSection }: { evidenceSection(text: string): string | null } = require("./evidence-collate");
const argvApi: ArgvApi = require("./argv");
const ghApi: GhApi = require("./merge-gate-gh");
const floorApi: FloorApi = require("./merge-gate-floor");
const sharedInfraApi: SharedInfraApi = require("./shared-infra");
const prBodyApi: PrBodyApi = require("./pr-body");
const eventsApi: EventsApi = require("./events");
const effectsApi: EffectsApi = require("./merge-gate-effects");
const mergeAuthorizeApi: MergeAuthorizeApi = require("./merge-authorize");

const FAFF_BIN: string = path.resolve(__dirname, "..", "faff");

// --- Types ---------------------------------------------------------------------------------------

export type PrOpenToken = "opened" | "already-open" | "no-op" | "refused" | "needs-human" | "errored";
export type Spawned = { status: number | null; stdout: string; stderr: string; timedOut: boolean };
export type GrantInputs = { level: string; attended: boolean; holdout: string };
export type TrackerTransition = {
  to: "In Review";
  governed: boolean;
  effect: { kind: "tracker-write"; target: string; reversible: true };
};
export type PrOpenResult = {
  token: PrOpenToken;
  exit: number;
  pr_url?: string;
  pr_number?: number;
  head_sha?: string;
  anchor_dest?: string;
  cause?: string;
  blockers?: string[];
  warnings: string[];
  governed?: boolean;
  tracker_transition?: TrackerTransition;
};
export type PrOpenOptions = {
  runDir: string;
  issue: string;
  base: string;
  title: string;
  bodyFile: string;
  appendAcChecklist?: boolean;
  specReviewEvidence: string | null;
  specReviewFallback?: string | null;
};

// Every effect the command has goes through one of these, so a test can drive the whole sequence
// and record each call in order.
export type PrOpenDeps = {
  git: (args: string[]) => Spawned;
  gh: (args: string[]) => Spawned;
  faff: (args: string[], input: string | null, timeoutMs: number) => Spawned;
  readReviewVerdict: (runDir: string, issue: string) => string;
  // One line per blocking review finding, for the refusal when the verdict is not a standing pass.
  reviewBlockers?: (runDir: string, issue: string) => string[];
  sanitize: (draft: string, issue: string, options?: PrReferenceOptions) => string;
  check: (body: string, issue: string, options?: PrReferenceOptions) => { ok: boolean; violations: unknown[] };
  validateAnchorGenesis: (runDir: string) => { valid: boolean; code?: string | undefined };
  prCreateGrantState: (runDir: string, issue: string, base: string) => string;
  deriveInputs: (runDir: string, issue: string, headSha: string) => GrantInputs;
  readFile: (file: string) => string | null;
  writeTemp: (content: string) => string;
  removeFile: (file: string) => void;
  // FAFF-1476. The human-only-acs mint runs only when a caller supplies both `removeStale` and
  // `mainCheckout`; `defaultDeps` supplies both. `removeStale` deletes any file (unlike `removeFile`).
  removeStale?: (file: string) => void;
  mainCheckout?: () => string | null;
  // The unattended fact for a level, from the config of the main checkout. Defaults to the real one.
  unattendedFor?: (level: string, mainRoot: string) => boolean;
  adrReadiness?: (base: string, issue: string) => string | null;
  verifyPrNarrative?: (runDir: string, issue: string, body: string | null, published: boolean, anchorDest?: string) => string | null;
  needsPrNarrative?: (runDir: string, issue: string) => boolean;
  referenceOptions?: (runDir: string, issue: string) => PrReferenceOptions;
};

type OpenPr = { number: number | null; url: string | null; baseRefName: string | null; headRefOid: string | null; body: string | null };

const STATUS_TIMEOUT_MS = 30 * 1000;
const DEFAULT_TIMEOUT_MS = 120 * 1000;
// The same issue-id shape `faff pr-create` accepts.
const ISSUE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const PR_OPEN_SPEC = {
  flags: {
    "--run-dir": { arity: 1 }, "--issue": { arity: 1 }, "--base": { arity: 1 }, "--title": { arity: 1 },
    "--body-file": { arity: 1 }, "--checkpoint": { arity: 0 }, "--append-ac-checklist": { arity: 0 }, "--spec-review-evidence": { arity: 1 }, "--spec-review-fallback": { arity: 1 }, "--json": { arity: 0 },
  },
};
const HUMAN_ONLY_ACS = "human-only-acs.json";
const LEVELS: readonly string[] = ["L1", "L2", "L3", "L4"];
const PR_OPEN_USAGE = "usage: faff pr open --run-dir DIR --issue ID --base BRANCH --title T --body-file FILE [--checkpoint] [--append-ac-checklist] [--spec-review-evidence FILE] [--spec-review-fallback SPEC] [--json]";

// --- Helpers ---------------------------------------------------------------------------------------

function isRecord(v: unknown): v is { [k: string]: unknown } {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
function str(v: unknown): string | null { return typeof v === "string" && v !== "" ? v : null; }
function firstLine(s: string): string { return (s.trim().split("\n")[0] ?? "").trim(); }
function lastJson(stdout: string): unknown {
  const lines = stdout.trim().split("\n");
  try { return JSON.parse(lines[lines.length - 1] ?? ""); } catch { return null; }
}
function prNumberFromUrl(url: string): number | null {
  const m = /\/pull\/(\d+)\b/.exec(url);
  return m && m[1] !== undefined ? Number(m[1]) : null;
}

function transition(issue: string, governed: boolean): TrackerTransition {
  return { to: "In Review", governed, effect: { kind: "tracker-write", target: `${issue}:In Progress->In Review`, reversible: true } };
}

// The governed-run check graft defines: exactly one JSON object with a boolean `governed`, within
// 30 seconds, else a fault. The cause names the exit code, `timeout` or `unparseable output`, never
// the call's stderr text.
function governedCheck(r: Spawned): { governed: boolean } | { fault: string } {
  if (r.timedOut) return { fault: "timeout" };
  if (r.status !== 0) return { fault: `exit ${r.status === null ? "null" : String(r.status)}` };
  let parsed: unknown;
  try { parsed = JSON.parse(r.stdout.trim()); } catch { return { fault: "unparseable output" }; }
  if (!isRecord(parsed) || typeof parsed["governed"] !== "boolean") return { fault: "unparseable output" };
  return { governed: parsed["governed"] };
}

function parseOpenPrs(stdout: string): OpenPr[] | null {
  let parsed: unknown;
  try { parsed = JSON.parse(stdout.trim() === "" ? "null" : stdout); } catch { return null; }
  if (!Array.isArray(parsed)) return null;
  const out: OpenPr[] = [];
  for (const e of parsed) {
    if (!isRecord(e)) return null;
    const n = e["number"];
    out.push({ number: typeof n === "number" ? n : null, url: str(e["url"]), baseRefName: str(e["baseRefName"]), headRefOid: str(e["headRefOid"]), body: str(e["body"]) });
  }
  return out;
}

// `faff events anchor` exit 3 is a refusal; classify it by the fixed stderr prefix and the exported
// read-only genesis validator, never by free text. A refusal it cannot classify fails closed to
// genesis-invalid.
const SCHEMA_REFUSAL_RE = /^faff events anchor: (schema-unavailable|schema-check-error|unschemaed-file|schema-mismatch|anchor-shrink)\b/;

function anchorRefusalCode(stderr: string, runDir: string, deps: PrOpenDeps): string {
  const lines = stderr.split("\n");
  if (lines.some((l) => l.startsWith("faff events anchor: floor-incomplete"))) return "floor-incomplete";
  if (lines.some((l) => SCHEMA_REFUSAL_RE.test(l))) return "schema-refused";
  let code: string | undefined;
  try { code = deps.validateAnchorGenesis(runDir).code; } catch { code = undefined; }
  return code === "no-events" || code === "genesis-invalid" ? code : "genesis-invalid";
}

function anchorCauseText(code: string, runDir: string): string {
  if (code === "floor-incomplete") return `anchor-floor-incomplete: ${runDir} lacks a required merge-floor file (ac-checklist.json or review-verdict.json); a build-evidence defect, not a provisioning fault`;
  if (code === "schema-refused") return `anchor-schema-refused: ${runDir} staged an anchor that fails its evidence schema; a build-evidence defect, re-run the writer for the named file then \`faff events anchor --check\``;
  if (code === "no-events") return `anchor-no-events: ${runDir} has no events.jsonl; a provisioning fault, re-mint the run dir`;
  return `anchor-genesis-invalid: ${runDir} has no valid genesis chain; a provisioning fault, re-mint the run dir`;
}

// --- The human-only-acs mint (FAFF-1476) --------------------------------------------------------------

type MintFault = { fault: string };

// Clears both copies first so a fault leaves neither in place, then derives the human-only set from the
// main-checkout captured spec (never the worktree copy) and has the evidence writer freeze it. Returns a
// warning for a fault and null on success; a fault never refuses the PR.
function mintHumanOnlyAcs(runDir: string, issue: string, dest: string, deps: PrOpenDeps, removeStale: (file: string) => void, mainCheckout: () => string | null): string | null {
  const destFile = `${dest}${HUMAN_ONLY_ACS}`;
  const runFile = path.join(runDir, issue, HUMAN_ONLY_ACS);
  const unminted = (why: string): string => `${HUMAN_ONLY_ACS} not minted: ${why}`;

  const removed = deps.git(["rm", "-f", "--ignore-unmatch", "--quiet", "--", destFile]);
  removeStale(destFile);
  removeStale(runFile);
  if (removed.status !== 0) return unminted(`git rm exited ${String(removed.status)}: ${firstLine(removed.stderr)}`);

  const mainRoot = mainCheckout();
  if (mainRoot === null) return unminted("main checkout not resolved");
  const captured = path.join(mainRoot, ".faff", "graft", issue, "captured-spec.md");
  if (deps.readFile(captured) === null) return unminted("captured spec unreadable");

  const classified = deps.faff(["dod", "classify", "--spec", captured, "--issue", issue, "--json"], null, DEFAULT_TIMEOUT_MS);
  if (classified.status !== 0) return unminted(`faff dod classify exited ${String(classified.status)}: ${firstLine(classified.stderr)}`);
  const ids = humanOnlyIds(classified.stdout);
  if ("fault" in ids) return unminted(ids.fault);

  const level = ledgerLevel(deps.readFile(path.join(runDir, "run-ledger.json")));
  if (level === null) return unminted("run-ledger level unreadable or not L1 to L4");
  const unattended = (deps.unattendedFor ?? defaultUnattendedFor)(level, mainRoot);

  const written = deps.faff(["evidence", "write", "human-only-acs", "--run-dir", runDir, "--issue", issue], JSON.stringify({ issue, level, unattended, human_only: ids.ids }), DEFAULT_TIMEOUT_MS);
  if (written.status !== 0) {
    removeStale(runFile);
    return unminted(`faff evidence write human-only-acs exited ${String(written.status)}: ${firstLine(written.stderr)}`);
  }
  return null;
}

function humanOnlyIds(stdout: string): { ids: string[] } | MintFault {
  let parsed: unknown;
  try { parsed = JSON.parse(stdout); } catch { return { fault: "faff dod classify printed unparseable output" }; }
  const rows = isRecord(parsed) ? parsed["criteria"] : null;
  if (!Array.isArray(rows)) return { fault: "faff dod classify printed no criteria" };
  const ids: string[] = [];
  for (const row of rows) {
    if (!isRecord(row) || row["source"] !== "done" || row["human_only"] !== true) continue;
    const id = str(row["ac_id"]);
    if (id === null) return { fault: "a human-only criterion has no ac_id" };
    if (typeof row["text"] !== "string" || !String(row["text"]).trim()) return { fault: "a human-only criterion has no source text" };
    if (require("./ac-verification-policy").criterionPolicy(String(row["text"] ?? ""), true).human_deferral_allowed) ids.push(id);
  }
  return { ids };
}

function ledgerLevel(raw: string | null): string | null {
  if (raw === null) return null;
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return null; }
  const level = isRecord(parsed) ? parsed["level"] : null;
  return typeof level === "string" && LEVELS.includes(level) ? level : null;
}

function defaultUnattendedFor(level: string, mainRoot: string): boolean {
  const configApi: ConfigApi = require("./config"); // lazy: the config module is large and only this step needs it
  return floorApi.resolveUnattended(level, configApi.loadConfig(mainRoot)[0]);
}

// --- The sequence ------------------------------------------------------------------------------------

function runPrOpen(opts: PrOpenOptions, deps: PrOpenDeps): PrOpenResult {
  const { runDir, issue, base, title } = opts;
  const warnings: string[] = [];
  const done = (r: Omit<PrOpenResult, "warnings">): PrOpenResult => ({ ...r, warnings });
  const errored = (cause: string): PrOpenResult => done({ token: "errored", exit: 2, cause });

  // 1. Parse and validate.
  if (runDir === "" || issue === "" || base === "" || title === "" || opts.bodyFile === "") return errored("usage: --run-dir, --issue, --base, --title and --body-file are required");
  if (!ISSUE_RE.test(issue) || issue.includes("..")) return errored(`usage: --issue ${JSON.stringify(issue)} is not a valid issue id`);
  const draft = deps.readFile(opts.bodyFile);
  if (draft === null) return errored(`unreadable input: cannot read --body-file ${opts.bodyFile}`);

  // 2. Git-only: no pushable remote, no PR to open.
  const remotes = deps.git(["remote"]);
  if (remotes.status === 0 && remotes.stdout.trim() === "") return done({ token: "no-op", exit: 0, cause: "git-only (no remote): no PR to open" });

  if (opts.appendAcChecklist && /^ {0,3}##[ \t]+Acceptance Criteria[ \t#]*$/im.test(draft)) {
    return done({ token: "refused", exit: 1, cause: "body-unsafe", blockers: ["omit the Acceptance Criteria section when using --append-ac-checklist"] });
  }

  if (opts.appendAcChecklist && /^ {0,3}##[ \t]+Exceptions[ \t#]*$/im.test(draft)) {
    return done({ token: "refused", exit: 1, cause: "body-unsafe", blockers: ["omit the Exceptions section when using --append-ac-checklist"] });
  }

  // 3. Branch check.
  const branchR = deps.git(["rev-parse", "--abbrev-ref", "HEAD"]);
  const branch = branchR.status === 0 ? branchR.stdout.trim() : "";
  if (branch === "" || branch === "HEAD" || branch === base || branch.startsWith("-")) {
    return errored(`wrong-branch: HEAD is ${JSON.stringify(branch || "unresolved")}; run from the feature branch, never ${base}`);
  }

  // 4. Review precondition.
  const review = deps.readReviewVerdict(runDir, issue);
  if (review !== "pass") {
    return done({ token: "refused", exit: 1, cause: "review-not-pass", blockers: [
      `review verdict is ${review}. A pass must satisfy the final review contract and match the recorded rounds or judge admission.`,
      ...(deps.reviewBlockers?.(runDir, issue) ?? []),
    ] });
  }

  try {
    const pending = deps.adrReadiness?.(base, issue);
    if (pending) return done({ token: "refused", exit: 1, cause: "adr-finalization-required", blockers: [pending] });
  } catch (error) {
    return errored(`ADR readiness check failed: ${error instanceof Error ? error.message : String(error)}`);
  }
  let referenceOptions: PrReferenceOptions = {};
  try { referenceOptions = deps.referenceOptions?.(runDir, issue) ?? {}; }
  catch (error) { return done({ token: "refused", exit: 1, cause: "delivery-scope-invalid", blockers: [error instanceof Error ? error.message : "delivery scope could not be verified"] }); }

  let narrative = draft.trimEnd();
  let needsNarrative = false;
  try {
    if (deps.verifyPrNarrative) narrative = deps.sanitize(draft, issue, referenceOptions).trimEnd();
    needsNarrative = deps.needsPrNarrative?.(runDir, issue) === true;
    const fault = deps.verifyPrNarrative?.(runDir, issue, narrative, false);
    if (fault) return done({ token: "refused", exit: 1, cause: "pr-content-evidence-stale", blockers: [fault] });
  } catch { return errored("PR narrative evidence could not be verified"); }

  // 5. Governed-run check.
  const status = governedCheck(deps.faff(["commissaire", "contract", "status", "--run-dir", runDir], null, STATUS_TIMEOUT_MS));
  if ("fault" in status) return done({ token: "needs-human", exit: 3, cause: `commissaire-status-failed: ${status.fault}` });
  const governed = status.governed;
  const runId = path.basename(runDir.replace(/[\\/]+$/, ""));
  const dest = `.faff/anchors/${runId}/${issue}/`;

  // 6. The spec-review evidence floor file (best-effort).
  const evidenceFile = opts.specReviewEvidence ?? opts.specReviewFallback;
  if (evidenceFile) {
    const evidence = deps.readFile(evidenceFile);
    if (evidence === null) warnings.push(`spec-review evidence ${evidenceFile} is unreadable; no spec-review-verdict.json written`);
    else if (opts.specReviewEvidence != null || evidenceSection(evidence) !== null) {
      const w = deps.faff(["evidence", "write", "spec-review-verdict", "--run-dir", runDir, "--issue", issue], evidence, DEFAULT_TIMEOUT_MS);
      if (w.status !== 0) warnings.push(`faff evidence write spec-review-verdict exited ${String(w.status)}: ${firstLine(w.stderr)}`);
    }
  }

  // 7-18 own the safe-body temp file; the finally deletes it on every path that created it.
  let safeFile: string | null = null;
  function prepareBody(body: string): PrOpenResult | null {
    let safeBytes: string | null = null;
    try {
      safeFile = deps.writeTemp(deps.sanitize(body, issue, referenceOptions));
      safeBytes = deps.readFile(safeFile);
    } catch (e) {
      return done({ token: "refused", exit: 1, cause: "body-unsafe", blockers: [`pr-body sanitize failed: ${e instanceof Error ? e.message : String(e)}`] });
    }
    if (safeBytes === null) return done({ token: "refused", exit: 1, cause: "body-unsafe", blockers: ["the sanitized body could not be read back"] });
    let checked: { ok: boolean; violations: unknown[] };
    try { checked = deps.check(safeBytes, issue, referenceOptions); } catch (e) {
      return done({ token: "refused", exit: 1, cause: "body-unsafe", blockers: [`pr-body check failed: ${e instanceof Error ? e.message : String(e)}`] });
    }
    if (!checked.ok) return done({ token: "refused", exit: 1, cause: "body-unsafe", blockers: [`pr-body check: ${JSON.stringify(checked.violations)}`] });
    return null;
  }
  try {
    // Check the supplied draft before touching the anchor.
    const draftRefusal = prepareBody(draft);
    if (draftRefusal) return draftRefusal;

    // 8. The existing PR, before anything outward.
    const list = deps.gh(["pr", "list", "--head", branch, "--state", "open", "--json", "number,url,baseRefName,headRefOid,body"]);
    const prs = list.status === 0 ? parseOpenPrs(list.stdout) : null;
    if (prs === null) return errored(`gh-unavailable: gh pr list ${list.status === 0 ? "printed unparseable output" : `exited ${String(list.status)}`}`);
    const otherBase = prs.filter((p) => p.baseRefName !== base);
    if (otherBase.length) {
      return done({ token: "refused", exit: 1, cause: "open-pr-other-base", blockers: otherBase.map((p) => `open PR ${p.url ?? `#${String(p.number)}`} targets ${p.baseRefName ?? "an unknown base"}, not ${base}`), governed });
    }
    const existing = prs[0] ?? null;
    if (existing && referenceOptions.closing === false) {
      let checked: {ok: boolean; violations: unknown[]};
      try { checked = existing.body === null ? {ok:false,violations:[]} : deps.check(existing.body, issue, referenceOptions); }
      catch { checked = {ok:false,violations:[]}; }
      if (!checked.ok) return done({token:"refused",exit:1,cause:"scoped-pr-closing-reference",blockers:["a scoped PR must have exactly one final Related to reference and no closing target; update its published body before continuing"]});
    }
    if (existing && needsNarrative) {
      const fault = deps.verifyPrNarrative?.(runDir, issue, existing.body, true);
      if (fault) return done({ token: "refused", exit: 1, cause: "pr-content-evidence-stale", blockers: [fault] });
    }
    if (existing !== null && governed && deps.prCreateGrantState(runDir, issue, base) !== "valid-grant") {
      return done({ token: "needs-human", exit: 3, cause: `already-open-ungranted: open PR ${existing.url ?? `#${String(existing.number)}`} has no valid pr-create grant on this governed run`, governed });
    }
    const existingFields = (): { pr_url?: string; pr_number?: number } => {
      const out: { pr_url?: string; pr_number?: number } = {};
      if (existing !== null && existing.url !== null) out.pr_url = existing.url;
      const n = existing === null ? null : existing.number ?? (existing.url !== null ? prNumberFromUrl(existing.url) : null);
      if (n !== null) out.pr_number = n;
      return out;
    };

    // 9. Already anchored: nothing changed since the head was anchored and pushed.
    const headBefore = deps.git(["rev-parse", "HEAD"]);
    const localHead = headBefore.status === 0 ? headBefore.stdout.trim() : "";
    if (existing !== null && localHead !== "" && existing.headRefOid === localHead) {
      const tree = deps.git(["ls-tree", "HEAD", "--", dest]);
      if (tree.status === 0 && tree.stdout.trim() !== "") {
        return done({ token: "already-open", exit: 0, ...existingFields(), head_sha: localHead, anchor_dest: dest, governed, tracker_transition: transition(issue, governed) });
      }
    }

    // 9b. Mint human-only-acs.json, after the already-open return so an unchanged head mints nothing.
    if (deps.removeStale !== undefined && deps.mainCheckout !== undefined) {
      let fault: string | null;
      try { fault = mintHumanOnlyAcs(runDir, issue, dest, deps, deps.removeStale, deps.mainCheckout); } catch (e) {
        fault = `${HUMAN_ONLY_ACS} not minted: ${e instanceof Error ? e.message : String(e)}`;
        try { deps.removeStale(path.join(runDir, issue, HUMAN_ONLY_ACS)); deps.removeStale(`${dest}${HUMAN_ONLY_ACS}`); } catch { /* best-effort */ }
      }
      if (fault !== null) warnings.push(fault);
    }

    // 10. Anchor.
    const anchor = deps.faff(["events", "anchor", "--run-dir", runDir, "--issue", issue, "--dest", dest], null, DEFAULT_TIMEOUT_MS);
    if (anchor.status === 3) {
      const code = anchorRefusalCode(anchor.stderr, runDir, deps);
      return done({ token: "needs-human", exit: 3, cause: anchorCauseText(code, runDir), governed });
    }
    if (anchor.status !== 0) return errored(`anchor CLI error: faff events anchor exited ${String(anchor.status)}: ${firstLine(anchor.stderr)}`);
    for (const l of anchor.stderr.split("\n")) if (l.includes("evidence-schema warn-only")) warnings.push(l.trim());

    // 11. Anchor commit. Only an empty stage skips the commit; every other failure stops here.
    const add = deps.git(["add", "--", dest]);
    if (add.status !== 0) return errored(`commit failure: git add exited ${String(add.status)}: ${firstLine(add.stderr)}`);
    const staged = deps.git(["diff", "--cached", "--quiet", "--", dest]);
    if (staged.status === 1) {
      const commit = deps.git(["commit", "-m", `chore(${issue}): anchor run evidence`, "--", dest]);
      if (commit.status !== 0) return errored(`commit failure: git commit exited ${String(commit.status)}: ${firstLine(commit.stderr || commit.stdout)}`);
    } else if (staged.status !== 0) {
      return errored(`commit failure: git diff --cached exited ${String(staged.status)}: ${firstLine(staged.stderr)}`);
    }

    if (opts.appendAcChecklist && existing === null) {
      // Use the blob from the anchor commit. A concurrent run-dir write or a hook
      // that edited the worktree after committing cannot change what the PR displays.
      const blob = deps.git(["show", `HEAD:${dest}ac-checklist.json`]);
      if (blob.status !== 0) return errored("cannot read the committed acceptance checklist");
      try {
        const evidence: EvidenceApi = require("./evidence");
        const anchored = (name: string): Buffer | null => {
          const blobFile = deps.git(["show", `HEAD:${dest}${name}`]);
          return blobFile.status === 0 ? Buffer.from(blobFile.stdout, "utf8") : null;
        };
        const rendered = evidence.renderAcChecklistDocument(JSON.parse(blob.stdout), issue, {
          checklistBytes: Buffer.from(blob.stdout, "utf8"), fileBytes: anchored("ac-exception-ratification.json"), eventsBytes: anchored("events.jsonl"),
        });
        if ("refused" in rendered) return done({ token: "refused", exit: 1, cause: "ac-checklist-invalid", blockers: rendered.refused });
        let deferred = "";
        if (referenceOptions.closing === false) {
          const scopeBlob = deps.git(["show", `HEAD:${dest}delivery-scope.json`]);
          if (scopeBlob.status !== 0 || !referenceOptions.deliveryScopeSha256 ||
              createHash("sha256").update(scopeBlob.stdout).digest("hex") !== referenceOptions.deliveryScopeSha256) {
            return done({token:"refused",exit:1,cause:"delivery-scope-invalid",blockers:["committed delivery scope differs from the verified live receipt"]});
          }
          const doc: unknown = JSON.parse(blob.stdout);
          if (!isRecord(doc) || doc['delivery_scope_sha256'] !== referenceOptions.deliveryScopeSha256) {
            return done({token:"refused",exit:1,cause:"delivery-scope-invalid",blockers:["committed checklist differs from the verified delivery receipt"]});
          }
          deferred = evidence.renderDeliveryScopeDocument(JSON.parse(scopeBlob.stdout));
        }
        const bodyRefusal = prepareBody(`${draft.trimEnd()}\n\n${rendered.block}${deferred}`);
        if (bodyRefusal) return bodyRefusal;
      } catch (e) {
        return errored(`cannot render the committed acceptance checklist: ${e instanceof Error ? e.message : String(e)}`);
      }
    }

    try {
      const fault = deps.verifyPrNarrative?.(runDir, issue, narrative, false, dest);
      if (fault) return done({ token: "refused", exit: 1, cause: "pr-content-evidence-stale", blockers: [fault] });
    } catch { return errored("committed PR narrative evidence could not be verified"); }

    // 12. Push, bracketed on a governed run.
    const pushEffect = JSON.stringify([{ kind: "push", target: branch, reversible: true }]);
    if (governed) {
      const d = deps.faff(["effects", "declare", "--run", runId, "--issue", issue, "--step", "push"], pushEffect, DEFAULT_TIMEOUT_MS);
      if (d.status !== 0) warnings.push(`faff effects declare (push) exited ${String(d.status)}: ${firstLine(d.stderr)}`);
    }
    const push = deps.git(["push", "origin", `refs/heads/${branch}:refs/heads/${branch}`]);
    if (push.status !== 0) return errored(`push failure: git push exited ${String(push.status)}: ${firstLine(push.stderr)}`);
    if (governed) {
      const o = deps.faff(["effects", "observe", "--run", runId, "--issue", issue, "--step", "push"], pushEffect, DEFAULT_TIMEOUT_MS);
      if (o.status !== 0) warnings.push(`faff effects observe (push) exited ${String(o.status)}: ${firstLine(o.stderr)}`);
    }
    const headAfter = deps.git(["rev-parse", "HEAD"]);
    const head = headAfter.status === 0 ? headAfter.stdout.trim() : localHead;

    // 13. Bundle (best-effort).
    const bundle = deps.faff(["bundle", "publish", "--run-dir", runDir, "--boundary-kind", "issue-merge-floor", "--boundary-key", issue], null, DEFAULT_TIMEOUT_MS);
    if (bundle.status !== 0 || /store_unavailable/.test(bundle.stdout + bundle.stderr)) {
      warnings.push(`faff bundle publish did not publish (exit ${String(bundle.status)}): ${firstLine(bundle.stderr || bundle.stdout)}`);
    }

    // 14. The push updated an existing PR.
    if (existing !== null) {
      return done({ token: "already-open", exit: 0, ...existingFields(), head_sha: head, anchor_dest: dest, governed, tracker_transition: transition(issue, governed) });
    }

    // 15. The governed pr-create producer half.
    const createEffect = { kind: "pr-create", target: base };
    const facadeArgs = (verb: string): string[] => ["commissaire", "effect", verb, "--run-dir", runDir, "--producer", runId, "--unit-id", issue, "--step", "pr-create"];
    if (governed) {
      let inputs: GrantInputs;
      try { inputs = deps.deriveInputs(runDir, issue, head); } catch (e) {
        return done({ token: "needs-human", exit: 3, cause: `pr-create-denied: grant inputs could not be established: ${e instanceof Error ? e.message : String(e)}`, head_sha: head, anchor_dest: dest, governed });
      }
      const d = deps.faff(facadeArgs("declare"), JSON.stringify([{ ...createEffect, reversible: true }]), DEFAULT_TIMEOUT_MS);
      if (d.status !== 0) return done({ token: "needs-human", exit: 3, cause: `pr-create-denied: commissaire effect declare exited ${String(d.status)}`, head_sha: head, anchor_dest: dest, governed });
      const a = deps.faff([...facadeArgs("authorize"), "--level", inputs.level], JSON.stringify({ effect: createEffect, level: inputs.level, attended: inputs.attended, holdout: inputs.holdout }), DEFAULT_TIMEOUT_MS);
      const verdict = a.status === 0 ? lastJson(a.stdout) : null;
      if (!isRecord(verdict) || verdict["verdict"] !== "grant") {
        const why = a.status !== 0 ? `authorize exited ${String(a.status)}` : !isRecord(verdict) ? "authorize printed no verdict" : `verdict ${String(verdict["verdict"])}${str(verdict["reason"]) ? ` (${String(verdict["reason"])})` : ""}`;
        return done({ token: "needs-human", exit: 3, cause: `pr-create-denied: ${why}`, head_sha: head, anchor_dest: dest, governed });
      }
    }

    // 16. Open.
    if (safeFile === null) return errored("missing checked PR body");
    const create = deps.faff(["pr-create", "--run-dir", runDir, "--issue", issue, "--base", base, "--body-file", safeFile, "--title", title, "--json"], null, DEFAULT_TIMEOUT_MS);
    const created = lastJson(create.stdout);
    const createdVerdict = isRecord(created) ? created["verdict"] : null;
    if (create.status === 0 && createdVerdict === "no-op") return done({ token: "no-op", exit: 0, cause: "faff pr-create: git-only (no remote)", governed });
    if (create.status !== 0 || createdVerdict !== "opened" || !isRecord(created)) {
      const blockers = isRecord(created) && Array.isArray(created["blockers"]) ? created["blockers"].map((b) => String(b)) : [firstLine(create.stderr) || `faff pr-create exited ${String(create.status)}`];
      return done({ token: "refused", exit: 1, cause: "pr-create-refused", blockers, head_sha: head, anchor_dest: dest, governed });
    }
    const url = str(created["pr_url"]);

    // 17. Observe (governed).
    if (governed) {
      const o = deps.faff(facadeArgs("observe"), JSON.stringify([{ ...createEffect, reversible: true }]), DEFAULT_TIMEOUT_MS);
      if (o.status !== 0) warnings.push(`faff commissaire effect observe (pr-create) exited ${String(o.status)}: ${firstLine(o.stderr)}`);
    }

    // 18. Emit.
    const result: Omit<PrOpenResult, "warnings"> = { token: "opened", exit: 0, head_sha: head, anchor_dest: dest, governed, tracker_transition: transition(issue, governed) };
    if (url !== null) {
      result.pr_url = url;
      const n = prNumberFromUrl(url);
      if (n !== null) result.pr_number = n;
    }
    return done(result);
  } finally {
    if (safeFile !== null) deps.removeFile(safeFile);
  }
}

// --- Real dependencies -------------------------------------------------------------------------------

function spawned(r: SpawnSyncResult): Spawned {
  const timedOut = r.error !== undefined && /ETIMEDOUT/.test(String(r.error.message));
  return { status: r.error !== undefined ? null : r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? (r.error ? r.error.message : ""), timedOut };
}

function defaultDeps(cwd: string): PrOpenDeps {
  let tmpDir: string | null = null;
  return {
    adrReadiness: (base, issue) => {
      const adr: { adrReadiness(root: string, base: string, issue: string): string | null } = require('./adr-finalize');
      return adr.adrReadiness(cwd, base, issue);
    },
    referenceOptions: (runDir, issue) => {
      const unit = path.join(runDir, issue);
      const { readLeafNoFollow } = require('./leaf-read');
      const checklistLeaf = readLeafNoFollow(path.join(unit, 'ac-checklist.json'));
      const scopeLeaf = readLeafNoFollow(path.join(unit, 'delivery-scope.json'));
      let checklist: unknown = null;
      if (checklistLeaf.kind === 'regular') {
        try { checklist = JSON.parse(checklistLeaf.bytes.toString('utf8')); } catch { /* A scoped receipt refuses malformed evidence below. */ }
      }
      const scoped = isRecord(checklist) && (checklist['delivery_id'] !== undefined || checklist['delivery_scope_sha256'] !== undefined);
      const observed = childProcess.spawnSync('git', ['rev-parse', '--verify', 'HEAD'], {cwd,encoding:'utf8'});
      if (observed.status !== 0 || !observed.stdout) throw Error('delivery scope requires an observed Git head');
      const faults: string[] = require('./delivery-scope-reader').readDeliveryScopeAgainstSpec(unit, isRecord(checklist) ? checklist : {}, issue, {cwd,headSha:observed.stdout.trim()});
      if (faults.length) throw Error(faults.join('; '));
      if (scopeLeaf.kind === 'absent' && !scoped) return {};
      if (!isRecord(checklist) || scopeLeaf.kind !== "regular") throw Error('delivery scope requires a readable AC checklist and receipt');
      return {closing:false,deliveryScopeSha256:createHash("sha256").update(scopeLeaf.bytes).digest("hex")};
    },
    needsPrNarrative: (runDir, issue) => {
      try { return require("./pr-narrative-evidence").needsPrNarrativeProof(JSON.parse(fs.readFileSync(path.join(runDir, issue, "ac-checklist.json"), "utf8"))); }
      catch { return false; }
    },
    verifyPrNarrative: (runDir, issue, body, published, anchorDest) => {
      const read = (name: string): unknown => {
        try {
          const raw = anchorDest ? childProcess.spawnSync("git", ["show", `HEAD:${anchorDest}${name}`], {cwd, encoding:"utf8"}).stdout
            : fs.readFileSync(path.join(runDir, issue, name), "utf8");
          return JSON.parse(raw ?? "");
        } catch { return null; }
      };
      const checklist = read("ac-checklist.json");
      if (anchorDest && checklist === null) return "committed AC checklist is unavailable";
      return require("./pr-narrative-evidence").prNarrativeProblem(checklist, read("ac-tool-evidence.json"), issue, body, published);
    },
    git: (args) => spawned(childProcess.spawnSync("git", args, { cwd, encoding: "utf8", timeout: DEFAULT_TIMEOUT_MS })),
    gh: (args) => spawned(ghApi.runGh(args, { timeout: 60000 })),
    faff: (args, input, timeoutMs) => spawned(childProcess.spawnSync(process.execPath, [FAFF_BIN, ...args], input === null ? { cwd, encoding: "utf8", timeout: timeoutMs } : { cwd, encoding: "utf8", timeout: timeoutMs, input })),
    readReviewVerdict: (runDir, issue) => floorApi.readReviewVerdict(runDir, issue, { forPublication: true }),
    reviewBlockers: (runDir, issue) => floorApi.readReviewState(runDir, issue, { forPublication: true }).lines,
    sanitize: (draft, issue, options) => prBodyApi.sanitizePrBody(draft, issue, options),
    check: (body, issue, options) => prBodyApi.checkPrBody(body, issue, options),
    validateAnchorGenesis: (runDir) => eventsApi.validateAnchorGenesis(runDir),
    prCreateGrantState: (runDir, issue, base) => {
      const ctx = effectsApi.makeTrustContext({ transport: "remote", repo_dir: cwd, base_ref: base, resolve_slug: true });
      return effectsApi.resolvePrCreateGrantDetail(runDir, issue, base, ctx).state;
    },
    deriveInputs: (runDir, issue, headSha) => mergeAuthorizeApi.deriveGrantInputs(runDir, issue, { cwd, repo: null, headSha }),
    readFile: (file) => { try { return fs.readFileSync(file, "utf8"); } catch { return null; } },
    writeTemp: (content) => {
      if (tmpDir === null) tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "faff-pr-open-"));
      const file = path.join(tmpDir, "safe-body.md");
      fs.writeFileSync(file, content);
      return file;
    },
    removeStale: (file) => { try { fs.unlinkSync(path.resolve(cwd, file)); } catch { /* absent or unremovable: the writer or git reports a real fault */ } },
    mainCheckout: () => sharedInfraApi.mainWorktreeRoot(cwd),
    removeFile: () => {
      if (tmpDir !== null) { try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* best-effort */ } tmpDir = null; }
    },
  };
}

// --- CLI ---------------------------------------------------------------------------------------------

function emit(json: boolean, r: PrOpenResult): number {
  if (json) { process.stdout.write(JSON.stringify(r) + "\n"); return r.exit; }
  const where = r.pr_url ? ` ${r.pr_url}` : "";
  process.stdout.write(`${r.token}${where}${r.cause ? ` (${r.cause})` : ""}\n`);
  for (const b of r.blockers ?? []) process.stdout.write(`  ✗ ${b}\n`);
  for (const w of r.warnings) process.stdout.write(`  [warn] ${w}\n`);
  return r.exit;
}

function cmdPrOpen(args: string[]): number {
  const parsed = argvApi.parseArgs(args, PR_OPEN_SPEC);
  if (parsed.errors.length) return argvApi.usageError(parsed.errors, PR_OPEN_USAGE);
  const json = parsed.values["--json"] === true;
  const get = (f: string): string => str(parsed.values[f]) ?? "";
  const missing = ["--run-dir", "--issue", "--base", "--title", "--body-file"].filter((f) => get(f) === "");
  if (missing.length) {
    process.stderr.write(`faff pr open: missing ${missing.join(", ")}\n${PR_OPEN_USAGE}\n`);
    return emit(json, { token: "errored", exit: 2, cause: `usage: missing ${missing.join(", ")}`, warnings: [] });
  }
  const opts: PrOpenOptions = {
    runDir: path.resolve(get("--run-dir")),
    issue: get("--issue"),
    base: get("--base"),
    title: get("--title"),
    bodyFile: get("--body-file"),
    appendAcChecklist: parsed.values["--append-ac-checklist"] === true,
    specReviewEvidence: str(parsed.values["--spec-review-evidence"]),
    specReviewFallback: str(parsed.values["--spec-review-fallback"]),
  };
  const result = runPrOpen(opts, defaultDeps(process.cwd()));
  if (parsed.values["--checkpoint"] && (result.token === "opened" || result.token === "already-open")) {
    try {
      savePostOpen(opts.runDir, opts.issue, result);
    } catch (error) {
      result.warnings.push("PR is open; checkpoint unavailable: " + String(error));
      return emit(json, { ...result, token: "errored", exit: 2, cause: "post-open-checkpoint" });
    }
  }
  return emit(json, result);
}

const PLAN_REVIEW_USAGE = "usage: faff pr plan-in-review --issue ID [--run-dir DIR] [--declare | --checkpoint [--ack]] < facts.json";
const PLAN_REVIEW_SPEC = {
  flags: { "--issue": { arity: 1 }, "--run-dir": { arity: 1 }, "--declare": { arity: 0 }, "--checkpoint": { arity: 0 }, "--ack": { arity: 0 } },
  positionals: { min: 0, max: 0 },
};

function checkedTransition(receipt: unknown, issue: string): TrackerTransition {
  if (!isRecord(receipt) || typeof receipt["governed"] !== "boolean" || receipt["to"] !== "In Review") {
    throw new Error("expected the PR-open tracker_transition");
  }
  const expected = transition(issue, receipt["governed"]);
  const effect = receipt["effect"];
  if (!isRecord(effect) || effect["target"] !== expected.effect.target ||
      effect["kind"] !== expected.effect.kind || effect["reversible"] !== expected.effect.reversible) {
    throw new Error("PR-open effect does not match the requested issue and transition");
  }
  return expected;
}

function planInReview(facts: unknown, issue: string, runDir: string | null) {
  if (!isRecord(facts)) throw new Error("expected tracker facts");
  const destination = facts["review_state"];
  const state = str(isRecord(destination) ? destination["id"] : destination);
  const live = facts["live_status"];
  const liveName = isRecord(live) && (live["type"] === undefined || live["type"] === "started") ? live["name"] : live;
  if (liveName !== "In Progress" || state === null || !state.trim()) return { action: "noop" };

  const expected = checkedTransition(facts["tracker_transition"], issue);
  const bracket = expected.governed && runDir !== null ? {
    args: ["--run-dir", path.resolve(runDir), "--issue", issue, "--step", expected.effect.kind],
    payload: [expected.effect],
  } : null;
  return { action: "write", state, bracket };
}

type PostOpen = {
  issue: string; head: string; pr: string; transition: TrackerTransition;
  phase: "ready" | "pending" | "acknowledged" | "complete";
  operation: string; state?: string;
};

function checkpointPath(dir: string, issue: string): string {
  if (!ISSUE_RE.test(issue) || issue.includes("..")) throw new Error("invalid issue");
  return path.join(dir, issue, "post-open.json");
}

function loadPostOpen(file: string, issue: string): PostOpen {
  return parsePostOpen(fs.readFileSync(file, "utf8"), issue);
}

function parsePostOpen(text: string, issue: string): PostOpen {
  const invalid = new Error("invalid post-open checkpoint");
  let doc: unknown;
  try { doc = JSON.parse(text); }
  catch { throw invalid; }
  if (!isRecord(doc) || doc.issue !== issue) throw invalid;
  const { phase, state } = doc;
  const operation = str(doc.operation), head = str(doc.head), pr = str(doc.pr);
  if (!operation?.trim() || !head?.trim() || !pr?.trim() ||
      (phase !== "ready" && phase !== "pending" && phase !== "acknowledged" && phase !== "complete") ||
      (state !== undefined && (typeof state !== "string" || !state.trim())) ||
      ((phase === "pending" || phase === "acknowledged") && !state)) throw invalid;
  let transition;
  try { transition = checkedTransition(doc.transition, issue); }
  catch { throw invalid; }
  return { ...doc, issue, operation, head, pr, phase, transition, ...(state === undefined ? {} : { state }) };
}

function savePostOpen(dir: string, issue: string, opened: PrOpenResult): void {
  const file = checkpointPath(dir, issue);
  const pr = opened.pr_url || (opened.pr_number ? "#" + opened.pr_number : "");
  if (!opened.head_sha || !pr || !opened.tracker_transition) throw new Error("missing PR identity");
  mkdirSync(path.join(dir, issue), { recursive: true });
  withFileLock(file + ".lock", () => {
    if (existsSync(file)) {
      const saved = loadPostOpen(file, issue);
      if (saved.head !== opened.head_sha || saved.pr !== pr || saved.transition.governed !== opened.tracker_transition?.governed)
        throw new Error("existing checkpoint belongs to a different PR, head or governance posture");
      return;
    }
    atomicWriteJSON(file, { issue, pr, head: opened.head_sha, transition: opened.tracker_transition,
      phase: "ready", operation: randomUUID() });
  });
}

function checkpointTransition(dir: string, issue: string, facts: unknown, acknowledge: boolean) {
  const file = checkpointPath(dir, issue);
  return withFileLock(file + ".lock", () => {
    const saved = loadPostOpen(file, issue);
    if (!isRecord(facts) || facts.pr !== saved.pr || facts.head !== saved.head)
      throw new Error("current PR identity or head differs from checkpoint");
    if (acknowledge && (facts.operation !== saved.operation || facts.issue !== issue ||
        !saved.state || facts.state !== saved.state || saved.phase === "ready"))
      throw new Error("acknowledgement does not match pending tracker operation");
    if (saved.phase === "complete") return { action: "complete" };
    if (saved.phase === "pending" && !acknowledge) return { action: "unconfirmed-write" };
    if (saved.phase === "ready") {
      const live = facts.live_status;
      const name = isRecord(live) ? str(live.name) : str(live);
      const destination = facts.review_state;
      const state = isRecord(destination) ? str(destination.id) : str(destination);
      if (!name?.trim() || (name === "In Progress" && !state?.trim()))
        throw new Error("live status and a review state for an In Progress issue are required");
      const plan = planInReview({ ...facts, tracker_transition: saved.transition }, issue, dir);
      if (plan.action === "noop") {
        atomicWriteJSON(file, { ...saved, phase: "complete" });
        return plan;
      }
      atomicWriteJSON(file, { ...saved, phase: "pending", state: plan.state });
      if (plan.bracket) {
        // Declaration is detective. Its failure is reported, as on the legacy path.
        try {
          const { appendEffectEntries } = require("./effects");
          const declared = appendEffectEntries(dir, "declare", issue, "tracker-write", plan.bracket.payload,
            undefined, { origin: "post-open/" + saved.operation });
          if (!declared.written?.length) throw new Error("effect record refused");
        } catch (error) { process.stderr.write("effects declare failed: " + String(error) + "\n"); }
      }
      return { action: "write", issue, pr: saved.pr, head: saved.head, state: plan.state, operation: saved.operation };
    }
    if (saved.phase === "pending") {
      saved.phase = "acknowledged";
      atomicWriteJSON(file, saved);
    }
    if (saved.transition.governed) {
      const ledger = path.join(dir, "declared-effects.jsonl");
      const origin = "post-open/" + saved.operation;
      const recorded = existsSync(ledger) && fs.readFileSync(ledger, "utf8").split("\n").filter(Boolean)
        .map(line => JSON.parse(line)).some(entry => entry.origin === origin && entry.kind_of_entry === "observe" &&
          entry.issue === issue && entry.effect?.target === saved.transition.effect.target);
      if (!recorded) {
        const { appendEffectEntries } = require("./effects");
        const result = appendEffectEntries(dir, "observe", issue, "tracker-write", [saved.transition.effect], undefined, { origin });
        if (!result.written?.length) throw new Error("could not observe acknowledged tracker write");
      }
    }
    atomicWriteJSON(file, { ...saved, phase: "complete" });
    return { action: "complete" };
  });
}

function cmdPlanInReview(args: string[]): number {
  const parsed = argvApi.parseArgs(args, PLAN_REVIEW_SPEC);
  if (parsed.errors.length) return argvApi.usageError(parsed.errors, PLAN_REVIEW_USAGE);
  const issue = str(parsed.values["--issue"]);
  if (issue === null) return argvApi.usageError([{ code: "missing-flag", detail: "--issue is required" }], PLAN_REVIEW_USAGE);
  try {
    const facts: unknown = JSON.parse(fs.readFileSync(0, "utf8"));
    const dir = str(parsed.values["--run-dir"]);
    if (parsed.values["--checkpoint"]) {
      if (!dir || parsed.values["--declare"]) throw new Error("--checkpoint requires --run-dir and declares automatically");
      console.log(JSON.stringify(checkpointTransition(path.resolve(dir), issue, facts, parsed.values["--ack"] === true)));
      return 0;
    }
    if (parsed.values["--ack"]) throw new Error("--ack requires --checkpoint");
    const plan = planInReview(facts, issue, dir);
    if (parsed.values["--declare"] && plan.bracket) {
      const { args, payload } = plan.bracket;
      const declaration = defaultDeps(process.cwd()).faff(["effects", "declare", ...args], JSON.stringify(payload), DEFAULT_TIMEOUT_MS);
      // This record is detective: even on failure the caller attempts the tracker write.
      if (declaration.status !== 0) process.stderr.write(`faff pr plan-in-review: effects declare failed (${declaration.status ?? "unavailable"}): ${firstLine(declaration.stderr)}\n`);
    }
    console.log(JSON.stringify(plan));
    return 0;
  } catch (error) {
    process.stderr.write("faff pr plan-in-review: " + (error instanceof Error ? error.message : String(error)) + "\n");
    return 2;
  }
}

function cmdPr(args: string[]): number {
  if (args[0] === "preflight") return require("./pr-preflight").cmdPrPreflight(args.slice(1));
  if (args[0] === "open") return cmdPrOpen(args.slice(1));
  if (args[0] === "plan-in-review") return cmdPlanInReview(args.slice(1));
  return argvApi.usageError([{ code: "bad-value", detail: "expected a verb: open, preflight or plan-in-review" }],
    PR_OPEN_USAGE + "\n" + PLAN_REVIEW_USAGE);
}

module.exports = { cmdPr, runPrOpen, savePostOpen, parsePostOpen, defaultDeps };
