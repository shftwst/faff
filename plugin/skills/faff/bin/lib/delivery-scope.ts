// === region:governance — source-bound delivery partitions and original DONE identity ===
import { createHash } from 'node:crypto';
const ac: {
  ISSUE_ID_RE: RegExp;
  parseLocalAcId(text: string): {local: string | null; text: string; nearMiss: boolean};
  qualifyAcId(issue: string, local: string): string;
  parseAcId(value: unknown): {ticket: string; local: string} | null;
} = require('./ac-id');

export type Delivery = {id: string; title: string; reason: string; ac_ids: string[]; depends_on: string[]};
export type DeliveryPlan = {schema_version: 1; issue: string; approval_ref: string; deliveries: Delivery[]};
export type DeliveryApproval = {reference: string; source_comment_id: string; source_sha256: string};
export type DeliveryScope = {
  schema_version: 1; issue: string; run_id: string; delivery_id: string;
  spec: {path: string; sha256: string; source_sha256: string}; plan_sha256: string;
  included_ac_ids: string[]; deferred: {ac_id: string; delivery_id: string; title: string; reason: string}[];
  approval: DeliveryApproval;
};
export type DoneCriterion = {ac_id: string; text: string; human_only: boolean};
export type ResolveInput = {specText: string; issue: string; deliveryId: string; runId: string; specPath: string;
  sourceSha256: string; approval: DeliveryApproval};
const SHA = /^[a-f0-9]{64}$/;
const DELIVERY_ID = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const RUN_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const object = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const nonempty = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';
const hash = (text: string): string => createHash('sha256').update(text).digest('hex');
function keys(value: unknown, names: string[]): value is Record<string, unknown> {
  return object(value) && Object.keys(value).length === names.length && names.every(k => Object.hasOwn(value, k));
}
function requireIssue(issue: string): void {
  if (typeof issue !== 'string' || !ac.ISSUE_ID_RE.test(issue)) throw Error('invalid delivery issue');
}
function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (object(value)) return '{' + Object.keys(value).sort().map(k => JSON.stringify(k) + ':' + canonical(value[k])).join(',') + '}';
  const text = JSON.stringify(value);
  if (text === undefined) throw Error('non-JSON delivery value');
  return text;
}
function headingLevel(line: string): number { return /^\s*(#{1,6})\s+\S/.exec(line)?.[1]?.length ?? 0; }

// Match admissibility's existing first-DONE section, fence toggles, authored-id fallback and
// human-marker stripping without importing the factory parser into governance. Parity tests pin it.
export function extractDoneCriteria(specText: string, issue: string): DoneCriterion[] {
  requireIssue(issue);
  if (typeof specText !== 'string') throw Error('spec text must be a string');
  const lines = specText.split(/\r?\n/), items: string[] = [];
  let start = -1, level = 0, fence = false;
  for (let k = 0; k < lines.length; k++) {
    const line = lines[k];
    if (line === undefined) continue;
    if (/^\s*(?:```|~~~)/.test(line)) { fence = !fence; continue; }
    const current = fence ? 0 : headingLevel(line);
    if (current > 0 && /\bdone\b/i.test(line)) { start = k; level = current; break; }
  }
  if (start < 0) return [];
  fence = false;
  for (const line of lines.slice(start + 1)) {
    if (/^\s*(?:```|~~~)/.test(line)) { fence = !fence; continue; }
    const current = fence ? 0 : headingLevel(line);
    if (current > 0 && current <= level) break;
    if (fence) continue;
    const item = /^\s*[-*+]\s+\[[ xX]\]\s+(.*)$/.exec(line)?.[1];
    if (item !== undefined) items.push(item.trim());
  }
  const parsed = items.map(text => ac.parseLocalAcId(text)), counts = new Map<string, number>();
  for (const p of parsed) if (p.local) counts.set(p.local, (counts.get(p.local) ?? 0) + 1);
  return parsed.map((p, index) => {
    const local = p.local && counts.get(p.local) === 1 ? p.local : `done:${index + 1}`;
    const human = /^needs-human:[ \t]*(.*)$/i.exec(p.text)?.[1]?.trim();
    return {ac_id: ac.qualifyAcId(issue, local), text: human ? human : p.text, human_only: !!human};
  });
}
export function extractDoneIds(specText: string, issue: string): string[] {
  return extractDoneCriteria(specText, issue).map(row => row.ac_id);
}

function scanSource(specText: string) {
  const blocks: string[] = [], review: string[] = [];
  let present = false;
  let fence: {char: string; length: number; plan: boolean; lines: string[]} | null = null;
  for (const line of specText.split(/\r?\n/)) {
    if (fence) {
      const closing = /^\s*(`{3,}|~{3,})\s*$/.exec(line)?.[1];
      if (closing && closing[0] === fence.char && closing.length >= fence.length) {
        if (fence.plan) blocks.push(fence.lines.join('\n'));
        fence = null;
      } else if (fence.plan) fence.lines.push(line);
      continue;
    }
    const opening = /^\s*(`{3,}|~{3,})(.*)$/.exec(line);
    if (opening?.[1] !== undefined) {
      const plan = opening[2]?.trim() === 'faff-contract:delivery-plan';
      present ||= plan;
      fence = {char: opening[1][0] ?? '', length: opening[1].length, plan, lines: []};
      continue;
    }
    const marker = /^spec-review:\s*(.+)$/.exec(line.trim())?.[1];
    if (marker !== undefined) review.push(marker.trim());
  }
  return {blocks,review,present,unclosedPlan:fence?.plan === true};
}

export function hasDeliveryPlan(specText: string): boolean { return scanSource(specText).present; }

function sourcePlan(specText: string): unknown {
  const {blocks,review,unclosedPlan} = scanSource(specText);
  if (unclosedPlan || blocks.length !== 1) throw Error('source requires exactly one closed delivery-plan fence');
  if (review.at(-1) !== 'approve') throw Error('delivery source requires spec-review: approve');
  return JSON.parse(blocks[0] ?? '');
}

export function readDeliveryPlan(specText: string, issue: string): DeliveryPlan {
  requireIssue(issue);
  if (typeof specText !== 'string') throw Error('spec text must be a string');
  const value: unknown = sourcePlan(specText);
  if (!keys(value, ['schema_version', 'issue', 'approval_ref', 'deliveries']) || value.schema_version !== 1 || value.issue !== issue ||
      !nonempty(value.approval_ref) || !Array.isArray(value.deliveries) || value.deliveries.length < 2) throw Error('invalid delivery plan');
  const sourceIds = extractDoneIds(specText, issue), universe = new Set(sourceIds), assigned = new Set<string>();
  const deliveries: Delivery[] = value.deliveries.map((d: unknown) => {
    if (!keys(d, ['id', 'title', 'reason', 'ac_ids', 'depends_on']) || typeof d.id !== 'string' || !DELIVERY_ID.test(d.id) ||
        !nonempty(d.title) || !nonempty(d.reason) || !Array.isArray(d.ac_ids) || d.ac_ids.length === 0 || !Array.isArray(d.depends_on)) throw Error('invalid plan delivery');
    const ids: string[] = d.ac_ids.map((id: unknown) => {
      if (typeof id !== 'string' || !ac.parseAcId(id) || !universe.has(id) || assigned.has(id)) throw Error('delivery AC ownership must be canonical, disjoint and source-bound');
      assigned.add(id); return id;
    });
    const dependencies: string[] = d.depends_on.map((id: unknown) => {
      if (typeof id !== 'string' || !DELIVERY_ID.test(id)) throw Error('invalid delivery dependency');
      return id;
    });
    if (new Set(dependencies).size !== dependencies.length) throw Error('duplicate delivery dependency');
    return {id: d.id, title: d.title, reason: d.reason, ac_ids: ids, depends_on: dependencies};
  });
  if (assigned.size !== universe.size || universe.size !== sourceIds.length) throw Error('delivery plan must exhaust original DONE IDs');
  const byId = new Map(deliveries.map(d => [d.id, d]));
  if (byId.size !== deliveries.length) throw Error('duplicate delivery ID');
  const visiting = new Set<string>(), complete = new Set<string>();
  function visit(id: string): void {
    if (visiting.has(id)) throw Error('cyclic delivery dependencies');
    if (complete.has(id)) return;
    const delivery = byId.get(id);
    if (!delivery) throw Error('unknown delivery dependency');
    visiting.add(id);
    for (const dependency of delivery.depends_on) visit(dependency);
    visiting.delete(id); complete.add(id);
  }
  for (const d of deliveries) visit(d.id);
  return {schema_version: 1, issue, approval_ref: value.approval_ref, deliveries};
}

function approvalValue(value: unknown): DeliveryApproval {
  if (!keys(value, ['reference', 'source_comment_id', 'source_sha256']) || !nonempty(value.reference) ||
      !nonempty(value.source_comment_id) || typeof value.source_sha256 !== 'string' || !SHA.test(value.source_sha256)) throw Error('invalid source approval binding');
  return {reference: value.reference, source_comment_id: value.source_comment_id, source_sha256: value.source_sha256};
}
function safePath(value: unknown): value is string {
  return nonempty(value) && !/^[\/\\]|^[A-Za-z]:|[\\\x00-\x1f\x7f]/.test(value) && !value.split('/').some(p => p === '' || p === '.' || p === '..');
}
export function resolveDeliveryScope(input: ResolveInput): {scope: DeliveryScope; plan: DeliveryPlan; delivery: Delivery} {
  const plan = readDeliveryPlan(input.specText, input.issue), approval = approvalValue(input.approval);
  if (typeof input.runId !== 'string' || !RUN_ID.test(input.runId) || input.runId.includes('..') || !safePath(input.specPath) ||
      typeof input.sourceSha256 !== 'string' || !SHA.test(input.sourceSha256) || approval.source_sha256 !== input.sourceSha256 ||
      approval.reference !== plan.approval_ref) throw Error('delivery identity or approval does not match source');
  const delivery = plan.deliveries.find(d => d.id === input.deliveryId);
  if (!delivery) throw Error('delivery is absent from the approved plan');
  const included = new Set(delivery.ac_ids), byAc = new Map(plan.deliveries.flatMap(d => d.ac_ids.map(id => [id, d])));
  const sourceIds = extractDoneIds(input.specText, input.issue);
  const deferred = sourceIds.filter(id => !included.has(id)).map(id => {
    const owner = byAc.get(id);
    if (!owner) throw Error('unowned deferred criterion');
    return {ac_id: id, delivery_id: owner.id, title: owner.title, reason: owner.reason};
  });
  return {plan, delivery, scope: {schema_version: 1, issue: input.issue, run_id: input.runId, delivery_id: delivery.id,
    spec: {path: input.specPath, sha256: hash(input.specText), source_sha256: input.sourceSha256},
    plan_sha256: hash(canonical(plan)), included_ac_ids: sourceIds.filter(id => included.has(id)), deferred, approval}};
}

// This is conformance and source binding, not cryptographic approval or an assertion that checks
// passed. IO consumers must verify confirmed capture provenance, observed Git blobs and raw receipt
// digest; the merge floor continues to evaluate observations, methods and all_verified separately.
export function validateDeliveryScope(scope: unknown, specText: string, checklist?: unknown): string[] {
  try {
    if (!keys(scope, ['schema_version', 'issue', 'run_id', 'delivery_id', 'spec', 'plan_sha256', 'included_ac_ids', 'deferred', 'approval']) ||
        scope.schema_version !== 1 || typeof scope.issue !== 'string' || typeof scope.run_id !== 'string' || typeof scope.delivery_id !== 'string' ||
        !keys(scope.spec, ['path', 'sha256', 'source_sha256']) || typeof scope.spec.path !== 'string' || typeof scope.spec.source_sha256 !== 'string') throw Error('invalid delivery scope shape');
    const expected = resolveDeliveryScope({specText, issue: scope.issue, deliveryId: scope.delivery_id, runId: scope.run_id,
      specPath: scope.spec.path, sourceSha256: scope.spec.source_sha256, approval: approvalValue(scope.approval)}).scope;
    if (canonical(scope) !== canonical(expected)) throw Error('delivery scope differs from its approved source partition');
    if (checklist !== undefined) {
      if (!object(checklist) || checklist.delivery_id !== expected.delivery_id || !Array.isArray(checklist.criteria) ||
          checklist.criteria.length !== expected.included_ac_ids.length) throw Error('checklist must contain exactly this delivery');
      const criteria = new Map(extractDoneCriteria(specText, expected.issue).map(c => [c.ac_id, c]));
      const included = new Set(expected.included_ac_ids), seen = new Set<string>();
      for (const row of checklist.criteria) {
        if (!object(row) || typeof row.ac_id !== 'string' || !included.has(row.ac_id) || seen.has(row.ac_id)) throw Error('checklist criterion set differs from delivery');
        const source = criteria.get(row.ac_id);
        if (!source || row.ac !== source.text || row.human_only !== source.human_only) throw Error('checklist criterion differs from authoritative source');
        seen.add(row.ac_id);
      }
    }
    return [];
  } catch (error) { return [error instanceof Error ? error.message : 'invalid delivery scope']; }
}
