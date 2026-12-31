"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.MAX_TOOL_ARTIFACT_BYTES = exports.TOOL_EVIDENCE_FILE = void 0;
exports.prepareToolEvidence = prepareToolEvidence;
exports.validateToolEvidence = validateToolEvidence;
exports.readToolEvidenceForChecklist = readToolEvidenceForChecklist;
exports.checklistUsesTools = checklistUsesTools;
exports.readToolEvidenceAgainstSpec = readToolEvidenceAgainstSpec;
// === region:governance — bind tool observations to anchored artifact bytes and a builder revision ===
const node_crypto_1 = require("node:crypto");
const node_child_process_1 = require("node:child_process");
const node_fs_1 = require("node:fs");
const node_path_1 = require("node:path");
const { readLeafNoFollow } = require("./leaf-read");
const { parseAcId } = require("./ac-id");
exports.TOOL_EVIDENCE_FILE = "ac-tool-evidence.json";
exports.MAX_TOOL_ARTIFACT_BYTES = 16 * 1024 * 1024;
const TOOLS = ["browser", "vision", "interaction"];
const MEDIA = ["image/png", "image/jpeg", "image/webp", "application/json", "text/plain", "text/html"];
const HEX = /^[a-f0-9]{64}$/;
const PREFIX = `${exports.TOOL_EVIDENCE_FILE}#`;
const object = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const nonempty = (v) => typeof v === "string" && v.trim() !== "";
const hash = (v) => (0, node_crypto_1.createHash)("sha256").update(v).digest("hex");
const issueMatches = (a, b) => typeof a === "string" && /^[A-Za-z][A-Za-z0-9]*-[1-9][0-9]*$/.test(a) && a.toLowerCase() === b.toLowerCase();
const acMatches = (id, issue) => parseAcId(id)?.ticket.toLowerCase() === issue.toLowerCase();
const keys = (value, allowed) => Object.keys(value).length === allowed.length && allowed.every(k => Object.hasOwn(value, k));
function artifactProblem(bytes, media) {
    if (bytes.length === 0 || bytes.length > exports.MAX_TOOL_ARTIFACT_BYTES)
        return "artifact must be nonempty and at most 16 MiB";
    if (!MEDIA.includes(media))
        return "unsupported tool artifact media type";
    if (media.startsWith("text/") || media === "application/json") {
        const text = bytes.toString("utf8");
        if (!Buffer.from(text, "utf8").equals(bytes) || text.trim() === "")
            return "text artifact must be nonblank UTF-8";
        if (media === "application/json") {
            try {
                JSON.parse(text);
            }
            catch {
                return "JSON artifact is malformed";
            }
        }
        return null;
    }
    if (media === "image/png") {
        return bytes.length >= 33 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) &&
            bytes.readUInt32BE(8) === 13 && bytes.toString("ascii", 12, 16) === "IHDR" && bytes.readUInt32BE(16) > 0 && bytes.readUInt32BE(20) > 0
            ? null : "artifact does not match PNG media type";
    }
    if (media === "image/jpeg")
        return bytes.length >= 4 && bytes[0] === 255 && bytes[1] === 216 && bytes.at(-2) === 255 && bytes.at(-1) === 217 ? null : "artifact does not match JPEG media type";
    return bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP" && bytes.readUInt32LE(4) === bytes.length - 8 ? null : "artifact does not match WebP media type";
}
function readContained(issueDir, artifact) {
    if (!artifact || (0, node_path_1.isAbsolute)(artifact) || /[\\\x00-\x1f]/.test(artifact) || artifact.split("/").some(part => !part || part === "." || part === ".."))
        throw new Error("artifact must be an issue-relative contained path");
    const rootStat = (0, node_fs_1.lstatSync)(issueDir);
    if (!rootStat.isDirectory() || rootStat.isSymbolicLink())
        throw new Error("issue evidence directory must be a plain directory");
    const root = (0, node_fs_1.realpathSync)(issueDir);
    let target = root;
    for (const part of artifact.split("/")) {
        target = (0, node_path_1.join)(target, part);
        try {
            if ((0, node_fs_1.lstatSync)(target).isSymbolicLink())
                throw new Error("artifact path must not contain symbolic links");
        }
        catch (error) {
            if (!(object(error) && error.code === "ENOENT"))
                throw error;
        }
    }
    const leaf = readLeafNoFollow(target);
    const rel = (0, node_path_1.relative)(root, target);
    if (leaf.kind === "regular" && ((0, node_path_1.resolve)(target) !== (0, node_fs_1.realpathSync)(target) || rel === ".." || rel.startsWith("../")))
        throw new Error("artifact path escaped its issue directory");
    return leaf;
}
function entryDigest(issue, builderSha, entry) {
    return hash(JSON.stringify({ issue, builder_sha256: builderSha, ac_id: entry.ac_id, tool: entry.tool,
        observation: entry.observation, passed: entry.passed, checked_at: entry.checked_at,
        artifact: { media_type: entry.artifact.media_type, sha256: entry.artifact.sha256, base64: entry.artifact.base64 } }));
}
function prepareToolEvidence(input) {
    if (!issueMatches(input.issue, input.issue) || !HEX.test(input.builderSha) || !acMatches(input.acId, input.issue) || !nonempty(input.verified) || (input.passed !== undefined && typeof input.passed !== "boolean"))
        throw new Error("tool proof requires issue, builder SHA, matching AC ID and observation");
    const method = input.method;
    if (!object(method) || method.kind !== "tool" || typeof method.tool !== "string" || !TOOLS.includes(method.tool) || !nonempty(method.artifact) || typeof method.media_type !== "string")
        throw new Error("tool method requires a supported tool, artifact path and media type");
    const leaf = readContained(input.issueDir, method.artifact);
    if (leaf.kind !== "regular" || !leaf.bytes)
        throw new Error("tool artifact must be a readable regular file");
    const problem = artifactProblem(leaf.bytes, method.media_type);
    if (problem)
        throw new Error(problem);
    const body = { ac_id: input.acId, tool: method.tool, observation: input.verified, passed: input.passed ?? true, checked_at: new Date().toISOString(),
        artifact: { media_type: method.media_type, sha256: hash(leaf.bytes), base64: leaf.bytes.toString("base64") } };
    const entry = { digest: entryDigest(input.issue, input.builderSha, body), ...body };
    return { entry, method: { kind: "tool", locator: PREFIX + entry.digest } };
}
function validateToolEvidence(checklist, envelope, issue, expectedBuilderSha) {
    const errors = [];
    if (!object(checklist) || !Array.isArray(checklist.criteria))
        return envelope == null ? [] : ["tool evidence requires an AC checklist"];
    const refs = [];
    const used = new Set();
    for (const row of checklist.criteria) {
        if (!object(row) || !Array.isArray(row.verifications))
            continue;
        for (const method of row.verifications) {
            if (!object(method) || method.kind !== "tool")
                continue;
            if (typeof row.passed !== "boolean")
                errors.push("tool verification requires a pass or fail outcome");
            if (!keys(method, ["kind", "locator"]) || typeof method.locator !== "string" || !method.locator.startsWith(PREFIX) || !HEX.test(method.locator.slice(PREFIX.length))) {
                errors.push("tool verification requires an immutable envelope entry reference");
                continue;
            }
            const digest = method.locator.slice(PREFIX.length);
            if (used.has(digest))
                errors.push("duplicate tool verification reference");
            used.add(digest);
            refs.push({ digest, acId: row.ac_id, observation: row.verified, passed: row.passed });
        }
    }
    if (envelope == null)
        return refs.length ? [...errors, "referenced tool evidence envelope is missing"] : errors;
    if (!object(envelope) || !keys(envelope, ["schema_version", "issue", "builder_sha256", "entries"]) || envelope.schema_version !== 1 || !issueMatches(envelope.issue, issue) ||
        typeof envelope.builder_sha256 !== "string" || !HEX.test(envelope.builder_sha256) || !Array.isArray(envelope.entries))
        return [...errors, "tool evidence envelope is malformed or names another issue"];
    if (expectedBuilderSha !== undefined && envelope.builder_sha256 !== expectedBuilderSha)
        errors.push("tool evidence names a stale builder revision");
    const entries = new Map();
    for (const value of envelope.entries) {
        if (!object(value) || !keys(value, ["digest", "ac_id", "tool", "observation", "passed", "checked_at", "artifact"]) || typeof value.digest !== "string" || !HEX.test(value.digest) || !acMatches(value.ac_id, issue) ||
            typeof value.tool !== "string" || !TOOLS.includes(value.tool) || !nonempty(value.observation) || typeof value.passed !== "boolean" || typeof value.checked_at !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value.checked_at) || !Number.isFinite(Date.parse(value.checked_at)) ||
            !object(value.artifact) || !keys(value.artifact, ["media_type", "sha256", "base64"]) || typeof value.artifact.media_type !== "string" || typeof value.artifact.sha256 !== "string" || !HEX.test(value.artifact.sha256) || typeof value.artifact.base64 !== "string") {
            errors.push("tool evidence entry is malformed");
            continue;
        }
        const artifact = { media_type: value.artifact.media_type, sha256: value.artifact.sha256, base64: value.artifact.base64 };
        if (artifact.base64.length > Math.ceil(exports.MAX_TOOL_ARTIFACT_BYTES / 3) * 4) {
            errors.push("tool artifact exceeds size limit");
            continue;
        }
        const bytes = Buffer.from(artifact.base64, "base64");
        if (bytes.toString("base64") !== artifact.base64 || hash(bytes) !== artifact.sha256 || artifactProblem(bytes, artifact.media_type)) {
            errors.push("tool artifact bytes, media type or hash are invalid");
            continue;
        }
        const entry = { digest: value.digest, ac_id: value.ac_id, tool: value.tool, observation: value.observation, passed: value.passed, checked_at: value.checked_at,
            artifact: { media_type: artifact.media_type, sha256: artifact.sha256, base64: artifact.base64 } };
        if (entryDigest(envelope.issue, envelope.builder_sha256, entry) !== entry.digest)
            errors.push("tool evidence entry digest does not match its binding");
        if (entries.has(entry.digest))
            errors.push("duplicate tool evidence entry");
        entries.set(entry.digest, entry);
    }
    for (const ref of refs) {
        const entry = entries.get(ref.digest);
        if (!entry || entry.ac_id !== ref.acId || entry.observation !== ref.observation || entry.passed !== ref.passed)
            errors.push("tool evidence reference does not match the criterion and observation");
    }
    for (const digest of entries.keys())
        if (!used.has(digest))
            errors.push("unreferenced tool evidence entry");
    return errors;
}
function readToolEvidenceForChecklist(issueDir, checklist, issue, expectedBuilderSha) {
    try {
        (0, node_fs_1.lstatSync)(issueDir);
    }
    catch (error) {
        return object(error) && error.code === "ENOENT"
            ? validateToolEvidence(checklist, null, issue, expectedBuilderSha)
            : ["tool evidence directory is unreadable"];
    }
    try {
        const leaf = readContained(issueDir, exports.TOOL_EVIDENCE_FILE);
        if (leaf.kind === "absent")
            return validateToolEvidence(checklist, null, issue, expectedBuilderSha);
        if (leaf.kind !== "regular" || !leaf.bytes)
            return ["tool evidence envelope must be a regular file"];
        const text = leaf.bytes.toString("utf8");
        if (!Buffer.from(text, "utf8").equals(leaf.bytes))
            return ["tool evidence envelope must be UTF-8"];
        return validateToolEvidence(checklist, JSON.parse(text), issue, expectedBuilderSha);
    }
    catch {
        return ["tool evidence envelope is unreadable or malformed"];
    }
}
function checklistUsesTools(checklist) {
    return object(checklist) && Array.isArray(checklist.criteria) && checklist.criteria.some(row => object(row) && Array.isArray(row.verifications) && row.verifications.some(method => object(method) && method.kind === "tool"));
}
// An anchor folder holds one issue's files directly, so governance-check reads it with "." as the issue
// segment. The issue is then the folder's own name, as delivery-scope-reader takes it.
function readToolEvidenceAgainstSpec(issueDir, checklist, issueSegment, context) {
    const issue = issueSegment === "." ? (0, node_path_1.basename)((0, node_path_1.resolve)(issueDir)) : issueSegment;
    if (!checklistUsesTools(checklist))
        return readToolEvidenceForChecklist(issueDir, checklist, issue);
    try {
        const leaf = readContained(issueDir, "spec-commit.json");
        if (leaf.kind !== "regular" || !leaf.bytes)
            return ["tool evidence requires the current spec-commit record"];
        const record = JSON.parse(leaf.bytes.toString("utf8"));
        if (!object(record) || !issueMatches(record.issue, issue) || typeof record.committed_sha256 !== "string" || !HEX.test(record.committed_sha256) ||
            !nonempty(record.path) || (0, node_path_1.isAbsolute)(record.path) || /[\\\x00-\x1f]/.test(record.path) || record.path.split("/").some(part => !part || part === "." || part === "..")) {
            return ["tool evidence spec-commit binding is malformed"];
        }
        const violations = readToolEvidenceForChecklist(issueDir, checklist, issue, record.committed_sha256);
        if (context) {
            if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(context.headSha))
                return [...violations, "tool evidence requires an observed head SHA"];
            const blob = (0, node_child_process_1.spawnSync)("git", ["show", `${context.headSha}:${record.path}`], { cwd: context.cwd, timeout: 10000, maxBuffer: 64 * 1024 * 1024 });
            if (blob.status !== 0 || !blob.stdout || hash(blob.stdout) !== record.committed_sha256)
                violations.push("tool evidence does not match the committed builder spec at the observed head");
        }
        return violations;
    }
    catch {
        return ["tool evidence current spec binding is unreadable"];
    }
}
