"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.recordHumanAdmission = recordHumanAdmission;
exports.readAdmission = readAdmission;
// === region:factory — retain explicit human acceptance separately from reviewer verdicts ===
const node_crypto_1 = require("node:crypto");
const node_fs_1 = require("node:fs");
const node_path_1 = require("node:path");
const { placeSpecReviewEvidence } = require("./evidence");
const { collateSpecReviewRounds } = require("./evidence-collate");
const { withRoundLock } = require("./spec-review-round");
const { resolveKnownSecretValues, redactKnownSecrets } = require("./redact");
const object = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const nonempty = (v) => typeof v === "string" && v.trim() !== "";
const sha = (v) => (0, node_crypto_1.createHash)("sha256").update(v).digest("hex");
const hex = (v) => typeof v === "string" && /^[a-f0-9]{64}$/.test(v);
function json(file) {
    if ((0, node_fs_1.lstatSync)(file).isSymbolicLink())
        throw new Error("admission input must not be a symbolic link");
    try {
        return JSON.parse((0, node_fs_1.readFileSync)(file, "utf8"));
    }
    catch {
        throw new Error("admission input is unreadable or malformed");
    }
}
function reviewerIdentity(record) {
    if (!object(record) || !Array.isArray(record.objections))
        throw new Error("missing collated review record");
    const fields = ["lens", "severity", "claim", "evidence", "predicted_consequence", "spec_anchor", "first_round", "last_round", "occurrences"];
    return JSON.stringify({ verdict: record.verdict, final_verdict: record.final_verdict, rounds_total: record.rounds_total,
        objections: record.objections.map((row) => {
            if (!object(row))
                throw new Error("malformed collated objection");
            return Object.fromEntries(fields.map(field => [field, row[field]]));
        }) });
}
function reviewBinding(dir) {
    const collated = collateSpecReviewRounds(dir);
    const { record } = collated;
    const round = record.rounds_total;
    if (typeof round !== "number" || !Number.isSafeInteger(round) || round < 1)
        throw new Error("no recorded review round");
    const { rounds, skipped } = collated;
    const seen = [...rounds.map(({ n }) => ({ n, name: `round-${n}.json` })), ...skipped.map(name => ({ n: Number(/^round-(\d+)/.exec(name)?.[1]), name }))]
        .sort((a, b) => a.n - b.n || a.name.localeCompare(b.name));
    const files = seen.map(({ name }) => {
        const file = (0, node_path_1.join)(dir, name);
        if ((0, node_fs_1.lstatSync)(file).isSymbolicLink())
            throw new Error("review round must not be a symbolic link");
        return { name, sha256: sha((0, node_fs_1.readFileSync)(file)) };
    });
    return { record, round, digest: sha(JSON.stringify(files)) };
}
function recordHumanAdmission(input) {
    if (input.mode !== "interactive" || nonempty(input.runDir) || nonempty(process.env.FAFF_RUN_DIR)) {
        throw new Error("human admission recording requires interactive mode with no run in flight");
    }
    const placement = placeSpecReviewEvidence(input.dir, input.root);
    if (placement.mode !== "interactive")
        throw new Error("human admission recording is refused under a run");
    return withRoundLock(input.dir, () => {
        const value = json(input.decisionPath);
        if (!object(value) || value.decision !== "accept")
            throw new Error("an explicit human decision: accept is required");
        const rationale = value.rationale ?? value.reason;
        const reference = value.decision_ref ?? value.reference;
        if (!nonempty(value.decided_by) || !nonempty(rationale) || !nonempty(reference)) {
            throw new Error("human decision requires decided_by, rationale and decision_ref");
        }
        if (value.issue !== undefined && value.issue !== placement.issue)
            throw new Error("human decision names another issue");
        const metadata = redactKnownSecrets({ decided_by: value.decided_by, rationale, decision_ref: reference }, resolveKnownSecretValues(input.root));
        if (!object(metadata) || !nonempty(metadata.decided_by) || !nonempty(metadata.rationale) || !nonempty(metadata.decision_ref))
            throw new Error("invalid redacted human metadata");
        const binding = reviewBinding(input.dir);
        const bytes = (0, node_fs_1.readFileSync)(input.specPath);
        const admission = {
            decision: "accepted", source: "human", decided_by: metadata.decided_by, rationale: metadata.rationale, decision_ref: metadata.decision_ref,
            issue: placement.issue, spec_sha256: sha(bytes), review_sha256: binding.digest, round: binding.round,
            recorded_at: new Date().toISOString(),
        };
        const file = (0, node_path_1.join)(input.dir, "admission.json");
        const temp = `${file}.${(0, node_crypto_1.randomUUID)()}.tmp`;
        try {
            (0, node_fs_1.writeFileSync)(temp, JSON.stringify(admission) + "\n", { mode: 0o600, flag: "wx" });
            if (sha((0, node_fs_1.readFileSync)(input.specPath)) !== admission.spec_sha256 || reviewBinding(input.dir).digest !== binding.digest) {
                throw new Error("spec or review changed while recording human admission");
            }
            (0, node_fs_1.renameSync)(temp, file);
        }
        finally {
            (0, node_fs_1.rmSync)(temp, { force: true });
        }
        return admission;
    });
}
function readAdmission(input) {
    const dir = (0, node_fs_1.realpathSync)(input.dir ?? (0, node_path_1.dirname)(input.file));
    if ((0, node_path_1.resolve)(input.file) !== (0, node_path_1.join)(dir, "admission.json") || (0, node_path_1.basename)(dir) !== input.issue ||
        (0, node_path_1.basename)((0, node_path_1.dirname)(dir)) !== "spec-review" || (0, node_path_1.basename)((0, node_path_1.dirname)((0, node_path_1.dirname)(dir))) !== ".faff") {
        throw new Error("admission file must be the canonical issue review sidecar");
    }
    const secrets = input.secrets ?? resolveKnownSecretValues(input.root ?? (0, node_path_1.dirname)((0, node_path_1.dirname)((0, node_path_1.dirname)(dir))));
    let value;
    try {
        value = json(input.file);
    }
    catch (error) {
        if (object(error) && error.code === "ENOENT")
            return null;
        throw error;
    }
    if ((0, node_path_1.basename)(input.file) !== "admission.json" || !object(value) || value.decision !== "accepted" || value.source !== "human" ||
        value.issue !== input.issue || !nonempty(value.decided_by) || !nonempty(value.rationale) || !nonempty(value.decision_ref) ||
        !hex(value.spec_sha256) || !hex(value.review_sha256) || typeof value.round !== "number" || !Number.isSafeInteger(value.round) || value.round < 1 ||
        typeof value.recorded_at !== "string" || !Number.isFinite(Date.parse(value.recorded_at))) {
        throw new Error("human admission record is malformed or names another issue");
    }
    const binding = reviewBinding((0, node_path_1.dirname)(input.file));
    if (sha((0, node_fs_1.readFileSync)(input.specPath)) !== value.spec_sha256 || binding.digest !== value.review_sha256 || binding.round !== value.round ||
        reviewerIdentity(redactKnownSecrets(input.record, secrets)) !== reviewerIdentity(redactKnownSecrets(binding.record, secrets))) {
        throw new Error("human admission is stale for this exact spec and review history");
    }
    return { decision: "accepted", source: "human", decided_by: value.decided_by, rationale: value.rationale, decision_ref: value.decision_ref,
        issue: input.issue, spec_sha256: value.spec_sha256, review_sha256: value.review_sha256, round: value.round, recorded_at: value.recorded_at };
}
