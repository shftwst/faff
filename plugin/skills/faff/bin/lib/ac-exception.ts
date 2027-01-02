// === region:governance — ac-exception — FAFF-1622: the rules for an acceptance criterion recorded unmet by exception ===
import { createHash } from "node:crypto";

type Row = Record<string, unknown>;

const object = (v: unknown): v is Row => typeof v === "object" && v !== null && !Array.isArray(v);
const FORBIDDEN_TEXT = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/;
const UTC_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

export const criterionTextSha256 = (text: string): string =>
  createHash("sha256").update(text.replace(/^\s+|\s+$/g, "").replace(/\s+/g, " "), "utf8").digest("hex");

export const holdsForbiddenCharacter = (text: string): boolean => FORBIDDEN_TEXT.test(text);

export function codeSpan(text: string): string {
  const fence = "`".repeat(longestBacktickRun(text) + 1);
  const pad = text.startsWith("`") || text.endsWith("`") ? " " : "";
  return `${fence}${pad}${text}${pad}${fence}`;
}

function longestBacktickRun(text: string): number {
  return Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
}

function fenced(text: string): string {
  const fence = "`".repeat(Math.max(3, longestBacktickRun(text) + 1));
  return `${fence}text\n${text}\n${fence}`;
}

export function exceptionViolations(row: unknown, index: number): string[] {
  if (!object(row)) return [];
  const at = `criteria[${index}]`;
  const out: string[] = [];
  const exception = row.exception;
  if (object(exception)) {
    if (row.passed !== false) out.push(`${at}: an excepted criterion stays unmet`);
    if (typeof row.ac_id !== "string") out.push(`${at}: an excepted criterion needs its ac_id`);
    const recordedAt = exception.recorded_at;
    if (typeof recordedAt !== "string" || !UTC_TIME.test(recordedAt) || Number.isNaN(Date.parse(recordedAt))) {
      out.push(`${at}: exception recorded_at is malformed`);
    }
    if (row.text_sha256 === undefined) out.push(`${at}: an excepted criterion needs text_sha256`);
  }
  if (row.text_sha256 !== undefined && typeof row.ac === "string" && row.text_sha256 !== criterionTextSha256(row.ac)) {
    out.push(`${at}: text_sha256 does not match the criterion text`);
  }
  if (object(exception) && [exception.justification, exception.built_instead].some((t) => typeof t === "string" && holdsForbiddenCharacter(t))) {
    out.push(`${at}: exception text holds a control or bidirectional character`);
  }
  return out;
}

export interface RenderedDecision {
  outcome: "ratified" | "rejected";
  name: string;
  recorded_at: string;
  reason: string;
}

function decisionLines(decision: RenderedDecision | undefined): string[] {
  if (decision === undefined) return ["Ratification: none", ""];
  const verb = decision.outcome === "ratified" ? "Ratified" : "Rejected";
  return [`${verb}: by ${codeSpan(decision.name)} on ${decision.recorded_at}`, "", "Reason:", "", fenced(decision.reason), ""];
}

export function renderExceptions(criteria: unknown, decisions: ReadonlyMap<string, RenderedDecision> = new Map()): string {
  const excepted = (Array.isArray(criteria) ? criteria : []).flatMap((c) => (object(c) && object(c.exception) ? [{ c, exception: c.exception }] : []));
  if (excepted.length === 0) return "";
  const allRatified = excepted.every(({ c }) => decisions.get(String(c.ac_id))?.outcome === "ratified");
  const one = excepted.length === 1;
  const sentence = `${one ? "1 acceptance criterion is" : `${excepted.length} acceptance criteria are`} unmet by exception. `
    + (allRatified ? `A person ratified ${one ? "it" : "each one"}.` : `Merging stays refused until a person ratifies ${one ? "it" : "each one"}.`);
  const sections = excepted.map(({ c, exception }) => {
    return [
      `### ${codeSpan(String(c.ac_id))}`,
      "",
      `Criterion: ${codeSpan(String(c.ac))}`,
      `Text digest: ${codeSpan(String(c.text_sha256))}`,
      `Recorded: ${String(exception.recorded_at)}`,
      ...decisionLines(decisions.get(String(c.ac_id))),
      "Justification:",
      "",
      fenced(String(exception.justification)),
      "",
      "Built instead:",
      "",
      fenced(String(exception.built_instead)),
    ].join("\n");
  });
  return ["## Exceptions", "", sentence, "", ...sections.flatMap((s) => [s, ""])].join("\n").replace(/\n+$/, "\n");
}
