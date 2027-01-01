"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.prNarrativeArtifact = prNarrativeArtifact;
exports.needsPrNarrativeProof = needsPrNarrativeProof;
exports.prNarrativeProblem = prNarrativeProblem;
exports.readPrNarrativeProblem = readPrNarrativeProblem;
// === region:governance — bind PR-content grades to the narrative that is published ===
const node_crypto_1 = require("node:crypto");
const node_fs_1 = require("node:fs");
const node_path_1 = require("node:path");
const ac_verification_policy_1 = require("./ac-verification-policy");
const ac_tool_evidence_1 = require("./ac-tool-evidence");
const object = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const hash = (text) => (0, node_crypto_1.createHash)('sha256').update(text).digest('hex');
const parse = (raw) => { try {
    return raw === null ? null : JSON.parse(raw);
}
catch {
    return null;
} };
const prRows = (doc) => object(doc) && Array.isArray(doc.criteria)
    ? doc.criteria.filter((row) => object(row) && row.passed === true && typeof row.ac === 'string' && (0, ac_verification_policy_1.criterionPolicy)(row.ac).pr_content) : [];
function prNarrativeArtifact(issue, narrative) {
    return { kind: 'faff-pr-narrative', issue, narrative, narrative_sha256: hash(narrative) };
}
function narrativeCore(text, issue) {
    const escaped = issue.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return text.replace(/\r\n/g, '\n').replace(new RegExp(`^(?:Closes|Related to) ${escaped}[ \\t]*$`, 'gmi'), '').trimEnd();
}
function needsPrNarrativeProof(doc) { return prRows(doc).length > 0; }
function prNarrativeProblem(doc, proof, issue, body, published = false) {
    const rows = prRows(doc);
    if (!rows.length)
        return null;
    if (typeof body !== 'string' || !body.trim())
        return 'PR narrative is unavailable for its passing content criteria';
    if ((0, ac_tool_evidence_1.validateToolEvidence)(doc, proof, issue).length)
        return 'PR content tool evidence is invalid';
    if (!object(proof) || !Array.isArray(proof.entries))
        return 'PR content grades require bound narrative evidence';
    const actual = published ? body.split(/^ {0,3}##[ \t]+Acceptance Criteria[ \t#]*$/im)[0] ?? '' : body;
    for (const row of rows) {
        const methods = Array.isArray(row.verifications) ? row.verifications : [];
        const refs = new Set(methods.filter(object).filter(m => m.kind === 'tool').map(m => m.locator));
        const matched = proof.entries.some((entry) => {
            if (!object(entry) || entry.ac_id !== row.ac_id || entry.passed !== true || !refs.has(`ac-tool-evidence.json#${String(entry.digest)}`) || !object(entry.artifact) || entry.artifact.media_type !== 'application/json' || typeof entry.artifact.base64 !== 'string')
                return false;
            const artifact = parse(Buffer.from(entry.artifact.base64, 'base64').toString('utf8'));
            return object(artifact) && artifact.kind === 'faff-pr-narrative' && artifact.issue === issue &&
                typeof artifact.narrative === 'string' && artifact.narrative_sha256 === hash(artifact.narrative) &&
                narrativeCore(actual, issue) === narrativeCore(artifact.narrative, issue);
        });
        if (!matched)
            return `PR narrative differs from the evidence for ${String(row.ac_id)}; reverify its content`;
    }
    return null;
}
// An anchor folder is read with "." as the issue segment; the issue is then the folder's own name.
function readPrNarrativeProblem(issueDir, issueSegment, body, published = false) {
    const issue = issueSegment === '.' ? (0, node_path_1.basename)((0, node_path_1.resolve)(issueDir)) : issueSegment;
    let doc;
    try {
        doc = JSON.parse((0, node_fs_1.readFileSync)((0, node_path_1.join)(issueDir, 'ac-checklist.json'), 'utf8'));
    }
    catch {
        return null;
    }
    let proof = null;
    try {
        proof = JSON.parse((0, node_fs_1.readFileSync)((0, node_path_1.join)(issueDir, 'ac-tool-evidence.json'), 'utf8'));
    }
    catch { /* Required proof is refused below. */ }
    return prNarrativeProblem(doc, proof, issue, body, published);
}
