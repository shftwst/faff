type CriterionKind = "scenario" | "assertion" | "prose";

export interface PrdCriterion {
  k: number;
  id: string | null;
  text: string;
  kind: CriterionKind;
}

export interface PrdCriteriaRead {
  criteria: PrdCriterion[];
  violations: string[];
}

export interface PrdMintResult {
  text: string;
  minted: Array<{ k: number; id: string }>;
  violations: string[];
}

interface ReadOptions {
  status?: string | null;
}

type Cause = "missing" | "near-miss" | "duplicate" | "merged" | "italic" | "empty";

interface Problem {
  cause: Cause;
  message: string;
}

interface Detail {
  criteria: PrdCriterion[];
  bodies: string[];
  problems: Problem[];
  lines: string[];
  bodyStart: number;
  bodyEnd: number;
}

interface Insertion {
  line: number;
  column: number;
}

// === region:factory — read and mint the stable ids of a PRD's acceptance criteria ===
const admissibility: {
  classifyAcceptanceCriteria(section: string): Array<{ text: string }>;
  classifyCriterion(text: string): CriterionKind;
  sectionBodyRange(lines: string[], heading: RegExp): { bodyStart: number; bodyEnd: number } | null;
} = require("./admissibility");
const acId: { parseLocalAcId(text: string): { local: string | null; text: string; nearMiss: boolean } } = require("./ac-id");

const ACCEPTANCE_HEADING_RE = /^\s*##\s+acceptance criteria/i;
const FENCE_RE = /^\s*(?:```|~~~)/;
const ITALIC_RE = /^_.*_$/;
const TASK_CHECKBOX_RE = /^\[[ xX]\]\s+/;
const LIST_MARKER_RE = /^(\s*)((?:[-*+]|\d+[.)])\s+)?/;
const TIER_PREFIX_RE = /^(?:holdout|integration):\s*/i;

function outsideDraft(status: string | null | undefined): boolean {
  return typeof status === "string" && status.trim() !== "" && !/^\s*draft/i.test(status);
}

function idNumber(id: string | null): number {
  return id === null ? 0 : Number(id.slice("ac-".length));
}

function italicLines(lines: string[], bodyStart: number, bodyEnd: number): number[] {
  const found: number[] = [];
  let fence = false;
  for (let i = bodyStart; i < bodyEnd; i++) {
    const line = (lines[i] ?? "").replace(/\s+$/, "");
    if (FENCE_RE.test(line)) {
      fence = !fence;
    } else if (!fence && ITALIC_RE.test(line.trim())) {
      found.push(i + 1);
    }
  }
  return found;
}

function readDetail(prdText: string, status: string | null | undefined): Detail {
  const lines = prdText.split(/\r?\n/);
  const range = admissibility.sectionBodyRange(lines, ACCEPTANCE_HEADING_RE);
  const bodyStart = range === null ? 0 : range.bodyStart;
  const bodyEnd = range === null ? 0 : range.bodyEnd;
  const units = range === null ? [] : admissibility.classifyAcceptanceCriteria(lines.slice(bodyStart, bodyEnd).join("\n"));

  const criteria: PrdCriterion[] = [];
  const bodies: string[] = [];
  const problems: Problem[] = [];
  const firstSeen = new Map<string, number>();
  units.forEach((unit, index) => {
    const k = index + 1;
    const body = unit.text.replace(TASK_CHECKBOX_RE, "");
    const parsed = acId.parseLocalAcId(body);
    const criterion: PrdCriterion = { k, id: parsed.local, text: parsed.text, kind: admissibility.classifyCriterion(parsed.text) };
    criteria.push(criterion);
    bodies.push(body);
    if (parsed.local === null) {
      problems.push(parsed.nearMiss
        ? { cause: "near-miss", message: `criterion ${k}: id is not a lowercase [ac-N]` }
        : { cause: "missing", message: `criterion ${k}: no [ac-N] id` });
    } else {
      const first = firstSeen.get(parsed.local);
      if (first === undefined) firstSeen.set(parsed.local, k);
      else problems.push({ cause: "duplicate", message: `criteria ${first} and ${k}: duplicate id ${parsed.local}` });
    }
    const later = body.split("\n").slice(1);
    if (later.some((line) => acId.parseLocalAcId(line.trim()).local !== null)) {
      problems.push({ cause: "merged", message: `criterion ${k}: holds more than one criterion; give each Given/When/Then block its own fence or bullet, separated by a blank line` });
    }
  });

  if (outsideDraft(status)) {
    const italics = italicLines(lines, bodyStart, bodyEnd);
    for (const n of italics) problems.push({ cause: "italic", message: `line ${n}: italic text is not read as a criterion` });
    if (criteria.length === 0 && italics.length === 0) problems.push({ cause: "empty", message: "acceptance section has no criteria" });
  }
  return { criteria, bodies, problems, lines, bodyStart, bodyEnd };
}

export function readPrdCriteria(prdText: string, opts?: ReadOptions): PrdCriteriaRead {
  const detail = readDetail(prdText, opts?.status);
  return { criteria: detail.criteria, violations: detail.problems.map((problem) => problem.message) };
}

function prefixLength(line: string, inFence: boolean): number {
  const marker = inFence ? null : line.match(LIST_MARKER_RE);
  let length = marker ? marker[0].length : (line.match(/^\s*/)?.[0].length ?? 0);
  if (marker && marker[2] !== undefined) {
    length += line.slice(length).match(TIER_PREFIX_RE)?.[0].length ?? 0;
  }
  return length + (line.slice(length).match(TASK_CHECKBOX_RE)?.[0].length ?? 0);
}

function locateFirstLines(detail: Detail): Insertion[] | null {
  const found: Insertion[] = [];
  let cursor = detail.bodyStart;
  let fence = false;
  for (const body of detail.bodies) {
    const first = (body.split("\n")[0] ?? "").trim();
    let placed = false;
    while (cursor < detail.bodyEnd && !placed) {
      const line = detail.lines[cursor] ?? "";
      const at = cursor;
      cursor += 1;
      if (FENCE_RE.test(line)) {
        fence = !fence;
        continue;
      }
      const column = prefixLength(line, fence);
      if (line.slice(column).trim() === first) {
        found.push({ line: at, column });
        placed = true;
      }
    }
    if (!placed) return null;
  }
  return found;
}

function lineStarts(text: string): number[] {
  const starts = [0];
  for (const match of text.matchAll(/\r?\n/g)) starts.push(match.index + match[0].length);
  return starts;
}

const mergeMessage = (k: number): string =>
  `criterion ${k}: minting would merge it with the criterion before it; give each Given/When/Then block its own fence or bullet, separated by a blank line`;
const changeMessage = (k: number): string => `criterion ${k}: minting would change its text or kind; add the id by hand`;

function mintRefusal(before: PrdCriterion[], expectedIds: string[], after: Detail): string | null {
  const differs = (i: number): boolean => {
    const was = before[i];
    const now = after.criteria[i];
    return now === undefined || was === undefined || now.text !== was.text || now.kind !== was.kind || now.id !== expectedIds[i];
  };
  const merged = after.criteria.length !== before.length || after.problems.some((problem) => problem.cause === "merged");
  if (merged) {
    const absorbed = before.findIndex((was, i) => {
      const now = after.criteria[i];
      return now === undefined || (differs(i) && now.text.length > was.text.length && now.text.startsWith(was.text));
    });
    if (absorbed !== -1) return mergeMessage(absorbed + 1 + (after.criteria[absorbed] === undefined ? 0 : 1));
    const first = before.findIndex((_, i) => differs(i));
    return mergeMessage(first === -1 ? Math.min(before.length, after.criteria.length) + 1 : first + 1);
  }
  const first = before.findIndex((_, i) => differs(i));
  if (first === -1 && after.problems.length === 0) return null;
  return changeMessage(first + 1 || 1);
}

export function mintPrdCriterionIds(prdText: string): PrdMintResult {
  const refuse = (violations: string[]): PrdMintResult => ({ text: prdText, minted: [], violations });
  const detail = readDetail(prdText, undefined);
  const blocking = detail.problems.filter((problem) => problem.cause === "near-miss" || problem.cause === "duplicate" || problem.cause === "merged");
  if (blocking.length > 0) return refuse(blocking.map((problem) => problem.message));
  if (detail.criteria.every((criterion) => criterion.id !== null)) return refuse([]);

  let next = Math.max(0, ...detail.criteria.map((criterion) => idNumber(criterion.id)));
  const expectedIds = detail.criteria.map((criterion) => criterion.id ?? `ac-${++next}`);
  const spots = locateFirstLines(detail);
  if (spots === null) return refuse([changeMessage(detail.criteria.findIndex((criterion) => criterion.id === null) + 1)]);

  const starts = lineStarts(prdText);
  const minted: Array<{ k: number; id: string }> = [];
  let text = prdText;
  for (let i = detail.criteria.length - 1; i >= 0; i--) {
    const criterion = detail.criteria[i];
    const spot = spots[i];
    const id = expectedIds[i];
    if (criterion === undefined || spot === undefined || id === undefined || criterion.id !== null) continue;
    const at = (starts[spot.line] ?? 0) + spot.column;
    text = `${text.slice(0, at)}[${id}] ${text.slice(at)}`;
    minted.unshift({ k: criterion.k, id });
  }

  const refusal = mintRefusal(detail.criteria, expectedIds, readDetail(text, undefined));
  return refusal === null ? { text, minted, violations: [] } : refuse([refusal]);
}
