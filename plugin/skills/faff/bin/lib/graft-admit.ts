// ===========================================================================
// === region:factory — graft-admit — FAFF-1414: graft's Step 2 admission chain as one read-only command ===
//
// `faff graft admit` runs the mechanical half of graft's build-admission decision in one call and
// returns one disposition. The agent reads the issue once and passes a facts object; this command
// reads no tracker. It calls the existing kernels in-process (nextStep, automationEligible,
// intakeVerdict, admissibleVerdict, claimVerdict) and the build-claim store's read, re-implementing
// none of them. Without --record-admitted its only writes are best-effort decision-capture records, which gate
// nothing. Any input it cannot establish exits 2, and callers refuse before a worktree exists.
// ===========================================================================

import { discoveredInWave } from "./run-wave-mode";
import { dependencyPrs, dependencyStackEnabled, usableDependencyPrs, selectedDependencyBase, dependencyHandoff, dependencyAnchor, stackAnchorPath, type DependencyPr } from "./dependency-readiness";
const fs: FsApi = require("node:fs");
const path: PathApi = require("node:path");

// --- Typed views of the JS modules this command composes (no casts: the annotation types `require`). ---

interface FsApi {
  readFileSync(file: string | number, encoding: "utf8"): string;
}
interface PathApi {
  basename(p: string): string;
}
type NextInput = { status: string; spec: string; eligible: boolean; parked: boolean; blocked: boolean; ifEligible: boolean; awaitingSpecReview: boolean };
interface NextApi {
  nextStep(input: NextInput): [string, string];
  renderNextReason(reason: string, prefix?: string, automateName?: string): string;
  NEXT_STATUSES: string[];
  NEXT_SPECS: string[];
}
interface EligibleApi {
  automationEligible(labels: string[], automationDefault: string, trackerPresent: boolean): boolean;
  normalizeEligibilityLabels(labels: string[], prefix: string, automateName?: string): string[];
}
type IntakeVerdict = { satisfied: boolean; basis: string };
interface IntakeApi {
  intakeVerdict(marker: unknown, labels: string[], mode: string, prefix: string, automateName?: string): IntakeVerdict;
  intakeExit(v: IntakeVerdict, mode: string, interactive: boolean): number;
  readProvenanceMarker(root: string, issue: string): { marker: unknown; malformed: boolean };
  resolveIntakeGate(root: string): string;
}
type AdmissibleResult = { admissible: boolean; reasons: string[]; warnings: string[] };
interface AdmissibilityApi {
  admissibleVerdict(specText: string, lightsOut: boolean): AdmissibleResult;
}
type TtlVerdict = { verdict: string; age_secs: number; ttl_secs: number };
interface ClaimVerdictApi {
  claimVerdict(claimedAtISO: string, nowISO: string, ttlHours: number): TtlVerdict;
}
type ClaimRead = { status: string; sha?: string; claim?: unknown };
interface BuildClaimStore {
  readHolder(identity: { issue: string }): ClaimRead;
}
interface BundleApi {
  buildClaimStore(root: string): BuildClaimStore;
  buildClaimStaleAware(root: string, claim: unknown, nowMs: number, env: NodeJS.ProcessEnv): boolean;
  resolveClaimTtlHours(root: string, env: NodeJS.ProcessEnv): number;
}
interface LabelsApi {
  controlLabels(prefix: string, names: { [role: string]: string }): Array<{ role: string; name: string }>;
}
interface ConfigApi {
  resolveLabelPrefix(root: string): { prefix?: string; error?: string };
  resolveControlLabels(root: string): { names?: { [role: string]: string }; error?: string };
}
type CaptureArgs = { kernel: string; normalised_inputs: unknown; verdict: unknown; issue: string; run: string; correlationId: string; root: string };
type MarkerArgs = { root: string; run: string; issue: string; kernel: string; correlation_id: string; selected_action: string };
interface DecisionCaptureApi {
  captureDecision(args: CaptureArgs): void;
  mintConsultCorrelationId(root: string, run: string, issue: string, kernel: string, wave: string | undefined): string;
  appendActionMarker(args: MarkerArgs): unknown;
}
type ParsedArgs = { values: { [flag: string]: unknown }; errors: unknown[] };
interface ArgvApi {
  parseArgs(argv: string[], spec: unknown): ParsedArgs;
  usageError(errors: unknown[], usage: string): number;
}
interface SharedInfraApi {
  findRoot(): string;
}

const nextApi: NextApi = require("./next");
const eligibleApi: EligibleApi = require("./eligible");
const intakeApi: IntakeApi = require("./intake-provenance");
const admissibilityApi: AdmissibilityApi = require("./admissibility");
const claimVerdictApi: ClaimVerdictApi = require("./claim-verdict");
const bundleApi: BundleApi = require("./bundle");
const labelsApi: LabelsApi = require("./labels");
const configApi: ConfigApi = require("./config");
const decisionCapture: DecisionCaptureApi = require("./decision-capture");
const argvApi: ArgvApi = require("./argv");
const sharedInfra: SharedInfraApi = require("./shared-infra");

// --- The facts object and the result. ---

export type Mode = "interactive" | "autonomous";
export type Disposition = "proceed" | "needs-prep" | "needs-human" | "excluded" | "ineligible" | "claimed-by-peer" | "blocked" | "inadmissible";

export interface Facts {
  issue: string;
  status: string;
  labels: string[];
  spec: { found: boolean; confidence: string };
  externally_blocked: boolean;
  open_blockers?: string[];
  dependency_prs?: DependencyPr[];
  claimed_at: string | null;
  tracker: { mode: string; configured: boolean; pinned: boolean; reachable: boolean };
}

export interface ClaimReport {
  status: string;
  ref: "missing" | "held";
  own: boolean;
  stale: boolean | null;
  ttl: TtlVerdict | null;
}

export interface AdmitOutput {
  stack_parents?: DependencyPr[];
  stack_base?: DependencyPr;
  stack_handoff?: { ready: boolean; anchor_path: string; anchor: ReturnType<typeof dependencyAnchor>; base_env: string; commit_env: string };
  issue: string;
  disposition: Disposition | null;
  reason: string;
  kernels: {
    eligible: { eligible: boolean } | null;
    next: { step: string; reason: string } | null;
    claim: ClaimReport | null;
    intake: { verdict: string; basis: string; gate: string; warn: string | null } | null;
    admissible: AdmissibleResult | null;
  };
  warnings: string[];
  capture_check?: "approval-line-absent" | "readiness-block-absent";
}

export interface AdmitOptions {
  mode: Mode;
  facts: Facts;
  specText: string | null;
  sessionId: string;
  run: string | null;
  runDir?: string | undefined;
  wave: string | undefined;
  now: string;
  root: string;
  env: NodeJS.ProcessEnv;
}

// Same shape `faff spec commit` accepts; also keeps the issue id safe as a path and ref component.
const ISSUE_RE = /^[A-Za-z][A-Za-z0-9]*-[0-9]+$/;
const TRACKER_MODES = ["tracker", "git-only"];
const CLAIM_STATUSES = ["in-progress", "in-review"];

function isRecord(v: unknown): v is { [k: string]: unknown } {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
function isStringArray(v: unknown): v is string[] {
  return Array.isArray(v) && v.every((x) => typeof x === "string");
}

// Validate the agent-built facts object. Every field is required; nothing is defaulted, so a
// half-built object is a loud exit 2 rather than a guessed admission.
function validateFacts(raw: unknown): { facts: Facts } | { error: string } {
  if (!isRecord(raw)) return { error: "facts must be a JSON object" };
  const { issue, status, labels, spec, externally_blocked, claimed_at, tracker } = raw;
  if (typeof issue !== "string" || !ISSUE_RE.test(issue)) return { error: `facts.issue must match ${ISSUE_RE.source}` };
  if (typeof status !== "string" || !nextApi.NEXT_STATUSES.includes(status)) return { error: `facts.status must be one of ${nextApi.NEXT_STATUSES.join("|")}` };
  if (!isStringArray(labels)) return { error: "facts.labels must be an array of strings" };
  if (!isRecord(spec) || typeof spec.found !== "boolean" || typeof spec.confidence !== "string" || !nextApi.NEXT_SPECS.includes(spec.confidence)) {
    return { error: `facts.spec must be { found: boolean, confidence: ${nextApi.NEXT_SPECS.join("|")} }` };
  }
  if (typeof externally_blocked !== "boolean") return { error: "facts.externally_blocked must be a boolean" };
  if (claimed_at !== null && (typeof claimed_at !== "string" || Number.isNaN(Date.parse(claimed_at)))) {
    return { error: "facts.claimed_at must be an ISO-8601 timestamp or null" };
  }
  if (!isRecord(tracker) || typeof tracker.mode !== "string" || !TRACKER_MODES.includes(tracker.mode)
    || typeof tracker.configured !== "boolean" || typeof tracker.pinned !== "boolean" || typeof tracker.reachable !== "boolean") {
    return { error: `facts.tracker must be { mode: ${TRACKER_MODES.join("|")}, configured: boolean, pinned: boolean, reachable: boolean }` };
  }
  let parents: DependencyPr[];
  try { parents = dependencyPrs(raw.dependency_prs); }
  catch (error) { return { error: error instanceof Error ? error.message : String(error) }; }
  if (raw.open_blockers !== undefined && (!isStringArray(raw.open_blockers) ||
      raw.open_blockers.some(id => !ISSUE_RE.test(id)) || externally_blocked !== (raw.open_blockers.length > 0))) {
    return { error: "facts.open_blockers must list every external blocker consistently" };
  }
  return {
    facts: {
      ...(raw.open_blockers !== undefined ? { open_blockers: raw.open_blockers } : {}),
      ...(raw.dependency_prs !== undefined ? { dependency_prs: parents } : {}),
      issue,
      status,
      labels,
      spec: { found: spec.found, confidence: spec.confidence },
      externally_blocked,
      claimed_at,
      tracker: { mode: tracker.mode, configured: tracker.configured, pinned: tracker.pinned, reachable: tracker.reachable },
    },
  };
}

// The holder's session id from a build-claim read, or null when the claim carries none.
function holderSession(claim: unknown): string | null {
  if (!isRecord(claim)) return null;
  const owner = claim.owner;
  if (!isRecord(owner)) return null;
  const sid = owner.session_id;
  return typeof sid === "string" && sid !== "" ? sid : null;
}

class AdmitFailure extends Error {
  readonly reason: string;
  constructor(reason: string, detail: string) {
    super(detail);
    this.reason = reason;
  }
}

// Writes the base records as kernels are consulted and the action markers once the disposition is
// known. Everything is a no-op without a run; decision-capture itself no-ops when capture is off.
class Capture {
  private readonly ids = new Map<string, string>();
  private readonly opts: AdmitOptions;
  constructor(opts: AdmitOptions) {
    this.opts = opts;
  }

  base(kernel: string, inputs: unknown, verdict: unknown): void {
    const { run, root, wave, facts } = this.opts;
    if (run === null) return;
    const id = decisionCapture.mintConsultCorrelationId(root, run, facts.issue, kernel, wave);
    this.ids.set(kernel, id);
    decisionCapture.captureDecision({ kernel, normalised_inputs: inputs, verdict, issue: facts.issue, run, correlationId: id, root });
  }

  marker(kernel: string, action: string): void {
    const { run, root, facts } = this.opts;
    const id = this.ids.get(kernel);
    if (run === null || id === undefined) return;
    decisionCapture.appendActionMarker({ root, run, issue: facts.issue, kernel, correlation_id: id, selected_action: action });
  }
}

// The marker table (spec section 3): the action actually taken at the admission boundary.
function writeMarkers(cap: Capture, out: AdmitOutput): void {
  const d = out.disposition;
  const step = out.kernels.next ? out.kernels.next.step : null;
  if (d === null) return;
  switch (d) {
    case "proceed": cap.marker("next", "graft"); cap.marker("eligible", "eligible"); cap.marker("claim-verdict", "proceed"); return;
    case "needs-prep": cap.marker("next", "prep"); cap.marker("eligible", "eligible"); return;
    case "needs-human": cap.marker("next", "needs-human"); cap.marker("eligible", "eligible"); return;
    case "excluded": if (step !== null) cap.marker("next", step); cap.marker("eligible", "eligible"); return;
    case "ineligible": cap.marker("next", "skip-ineligible"); cap.marker("eligible", "ineligible"); return;
    case "claimed-by-peer": cap.marker("next", "none"); cap.marker("claim-verdict", "claimed-by-peer"); return;
    case "blocked":
    case "inadmissible": cap.marker("next", "none"); return;
  }
}

function resolveLabelNames(root: string): { prefix: string; names: { [role: string]: string } } {
  const p = configApi.resolveLabelPrefix(root);
  if (p.error !== undefined || p.prefix === undefined) throw new AdmitFailure("config-invalid", p.error ?? "tracking.label_prefix did not resolve");
  const n = configApi.resolveControlLabels(root);
  if (n.error !== undefined || n.names === undefined) throw new AdmitFailure("config-invalid", n.error ?? "tracking.control_labels did not resolve");
  return { prefix: p.prefix, names: n.names };
}

// The chain (spec section 4.1). Throws AdmitFailure for every exit-2 cause.
function admit(opts: AdmitOptions): AdmitOutput {
  const { mode, facts, root, now, env } = opts;
  const interactive = mode === "interactive";
  const out: AdmitOutput = {
    issue: facts.issue,
    disposition: null,
    reason: "",
    kernels: { eligible: null, next: null, claim: null, intake: null, admissible: null },
    warnings: [],
  };
  const decide = (d: Disposition, reason: string): AdmitOutput => { out.disposition = d; out.reason = reason; return out; };

  // 1. A configured or pinned tracker that this session cannot reach is never read as "no spec".
  if ((facts.tracker.configured || facts.tracker.pinned) && !facts.tracker.reachable) {
    throw new AdmitFailure("tracker-unreachable", "the tracker is configured or pinned but not reachable this session");
  }
  const cap = new Capture(opts);

  // 2. Eligibility, with the control labels resolved the way cmdEligible resolves them.
  const { prefix, names } = resolveLabelNames(root);
  const automateName = names.automate;
  const roleName = (role: string): string => {
    const hit = labelsApi.controlLabels(prefix, names).find((l) => l.role === role);
    return hit ? hit.name : `${prefix}-${role}`;
  };
  const labelSet = new Set(facts.labels);
  const parked = labelSet.has(roleName("parked"));
  const awaitingSpecReview = labelSet.has(roleName("awaiting-spec-review"));
  const trackerPresent = facts.tracker.mode === "tracker";
  const normLabels = eligibleApi.normalizeEligibilityLabels(facts.labels, prefix, automateName);
  const labelled = eligibleApi.automationEligible(normLabels, "opt-in", trackerPresent);
  const eligible = labelled || (!interactive && discoveredInWave(root, opts.runDir).has(facts.issue));
  out.kernels.eligible = { eligible };
  cap.base("eligible", { labels: normLabels, automationDefault: "opt-in", trackerPresent }, { eligible: labelled });

  const parentPrs = usableDependencyPrs(facts.dependency_prs ?? [], trackerPresent && dependencyStackEnabled(root));
  const blockers = facts.open_blockers;
  const stackParents = blockers?.length && blockers.every(id => parentPrs.has(id.toLowerCase()))
    ? blockers.map(id => parentPrs.get(id.toLowerCase())).filter((p): p is DependencyPr => p !== undefined) : [];
  const stackBase = selectedDependencyBase(stackParents, root);
  let stackReady = false;
  let stackWarning: string | undefined;
  if (stackBase) {
    try { dependencyHandoff(root, opts.runDir, facts.issue, stackParents, stackBase, env); stackReady = true; }
    catch (error) { stackWarning = error instanceof Error ? error.message : String(error); }
  } else if (stackParents.length) {
    stackWarning = "open dependency PRs have no verified common stack base; reconcile their branches before dispatch";
  }

  // 3. next, always consulted. Terminal statuses win, as nextStep itself orders them.
  const nextInput: NextInput = {
    status: facts.status,
    spec: facts.spec.found ? facts.spec.confidence : "none",
    eligible,
    parked,
    blocked: facts.externally_blocked && !stackReady,
    ifEligible: interactive,
    awaitingSpecReview,
  };
  const [step, rawReason] = nextApi.nextStep(nextInput);
  if (step === "error") throw new AdmitFailure("facts-invalid", rawReason);
  const nextReason = nextApi.renderNextReason(rawReason, prefix, automateName);
  out.kernels.next = { step, reason: nextReason };
  cap.base("next", nextInput, step);

  const finish = (d: Disposition, reason: string): AdmitOutput => {
    decide(d, reason);
    // A handoff asks the caller to commit an anchor. Terminal and held issues have no such action.
    if (stackParents.length && (d === "proceed" || (d === "excluded" && reason === "blocked"))) {
      out.stack_parents = stackParents;
      if (stackWarning) out.warnings.push(stackWarning);
      if (stackBase) {
        out.stack_base = stackBase;
        if (opts.runDir) out.stack_handoff = { ready: stackReady, anchor_path: stackAnchorPath(opts.runDir, facts.issue),
          anchor: dependencyAnchor(opts.runDir, facts.issue, stackBase, stackParents),
          base_env: "FAFF_WORKTREE_BASE_REF", commit_env: "FAFF_STACK_ANCHOR_COMMIT" };
      }
    }
    writeMarkers(cap, out);
    return out;
  };

  if (step === "done" || step === "none") return finish("excluded", step);
  if (!eligible) {
    if (!interactive) return finish("ineligible", nextReason);
    out.warnings.push(`not automation-eligible (no ${automateName ?? `${prefix}-automate`}); proceeding interactively, eligibility is unchanged`);
  }

  // 4. The claim check, for the two claim statuses only (a Todo candidate costs no git round trip).
  if (CLAIM_STATUSES.includes(facts.status)) {
    const read = bundleApi.buildClaimStore(root).readHolder({ issue: facts.issue });
    if (read.status === "store_unavailable") throw new AdmitFailure("claim-store-unavailable", "the build-claim store could not be reached");
    if (read.status !== "ok" && read.status !== "missing") throw new AdmitFailure("claim-store-unavailable", `the build-claim ref could not be read cleanly (${read.status})`);
    const held = read.status === "ok";
    const holder = held ? holderSession(read.claim) : null;
    const own = held && holder !== null && opts.sessionId !== "" && holder === opts.sessionId;
    const nowMs = Date.parse(now);
    const stale = held && !own ? !bundleApi.buildClaimStaleAware(root, read.claim, nowMs, env) : null;
    let ttl: TtlVerdict | null = null;
    if (facts.claimed_at !== null) {
      const ttlHours = bundleApi.resolveClaimTtlHours(root, env);
      ttl = claimVerdictApi.claimVerdict(facts.claimed_at, now, ttlHours);
      cap.base("claim-verdict", { claimedAtISO: facts.claimed_at, nowISO: now, ttlHours }, ttl);
    }
    out.kernels.claim = { status: facts.status, ref: held ? "held" : "missing", own, stale, ttl };
    if (!own) {
      if (interactive) {
        out.warnings.push(held
          ? (holder === null
            ? "the build-claim ref records no holder session, so it cannot be matched to this caller; Step 5's acquire decides"
            : `the build claim is held by another claimant (${holder}); Step 5's acquire decides`)
          : `status ${facts.status} was set by someone else and no build-claim ref exists; Step 5's acquire decides`);
      } else if (stale === true) {
        out.warnings.push(`stale build claim held by ${holder ?? "a session the ref does not record"}; Step 5's acquire reclaims it`);
      } else {
        return finish("claimed-by-peer", held
          ? `${facts.status} with a live build-claim ref held by another session`
          : `${facts.status} set by someone else, with no build-claim ref`);
      }
    }
  }

  // 5. next's spec routing.
  if (step === "prep") return finish("needs-prep", nextReason);
  if (step === "needs-human") return finish("needs-human", nextReason);
  if (step === "blocked") return finish("excluded", "blocked");
  if (step === "skip-ineligible") return finish("ineligible", nextReason);

  // 6. The intake guard, under the configured gate mode (never the admit --mode).
  const gate = intakeApi.resolveIntakeGate(root);
  const { marker, malformed } = intakeApi.readProvenanceMarker(root, facts.issue);
  const intake = intakeApi.intakeVerdict(marker, facts.labels, gate, prefix, automateName);
  const intakeExit = intakeApi.intakeExit(intake, gate, interactive);
  let intakeWarn: string | null = null;
  if (malformed) intakeWarn = "the intake provenance marker is malformed and was treated as absent";
  else if (!intake.satisfied) intakeWarn = interactive && gate === "block"
    ? "no intake provenance; the human at the keyboard is the sanction"
    : `no intake provenance (intake_gate: ${gate})`;
  out.kernels.intake = { verdict: intakeExit === 3 ? "block" : (intakeWarn === null ? "pass" : "warn"), basis: intake.basis, gate, warn: intakeWarn };
  if (intakeWarn !== null) out.warnings.push(`intake: ${intakeWarn}`);
  if (intakeExit === 3) return finish("blocked", `intake guard refused: ${intake.basis}`);

  // 7. Admissibility, on every automated run; interactive graft skips it (the human is the gate).
  if (!interactive) {
    if (opts.specText === null) throw new AdmitFailure("spec-file-unreadable", "autonomous mode needs --spec-file for a found spec");
    const adm = admissibilityApi.admissibleVerdict(opts.specText, true);
    out.kernels.admissible = { admissible: adm.admissible, reasons: adm.reasons, warnings: adm.warnings };
    if (!adm.admissible) return finish("inadmissible", adm.reasons.join("; "));
    out.warnings.push(...adm.warnings);
  }

  // 8.
  return finish("proceed", "build-eligible");
}

// --- The command layer. ---

// The first lock commits the admission with its normal ledger fold. The
// second serializes idempotent event completion, including a retry after interruption.
function recordAdmission(runDir: string, runId: string, issue: string): void {
  const { mutateLedgerUnderLock, withLedgerLock } = require("./heartbeat");
  const { appendEventRecord, walkPhysicalChain } = require("./events");
  const { join } = require("node:path");
  const { readFileSync } = require("node:fs");
  const { createHash } = require("node:crypto");
  function readChain() {
    const chain = walkPhysicalChain(readFileSync(join(runDir, "events.jsonl")));
    if (chain.status !== "verified" || chain.torn_tail || chain.records[0]?.run_id !== runId) {
      throw new Error("final admission requires an intact event chain for this run");
    }
    if (chain.records.some((r: { type: string }) => r.type === "run-end")) throw new Error("run already ended");
    return chain.records;
  }
  mutateLedgerUnderLock(runDir, (ledger: unknown) => {
    if (!isRecord(ledger) || ledger.run_id !== runId || !isStringArray(ledger.admitted)) {
      throw new Error("missing or malformed admission ledger");
    }
    readChain();
    if (ledger.admitted.includes(issue)) return null;
    if (ledger.stop_reason || (isRecord(ledger.owner) && ledger.owner.status === "aborted-resumable")) throw new Error("run stopped");
    ledger.admitted.push(issue);
    return ledger;
  });
  withLedgerLock(runDir, () => {
    const records = readChain();
    const raw = readFileSync(join(runDir, "run-ledger.json"));
    const ledger = JSON.parse(raw.toString("utf8"));
    const fold = records.findLast((r: { type: string }) => r.type === "ledger-write");
    if (!Array.isArray(ledger.admitted) || !ledger.admitted.includes(issue) ||
        fold?.data?.ledger_sha256 !== createHash("sha256").update(raw).digest("hex")) {
      throw new Error("ledger fold does not confirm the admission; reconcile before dispatch");
    }
    if (!records.some((r: { type: string; issue?: string }) => r.type === "issue-admitted" && r.issue === issue)) {
      appendEventRecord(runDir, runId, { phase: "run", type: "issue-admitted", issue });
    }
  });
}

const ADMIT_SPEC = {
  flags: {
    "--record-admitted": { arity: 0 },
    "--mode": { arity: 1, enum: ["interactive", "autonomous"] },
    "--facts": { arity: 1 },
    "--spec-file": { arity: 1 },
    "--session-id": { arity: 1 },
    "--run-dir": { arity: 1 },
    "--wave": { arity: 1 },
    "--now": { arity: 1 },
    "--root": { arity: 1 },
    "--json": { arity: 0 },
  },
};
const ADMIT_USAGE = "usage: faff graft admit --mode interactive|autonomous --facts <file|-> [--spec-file <path>] [--session-id <S>] [--run-dir <dir>] [--wave <N>] [--record-admitted] [--now <ISO>] [--root DIR] [--json]";

const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);

function fail(json: boolean, issue: string | null, reason: string, detail: string): number {
  process.stderr.write(`faff graft admit: ${reason} — ${detail}\n`);
  if (json) process.stdout.write(JSON.stringify({ issue, disposition: null, reason, error: detail }) + "\n");
  return 2;
}

function readText(file: string): string | null {
  try { return fs.readFileSync(file === "-" ? 0 : file, "utf8"); } catch { return null; }
}

// A live edit can legitimately remove either part. A confirmed local copy can
// suggest a comparison, but never supplies authority to restore content.
function captureCheck(root: string, issue: string, text: string): AdmitOutput["capture_check"] {
  if (text.includes("\ufffd")) return;
  try {
    const { join }: typeof import("node:path") = require("node:path");
    const { realpathSync }: typeof import("node:fs") = require("node:fs");
    const { readLeafNoFollow } = require("./leaf-read");
    const dir = join(realpathSync(root), ".faff", "prep");
    if (realpathSync(dir) !== dir) return;
    const leaf = readLeafNoFollow(join(dir, issue + ".json"));
    if (leaf.kind !== "regular") return;
    const marker: unknown = JSON.parse(leaf.bytes.toString("utf8"));
    if (!isRecord(marker) || marker.issue !== issue || marker.mode !== "tracker" || marker.disposition ||
        marker.spec_produced !== true || marker.attached !== true || marker.confirmed_source !== true ||
        typeof marker.comment_id !== "string" || !marker.comment_id.trim()) return;
    if (marker.reviewed_attachment !== undefined && (!isRecord(marker.reviewed_attachment) ||
        marker.reviewed_attachment.staged_sha256 !== marker.spec_sha256)) return;

    const saved = readLeafNoFollow(join(dir, issue + ".confirmed.md"));
    if (saved.kind !== "regular") return;
    const { createHash }: typeof import("node:crypto") = require("node:crypto");
    if (createHash("sha256").update(saved.bytes).digest("hex") !== marker.spec_sha256) return;
    const approved: string = saved.bytes.toString("utf8");
    if (approved === text || approved.includes("\ufffd")) return;
    if (!/^spec-review:/m.test(text)) {
      const line = /^spec-review: approve(?:\r?\n|$)/m.exec(approved);
      if (line) {
        const before = approved.slice(0, line.index);
        const after = approved.slice(line.index + line[0].length);
        // Approval appended to an unterminated draft also adds its separator.
        if (before + after === text ||
            (!after && line[0] === "spec-review: approve" && before.replace(/\r?\n$/, "") === text)) {
          return "approval-line-absent";
        }
      }
    }

    const { readinessFences } = require("./prep-attach");
    // Locate fences by line number. Compare the untouched bytes, including CRLF.
    const blocks = readinessFences(approved.replace(/\r\n/g, "\n"));
    if (blocks.length !== 1) return;
    const lines = approved.split("\n");
    const { start, end } = blocks[0];
    const prefix = lines.slice(0, start - 1).map(line => line + "\n").join("");
    const suffix = lines.slice(end + 1).join("\n");
    // Permit only the fence and one adjacent blank separator to be absent.
    if (prefix + suffix === text || prefix.replace(/\n\r?\n$/, "\n") + suffix === text ||
        prefix + suffix.replace(/^\r?\n/, "") === text) return "readiness-block-absent";
  } catch {
    // Incomplete local evidence says nothing about the selected live spec.
  }
}

function cmdGraftAdmit(args: string[]): number {
  const { values, errors } = argvApi.parseArgs(args, ADMIT_SPEC);
  if (errors.length) return argvApi.usageError(errors, ADMIT_USAGE);
  const json = values["--json"] === true;
  const modeArg = str(values["--mode"]);
  if (modeArg !== "interactive" && modeArg !== "autonomous") return fail(json, null, "usage", "--mode interactive|autonomous is required");
  const mode: Mode = modeArg;
  const factsArg = str(values["--facts"]);
  if (factsArg === undefined) return fail(json, null, "facts-invalid", "--facts <file|-> is required");
  const factsText = readText(factsArg);
  if (factsText === null) return fail(json, null, "facts-invalid", `cannot read --facts ${factsArg}`);
  let raw: unknown;
  try { raw = JSON.parse(factsText); } catch { return fail(json, null, "facts-invalid", "the facts object is not valid JSON"); }
  const v = validateFacts(raw);
  if ("error" in v) return fail(json, null, "facts-invalid", v.error);
  const facts = v.facts;

  const now = str(values["--now"]) ?? new Date().toISOString();
  if (Number.isNaN(Date.parse(now))) return fail(json, facts.issue, "usage", "--now must be an ISO-8601 timestamp");

  let specText: string | null = null;
  if (mode === "autonomous" && facts.spec.found) {
    const specFile = str(values["--spec-file"]);
    if (specFile !== undefined) {
      specText = readText(specFile);
    } else if (isRecord(raw) && isRecord(raw.spec) && typeof raw.spec.text === "string") {
      specText = raw.spec.text;
    }
    if (specText === null) return fail(json, facts.issue, "spec-file-unreadable", "autonomous mode with a found spec needs facts.spec.text or a readable --spec-file");
  }

  const runArg = str(values["--run-dir"]) ?? str(process.env.FAFF_RUN_DIR);
  const run = runArg !== undefined && runArg !== "" ? path.basename(runArg.replace(/[\\/]+$/, "")) : null;
  const record = values["--record-admitted"] === true;
  if (record && (mode !== "autonomous" || !str(values["--run-dir"]))) return fail(json, facts.issue, "usage", "--record-admitted requires autonomous mode and an explicit --run-dir");
  let root: string;
  try { root = str(values["--root"]) ?? sharedInfra.findRoot(); }
  catch (e) { return fail(json, facts.issue, "internal", `cannot resolve the repo root: ${e instanceof Error ? e.message : String(e)}`); }
  // The holder identity `build-claim acquire` stamps (buildClaimOwnerSnapshot): --session-id, else
  // $FAFF_SESSION_ID, else the run dir's basename. Matching it is what makes the own-claim test agree
  // with acquire's own idempotent re-acquire.
  const envRunDir = str(process.env.FAFF_RUN_DIR);
  const sessionId = str(values["--session-id"]) || str(process.env.FAFF_SESSION_ID)
    || (envRunDir !== undefined && envRunDir !== "" ? path.basename(envRunDir.replace(/[\\/]+$/, "")) : "");

  let out: AdmitOutput;
  try {
    out = admit({ mode, facts, specText, sessionId, run, runDir: runArg, wave: str(values["--wave"]), now, root, env: process.env });
    if (!record && mode === "autonomous" && facts.tracker.mode === "tracker" && out.disposition === "proceed" &&
        values["--spec-file"] && specText !== null) {
      const check = captureCheck(root, facts.issue, specText);
      if (check) {
        out.capture_check = check;
        const missing = check === "approval-line-absent" ? "approval line" : "readiness block";
        out.warnings.push(`The capture differs from confirmed prep only by a missing ${missing}. Check the selected live spec before claiming. If the capture matches, keep it. Otherwise recopy that live spec verbatim, including any approval it contains, then repeat admission. Never infer approval.`);
      }
    }
    if (record && runArg && run && out.disposition === "proceed" && facts.status !== "in-review") {
      recordAdmission(runArg, run, facts.issue);
    }
  } catch (e) {
    // Fail closed: an input the command could not establish (AdmitFailure) and any unexpected fault
    // (a corrupt config read, a git error) both refuse with exit 2 and a structured reason.
    if (e instanceof AdmitFailure) return fail(json, facts.issue, e.reason, e.message);
    return fail(json, facts.issue, "internal", e instanceof Error ? e.message : String(e));
  }
  if (json) {
    process.stdout.write(JSON.stringify(out) + "\n");
  } else {
    process.stdout.write(`${out.issue}: ${out.disposition} (${out.reason})\n`);
    for (const w of out.warnings) process.stdout.write(`[warn] ${w}\n`);
  }
  return 0;
}

function cmdGraft(args: string[]): number | Promise<number> {
  if (args[0] === "settle-review") return require("./graft-settle-review").cmdGraftSettleReview(args.slice(1));
  if (args[0] === "return-fields") return require("./graft-return-fields").cmdGraftReturnFields(args.slice(1));
  if (args[0] === "admit") return cmdGraftAdmit(args.slice(1));
  const { cmdRecordCriteria, cmdGraftVerifyBuild, VERIFY_BUILD_USAGE, RECORD_CRITERIA_USAGE } = require("./graft-verify-build");
  if (args[0] === "record-criteria") return cmdRecordCriteria(args.slice(1));
  if (args[0] === "verify-build") return cmdGraftVerifyBuild(args.slice(1));
  return argvApi.usageError([{ code: "bad-value", detail: "expected a verb: admit, verify-build, record-criteria, settle-review or return-fields" }], [ADMIT_USAGE, VERIFY_BUILD_USAGE, RECORD_CRITERIA_USAGE, require("./graft-settle-review").SETTLE_REVIEW_USAGE].join("\n"));
}

module.exports = { cmdGraft, admit, validateFacts, AdmitFailure };
