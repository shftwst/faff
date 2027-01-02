// ===========================================================================
// === region:governance — ac-exception-ratification — FAFF-1624: the reader of a person's ratification of an acceptance criterion exception ===
//
// Pure: takes the exact bytes of ac-exception-ratification.json and of the events.jsonl that carries its
// stamp, never touches git or the filesystem. Returns the latest entry per criterion only when the file is
// well formed, names the issue and is the very file the latest stamp event hashed; every other case returns
// null (nothing trusted). Total: nothing here throws.
// ===========================================================================
import { createHash } from "node:crypto";
import { criterionTextSha256 } from "./ac-exception";

const { lastStampSha }: { lastStampSha(eventsText: string, issue: string, stampType: string): string | null } = require("./human-only-acs");

export interface RatificationEntry {
  ac_id: string;
  text_sha256: string;
  outcome: string;
  subject: { kind: string; sha256: string };
  decided_by: string;
  role: string;
  authentication: string;
  reason: string;
  decision_ref: string | null;
  recorded_at: string;
}

export type ExceptionState = "unratified" | "ratified" | "rejected" | "stale";

export interface Assessment {
  accepted: boolean;
  line: string | null;
  record: { ac_id: string; text_sha256: string; decided_by: string; recorded_at: string } | null;
}

export interface AcceptingSource {
  kind: string;
  assess(row: unknown, checklistDigest: string): Assessment;
}

export interface PersonRatificationInput {
  fileBytes: Uint8Array | null;
  eventsBytes: Uint8Array | null;
  stampIssue: string;
  level: string | null;
  checkChecklist: boolean;
  anchoredChecklistBytes: Uint8Array | null;
}

const STAMP_TYPE = "ac-exception-ratification-stamp";
const DECIDED_BY = /^(?=[^\r\n<>]*[^\s<>])[^\r\n<>]* <[^\s<>]+>$/;
const ONE_LINE = /^(?=[^\r\n]*\S)[^\r\n]*$/;
const RECORDED_AT = /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]+)?(Z|[+-][0-9]{2}:[0-9]{2})$/;
const UNSAFE_TEXT = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/;
const SAFE_ID = /^[a-z][a-z0-9]{1,15}-[1-9][0-9]*#(ac-[1-9][0-9]*|done:[1-9][0-9]*)$/;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const sha256 = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");
const decode = (bytes: Uint8Array): string => new TextDecoder("utf-8", { fatal: true }).decode(bytes);
export const holdsUnsafeCharacter = (text: string): boolean => UNSAFE_TEXT.test(text);
const str = (value: unknown): string | null => (typeof value === "string" ? value : null);

function entryOf(raw: unknown): RatificationEntry | null {
  if (!isRecord(raw)) return null;
  const subject = raw["subject"];
  if (!isRecord(subject) || subject["kind"] !== "ac-checklist" || typeof subject["sha256"] !== "string") return null;
  const ref = raw["decision_ref"];
  if (ref !== null && (typeof ref !== "string" || !ONE_LINE.test(ref))) return null;
  const acId = str(raw["ac_id"]);
  const textSha = str(raw["text_sha256"]);
  const outcome = str(raw["outcome"]);
  const by = str(raw["decided_by"]);
  const reason = str(raw["reason"]);
  const at = str(raw["recorded_at"]);
  if (acId === null || !SAFE_ID.test(acId) || textSha === null || outcome === null || by === null || reason === null || at === null) return null;
  if (raw["role"] !== "operator" || raw["authentication"] !== "self-declared") return null;
  if (!DECIDED_BY.test(by) || !ONE_LINE.test(reason) || !RECORDED_AT.test(at)) return null;
  if (holdsUnsafeCharacter(by) || holdsUnsafeCharacter(reason)) return null;
  return {
    ac_id: acId, text_sha256: textSha, outcome, subject: { kind: "ac-checklist", sha256: subject["sha256"] },
    decided_by: by, role: "operator", authentication: "self-declared", reason, decision_ref: ref, recorded_at: at,
  };
}

// The latest entry per ac_id, or null when nothing in the file can be trusted.
export function readRatifications(fileBytes: Uint8Array | null, eventsBytes: Uint8Array | null, issue: string): Map<string, RatificationEntry> | null {
  try {
    if (fileBytes === null || eventsBytes === null) return null;
    const doc: unknown = JSON.parse(decode(fileBytes));
    if (!isRecord(doc) || doc["schema_version"] !== 1) return null;
    if (typeof doc["issue"] !== "string" || doc["issue"].toLowerCase() !== issue.toLowerCase()) return null;
    const list = doc["ratifications"];
    if (!Array.isArray(list) || list.length === 0) return null;
    const latest = new Map<string, RatificationEntry>();
    for (const raw of list) {
      const entry = entryOf(raw);
      if (entry === null) return null;
      latest.set(entry.ac_id, entry);
    }
    const stamp = lastStampSha(decode(eventsBytes), issue, STAMP_TYPE);
    if (stamp === null || stamp !== sha256(fileBytes)) return null;
    return latest;
  } catch {
    return null;
  }
}

export function exceptionState(row: unknown, entry: RatificationEntry | undefined, checklistDigest: string): ExceptionState {
  if (entry === undefined) return "unratified";
  const ac = isRecord(row) ? row["ac"] : undefined;
  const rowDigest = isRecord(row) ? row["text_sha256"] : undefined;
  const matches = entry.subject.kind === "ac-checklist" && entry.subject.sha256 === checklistDigest
    && typeof ac === "string" && entry.text_sha256 === rowDigest && entry.text_sha256 === criterionTextSha256(ac);
  if (!matches) return "stale";
  return entry.outcome === "ratified" || entry.outcome === "rejected" ? entry.outcome : "stale";
}

const UNUSABLE_ID = "(criterion without a usable id)";

export function safeAcId(row: unknown): string {
  const id = isRecord(row) ? row["ac_id"] : undefined;
  return typeof id === "string" && SAFE_ID.test(id) ? id : UNUSABLE_ID;
}

const refuse = (line: string): Assessment => ({ accepted: false, line, record: null });

export function personRatificationSource(input: PersonRatificationInput): AcceptingSource {
  const entries = readRatifications(input.fileBytes, input.eventsBytes, input.stampIssue);
  return {
    kind: "person-ratification",
    assess(row: unknown, checklistDigest: string): Assessment {
      const id = safeAcId(row);
      if (input.fileBytes !== null && entries === null) return refuse(`${id}: the ratification file is not trusted (malformed, or not the file its latest stamp hashes)`);
      const acId = isRecord(row) ? row["ac_id"] : undefined;
      const entry = typeof acId === "string" ? entries?.get(acId) : undefined;
      if (id === UNUSABLE_ID) return refuse(`${id}: ratification no longer matches the checklist or the criterion text`);
      const state = exceptionState(row, entry, checklistDigest);
      if (state === "unratified") return refuse(`${id}: unmet by exception, not ratified`);
      if (state === "rejected") return refuse(`${id}: exception rejected`);
      const stale = `${id}: ratification no longer matches the checklist or the criterion text`;
      if (state === "stale") return refuse(stale);
      if (input.checkChecklist && (input.anchoredChecklistBytes === null || sha256(input.anchoredChecklistBytes) !== checklistDigest)) return refuse(stale);
      if (input.level !== "L1" && input.level !== "L2") return refuse(`${id}: a self-declared ratification counts only on an attended run (L1 or L2)`);
      if (entry === undefined) return refuse(stale);
      return { accepted: true, line: null, record: { ac_id: entry.ac_id, text_sha256: entry.text_sha256, decided_by: entry.decided_by, recorded_at: entry.recorded_at } };
    },
  };
}
