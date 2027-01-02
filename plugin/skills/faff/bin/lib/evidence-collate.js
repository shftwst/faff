// ===========================================================================
// === region:governance — evidence-collate — FAFF-1267: collate every spec-review round into one digest-checked comment ===
// FAFF-1268: collateReviewRounds merges recorded code-review rounds on each finding's own id; FAFF-1649: an accepted carry is a link, never a join.
//
// Pure cores behind `faff spec-review collate-evidence` and `faff evidence write spec-review-verdict`.
// The collator requires readable, conformant recorded rounds and retains every objection separately,
// redacted before anything is rendered, because the sha256 line forbids changing the bytes afterwards.
// The renderer prints the whole `## Spec-review evidence` comment body; the parser reads it back and
// refuses any block whose digest no longer matches. Governance code: it requires only governance and
// shared modules, so the factory `spec-review` verb can require it and never the reverse.
// ===========================================================================

"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { REVIEW_DISPOSITIONS, SPEC_REVIEW_LENSES, SPEC_REVIEW_REMEDIATIONS, SPEC_REVIEW_SEVERITIES, SPEC_REVIEW_VERDICTS } = require("./review-vocab");
const { redactKnownSecrets } = require("./redact");
const { resolveRoundChain } = require("./finding-id");

const EVIDENCE_HEADING = "spec-review evidence";
const EVIDENCE_FENCE_RE = /```faff-contract:spec-review-verdict\s*\n([\s\S]*?)\n```/;
const DIGEST_LINE_RE = /^sha256: ([0-9a-f]{64})\s*$/;
const OBJECTION_TEXT_FIELDS = ["claim", "evidence", "predicted_consequence", "spec_anchor"];
const RESOLUTION_FIELDS = ["disposition", "refutation", "disposition_rationale"];

class EvidenceRefusal extends Error {}

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const sha256Hex = (text) => crypto.createHash("sha256").update(text, "utf8").digest("hex");

function evidenceSection(text) {
  const lines = String(text).split(/\r?\n/);
  const headingRe = /^(#{1,6})\s+(.+?)\s*$/;
  let startIdx = -1;
  let startLevel = 0;
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(headingRe);
    if (m && m[2].trim().toLowerCase() === EVIDENCE_HEADING) {
      startIdx = i;
      startLevel = m[1].length;
      break;
    }
  }
  if (startIdx === -1) return null;
  let endIdx = lines.length;
  for (let i = startIdx + 1; i < lines.length; i++) {
    const m = lines[i].match(headingRe);
    if (m && m[1].length <= startLevel) { endIdx = i; break; }
  }
  return lines.slice(startIdx, endIdx).join("\n");
}

// extractSpecReviewEvidence(text) -> the JSON body of the `faff-contract:spec-review-verdict` fenced
// block under a `## Spec-review evidence` heading (case-insensitive, any level), or null when there is
// no such section or fence. The section runs to the next heading at the same-or-shallower level.
function extractSpecReviewEvidence(text) {
  const section = evidenceSection(text);
  if (section === null) return null;
  const fence = section.match(EVIDENCE_FENCE_RE);
  return fence ? fence[1] : null;
}

function conformantRound(rec) {
  if (!isObject(rec) || rec.conformant === false || !SPEC_REVIEW_VERDICTS.includes(rec.verdict) || !Array.isArray(rec.objections)) return false;
  const objectionsOk = rec.objections.every((o) => isObject(o) && SPEC_REVIEW_LENSES.includes(o.lens) && SPEC_REVIEW_SEVERITIES.includes(o.severity));
  return objectionsOk && (rec.verdict === "approve") === (rec.objections.length === 0);
}

function collatedItem(o, n, i) {
  const item = { key: `${n}#${i}`, lens: o.lens, severity: o.severity };
  for (const field of OBJECTION_TEXT_FIELDS) if (typeof o[field] === "string") item[field] = o[field];
  if (Object.hasOwn(o, "remediation")) item.remediation = o.remediation;
  item.first_round = n;
  item.last_round = n;
  const occurrence = { round: n, severity: o.severity };
  if (item.claim !== undefined) occurrence.claim = item.claim;
  if (item.spec_anchor !== undefined) occurrence.spec_anchor = item.spec_anchor;
  if (Object.hasOwn(o, "remediation")) occurrence.remediation = o.remediation;
  item.occurrences = [occurrence];
  return item;
}

// collateSpecReviewRounds(dir, secrets) -> { record, rounds: [{n, count}], skipped: [fileName] }.
// Every recorded round across the whole loop, never the convergence window. Missing rounds or any
// unreadable, malformed or nonconformant round refuse collation, without inventing a verdict.
// A round the verdict contract refused leaves round-<n>.rejected.json (FAFF-1559): it holds its
// number for the gap check, is named in `skipped`, and never gives a verdict, a round or a count.
// A number held by both files is a crash between the two writes: the rejected record wins and
// round-<n>.json is named in `skipped` too.
function collateSpecReviewRounds(dir, secrets = []) {
  const names = fs.readdirSync(dir);
  const found = [];
  const rejected = [];
  for (const name of names) {
    const m = name.match(/^round-(\d+)\.json$/) || name.match(/^round-(\d+)\.rejected\.json$/);
    if (m) {
      const n = Number(m[1]);
      if (!Number.isSafeInteger(n) || n < 1 || String(n) !== m[1]) throw new EvidenceRefusal(`${name}: round filename must use a positive canonical integer`);
      (name.endsWith(".rejected.json") ? rejected : found).push({ name, n });
    }
  }
  found.sort((a, b) => a.n - b.n);
  rejected.sort((a, b) => a.n - b.n);
  const held = [...new Set([...found, ...rejected].map(({ n }) => n))].sort((a, b) => a - b);
  const rejectedNumbers = new Set(rejected.map(({ n }) => n));
  const usable = found.filter(({ n }) => !rejectedNumbers.has(n));
  if (usable.length === 0) throw new EvidenceRefusal("no spec-review rounds recorded");
  held.forEach((n, i) => {
    if (n !== i + 1) {
      const name = [...found, ...rejected].find((f) => f.n === n).name;
      throw new EvidenceRefusal(`${name}: missing round-${i + 1}.json`);
    }
  });
  const rounds = [];
  const skipped = [...found.filter(({ n }) => rejectedNumbers.has(n)), ...rejected]
    .sort((a, b) => a.n - b.n || a.name.localeCompare(b.name)).map(({ name }) => name);
  const objections = [];
  let verdict = "approve";
  let finalVerdict = "approve";
  for (const { name, n } of usable) {
    let rec;
    try { rec = JSON.parse(fs.readFileSync(path.join(dir, name), "utf8")); }
    catch { throw new EvidenceRefusal(`${name}: unreadable or not valid JSON`); }
    if (!conformantRound(rec)) throw new EvidenceRefusal(`${name}: not a conformant spec-review round`);
    if (rec.objections.some((o) => Object.hasOwn(o, "remediation") && !SPEC_REVIEW_REMEDIATIONS.includes(o.remediation))) {
      throw new EvidenceRefusal(`${name}: remediation must be revise-spec or reslice`);
    }
    const round = redactKnownSecrets(rec, secrets);
    rounds.push({ n, count: round.objections.length });
    round.objections.forEach((o, i) => objections.push(collatedItem(o, n, i)));
    finalVerdict = round.verdict;
    if (round.objections.length > 0) verdict = round.verdict;
  }
  return { record: { verdict, final_verdict: finalVerdict, rounds_total: rounds.length, objections }, rounds, skipped };
}

// applyDispositions(record, dispositions, secrets) -> a new record with each entry folded onto its
// keyed objection. Throws EvidenceRefusal naming the rule and key, never a field value.
function applyDispositions(record, dispositions, secrets = []) {
  if (!Array.isArray(dispositions)) throw new EvidenceRefusal("dispositions must be a JSON array");
  const entries = redactKnownSecrets(dispositions, secrets);
  const byKey = new Map();
  entries.forEach((entry, i) => {
    if (!isObject(entry) || typeof entry.key !== "string") throw new EvidenceRefusal(`dispositions[${i}] has no string key`);
    if (byKey.has(entry.key)) throw new EvidenceRefusal(`duplicate key ${entry.key}`);
    if (!REVIEW_DISPOSITIONS.includes(entry.disposition)) throw new EvidenceRefusal(`key ${entry.key}: disposition not in {${REVIEW_DISPOSITIONS.join(",")}}`);
    for (const field of ["disposition_rationale", "refutation"]) {
      if (entry[field] !== undefined && typeof entry[field] !== "string") throw new EvidenceRefusal(`key ${entry.key}: ${field} must be a string`);
    }
    byKey.set(entry.key, entry);
  });
  const known = new Set(record.objections.map((o) => o.key));
  for (const key of byKey.keys()) if (!known.has(key)) throw new EvidenceRefusal(`unknown key ${key}`);
  const objections = record.objections.map((o) => {
    const entry = byKey.get(o.key);
    if (!entry) throw new EvidenceRefusal(`uncovered key ${o.key}`);
    if (entry.lens !== o.lens) throw new EvidenceRefusal(`key ${o.key}: lens does not match the keyed objection`);
    const { first_round, last_round, occurrences, ...text } = o;
    const resolution = {};
    for (const field of RESOLUTION_FIELDS) if (entry[field] !== undefined) resolution[field] = entry[field];
    return { ...text, ...resolution, first_round, last_round, occurrences };
  });
  return { ...record, objections };
}

function summaryLine(o) {
  const settled = o.disposition === undefined ? "unsettled" : o.disposition;
  const anchor = o.spec_anchor === undefined ? "no anchor" : o.spec_anchor;
  return `- [round ${o.first_round}] ${o.lens} ${o.severity} (${anchor}): ${settled}`.replace(/\s*[\r\n]+\s*/g, " ");
}

// renderSpecReviewComment(record, rounds) -> the whole comment body, ending with the sha256 line.
function renderSpecReviewComment(record, rounds) {
  const stripped = record.objections.map(({ key, ...rest }) => rest);
  const block = JSON.stringify({ verdict: record.verdict, final_verdict: record.final_verdict, ...(record.admission ? { admission: record.admission } : {}), rounds_total: record.rounds_total, objections: stripped });
  const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const perRound = rounds.map((r) => `round ${r.n}: ${r.count}`).join(", ");
  const headline = `${plural(record.rounds_total, "round")}, ${plural(record.objections.length, "objection")} (${perRound})`;
  return [
    "## Spec-review evidence",
    "",
    headline,
    ...(record.admission ? ["", `Recorded admission: ${record.admission.decision} by ${record.admission.decided_by} (${record.admission.source}); ${record.admission.rationale}; decision: ${record.admission.decision_ref}; spec sha256: ${record.admission.spec_sha256}`.replace(/[\r\n]+/g, " ")] : []),
    "",
    ...record.objections.map(summaryLine),
    "",
    "```faff-contract:spec-review-verdict",
    block,
    "```",
    `sha256: ${sha256Hex(block)}`,
    "",
  ].join("\n");
}

// parseSpecReviewComment(text) -> the parsed, digest-verified collated record. Throws EvidenceRefusal.
function parseSpecReviewComment(text) {
  const section = evidenceSection(text);
  if (section === null) throw new EvidenceRefusal("no '## Spec-review evidence' section");
  const fence = section.match(EVIDENCE_FENCE_RE);
  if (!fence) throw new EvidenceRefusal("no faff-contract:spec-review-verdict fence in the evidence section");
  const body = fence[1];
  if (body.includes("\n")) throw new EvidenceRefusal("pre-collation evidence block (multi-line fence body)");
  const after = section.slice(fence.index + fence[0].length).split("\n");
  const digestLine = after.map((l) => l.match(DIGEST_LINE_RE)).find((m) => m !== null);
  if (!digestLine) throw new EvidenceRefusal("no sha256 line after the evidence fence");
  if (sha256Hex(body) !== digestLine[1]) throw new EvidenceRefusal("digest mismatch: the evidence block was changed after it was rendered");
  let parsed;
  try { parsed = JSON.parse(body); } catch { throw new EvidenceRefusal("evidence block is not valid JSON"); }
  const collated = isObject(parsed) && Number.isInteger(parsed.rounds_total) && Array.isArray(parsed.objections)
    && parsed.objections.every((o) => isObject(o) && Number.isInteger(o.first_round) && Number.isInteger(o.last_round) && Array.isArray(o.occurrences));
  if (!collated) throw new EvidenceRefusal("pre-collation evidence block (no rounds_total, first_round, last_round or occurrences)");
  return parsed;
}

// --- code-review rounds (FAFF-1268) ---------------------------------------------

const SEVERITY_RANK = { critical: 4, major: 3, minor: 2, observation: 1 };
const rankOf = (severity) => SEVERITY_RANK[severity] || 0;
const SETTLED_BY_REVIEWER = ["refuted", "accepted-risk"];

// contiguousRuns(rounds) -> rounds split wherever a round number is missing, so a P<k> handle is
// only ever resolved against the round the reviewer was shown.
function contiguousRuns(rounds) {
  const runs = [];
  for (const r of rounds) {
    const last = runs.length ? runs[runs.length - 1] : null;
    if (last && r.round === last[last.length - 1].round + 1) last.push(r);
    else runs.push([r]);
  }
  return runs;
}

function chainedRounds(rounds) {
  return contiguousRuns(rounds).flatMap((run) => resolveRoundChain(run.map((r) => ({
    round: r.round,
    findings: r.findings.map(({ finding_id: _ignored, ...rest }) => rest),
  }))));
}

// resolvedRoundIds(rounds) -> per round (ascending by round number), the finding ids resolveRoundChain
// decides over that round's contiguous run, with every stored finding_id removed first so a stored id
// never overrides a refusal. Two findings of one round never share an id: a repeat takes its
// round-scoped id.
function resolvedRoundIds(rounds) {
  return chainedRounds(rounds).map((entries, ri) => {
    const seen = new Set();
    return entries.map((e, i) => {
      const id = seen.has(e.id) ? `round-${rounds[ri].round}#${i}` : e.id;
      seen.add(id);
      return id;
    });
  });
}

const withoutCarries = (rounds) => rounds.map((r) => ({ ...r, findings: r.findings.map(({ carried_id: _dropped, ...rest }) => rest) }));

function latestNonNull(occ, field) {
  for (let i = occ.length - 1; i >= 0; i--) if (occ[i].finding[field] !== null && occ[i].finding[field] !== undefined) return occ[i].finding[field];
  return null;
}

function settle(occ, terminalRound, terminalSignal, park) {
  const last = occ[occ.length - 1];
  if (!park && last.round === terminalRound) return { disposition: last.finding.disposition, refutation: last.finding.refutation, disposition_rationale: last.finding.disposition_rationale };
  for (let i = occ.length - 1; i >= 0; i--) {
    const f = occ[i].finding;
    if (f.disposition === null) continue;
    if (SETTLED_BY_REVIEWER.includes(f.disposition)) return { disposition: f.disposition, refutation: f.refutation, disposition_rationale: f.disposition_rationale };
    break;
  }
  return { disposition: terminalSignal === "pass" ? "fixed" : "open", refutation: null, disposition_rationale: null };
}

function mergedFinding(id, occ, terminalRound, terminalSignal, park) {
  let rep = occ[0];
  for (const o of occ) if (rankOf(o.finding.severity) >= rankOf(rep.finding.severity)) rep = o;
  const pickField = (field) => (rep.finding[field] !== null && rep.finding[field] !== undefined ? rep.finding[field] : latestNonNull(occ, field));
  const first = occ[0].finding.title;
  const last = occ[occ.length - 1];
  const latest = last.finding;
  return {
    finding_id: id,
    title: first !== null && first !== undefined ? first : latestNonNull(occ, "title"),
    location: latest.location,
    action: pickField("action"),
    location_present: latest.location_present,
    action_present: rep.finding.action_present,
    severity: rep.finding.severity,
    source: pickField("source"),
    model: pickField("model"),
    ...settle(occ, terminalRound, terminalSignal, park),
    first_round: occ[0].round,
    last_round: last.round,
    occurrences: occ.map((o) => ({ round: o.round, title: o.finding.title, location: o.finding.location, severity: o.finding.severity, disposition: o.finding.disposition })),
  };
}

const CARRY_HANDLE = /^P([1-9]\d*)$/;

// collateReviewRoundsDetailed(rounds, terminalSignal, park) -> { findings, terminalOccurrences }.
// Occurrences group on their own id (every carried_id removed), so a reviewer's claim never changes
// which entry an occurrence settles. An accepted carry becomes `carried_from` on the entry that
// holds the carrying occurrence, when that occurrence is its entry's first and the carried finding
// sits in another entry. terminalOccurrences pairs each terminal-round finding's round-record id
// (carries honoured) with the id of the entry holding it, for the judge admission.
function collateReviewRoundsDetailed(rounds, terminalSignal, park) {
  const list = Array.isArray(rounds) ? rounds : [];
  if (list.length === 0) return { findings: [], terminalOccurrences: [] };
  const own = resolvedRoundIds(withoutCarries(list));
  const recordIds = resolvedRoundIds(list);
  const accepted = chainedRounds(list);
  const byId = new Map();
  list.forEach((r, ri) => r.findings.forEach((finding, fi) => {
    const id = own[ri][fi];
    if (!byId.has(id)) byId.set(id, []);
    byId.get(id).push({ round: r.round, finding, ri, fi });
  }));
  const terminalRound = list[list.length - 1].round;
  const findings = Array.from(byId, ([id, occ]) => mergedFinding(id, occ, terminalRound, terminalSignal, park));
  const entryOf = new Map(findings.map((f) => [f.finding_id, f]));
  list.forEach((r, ri) => r.findings.forEach((finding, fi) => {
    if (accepted[ri][fi].carry !== "accepted" || ri === 0) return;
    const handle = CARRY_HANDLE.exec(String(finding.carried_id).trim());
    if (!handle) return;
    const current = entryOf.get(own[ri][fi]);
    const previous = entryOf.get(own[ri - 1][Number(handle[1]) - 1]);
    if (previous === undefined || previous === current) return;
    if (byId.get(current.finding_id)[0].ri === ri) current.carried_from = previous.finding_id;
  }));
  const last = list.length - 1;
  const terminalOccurrences = list[last].findings.map((_, fi) => ({ recordId: recordIds[last][fi], entryId: own[last][fi] }));
  return { findings, terminalOccurrences };
}

// collateReviewRounds(rounds, terminalSignal, park) -> merged findings in first-appearance order.
// rounds: recorded round records ascending by round number. Pure. A finding is settled `fixed` only
// when the loop ended in pass; on a park no recorded round is the review's terminal verdict.
const collateReviewRounds = (rounds, terminalSignal, park) => collateReviewRoundsDetailed(rounds, terminalSignal, park).findings;

module.exports = {
  EvidenceRefusal, evidenceSection, applyDispositions, collateReviewRounds, collateReviewRoundsDetailed, collateSpecReviewRounds, resolvedRoundIds, conformantRound, extractSpecReviewEvidence,
  parseSpecReviewComment, renderSpecReviewComment,
};
