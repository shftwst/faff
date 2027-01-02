// === region:factory — ac-exception-ratify: a person ratifies or rejects an acceptance criterion exception ===
//
// `ratify` and `reject` append one entry for one criterion to ac-exception-ratification.json and its stamp event,
// and only when standard input is a terminal. The record is self-declared: the name comes from the repository's
// git settings and nothing verifies it, which `authentication: "self-declared"` says. The merge paths accept it
// only on an attended run, judged from the anchor (ac-exception-ratification.ts). `status` reports each excepted
// criterion and its decision state, with the commands to run, and writes nothing.
import { createHash } from "node:crypto";
import { readFileSync, renameSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { basename, dirname, join } from "node:path";
import { criterionTextSha256 } from "./ac-exception";
import { exceptionState, holdsUnsafeCharacter, readRatifications } from "./ac-exception-ratification";
import type { RatificationEntry } from "./ac-exception-ratification";

type Json = Record<string, unknown>;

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
const { acChecklistWriterViolations, guardWriterPaths, sanitiseDisplay, validateEvidenceDocument, writeEvidenceFile, WriterFault }: {
  acChecklistWriterViolations(doc: Json, issue: string): string[];
  guardWriterPaths(runDir: string, issue: string): string;
  sanitiseDisplay(value: unknown): string;
  validateEvidenceDocument(name: string, doc: unknown): { ok: boolean; violations: unknown[]; unavailable?: string };
  writeEvidenceFile(issueDir: string, name: string, doc: unknown): string;
  WriterFault: new (...args: never[]) => Error;
} = require("./evidence");

const LABEL = "faff ac-exception";
const FILE = "ac-exception-ratification.json";
const STAMP_TYPE = "ac-exception-ratification-stamp";
const USAGE = "usage: faff ac-exception ratify --run-dir DIR --issue ID --ac-id ID --reason TEXT [--decision-ref REF] [--json]\n"
  + "       faff ac-exception reject --run-dir DIR --issue ID --ac-id ID --reason TEXT [--decision-ref REF] [--json]\n"
  + "       faff ac-exception status --run-dir DIR --issue ID [--json]";
const ISSUE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const URL_RE = /^[A-Za-z][A-Za-z0-9+.-]*:\/\//;
const ATTENDED_NOTE = "this counts only if the run's anchored level is L1 or L2";

const DECIDE_SPEC = { flags: {
  "--run-dir": { arity: 1 }, "--issue": { arity: 1 }, "--ac-id": { arity: 1 }, "--reason": { arity: 1 }, "--decision-ref": { arity: 1 }, "--json": { arity: 0 },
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

function readOrNull(file: string): Buffer | null {
  try { return readFileSync(file); } catch { return null; }
}

function gitSetting(key: string): string | null {
  const r = spawnSync("git", ["config", "--get", key], { cwd: process.cwd(), encoding: "utf8" });
  const value = r.status === 0 ? String(r.stdout).trim() : "";
  return value === "" ? null : value;
}

// "Name <email>" from the repository's git settings; null when either is unset or holds a control or bidirectional character.
function decidedBy(): string | null {
  const name = gitSetting("user.name");
  const email = gitSetting("user.email");
  if (name === null || email === null || holdsUnsafeCharacter(name) || holdsUnsafeCharacter(email)) return null;
  return `${name} <${email}>`;
}

// A URL pointer is kept without its query string, which can carry a token; the fragment stays.
function withoutQuery(ref: string): string {
  if (!URL_RE.test(ref)) return ref;
  const query = ref.indexOf("?");
  const fragment = ref.indexOf("#");
  if (query === -1 || (fragment !== -1 && fragment < query)) return ref;
  return ref.slice(0, query) + (fragment === -1 ? "" : ref.slice(fragment));
}

function schemaFault(checked: { violations: unknown[]; unavailable?: string }): string {
  if (checked.unavailable !== undefined) return `schema ${checked.unavailable} is unavailable`;
  const first = checked.violations[0];
  return sanitiseDisplay(isRecord(first) && typeof first["message"] === "string" ? first["message"] : "see faff evidence validate");
}

// Every stamp digest the log holds for the issue, in order; null when a line other than a torn final one is unparseable.
function stampDigests(eventsText: string, issue: string): string[] | null {
  const lines = eventsText.split("\n");
  const digests: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (line.trim() === "") continue;
    let event: unknown;
    try { event = JSON.parse(line); } catch {
      if (i === lines.length - 1) continue;
      return null;
    }
    if (!isRecord(event) || event["type"] !== STAMP_TYPE) continue;
    const data = event["data"];
    const same = (value: unknown): boolean => typeof value === "string" && value.toLowerCase() === issue.toLowerCase();
    if (!same(event["issue"])) continue;
    digests.push(isRecord(data) && same(data["issue"]) && typeof data["sha256"] === "string" ? data["sha256"] : "");
  }
  return digests;
}

type Prior = { entries: unknown[]; note: string | null } | { refusal: string };

// The entries already recorded. Runs under the lock; an interrupted earlier call is completed first.
function priorEntries(issueDir: string, eventsBytes: Buffer, issue: string): Prior {
  const file = join(issueDir, FILE);
  const pending = `${file}.tmp`;
  const digests = stampDigests(eventsBytes.toString("utf8"), issue);
  const latest = digests === null ? null : digests[digests.length - 1] ?? null;
  const mismatch: Prior = { refusal: "the ratification file does not match its latest stamp; nothing written" };
  if (digests === null) return mismatch;
  let note: string | null = null;
  const pendingBytes = readOrNull(pending);
  if (pendingBytes !== null && latest !== null && sha256(pendingBytes) === latest) {
    renameSync(pending, file);
    note = "an earlier call stamped its decision but did not finish placing the file; it is now in place";
  }
  const fileBytes = readOrNull(file);
  if (fileBytes === null) {
    return { entries: [], note: latest === null ? null : "a recorded decision is missing: the ratification file is gone" };
  }
  if (readRatifications(fileBytes, eventsBytes, issue) !== null) return { entries: entriesOf(fileBytes), note };
  const earlier = digests.slice(0, -1);
  if (pendingBytes === null && earlier.includes(sha256(fileBytes))) {
    let doc: unknown;
    try { doc = JSON.parse(fileBytes.toString("utf8")); } catch { return mismatch; }
    if (!validateEvidenceDocument(FILE, doc).ok || !isRecord(doc) || String(doc["issue"]).toLowerCase() !== issue.toLowerCase()) return mismatch;
    return { entries: entriesOf(fileBytes), note: "one recorded decision is missing: the file matches the stamp before the latest" };
  }
  return mismatch;
}

function entriesOf(bytes: Buffer): unknown[] {
  const doc: unknown = JSON.parse(bytes.toString("utf8"));
  return isRecord(doc) && Array.isArray(doc["ratifications"]) ? doc["ratifications"] : [];
}

function describeEntry(entry: RatificationEntry, issue: string): string {
  return [
    `${sanitiseDisplay(issue)}: ${sanitiseDisplay(entry.ac_id)} ${entry.outcome} by ${sanitiseDisplay(entry.decided_by)} (self-declared, nothing verifies the name)`,
    ATTENDED_NOTE,
  ].join("\n");
}

function decide(outcome: "ratified" | "rejected", args: string[]): number {
  const { values, errors } = parseArgs(args, DECIDE_SPEC);
  if (errors.length > 0) return usageError(errors, USAGE);
  const runDir = text(values["--run-dir"]);
  const issue = text(values["--issue"]);
  const acId = text(values["--ac-id"]);
  if (runDir === null || issue === null || acId === null) return usageError([{ code: "missing-value", detail: "--run-dir, --issue and --ac-id are required" }], USAGE);
  if (process.stdin.isTTY !== true) return fail(2, "standard input is not a terminal; run this command yourself in a real terminal");
  let issueDir: string;
  try { issueDir = guardWriterPaths(runDir, issue); }
  catch (e) {
    if (e instanceof WriterFault) return fail(2, e.message);
    throw e;
  }
  const by = decidedBy();
  if (by === null) return fail(2, "git user.name and user.email must both be set in this repository, on one line with no control character; the record names who decided");

  const reason = (text(values["--reason"]) ?? "").trim();
  const ref = (text(values["--decision-ref"]) ?? "").trim();
  if (reason === "") return fail(1, "a reason is required: say why the decision is made");
  if (holdsUnsafeCharacter(reason) || holdsUnsafeCharacter(ref)) return fail(1, "the reason and the decision reference must each be one line with no control character");

  const checklistFile = join(issueDir, "ac-checklist.json");
  const checklistBytes = readOrNull(checklistFile);
  if (checklistBytes === null) return fail(1, "ac-checklist.json is missing or unreadable");
  let checklist: unknown;
  try { checklist = JSON.parse(checklistBytes.toString("utf8")); } catch { return fail(1, "ac-checklist.json is not JSON"); }
  if (!isRecord(checklist) || acChecklistWriterViolations(checklist, issue).length > 0) return fail(1, "ac-checklist.json fails the checklist checks; run faff evidence validate");
  const rows = (Array.isArray(checklist["criteria"]) ? checklist["criteria"] : []).filter((c: unknown) => isRecord(c) && c["ac_id"] === acId);
  const row = rows[0];
  if (rows.length !== 1 || !isRecord(row)) return fail(1, `criterion ${quoted(acId)} ${rows.length === 0 ? "is not in the checklist" : "appears more than once in the checklist"}`);
  if (!isRecord(row["exception"]) || row["passed"] !== false) return fail(1, `criterion ${quoted(acId)} carries no exception`);
  if (typeof row["ac"] !== "string" || row["text_sha256"] !== criterionTextSha256(row["ac"])) return fail(1, `criterion ${quoted(acId)} text digest does not match`);
  const checklistDigest = sha256(checklistBytes);

  const root = findRoot();
  let secrets: string[];
  try { secrets = resolveKnownSecretValues(root); }
  catch { return fail(2, "the redaction config could not be read; nothing written"); }
  const runDirReal = dirname(issueDir);
  try {
    return withFileLock(join(runDir, `ac-exception-${issue}.lock`), () => {
      const again = readOrNull(checklistFile);
      if (again === null || sha256(again) !== checklistDigest) return fail(1, "the checklist changed while recording; run the command again");
      const eventsFile = join(runDirReal, "events.jsonl");
      const eventsBytes = readOrNull(eventsFile);
      if (eventsBytes === null) return fail(2, "--run-dir has no events.jsonl to record the ac-exception-ratification-stamp event in; nothing written");
      const prior = priorEntries(issueDir, eventsBytes, issue);
      if ("refusal" in prior) return fail(2, prior.refusal);
      if (prior.note !== null) process.stderr.write(`${LABEL}: ${prior.note}\n`);

      const redacted = redactKnownSecrets({ reason, decision_ref: ref === "" ? null : withoutQuery(ref) }, secrets);
      const entry: RatificationEntry = {
        ac_id: acId, text_sha256: text(row["text_sha256"]) ?? "", outcome, subject: { kind: "ac-checklist", sha256: checklistDigest },
        decided_by: by, role: "operator", authentication: "self-declared", reason: redacted.reason, decision_ref: redacted.decision_ref, recorded_at: new Date().toISOString(),
      };
      const doc = stampFaffVersion({ schema_version: 1, issue, ratifications: [...prior.entries, entry] }, resolveFaffVersion().version);
      const checked = validateEvidenceDocument(FILE, doc);
      if (!checked.ok) return fail(2, `the record fails its schema: ${schemaFault(checked)}`);
      const pending = writeEvidenceFile(issueDir, `${FILE}.tmp`, doc);
      try {
        appendEventRecord(runDirReal, basename(runDirReal), { phase: "build", type: STAMP_TYPE, issue, data: { issue, sha256: sha256(readFileSync(pending)) } });
      } catch {
        return fail(2, "cannot append the ac-exception-ratification-stamp event; the decision does not count until it is stamped");
      }
      try { renameSync(pending, join(issueDir, FILE)); }
      catch { return fail(2, "the decision is stamped but the file could not be placed; run the command again to complete it"); }
      process.stdout.write(`${values["--json"] === true ? JSON.stringify(entry) : describeEntry(entry, issue)}\n`);
      return 0;
    }, { code: "RATIFICATION_BUSY", label: "ac-exception ratification" });
  } catch (e) {
    return fail(2, e instanceof Error ? sanitiseDisplay(e.message) : "could not record the decision");
  }
}

// A command is exact and single-quoted for a POSIX shell, joined to its flag with `=` so a value starting with `--`
// is not read as a flag; the empty --reason is for the person to fill in. null when a value holds a control character.
function commandFor(verb: string, runDir: string, issue: string, acId: string): string | null {
  if ([runDir, issue, acId].some((value) => holdsUnsafeCharacter(value))) return null;
  return `faff ac-exception ${verb} --run-dir=${shellQuote(runDir)} --issue=${shellQuote(issue)} --ac-id=${shellQuote(acId)} --reason=''`;
}

function status(args: string[]): number {
  const { values, errors } = parseArgs(args, STATUS_SPEC);
  if (errors.length > 0) return usageError(errors, USAGE);
  const runDir = text(values["--run-dir"]);
  const issue = text(values["--issue"]);
  if (runDir === null || issue === null) return usageError([{ code: "missing-value", detail: "--run-dir and --issue are required" }], USAGE);
  if (!ISSUE_RE.test(issue) || issue.includes("..")) return fail(2, "--issue is not a valid issue id");
  const checklistBytes = readOrNull(join(runDir, issue, "ac-checklist.json"));
  if (checklistBytes === null) return fail(2, "ac-checklist.json is missing or unreadable");
  let checklist: unknown;
  try { checklist = JSON.parse(checklistBytes.toString("utf8")); } catch { return fail(2, "ac-checklist.json is not JSON"); }
  const criteria = isRecord(checklist) && Array.isArray(checklist["criteria"]) ? checklist["criteria"] : [];
  const rows = criteria.filter((c: unknown): c is Json => isRecord(c) && isRecord(c["exception"]) && typeof c["ac_id"] === "string");

  const fileBytes = readOrNull(join(runDir, issue, FILE));
  const entries = readRatifications(fileBytes, readOrNull(join(runDir, "events.jsonl")), issue);
  const untrusted = fileBytes !== null && entries === null;
  const digest = sha256(checklistBytes);
  const exceptions = rows.map((row) => {
    const exception: Json = isRecord(row["exception"]) ? row["exception"] : {};
    const id = text(row["ac_id"]) ?? "";
    return {
      ac_id: id, criterion: text(row["ac"]) ?? "", justification: text(exception["justification"]) ?? "", built_instead: text(exception["built_instead"]) ?? "",
      state: exceptionState(row, entries?.get(id), digest),
    };
  });
  const lines: string[] = [];
  const name = sanitiseDisplay(issue);
  if (exceptions.length === 0) lines.push(`${name}: no criterion is unmet by exception`);
  else lines.push(`${name}: ${exceptions.length} acceptance ${exceptions.length === 1 ? "criterion is" : "criteria are"} unmet by exception`);
  if (untrusted) lines.push("the ratification file does not match its latest stamp");
  for (const e of exceptions) {
    lines.push(`  ${sanitiseDisplay(e.ac_id)}: ${e.state}`, `    criterion: ${sanitiseDisplay(e.criterion)}`, `    justification: ${sanitiseDisplay(e.justification)}`, `    built instead: ${sanitiseDisplay(e.built_instead)}`);
  }
  const ratify = exceptions.map((e) => ({ ac_id: e.ac_id, command: commandFor("ratify", runDir, issue, e.ac_id) }));
  const reject = exceptions.map((e) => ({ ac_id: e.ac_id, command: commandFor("reject", runDir, issue, e.ac_id) }));
  if (exceptions.length > 0) {
    lines.push("to decide, run one of these yourself in a real terminal and fill in the reason:");
    for (const [i, e] of exceptions.entries()) {
      lines.push(`  ${sanitiseDisplay(e.ac_id)}`, `    ratify: ${ratify[i]?.command === null ? "(no safe command)" : sanitiseDisplay(ratify[i]?.command)}`, `    reject: ${reject[i]?.command === null ? "(no safe command)" : sanitiseDisplay(reject[i]?.command)}`);
    }
    lines.push(`${ATTENDED_NOTE}; status reads the run directory; the merge paths judge the anchor`);
  }
  const plain = `${lines.join("\n")}\n`;
  if (values["--json"] === true) {
    process.stdout.write(`${JSON.stringify({ issue, exceptions, ratify_commands: ratify, reject_commands: reject, text: plain })}\n`);
    return 0;
  }
  process.stdout.write(plain);
  return 0;
}

export function cmdAcException(argv: string[]): number {
  const [verb, ...args] = argv;
  if (verb === "--help" && args.length === 0) {
    process.stdout.write(`${USAGE}\n`);
    return 0;
  }
  if (verb === "ratify") return decide("ratified", args);
  if (verb === "reject") return decide("rejected", args);
  if (verb === "status") return status(args);
  process.stderr.write(`${USAGE}\n`);
  return 2;
}
