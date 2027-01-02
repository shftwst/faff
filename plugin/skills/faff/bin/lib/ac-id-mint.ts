// === region:factory — ac-id-mint — FAFF-1623: staging writes an [ac-N] id on every DONE item of a spec ===
const { doneChecklistLines, doneCriterionText }: {
  doneChecklistLines(specText: string): { index: number; text: string }[];
  doneCriterionText(item: string): string;
} = require("./admissibility");
const { parseLocalAcId }: {
  parseLocalAcId(text: string): { local: string | null; text: string; nearMiss: boolean };
} = require("./ac-id");
const { criterionTextSha256 }: { criterionTextSha256(text: string): string } = require("./ac-exception");

export type MintedId = { line: number; id: string };
export type MintResult = { text: string; minted: MintedId[]; violations: string[] };

type Item = { index: number; local: string | null; nearMiss: boolean; digest: string };

const CHECKBOX_PREFIX = /^\s*[-*+]\s+\[[ xX]\]\s+/;
const idNumber = (id: string): number => Number(id.slice("ac-".length));

function readItems(specText: string): Item[] {
  return doneChecklistLines(specText).map(({ index, text }) => {
    const { local, nearMiss } = parseLocalAcId(text);
    return { index, local, nearMiss, digest: criterionTextSha256(doneCriterionText(text)) };
  });
}

function refusals(items: Item[]): string[] {
  const out: string[] = [];
  const firstWithId = new Map<string, number>();
  const firstWithDigest = new Map<string, number>();
  items.forEach((item, at) => {
    const position = at + 1;
    if (item.nearMiss) out.push(`DONE item ${position}: id is not a lowercase [ac-N]`);
    if (item.local !== null) {
      const earlier = firstWithId.get(item.local);
      if (earlier === undefined) firstWithId.set(item.local, position);
      else out.push(`DONE items ${earlier} and ${position}: duplicate id ${item.local}`);
    }
    const same = firstWithDigest.get(item.digest);
    if (same === undefined) firstWithDigest.set(item.digest, position);
    else out.push(`DONE items ${same} and ${position}: same criterion text`);
  });
  return out;
}

export function mintAcIds(specText: string, previousText: string | null): MintResult {
  const items = readItems(specText);
  const violations = refusals(items);
  if (violations.length > 0) return { text: specText, minted: [], violations };

  const previous = previousText === null ? [] : readItems(previousText);
  const previousByDigest = new Map<string, string>();
  for (const item of previous) {
    if (item.local !== null && !previousByDigest.has(item.digest)) previousByDigest.set(item.digest, item.local);
  }
  const taken = new Set(items.flatMap((item) => (item.local === null ? [] : [item.local])));
  const assigned = new Map<number, string>();
  for (const item of items) {
    if (item.local !== null) continue;
    const carried = previousByDigest.get(item.digest);
    if (carried !== undefined && !taken.has(carried)) {
      assigned.set(item.index, carried);
      taken.add(carried);
    }
  }
  const highest = Math.max(0, ...[...items, ...previous].flatMap((item) => (item.local === null ? [] : [idNumber(item.local)])));
  let next = highest;
  for (const item of items) {
    if (item.local === null && !assigned.has(item.index)) assigned.set(item.index, `ac-${++next}`);
  }
  if (assigned.size === 0) return { text: specText, minted: [], violations };

  const lines = specText.split("\n");
  const minted: MintedId[] = [];
  for (const [index, id] of assigned) {
    const line = lines[index];
    const prefix = line === undefined ? null : CHECKBOX_PREFIX.exec(line);
    if (line === undefined || prefix === null) continue;
    lines[index] = `${prefix[0]}[${id}] ${line.slice(prefix[0].length)}`;
    minted.push({ line: index + 1, id });
  }
  minted.sort((a, b) => a.line - b.line);
  return { text: lines.join("\n"), minted, violations };
}
