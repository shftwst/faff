// === region:factory — review-acceptance: a person accepts a serious risk in a review verdict ===
//
// `record` writes review-acceptance.json and its stamp event for one exact review-verdict.json, and only when
// standard input is a terminal. The record is self-declared: the name comes from the repository's git
// settings and nothing verifies it, which `authentication: "self-declared"` says. `status` reports whether the
// recorded pass stands and what blocks it, through the same reader the merge gates use; with `--json` it also
// returns the plain output (`text`) and the `record` command that accepts the risks (`record_command`). The rule
// itself is review-standing.ts, shared with the evidence writers.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { basename, dirname, join } from "node:path";

type Json = Record<string, unknown>;
type Blocking = { finding_id: string | null; severity: string | null; title: string | null; reason: string };
type Standing = { signal: string; standing: boolean; blocking: Blocking[] };
type ReviewState = { signal: string; standing: Standing | null; verdict: unknown };
type Finding = { finding_id: unknown; severity: unknown; title: unknown; disposition: unknown };

const { parseArgs, usageError }: {
  parseArgs(argv: string[], spec: unknown): { values: Record<string, unknown>; errors: unknown[] };
  usageError(errors: unknown[], usage: string): number;
} = require("./argv");
const { withFileLock }: { withFileLock<T>(lockPath: string, fn: () => T, opts: { code: string; label: string }): T } = require("./fs-lock");
const { findRoot }: { findRoot(): string } = require("./shared-infra");
const { appendEventRecord }: { appendEventRecord(dir: string, run: string, payload: Json): unknown } = require("./events");
const { resolveFaffVersion, stampFaffVersion }: {
  resolveFaffVersion(): { version: string };
  stampFaffVersion(doc: Json, version: string): Json;
} = require("./faff-version");
const { redactKnownSecrets, resolveKnownSecretValues }: {
  redactKnownSecrets<T>(value: T, secrets: string[]): T;
  resolveKnownSecretValues(root?: string): string[];
} = require("./redact");
const { guardWriterPaths, sanitiseDisplay, validateEvidenceDocument, writeEvidenceFile, WriterFault }: {
  guardWriterPaths(runDir: string, issue: string): string;
  sanitiseDisplay(value: unknown): string;
  validateEvidenceDocument(name: string, doc: unknown): { ok: boolean; violations: unknown[]; unavailable?: string };
  writeEvidenceFile(issueDir: string, name: string, doc: unknown): string;
  WriterFault: new (...args: never[]) => Error;
} = require("./evidence");
const { REVIEW_ACCEPTANCE_THRESHOLD, atThreshold, blockerLine, blockingRecords, seriousRiskIds }: {
  REVIEW_ACCEPTANCE_THRESHOLD: readonly string[];
  atThreshold(severity: string | null): boolean;
  blockerLine(b: Blocking): string;
  blockingRecords(verdict: unknown, blocking: Blocking[]): Array<Json | null>;
  seriousRiskIds(verdict: unknown): Array<string | null>;
} = require("./review-standing");
const { readReviewState }: { readReviewState(runDir: string, issue: string): ReviewState } = require("./merge-gate-floor");

const LABEL = "faff review-acceptance";
const ACCEPTANCE_FILE = "review-acceptance.json";
const USAGE = "usage: faff review-acceptance record --run-dir DIR --issue ID --finding ID [--finding ID ...] --reason TEXT [--decision-ref REF] [--json]\n"
  + "       faff review-acceptance status --run-dir DIR --issue ID [--json]";
const ISSUE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const URL_RE = /^[A-Za-z][A-Za-z0-9+.-]*:\/\//;
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/;
const FIX_LINE = "A fix needs a new graft run: a recorded pass takes no further review round.";

const RECORD_SPEC = { flags: {
  "--run-dir": { arity: 1 }, "--issue": { arity: 1 }, "--finding": { arity: 1, repeatable: true },
  "--reason": { arity: 1 }, "--decision-ref": { arity: 1 }, "--json": { arity: 0 },
}, positionals: { max: 0 } };
const STATUS_SPEC = { flags: { "--run-dir": { arity: 1 }, "--issue": { arity: 1 }, "--json": { arity: 0 } }, positionals: { max: 0 } };

const isRecord = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown): string | null => (typeof value === "string" ? value : null);
const quoted = (value: string): string => JSON.stringify(sanitiseDisplay(value));
const shellQuote = (value: string): string => `'${value.replace(/'/g, `'\\''`)}'`;
const sha256 = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

function fail(code: number, message: string): number {
  process.stderr.write(`${LABEL}: ${message}\n`);
  return code;
}

function strings(value: unknown): string[] {
  return (Array.isArray(value) ? value : value === undefined ? [] : [value]).filter((v): v is string => typeof v === "string");
}

function findingsOf(verdict: unknown): Finding[] {
  const list = isRecord(verdict) && Array.isArray(verdict["findings"]) ? verdict["findings"] : [];
  return list.map((f: unknown) => {
    const r = isRecord(f) ? f : {};
    return { finding_id: r["finding_id"], severity: r["severity"], title: r["title"], disposition: r["disposition"] };
  });
}

function gitSetting(key: string): string | null {
  const r = spawnSync("git", ["config", "--get", key], { cwd: process.cwd(), encoding: "utf8" });
  const value = r.status === 0 ? String(r.stdout).trim() : "";
  return value === "" ? null : value;
}

// "Name <email>" from the repository's git settings; null when either is unset.
function decidedBy(): string | null {
  const name = gitSetting("user.name");
  const email = gitSetting("user.email");
  return name === null || email === null ? null : `${name} <${email}>`;
}

// A URL pointer is kept without its query string, which can carry a token; the fragment stays.
function withoutQuery(ref: string): string {
  if (!URL_RE.test(ref)) return ref;
  const query = ref.indexOf("?");
  const fragment = ref.indexOf("#");
  if (query === -1 || (fragment !== -1 && fragment < query)) return ref;
  return ref.slice(0, query) + (fragment === -1 ? "" : ref.slice(fragment));
}

// Why a named finding cannot be accepted, or null when it can.
function refusalFor(id: string, findings: Finding[]): string | null {
  const matches = findings.filter((f) => f.finding_id === id);
  if (matches.length === 0) return `finding ${quoted(id)} is not in the review verdict`;
  const risk = matches.find((f) => f.disposition === "accepted-risk");
  if (risk === undefined) return `finding ${quoted(id)} is settled as ${quoted(String(matches[0]?.disposition ?? "no outcome"))}, not accepted-risk`;
  if (!atThreshold(text(risk.severity))) return `finding ${quoted(id)} is rated ${quoted(String(risk.severity))}, below the threshold (${REVIEW_ACCEPTANCE_THRESHOLD.join(", ")}); the builder's accepted-risk outcome stands for it`;
  return null;
}

function readVerdict(file: string): { bytes: Buffer; verdict: unknown } | null {
  try {
    const bytes = readFileSync(file);
    return { bytes, verdict: JSON.parse(bytes.toString("utf8")) };
  } catch { return null; }
}

function schemaFault(checked: { violations: unknown[]; unavailable?: string }): string {
  if (checked.unavailable !== undefined) return `schema ${checked.unavailable} is unavailable`;
  const first = checked.violations[0];
  return sanitiseDisplay(isRecord(first) && typeof first["message"] === "string" ? first["message"] : "see faff evidence validate");
}

function describeRecord(doc: Json, issue: string): string {
  const accepted = (Array.isArray(doc["accepted"]) ? doc["accepted"] : []).filter(isRecord);
  return [
    `${sanitiseDisplay(issue)}: review acceptance recorded by ${sanitiseDisplay(String(doc["decided_by"]))} (self-declared, nothing verifies the name)`,
    ...accepted.map((a) => `  accepted ${sanitiseDisplay(String(a["finding_id"]))} (${sanitiseDisplay(String(a["severity"] ?? "no severity"))})`),
    `  reason: ${sanitiseDisplay(String(doc["reason"]))}`,
  ].join("\n");
}

function record(args: string[]): number {
  const { values, errors } = parseArgs(args, RECORD_SPEC);
  if (errors.length > 0) return usageError(errors, USAGE);
  const runDir = text(values["--run-dir"]);
  const issue = text(values["--issue"]);
  if (runDir === null || issue === null) return usageError([{ code: "missing-value", detail: "--run-dir and --issue are required" }], USAGE);
  if (process.stdin.isTTY !== true) return fail(2, "standard input is not a terminal; run this command yourself in a real terminal");
  let issueDir: string;
  try { issueDir = guardWriterPaths(runDir, issue); }
  catch (e) {
    if (e instanceof WriterFault) return fail(2, e.message);
    throw e;
  }
  const by = decidedBy();
  if (by === null) return fail(2, "git user.name and user.email must both be set in this repository; the record names who decided");

  const verdictFile = join(issueDir, "review-verdict.json");
  const read = readVerdict(verdictFile);
  if (read === null) return fail(1, "review-verdict.json is missing or unreadable");
  const signal = isRecord(read.verdict) ? read.verdict["signal"] : undefined;
  if (signal !== "pass") return fail(1, `the review verdict is ${quoted(String(signal))}, not pass; there is nothing to accept`);
  const findings = findingsOf(read.verdict);
  const ids = [...new Set(strings(values["--finding"]))];
  if (ids.length === 0) return fail(1, "name each finding to accept with --finding ID");
  for (const id of ids) {
    const refusal = refusalFor(id, findings);
    if (refusal !== null) return fail(1, refusal);
  }
  const reason = (text(values["--reason"]) ?? "").trim();
  if (reason === "") return fail(1, "a reason is required: say why each risk is accepted");
  const ref = (text(values["--decision-ref"]) ?? "").trim();

  const root = findRoot();
  let secrets: string[];
  try { secrets = resolveKnownSecretValues(root); }
  catch { return fail(2, "the redaction config could not be read; nothing written"); }
  const runDirReal = dirname(issueDir);
  try {
    return withFileLock(join(runDir, `settle-review-${issue}.lock`), () => {
      const again = readVerdict(verdictFile);
      if (again === null || sha256(again.bytes) !== sha256(read.bytes)) return fail(1, "the review verdict changed while recording; check it and run the command again");
      const redacted = redactKnownSecrets({ reason, decision_ref: ref === "" ? null : withoutQuery(ref) }, secrets);
      const accepted = ids.map((id) => {
        const f = findings.find((x) => x.finding_id === id && x.disposition === "accepted-risk");
        return { finding_id: id, severity: text(f?.severity), title: text(f?.title) };
      });
      const doc = stampFaffVersion({
        schema_version: 1, issue, decision: "accept-risk", subject: { kind: "review-verdict", sha256: sha256(read.bytes) }, accepted,
        threshold: [...REVIEW_ACCEPTANCE_THRESHOLD], decided_by: by, role: "operator", authentication: "self-declared",
        reason: redacted.reason, decision_ref: redacted.decision_ref, recorded_at: new Date().toISOString(),
      }, resolveFaffVersion().version);
      const checked = validateEvidenceDocument(ACCEPTANCE_FILE, doc);
      if (!checked.ok) return fail(2, `the record fails its schema: ${schemaFault(checked)}`);
      if (!existsSync(join(runDirReal, "events.jsonl"))) return fail(2, "--run-dir has no events.jsonl to record the review-acceptance-stamp event in; nothing written");
      const file = writeEvidenceFile(issueDir, ACCEPTANCE_FILE, doc);
      try {
        appendEventRecord(runDirReal, basename(runDirReal), { phase: "build", type: "review-acceptance-stamp", issue, data: { issue, sha256: sha256(readFileSync(file)) } });
      } catch {
        return fail(2, "cannot append the review-acceptance-stamp event; the acceptance does not count until it is stamped");
      }
      process.stdout.write(`${values["--json"] === true ? JSON.stringify(doc) : describeRecord(doc, issue)}\n`);
      return 0;
    }, { code: "SETTLEMENT_BUSY", label: "review settlement" });
  } catch (e) {
    return fail(2, e instanceof Error ? e.message : "could not record the acceptance");
  }
}

function statusText(issue: string, state: ReviewState): string {
  const standing = state.standing;
  const name = sanitiseDisplay(issue);
  if (standing === null || standing.signal !== "pass") return `${name}: the review verdict is ${sanitiseDisplay(state.signal)}; there is no pass to accept`;
  if (standing.standing) return `${name}: the review pass stands`;
  const records = blockingRecords(state.verdict, standing.blocking);
  const lines = standing.blocking.flatMap((b, i) => {
    const rationale = text(records[i]?.["disposition_rationale"]);
    return [
      `  ${sanitiseDisplay(blockerLine(b))}`,
      `    title: ${b.title === null ? "(none)" : sanitiseDisplay(b.title)}`,
      `    rationale: ${rationale === null || rationale.trim() === "" ? "(none recorded)" : sanitiseDisplay(rationale)}`,
    ];
  });
  const count = standing.blocking.length;
  return [`${name}: the review pass does not stand: ${count} blocking finding${count === 1 ? "" : "s"}`, ...lines, FIX_LINE].join("\n");
}

// The `record` command for every accepted risk at the threshold, including those an earlier acceptance covers,
// because `record` replaces that acceptance. Each value is exact and single-quoted for a POSIX shell, joined to its
// flag with `=` so a value starting with `--` is not read as a flag; the empty --reason is for the person to fill in.
// null when nothing waits on an acceptance, a finding is unsettled or has no id, or a value holds a control character.
function recordCommand(runDir: string, issue: string, state: ReviewState): string | null {
  const standing = state.standing;
  if (standing === null || standing.signal !== "pass" || standing.standing) return null;
  if (standing.blocking.some((b) => b.reason === "unsettled")) return null;
  const ids = seriousRiskIds(state.verdict);
  const named = ids.filter((id): id is string => id !== null);
  if (named.length === 0 || named.length !== ids.length) return null;
  if ([runDir, issue, ...named].some((value) => CONTROL_CHARS.test(value))) return null;
  const findings = named.map((id) => `--finding=${shellQuote(id)}`).join(" ");
  return `faff review-acceptance record --run-dir=${shellQuote(runDir)} --issue=${shellQuote(issue)} ${findings} --reason=''`;
}

function status(args: string[]): number {
  const { values, errors } = parseArgs(args, STATUS_SPEC);
  if (errors.length > 0) return usageError(errors, USAGE);
  const runDir = text(values["--run-dir"]);
  const issue = text(values["--issue"]);
  if (runDir === null || issue === null) return usageError([{ code: "missing-value", detail: "--run-dir and --issue are required" }], USAGE);
  if (!ISSUE_RE.test(issue) || issue.includes("..")) return fail(2, "--issue is not a valid issue id");
  const state = readReviewState(runDir, issue);
  if (state.signal === "missing") return fail(2, "review-verdict.json is missing, unreadable or fails the review contract");
  const plain = `${statusText(issue, state)}\n`;
  if (values["--json"] === true) {
    const standing = state.standing ?? { signal: state.signal, standing: false, blocking: [] };
    process.stdout.write(`${JSON.stringify({ issue, ...standing, record_command: recordCommand(runDir, issue, state), text: plain })}\n`);
    return 0;
  }
  process.stdout.write(plain);
  return 0;
}

export function cmdReviewAcceptance(argv: string[]): number {
  const [verb, ...args] = argv;
  if (verb === "--help" && args.length === 0) {
    process.stdout.write(`${USAGE}\n`);
    return 0;
  }
  if (verb === "record") return record(args);
  if (verb === "status") return status(args);
  process.stderr.write(`${USAGE}\n`);
  return 2;
}
