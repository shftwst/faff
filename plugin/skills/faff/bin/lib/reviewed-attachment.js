"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.prepareApprovedAttachment = prepareApprovedAttachment;
exports.checkReviewedStage = checkReviewedStage;
// === region:factory — prepare the local attachment after an ordinary reviewer approval ===
const node_crypto_1 = require("node:crypto");
const node_fs_1 = require("node:fs");
const node_path_1 = require("node:path");
const prep_attach_ts_1 = require("./prep-attach.js");
const { markerPath, confirmedSourcePath, prepareReviewComment, contentDigest, ISSUE_RE } = require("./prep-attach");
const { specReviewDir } = require("./spec-review-pin");
const { placeSpecReviewEvidence } = require("./evidence");
const { writeEvidenceFrom } = require("./spec-review");
const { resolveKnownSecretValues } = require("./redact");
const { applyDispositions, collateSpecReviewRounds, renderSpecReviewComment } = require("./evidence-collate");
const { loadConfig } = require("./config-core");
const { trackerCommentLimit, PART_MARGIN } = require("./evidence-parts");
const sha256 = (bytes) => (0, node_crypto_1.createHash)("sha256").update(bytes).digest("hex");
function specialHistory(name) {
    return /^ratified-\d+\.json$/.test(name) || name === "cap-reset.json" || name === "judge";
}
function record(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}
function ownedStage(m, issue, session, runDir) {
    if (!record(m) || m.issue !== issue || m.spec_produced !== true || m.disposition === "parked" || !record(m.owner))
        return false;
    const ownerRun = m.owner.run_dir;
    if (ownerRun !== undefined && typeof ownerRun !== "string")
        return false;
    return (m.owner.session_id ?? "") === session &&
        (ownerRun ? (0, node_fs_1.realpathSync)(ownerRun) : null) === (runDir ? (0, node_fs_1.realpathSync)(runDir) : null);
}
// A changed or unreadable producer file remains a fault. Only its normal removal
// after confirmation permits using the retained source, subject to the same digest.
function readConfirmedSource(root, issue, marker, file) {
    try {
        return (0, node_fs_1.readFileSync)(file);
    }
    catch (error) {
        if (!(error instanceof Error && "code" in error && error.code === "ENOENT"))
            throw error;
        if (marker.mode === "git-only")
            return (0, node_fs_1.readFileSync)((0, node_path_1.join)(root, ".faff", "specs", issue + ".md"));
        if (marker.mode === "tracker" && marker.confirmed_source === true)
            return (0, node_fs_1.readFileSync)(confirmedSourcePath(root, issue));
        throw error;
    }
}
function retainReview(text, retain, stageTracker) {
    const lines = text.split("\n");
    const mask = (0, prep_attach_ts_1.fenceMask)([...lines, ""]);
    if (mask.at(-1))
        return;
    const ratings = lines.flatMap((line, i) => !mask[i] && /^confidence:/i.test(line) ? [i] : []);
    const idx = ratings[0];
    if (ratings.length !== 1 || idx === undefined || !/^confidence:\s*(high|medium|low)\s*$/i.test(lines[idx] ?? ""))
        return;
    const existing = lines.filter((line, i) => !mask[i] && /^spec-review:/i.test(line));
    if (existing.length)
        return existing.length === 1 && existing[0]?.trim() === retain ? text : undefined;
    // Keep the generated tier and admissibility lines beside confidence, as prep attach will.
    const at = stageTracker && lines[idx + 1]?.startsWith("build-tier:") && lines[idx + 2]?.startsWith("admissibility:") ? idx + 3 : idx + 1;
    lines.splice(at, 0, retain + (lines[idx]?.endsWith("\r") ? "\r" : ""));
    return lines.join("\n");
}
// A human ratification, a new window or a judge can settle objections for different reasons.
function reviewerCleared(dir, latest, rounds, records) {
    if (rounds.length !== latest.round || (0, node_fs_1.readdirSync)(dir).some(specialHistory))
        return false;
    return rounds.every(({ n }, i) => {
        const record = records.get(n);
        const verdict = record && typeof record === "object" && "verdict" in record ? record.verdict : undefined;
        if (n !== i + 1)
            return false;
        const last = n === latest.round;
        const decision = last ? latest : JSON.parse((0, node_fs_1.readFileSync)((0, node_path_1.join)(dir, "decision-" + n + ".json"), "utf8"));
        const action = last || verdict === "approve" ? "approve" : "fix-and-rerun";
        return (last ? verdict === "approve" : verdict === "revise" || verdict === "approve") && decision?.verdict === verdict &&
            decision.round === n && decision.window_start === 1 && decision.action === action;
    });
}
function prepareApprovedAttachment(ctx, latest, digest, records) {
    const { issue, root, dir, runDir } = ctx;
    let work;
    let sourceVerified = false;
    try {
        if (!ISSUE_RE.test(issue) || !latest.retain || latest.action !== "approve") {
            return { status: "stale", reason: "expected an approved issue" };
        }
        const expected = (0, node_path_1.resolve)(root, specReviewDir(issue, runDir));
        if ((0, node_fs_1.realpathSync)(dir) !== (0, node_fs_1.realpathSync)(expected) || placeSpecReviewEvidence(dir, root).issue !== issue) {
            return { status: "stale", reason: "review directory does not belong to this issue and run" };
        }
        const m = JSON.parse((0, node_fs_1.readFileSync)(markerPath(root, issue), "utf8"));
        const session = process.env.FAFF_SESSION_ID || "";
        if (!ownedStage(m, issue, session, runDir) || (m.mode !== "tracker" && m.mode !== "git-only") ||
            m.spec_sha256 !== digest || typeof m.body_path !== "string") {
            return { status: "stale", reason: "pre-review stage no longer matches the issue, owner or digest" };
        }
        if (m.attached !== true || (m.mode === "tracker" && (typeof m.comment_id !== "string" || !m.comment_id.trim()))) {
            return { status: "stale", reason: "reviewed source attachment has not been confirmed" };
        }
        const bytes = readConfirmedSource(root, issue, m, m.body_path);
        if (sha256(bytes) !== digest) {
            return { status: "stale", reason: "spec changed since the reviewed stage" };
        }
        if (m.mode === "git-only" && !bytes.equals((0, node_fs_1.readFileSync)((0, node_path_1.join)(root, ".faff", "specs", issue + ".md")))) {
            return { status: "stale", reason: "git-only attachment changed since the reviewed stage" };
        }
        sourceVerified = true;
        const stageTracker = m.mode === "tracker" && (0, prep_attach_ts_1.validApprovalStage)(m.approval_stage);
        const spec = retainReview(bytes.toString("utf8"), latest.retain, stageTracker);
        if (spec === undefined || /^#{1,6}\s+spec-review evidence\s*$/im.test(spec)) {
            return { status: "manual", reason: "reconcile existing review or confidence metadata" };
        }
        const secrets = resolveKnownSecretValues(root);
        const collated = collateSpecReviewRounds(dir, secrets);
        if (collated.skipped.length || !reviewerCleared(dir, latest, collated.rounds, records)) {
            return { status: "manual", reason: "review history requires explicit dispositions" };
        }
        const dispositions = collated.record.objections.map(({ key, lens }) => ({ key, lens, disposition: "fixed" }));
        const comment = renderSpecReviewComment(applyDispositions(collated.record, dispositions, secrets), collated.rounds);
        const limit = m.mode === "tracker" ? trackerCommentLimit(loadConfig(root)[0]) : null;
        if (limit !== null && comment.length > limit - PART_MARGIN) {
            return { status: "manual", reason: `review evidence is ${comment.length} characters, over the part budget of ${limit - PART_MARGIN}; publish it with collate-evidence and prepare-comment` };
        }
        work = (0, node_fs_1.mkdtempSync)((0, node_path_1.join)((0, node_fs_1.realpathSync)(dir), "attachment-"));
        const specPath = (0, node_path_1.join)(work, "spec.md");
        const commentPath = m.mode === "tracker" ? (0, node_path_1.join)(work, "comment.md") : null;
        if (commentPath)
            (0, node_fs_1.writeFileSync)(commentPath, comment, { mode: 0o600 });
        const body = m.mode === "git-only" ? spec + (spec.endsWith("\n") ? "\n" : "\n\n") + comment : spec;
        (0, node_fs_1.writeFileSync)(specPath, body, { mode: 0o600 });
        const written = writeEvidenceFrom(dir, comment, secrets, root);
        const result = {
            status: "prepared", spec_path: specPath, comment_path: commentPath, evidence_path: written?.written ?? null,
            source_path: m.body_path, source_sha256: digest, mode: m.mode, session_id: session,
            spec_sha256: sha256(body), comment_sha256: commentPath ? sha256(comment) : null,
        };
        if (commentPath)
            prepareReviewComment(root, issue, commentPath, comment, m, false, undefined, contentDigest(spec));
        if (written && !written.written)
            result.warning = "spec-review evidence not written: " +
                (written.refused?.join("; ") || written.fault) + (written.stale ? " (" + written.stale + ")" : "");
        return result;
    }
    catch (error) {
        if (work && (0, node_fs_1.existsSync)(work))
            (0, node_fs_1.rmSync)(work, { recursive: true, force: true });
        return { status: sourceVerified ? "manual" : "stale", reason: error instanceof Error ? error.message : "could not prepare review attachment" };
    }
}
function latestDecisionIsManual(dir, latest) {
    try {
        return JSON.parse((0, node_fs_1.readFileSync)((0, node_path_1.join)(dir, "decision-" + latest + ".json"), "utf8"))?.attachment?.status === "manual";
    }
    catch {
        return false;
    }
}
// A plain restage of the approved bytes from a copy leaves an unattached marker with no reviewed-attachment
// proof. Every value that proof would hold is checked here against the disk instead.
function recoveredFromPlainRestage(root, issue, marker, a, body) {
    const receipt = marker.review_evidence;
    if (marker.attached === true || Object.hasOwn(marker, "reviewed_attachment") || !a.comment_path || !record(receipt) ||
        receipt.path !== a.comment_path || receipt.sha256 !== a.comment_sha256 ||
        receipt.comment_id !== undefined || receipt.confirmed_at !== undefined)
        return false;
    try {
        const approved = (0, node_fs_1.readFileSync)(a.spec_path);
        return sha256((0, node_fs_1.readFileSync)(confirmedSourcePath(root, issue))) === a.source_sha256 &&
            sha256(approved) === a.spec_sha256 && approved.equals(Buffer.from(body, "utf8"));
    }
    catch {
        return false;
    }
}
// Stage already holds the spec bytes and marker. Refuse a stale handoff before stage writes either.
function checkReviewedStage(root, issue, file, body, gitOnly, marker, session, runDir) {
    const dir = (0, node_path_1.resolve)(root, specReviewDir(issue, runDir));
    const names = (0, node_fs_1.readdirSync)(dir);
    const latest = names.reduce((n, name) => Math.max(n, Number(/^(?:round|decision)-(\d+)\.json$/.exec(name)?.[1] || 0)), 0);
    if (latest && latestDecisionIsManual(dir, latest))
        throw new Error("the approval was not prepared automatically (manual); restage without --reviewed");
    if (!latest || names.some(specialHistory))
        throw new Error("review history changed");
    const d = JSON.parse((0, node_fs_1.readFileSync)((0, node_path_1.join)(dir, "decision-" + latest + ".json"), "utf8"));
    const r = JSON.parse((0, node_fs_1.readFileSync)((0, node_path_1.join)(dir, "round-" + latest + ".json"), "utf8"));
    const a = d.attachment;
    const path = (0, node_path_1.resolve)(file);
    const mode = gitOnly ? "git-only" : "tracker";
    if (d.round !== latest || d.action !== "approve" || r.verdict !== "approve" || a?.status !== "prepared" ||
        a.spec_path !== path || a.session_id !== session || a.mode !== mode)
        throw new Error("no matching reviewed attachment");
    if (a.comment_path && sha256((0, node_fs_1.readFileSync)(a.comment_path)) !== a.comment_sha256)
        throw new Error("review comment changed");
    if (!ownedStage(marker, issue, session, runDir) || marker.mode !== mode)
        throw new Error("reviewed stage marker or owner changed");
    const attached = marker.attached === true;
    const plainRestageCandidate = !gitOnly && !attached && marker.body_path !== path;
    if (a.comment_path && !plainRestageCandidate && (marker.body_path === path || Object.hasOwn(marker, "review_evidence"))) {
        const evidence = marker.review_evidence;
        if (!record(evidence) || evidence.path !== a.comment_path || evidence.sha256 !== a.comment_sha256 ||
            (evidence.comment_id !== undefined && (typeof evidence.comment_id !== "string" || !evidence.comment_id.trim() ||
                typeof evidence.confirmed_at !== "string" || !Number.isFinite(Date.parse(evidence.confirmed_at)))) ||
            (evidence.comment_id === undefined && evidence.confirmed_at !== undefined)) {
            throw new Error("review evidence receipt changed or malformed");
        }
    }
    if (gitOnly && (!attached || sha256((0, node_fs_1.readFileSync)((0, node_path_1.join)(root, ".faff", "specs", issue + ".md"))) !== marker.spec_sha256)) {
        throw new Error("git-only attachment changed");
    }
    const preparedSha = sha256(body);
    if (marker.body_path === path) {
        const proof = marker.reviewed_attachment;
        if (!record(proof) || proof.prepared_sha256 !== a.spec_sha256 || proof.staged_sha256 !== preparedSha ||
            marker.spec_sha256 !== preparedSha)
            throw new Error("staged body does not descend from this approval");
        return {
            action: attached ? "attached" : "reconcile",
            details: { review_evidence: a.comment_path ? { path: a.comment_path, sha256: a.comment_sha256 } : undefined, confidence: proof.confidence, build_tier: proof.build_tier, admissibility: marker.admissibility, admissibility_line: proof.admissibility_line },
        };
    }
    if (!gitOnly && recoveredFromPlainRestage(root, issue, marker, a, body)) {
        return { action: "stage", details: { review_evidence: { path: a.comment_path, sha256: a.comment_sha256 } } };
    }
    if (!attached || (!gitOnly && (typeof marker.comment_id !== "string" || !marker.comment_id.trim())))
        throw new Error("source attachment is unconfirmed");
    if (marker.body_path !== a.source_path || marker.spec_sha256 !== a.source_sha256 ||
        sha256(readConfirmedSource(root, issue, marker, a.source_path)) !== a.source_sha256 || preparedSha !== a.spec_sha256)
        throw new Error("reviewed bytes changed");
    return { action: "stage", details: { review_evidence: a.comment_path ? { path: a.comment_path, sha256: a.comment_sha256 } : undefined } };
}
