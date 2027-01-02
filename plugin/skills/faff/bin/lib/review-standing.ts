// ===========================================================================
// === region:governance — review-standing: when a code-review pass stands ===
//
// One rule decides whether a review `pass` stands. Every defect finding has a settled outcome, and every
// finding settled as an accepted risk at or above the threshold is covered by an acceptance that a person
// recorded for this exact verdict. The evidence writers (governance) and the merge readers (factory) both
// call it, so no caller carries its own copy.
//
// Pure over its inputs: the verdict, and the bytes of review-acceptance.json, of the run's events.jsonl and
// of review-verdict.json. The one read it makes is the bundled schema for review-acceptance.json. Total:
// nothing here throws, and a file it cannot trust reads as no acceptance at all.
// ===========================================================================

const nodeCrypto: { createHash(alg: string): { update(data: Uint8Array): { digest(enc: "hex"): string } } } = require("node:crypto");
const nodeFs: { readFileSync(file: string, enc: "utf8"): string } = require("node:fs");
const nodePath: { join(...parts: string[]): string } = require("node:path");
const { HERE }: { HERE: string } = require("./shared-infra");
const { validateAgainstSchema }: { validateAgainstSchema(doc: unknown, schema: unknown): string[] } = require("./contract-engine");
const { REVIEW_DISPOSITIONS, REVIEW_SEVERITIES }: { REVIEW_DISPOSITIONS: string[]; REVIEW_SEVERITIES: string[] } = require("./review-vocab");
const { lastStampSha }: { lastStampSha(eventsText: string, issue: string, stampType: string): string | null } = require("./human-only-acs");

export type BlockReason = "unsettled" | "needs-acceptance" | "stale-acceptance";

export interface Blocking {
  finding_id: string | null;
  severity: string | null;
  title: string | null;
  reason: BlockReason;
}

export interface Standing {
  signal: string;
  standing: boolean;
  blocking: Blocking[];
}

export type AcceptanceRead =
  | { state: "absent" }
  | { state: "stale" }
  | { state: "valid"; accepted: readonly string[] };

export interface AcceptanceInput {
  fileBytes: Uint8Array | null;
  eventsBytes: Uint8Array | null;
  verdictBytes: Uint8Array;
  issue: string;
}

// The severities at and above which an accepted risk needs someone other than the builder.
const THRESHOLD: readonly string[] = Object.freeze(["critical", "major"]);
const SETTLED: readonly string[] = REVIEW_DISPOSITIONS.filter((d) => d !== "open");
const ACCEPTED_RISK = "accepted-risk";
const STAMP_TYPE = "review-acceptance-stamp";
const ABSENT: AcceptanceRead = Object.freeze({ state: "absent" });

const REASON_WORDS: Record<BlockReason, string> = {
  "unsettled": "no settled outcome",
  "needs-acceptance": "accepted risk with no acceptance by someone other than the builder",
  "stale-acceptance": "accepted risk whose acceptance was recorded for a different version of the verdict",
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function decode(bytes: Uint8Array): string {
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

function sha256(bytes: Uint8Array): string {
  return nodeCrypto.createHash("sha256").update(bytes).digest("hex");
}

// A missing severity, or one outside the enum, is a defect and counts as at the threshold.
function isDefect(severity: string | null): boolean {
  return severity !== "observation";
}

function atThreshold(severity: string | null): boolean {
  return severity === null || !REVIEW_SEVERITIES.includes(severity) || THRESHOLD.includes(severity);
}

type Identified = { id: string | null; severity: string | null; title: string | null; disposition: unknown };

function identify(finding: unknown): Identified {
  const f = isRecord(finding) ? finding : {};
  const id = f["finding_id"];
  return { id: typeof id === "string" && id !== "" ? id : null, severity: text(f["severity"]), title: text(f["title"]), disposition: f["disposition"] };
}

function blockingOf(f: Omit<Identified, "disposition">, reason: BlockReason): Blocking {
  return { finding_id: f.id, severity: f.severity, title: f.title, reason };
}

function isUnsettled(f: Identified): boolean {
  return isDefect(f.severity) && !SETTLED.includes(String(f.disposition));
}

// An accepted risk at the threshold: the one outcome an acceptance can cover.
function isSeriousRisk(f: Identified): boolean {
  return f.disposition === ACCEPTED_RISK && atThreshold(f.severity);
}

function findingList(findings: unknown): { list: unknown[]; malformed: boolean } {
  if (findings === undefined) return { list: [], malformed: false };
  return Array.isArray(findings) ? { list: findings, malformed: false } : { list: [], malformed: true };
}

// The open-finding half of the rule: every defect finding whose outcome is not fixed, refuted or
// accepted-risk (open, null, absent or outside the enum), in verdict order.
function unsettledFindings(findings: unknown): Blocking[] {
  const { list, malformed } = findingList(findings);
  const blocking: Blocking[] = malformed ? [blockingOf({ id: null, severity: null, title: null }, "unsettled")] : [];
  for (const finding of list) {
    const f = identify(finding);
    if (isUnsettled(f)) blocking.push(blockingOf(f, "unsettled"));
  }
  return blocking;
}

function reviewStanding(verdict: unknown, acceptance: AcceptanceRead): Standing {
  const v = isRecord(verdict) ? verdict : {};
  const signal = text(v["signal"]) ?? "";
  if (signal !== "pass") return { signal, standing: false, blocking: [] };
  const { list, malformed } = findingList(v["findings"]);
  const blocking: Blocking[] = malformed ? [blockingOf({ id: null, severity: null, title: null }, "unsettled")] : [];
  for (const finding of list) {
    const f = identify(finding);
    if (isUnsettled(f)) {
      blocking.push(blockingOf(f, "unsettled"));
    } else if (isSeriousRisk(f)) {
      if (acceptance.state === "stale") blocking.push(blockingOf(f, "stale-acceptance"));
      else if (acceptance.state === "absent" || f.id === null || !acceptance.accepted.includes(f.id)) blocking.push(blockingOf(f, "needs-acceptance"));
    }
  }
  return { signal, standing: blocking.length === 0, blocking };
}

// Whether `b` is the entry the rule built for `f`: the same id, severity and title, and a reason `f` can have.
function isEntryFor(b: Blocking, f: Identified): boolean {
  const canHaveReason = b.reason === "unsettled" ? isUnsettled(f) : isSeriousRisk(f);
  return canHaveReason && f.id === b.finding_id && f.severity === b.severity && f.title === b.title;
}

// The verdict's own record behind each entry of `blocking`, in the same order, or null where there is none.
// The entries are the findings that blocked, in verdict order, so one walk pairs them. The id cannot pair
// them, since a legacy finding has none. An earlier finding with the same id, severity and title but a
// settled outcome cannot have the entry's reason, so the walk passes over it.
function blockingRecords(verdict: unknown, blocking: readonly Blocking[]): Array<Record<string, unknown> | null> {
  const records: Array<Record<string, unknown> | null> = blocking.map(() => null);
  let next = 0;
  for (const finding of findingList(isRecord(verdict) ? verdict["findings"] : undefined).list) {
    const b = blocking[next];
    if (b === undefined) break;
    if (isEntryFor(b, identify(finding))) records[next++] = isRecord(finding) ? finding : null;
  }
  return records;
}

// The ids of the accepted risks at or above the threshold, each once, in verdict order. A person's acceptance
// must name every one of them, since a new record replaces the one before. A finding with no id reads as null.
function seriousRiskIds(verdict: unknown): Array<string | null> {
  const { list } = findingList(isRecord(verdict) ? verdict["findings"] : undefined);
  return [...new Set(list.map(identify).filter(isSeriousRisk).map((f) => f.id))];
}

// One line per blocking finding, unsanitised: callers pass it through sanitiseDisplay before printing.
function blockerLine(b: Blocking): string {
  const id = b.finding_id ?? (b.title === null ? "(no id)" : `(no id) ${b.title}`);
  return `review finding ${id} (${b.severity ?? "no severity"}): ${REASON_WORDS[b.reason]}`;
}

let schemaCache: unknown = null;

// The bundled copy evidence.js validates against (its BUNDLE_DIR); a schema that cannot be read fails closed.
function acceptanceSchema(): unknown {
  schemaCache ??= JSON.parse(nodeFs.readFileSync(nodePath.join(HERE, "..", "contracts", "evidence-v0.4", "schema", "review-acceptance.schema.json"), "utf8"));
  return schemaCache;
}

function namesAcceptedRisks(verdict: unknown, accepted: string[]): boolean {
  const { list } = findingList(isRecord(verdict) ? verdict["findings"] : undefined);
  const ids = new Set(list.map(identify).filter((f) => f.disposition === ACCEPTED_RISK).map((f) => f.id));
  return accepted.every((id) => ids.has(id));
}

// The acceptance is trusted only when it is the file `faff review-acceptance record` wrote for this
// verdict: valid against its schema, for this issue, hashed by the latest stamp event, and naming findings
// the verdict settled as accepted risks. A file for another version of the verdict reads as stale; any other
// untrusted file reads as no acceptance.
function readReviewAcceptance(input: AcceptanceInput): AcceptanceRead {
  try {
    if (input.fileBytes === null) return ABSENT;
    const doc: unknown = JSON.parse(decode(input.fileBytes));
    if (!isRecord(doc) || validateAgainstSchema(doc, acceptanceSchema()).length > 0) return ABSENT;
    if (typeof doc["issue"] !== "string" || doc["issue"].toLowerCase() !== input.issue.toLowerCase()) return ABSENT;
    const stamp = input.eventsBytes === null ? null : lastStampSha(decode(input.eventsBytes), input.issue, STAMP_TYPE);
    if (stamp === null || stamp !== sha256(input.fileBytes)) return ABSENT;
    const subject = doc["subject"];
    if (!isRecord(subject) || subject["sha256"] !== sha256(input.verdictBytes)) return { state: "stale" };
    const accepted = (Array.isArray(doc["accepted"]) ? doc["accepted"] : []).map((a: unknown) => (isRecord(a) ? a["finding_id"] : undefined));
    if (!accepted.every((id): id is string => typeof id === "string")) return ABSENT;
    if (!namesAcceptedRisks(JSON.parse(decode(input.verdictBytes)), accepted)) return ABSENT;
    return { state: "valid", accepted };
  } catch {
    return ABSENT;
  }
}

module.exports = { REVIEW_ACCEPTANCE_THRESHOLD: THRESHOLD, atThreshold, blockerLine, blockingRecords, readReviewAcceptance, reviewStanding, seriousRiskIds, unsettledFindings };
