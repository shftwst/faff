"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.inspectLandedDeliveries = inspectLandedDeliveries;
exports.cmdShippedCloseout = cmdShippedCloseout;
// === region:factory — post-shipment verification and lease cleanup for a dispatched issue ===
const node_fs_1 = require("node:fs");
const node_crypto_1 = require("node:crypto");
const node_path_1 = require("node:path");
const node_child_process_1 = require("node:child_process");
const { parseArgs } = require("./argv");
const { findRoot } = require("./shared-infra");
const { readLeafNoFollow } = require("./leaf-read");
const { verifyPostMerge, postMergeCheckEnabled } = require("./post-merge");
const { isValidIssueId } = require("./heartbeat");
const sha = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i;
const flags = Object.fromEntries(["--issue", "--run-dir", "--pr", "--claim-sha", "--session-id", "--verified-receipt-sha256", "--tracker-mode"].map(key => [key, { arity: 1 }]));
function receipt(file) {
    const leaf = readLeafNoFollow(file);
    if (leaf.kind === "absent")
        return null;
    if (leaf.kind !== "regular")
        throw Error("invalid receipt at " + file);
    return JSON.parse(leaf.bytes.toString("utf8"));
}
const object = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
function scopeShape(v) {
    return object(v) && typeof v.issue === "string" && typeof v.run_id === "string" && typeof v.delivery_id === "string" &&
        typeof v.plan_sha256 === "string" && object(v.spec) && typeof v.spec.path === "string" &&
        typeof v.spec.sha256 === "string" && typeof v.spec.source_sha256 === "string";
}
function git(root, ...args) {
    return (0, node_child_process_1.execFileSync)("git", ["-C", root, ...args], { encoding: "utf8", timeout: 15000, stdio: ["ignore", "pipe", "pipe"] });
}
function committedBlob(root, at, file) {
    if (!file || file.startsWith("/") || file.split("/").some(p => p === ".." || p === "." || !p) || file.includes("\\"))
        throw Error("invalid committed source path");
    const rows = git(root, "--literal-pathspecs", "ls-tree", "-z", at, "--", file).split("\0").filter(Boolean);
    if (rows.length !== 1)
        throw Error("committed source blob is absent");
    const row = rows[0];
    const match = row ? /^(100644|100755) blob ([a-f0-9]+)\t(.*)$/.exec(row) : null;
    const oid = match?.[2];
    if (!oid || match?.[3] !== file)
        throw Error("committed source must be a regular blob");
    return (0, node_child_process_1.execFileSync)("git", ["-C", root, "cat-file", "blob", oid], { timeout: 15000, maxBuffer: 32 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
}
function observedDefaultBranch(root) {
    const observed = git(root, "ls-remote", "--symref", "origin", "HEAD");
    const ref = /^ref: (refs\/heads\/[^\s]+)\tHEAD$/m.exec(observed)?.[1];
    const head = /^([a-f0-9]{40}|[a-f0-9]{64})\tHEAD$/m.exec(observed)?.[1];
    if (!ref || !head)
        throw Error("origin's default branch could not be observed");
    git(root, "check-ref-format", ref);
    const advertised = git(root, "ls-remote", "origin", ref).trim().split("\t");
    if (advertised.length !== 2 || advertised[0] !== head || advertised[1] !== ref)
        throw Error("origin's default branch changed during observation");
    git(root, "fetch", "--no-tags", "origin", head);
    if (git(root, "rev-parse", "--verify", head + "^{commit}").trim() !== head)
        throw Error("landed commit could not be verified");
    return { ref, commit: head };
}
function deliveryCompletion(root, unit, issue, headSha) {
    const leaf = readLeafNoFollow((0, node_path_1.join)(unit, "delivery-scope.json"));
    const checklist = receipt((0, node_path_1.join)(unit, "ac-checklist.json"));
    const custody = receipt((0, node_path_1.join)(unit, "spec-commit.json"));
    const problems = require("./delivery-scope-reader").readDeliveryScopeAgainstSpec(unit, object(checklist) ? checklist : {}, issue, { cwd: root, headSha });
    if (problems.length)
        throw Error("invalid delivery scope: " + problems.join("; "));
    if (leaf.kind === "absent") {
        if (object(custody) && (custody.delivery_id !== undefined || custody.delivery_scope_sha256 !== undefined))
            throw Error("delivery scope receipt missing for scoped spec custody");
        return null;
    }
    if (leaf.kind !== "regular" || !object(checklist))
        throw Error("delivery scope requires a bound checklist");
    const current = JSON.parse(leaf.bytes.toString("utf8"));
    if (!scopeShape(current) || current.issue !== issue || current.run_id !== unit.split(/[\/]/).slice(-2, -1)[0])
        throw Error("invalid delivery scope identity");
    const bytes = committedBlob(root, headSha, current.spec.path);
    if ((0, node_crypto_1.createHash)("sha256").update(bytes).digest("hex") !== current.spec.sha256)
        throw Error("delivery scope source digest disagrees with confirmed merge head");
    return inspectLandedDeliveries(root, current, bytes.toString("utf8"));
}
function inspectLandedDeliveries(root, value, source) {
    if (!scopeShape(value))
        throw Error("invalid delivery scope");
    const current = value, issue = current.issue;
    const core = require("./delivery-scope");
    const problems = core.validateDeliveryScope(current, source);
    if (problems.length)
        throw Error("invalid delivery scope: " + problems.join("; "));
    const planned = core.readDeliveryPlan(source, issue).deliveries.map(d => d.id);
    const landed = new Set();
    let observed = null;
    let basis = "not every planned delivery has a verified receipt on origin's default branch";
    try {
        observed = observedDefaultBranch(root);
        const paths = git(root, "ls-tree", "-r", "-z", "--name-only", observed.commit, "--", ".faff/anchors").split("\0");
        const present = new Set(paths);
        for (const file of paths) {
            const parts = file.split("/");
            if (parts.length !== 5 || parts[0] !== ".faff" || parts[1] !== "anchors" || parts[3] !== issue || parts[4] !== "delivery-scope.json")
                continue;
            try {
                const bytes = committedBlob(root, observed.commit, file), value = JSON.parse(bytes.toString("utf8"));
                if (!scopeShape(value) || value.issue !== issue || value.run_id !== parts[2] || !planned.includes(value.delivery_id) ||
                    value.plan_sha256 !== current.plan_sha256 || value.spec.sha256 !== current.spec.sha256 || value.spec.source_sha256 !== current.spec.source_sha256)
                    continue;
                const sourceBytes = committedBlob(root, observed.commit, value.spec.path);
                if ((0, node_crypto_1.createHash)("sha256").update(sourceBytes).digest("hex") !== value.spec.sha256)
                    continue;
                const text = sourceBytes.toString("utf8");
                const checklist = JSON.parse(committedBlob(root, observed.commit, file.replace(/delivery-scope\.json$/, "ac-checklist.json")).toString("utf8"));
                const custody = JSON.parse(committedBlob(root, observed.commit, file.replace(/delivery-scope\.json$/, "spec-commit.json")).toString("utf8"));
                const scopeDigest = (0, node_crypto_1.createHash)("sha256").update(bytes).digest("hex");
                if (!object(custody) || custody.issue !== issue || custody.path !== value.spec.path || custody.committed_sha256 !== value.spec.sha256 ||
                    custody.source_sha256 !== value.spec.source_sha256 || custody.delivery_id !== value.delivery_id || custody.delivery_scope_sha256 !== scopeDigest)
                    continue;
                const toolPath = file.replace(/delivery-scope\.json$/, "ac-tool-evidence.json");
                const toolEvidence = present.has(toolPath) ? JSON.parse(committedBlob(root, observed.commit, toolPath).toString("utf8")) : null;
                if (require("./ac-tool-evidence").validateToolEvidence(checklist, toolEvidence, issue, value.spec.sha256).length)
                    continue;
                if (core.validateDeliveryScope(value, text, checklist).length || !object(checklist) || checklist.all_verified !== true ||
                    checklist.delivery_scope_sha256 !== scopeDigest || !Array.isArray(checklist.criteria) ||
                    !checklist.criteria.length || !checklist.criteria.every(row => object(row) && row.passed === true &&
                    typeof row.verified === "string" && row.verified.trim() !== "" && Array.isArray(row.verifications) && row.verifications.length > 0 &&
                    row.verifications.every(method => object(method) && ["test", "command", "human", "tool"].includes(String(method.kind))) &&
                    !require("./verification-assessment").assessmentViolation(row)) ||
                    require("./evidence").acChecklistWriterViolations(checklist, issue).length)
                    continue;
                landed.add(value.delivery_id);
            }
            catch { /* A missing, malformed or stale anchor cannot prove delivery completion. */ }
        }
    }
    catch {
        basis = "origin's default branch could not be observed and read; delivery completion remains unproven";
    }
    const pending = planned.filter(id => !landed.has(id));
    return { complete: pending.length === 0, planned_delivery_ids: planned, landed_delivery_ids: planned.filter(id => landed.has(id)), pending_delivery_ids: pending,
        landed_ref: observed?.ref ?? null, landed_sha: observed?.commit ?? null, basis: pending.length ? basis : "all planned delivery receipts verified on origin's observed default branch",
        instructions: pending.length ? "Keep the issue In Review. Land and verify remaining deliveries: " + pending.join(", ") + ". Rerun shipped-closeout before marking Done."
            : "All planned deliveries are verified on the landed default branch; the issue may be completed." };
}
function trackerHandoff(root, issue, mode, completion) {
    if (!mode || mode === "git-only")
        return null;
    const { resolveLabelPrefix, resolveControlLabels } = require("./config");
    const prefix = resolveLabelPrefix(root), names = resolveControlLabels(root);
    if (prefix.error || names.error)
        throw Error(prefix.error || names.error);
    const labels = require("./labels").controlLabels(prefix.prefix, names.names);
    const claimed = labels.find(label => label.role === "claimed");
    if (!claimed || labels.filter(label => label.name === claimed.name).length !== 1)
        throw Error("ambiguous claimed label");
    const remove = require("./label").labelOp({ action: "remove", issue, label: claimed.name,
        prefix: prefix.prefix, names: names.names, present: null });
    return { issue, target_state_category: completion?.complete === false ? "started" : "completed",
        ...(completion?.complete === false ? { target_state_name: "In Review", instructions: completion.instructions } : {}), label_op: remove };
}
async function cmdShippedCloseout(args) {
    try {
        const { values, errors } = parseArgs(args, { flags, positionals: { min: 0, max: 0 } });
        const issue = values["--issue"], dir = values["--run-dir"], number = values["--pr"];
        const expectedReceipt = values["--verified-receipt-sha256"];
        const claim = values["--claim-sha"], session = values["--session-id"];
        const mode = values["--tracker-mode"];
        if ((mode !== undefined && !["connector", "git-only"].includes(mode)) || errors.length || !isValidIssueId(issue) || !dir || !/^(0|[1-9]\d*)$/.test(number) ||
            !Number.isSafeInteger(Number(number)) || (expectedReceipt !== undefined && !/^[a-f0-9]{64}$/.test(expectedReceipt)) || (claim !== undefined && (!sha.test(claim) || !session?.trim())))
            throw Error("expected --issue ID --run-dir DIR --pr N [--claim-sha SHA --session-id ID]; use PR 0 for a local merge");
        const unit = (0, node_path_1.join)(dir, issue), pr = Number(number), root = findRoot();
        if (!(0, node_fs_1.lstatSync)(unit).isDirectory())
            throw Error("invalid issue directory");
        const merged = receipt((0, node_path_1.join)(unit, "merge-record.json"));
        if (merged?.merged !== true || merged.pr !== pr || typeof merged.head_sha !== "string" || !sha.test(merged.head_sha))
            throw Error("missing or mismatched confirmed merge record");
        const completion = deliveryCompletion(root, unit, issue, merged.head_sha);
        const handoff = trackerHandoff(root, issue, mode, completion);
        let verification = { verdict: "disabled", basis: "post_merge.check off" };
        let receiptDigest = null;
        let verificationPersisted = null;
        if (postMergeCheckEnabled(root)) {
            const file = (0, node_path_1.join)(unit, "post-merge-verification.json");
            // Only the token held by the dispatcher can authorize replay of an existing file.
            const leaf = expectedReceipt ? readLeafNoFollow(file) : null;
            const matches = leaf?.kind === "regular" && (0, node_crypto_1.createHash)("sha256").update(leaf.bytes).digest("hex") === expectedReceipt;
            const prior = matches ? JSON.parse(leaf.bytes.toString("utf8")) : null;
            if (prior?.issue === issue && prior.pr === pr && prior.merge_sha === merged.head_sha &&
                ["verified-ok", "verified-fail", "unverified"].includes(prior.verdict) && typeof prior.basis === "string" &&
                typeof prior.checked_at === "string" && Number.isFinite(Date.parse(prior.checked_at))) {
                verification = { verdict: prior.verdict, basis: prior.basis };
                receiptDigest = expectedReceipt;
                verificationPersisted = true;
            }
            else {
                const check = await verifyPostMerge({ issue, pr, runDir: dir, root, shaOverride: merged.head_sha });
                if (!check.record)
                    throw Error(check.failLoud || "post-merge verification unavailable");
                verification = { verdict: check.record.verdict, basis: check.record.basis };
                verificationPersisted = check.persisted === true;
                receiptDigest = verificationPersisted ? check.verification_receipt_sha256 : null;
            }
        }
        let lease = { released: false, reason: "no-returned-lease" };
        if (claim) {
            const result = JSON.parse((0, node_child_process_1.execFileSync)(process.execPath, [(0, node_path_1.join)(__dirname, "..", "faff"), "build-claim", "release",
                "--issue", issue, "--sha", claim, "--session-id", session, "--root", root, "--json"], { encoding: "utf8" }));
            lease = { released: result.released, reason: result.reason };
        }
        console.log(JSON.stringify({ issue, pr, merge_sha: merged.head_sha, ...(completion ? { delivery_completion: completion } : {}), ...(mode ? { tracker_handoff: handoff } : {}), verification, verification_receipt_sha256: receiptDigest, verification_persisted: verificationPersisted, lease }));
        return 0;
    }
    catch (error) {
        console.error("faff shipped-closeout: " + (error instanceof Error ? error.message : String(error)));
        return 2;
    }
}
