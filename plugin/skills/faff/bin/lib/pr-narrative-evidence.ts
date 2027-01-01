// === region:governance — bind PR-content grades to the narrative that is published ===
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { criterionPolicy } from './ac-verification-policy';
import { validateToolEvidence } from './ac-tool-evidence';

const object = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const hash = (text: string): string => createHash('sha256').update(text).digest('hex');
const parse = (raw: string | null): unknown => { try { return raw === null ? null : JSON.parse(raw); } catch { return null; } };
const prRows = (doc: unknown): Record<string, unknown>[] => object(doc) && Array.isArray(doc.criteria)
  ? doc.criteria.filter((row: unknown): row is Record<string, unknown> => object(row) && row.passed === true && typeof row.ac === 'string' && criterionPolicy(row.ac).pr_content) : [];

export function prNarrativeArtifact(issue: string, narrative: string) {
  return { kind: 'faff-pr-narrative', issue, narrative, narrative_sha256: hash(narrative) };
}

function narrativeCore(text: string, issue: string): string {
  const escaped = issue.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return text.replace(/\r\n/g, '\n').replace(new RegExp(`^(?:Closes|Related to) ${escaped}[ \\t]*$`, 'gmi'), '').trimEnd();
}

export function needsPrNarrativeProof(doc: unknown): boolean { return prRows(doc).length > 0; }

export function prNarrativeProblem(doc: unknown, proof: unknown, issue: string, body: string | null, published = false): string | null {
  const rows = prRows(doc);
  if (!rows.length) return null;
  if (typeof body !== 'string' || !body.trim()) return 'PR narrative is unavailable for its passing content criteria';
  if (validateToolEvidence(doc, proof, issue).length) return 'PR content tool evidence is invalid';
  if (!object(proof) || !Array.isArray(proof.entries)) return 'PR content grades require bound narrative evidence';
  const actual = published ? body.split(/^ {0,3}##[ \t]+Acceptance Criteria[ \t#]*$/im)[0] ?? '' : body;
  for (const row of rows) {
    const methods = Array.isArray(row.verifications) ? row.verifications : [];
    const refs = new Set(methods.filter(object).filter(m => m.kind === 'tool').map(m => m.locator));
    const matched = proof.entries.some((entry: unknown) => {
      if (!object(entry) || entry.ac_id !== row.ac_id || entry.passed !== true || !refs.has(`ac-tool-evidence.json#${String(entry.digest)}`) || !object(entry.artifact) || entry.artifact.media_type !== 'application/json' || typeof entry.artifact.base64 !== 'string') return false;
      const artifact = parse(Buffer.from(entry.artifact.base64, 'base64').toString('utf8'));
      return object(artifact) && artifact.kind === 'faff-pr-narrative' && artifact.issue === issue &&
        typeof artifact.narrative === 'string' && artifact.narrative_sha256 === hash(artifact.narrative) &&
        narrativeCore(actual, issue) === narrativeCore(artifact.narrative, issue);
    });
    if (!matched) return `PR narrative differs from the evidence for ${String(row.ac_id)}; reverify its content`;
  }
  return null;
}

// An anchor folder is read with "." as the issue segment; the issue is then the folder's own name.
export function readPrNarrativeProblem(issueDir: string, issueSegment: string, body: string | null, published = false): string | null {
  const issue = issueSegment === '.' ? basename(resolve(issueDir)) : issueSegment;
  let doc: unknown;
  try { doc = JSON.parse(readFileSync(join(issueDir, 'ac-checklist.json'), 'utf8')); } catch { return null; }
  let proof: unknown = null;
  try { proof = JSON.parse(readFileSync(join(issueDir, 'ac-tool-evidence.json'), 'utf8')); } catch { /* Required proof is refused below. */ }
  return prNarrativeProblem(doc, proof, issue, body, published);
}
