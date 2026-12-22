"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.cmdPrepareBuild = cmdPrepareBuild;
// === region:factory — prepare one build worker handoff from an ordered partition unit ===
const { parseArgs, usageError } = require("./argv");
const { readStdinCapped, VALIDATE_MAX_BYTES } = require("./ratified-scope");
const usage = "usage: faff dispatch prepare-build --executor sequential|parallel [--root DIR] [--record-start] < unit.json";
const spec = {
    flags: { "--executor": { arity: 1, enum: ["sequential", "parallel"] }, "--root": { arity: 1 }, "--record-start": { arity: 0 } },
    positionals: { min: 0, max: 0 },
};
function object(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
function requiredText(value, field) {
    if (typeof value !== "string" || !value.trim())
        throw new Error(field + " must be a nonempty string");
    return value;
}
function rating(value, field) {
    return value == null ? null : requiredText(value, field).trim().toLowerCase();
}
function prepareBuild(unit, executor, root, resolve) {
    if (!object(unit) || !Array.isArray(unit.members) || !unit.members.length)
        throw new Error("expected a nonempty members array");
    if ("constraints" in unit)
        throw new Error("attach constraints only after the executor verifies the correction");
    const run_id = requiredText(unit.run_id, "run_id");
    const run_dir = requiredText(unit.run_dir, "run_dir");
    const session_id = requiredText(unit.session_id, "session_id");
    const issues = new Set();
    const tiers = ["mechanical", "standard", "complex"];
    const confidences = ["high", "medium"];
    let tier = null;
    let confidence = null;
    for (const member of unit.members) {
        if (!object(member))
            throw new Error("expected a partition member with an issue");
        const issue = requiredText(member.issue, "member.issue");
        if (issues.has(issue))
            throw new Error("duplicate issue " + issue);
        issues.add(issue);
        const nativeTier = rating(member["build-tier"], "build-tier");
        const suppliedTier = rating(member.tier, "tier");
        if (nativeTier && suppliedTier && nativeTier !== suppliedTier)
            throw new Error("conflicting tier fields for " + issue);
        const t = nativeTier ?? suppliedTier;
        // An explicitly unrecognised tier still consults by_tier.default in dispatch resolve.
        if (t && (!tier || tiers.indexOf(t) > tiers.indexOf(tier)))
            tier = t;
        const c = rating(member.confidence, "confidence");
        if (c && confidences.includes(c) && (!confidence || confidences.indexOf(c) > confidences.indexOf(confidence)))
            confidence = c;
    }
    const wave = unit.wave;
    if (wave !== undefined && (typeof wave !== "number" || !Number.isSafeInteger(wave) || wave < 1)) {
        throw new Error("wave must be a positive safe integer");
    }
    const resolved = resolve(root, tier, confidence);
    if ("error" in resolved)
        throw new Error(resolved.error);
    return {
        ...(wave === undefined ? {} : { description_tag: "faff-build-wave:" + wave }),
        dispatch: { issues: [...issues], run_id, run_dir, session_id, mode_signal: "autonomous", model: resolved.model,
            pr_ready_return: "Per issue, return build_claim_sha beside EvidenceReturn: the lease SHA acquired at Step 5, or null if unavailable." },
        agent_parameters: { run_in_background: executor === "parallel", ...(resolved.model === "inherit" ? {} : { model: resolved.model }) },
        effort_log: resolved.effort,
    };
}
// The run owns dispatch time. Opening a serial sibling's clock early can trip
// the member sentry before the first member finishes. Only the first dispatch
// of a single issue uses this path. Corrections and chain members retain their existing events.
function recordStart(root, dispatch) {
    const fs = require("node:fs");
    const path = require("node:path");
    const { findRoot } = require("./shared-infra");
    const { withLedgerLock, isValidIssueId } = require("./heartbeat");
    const { appendRecordUnderLock, walkPhysicalChain } = require("./events");
    const { readLeafNoFollow } = require("./leaf-read");
    const { run_id, run_dir, issues } = dispatch;
    if (issues.length !== 1)
        throw new Error("--record-start requires one member");
    const issue = issues[0];
    if (!issue || !isValidIssueId(issue))
        throw new Error("invalid issue");
    const expected = path.join(fs.realpathSync(root || findRoot()), ".faff", "runs", run_id);
    if (!isValidIssueId(run_id) || fs.realpathSync(run_dir) !== expected || fs.realpathSync(expected) !== expected) {
        throw new Error("wrong run directory");
    }
    function read(name) {
        const file = readLeafNoFollow(path.join(expected, name));
        if (file.kind !== "regular")
            throw new Error("expected an ordinary " + name);
        return file.bytes;
    }
    // Keep the shared ledger -> events lock order. Check the chain and append
    // inside the same events lock so two launchers cannot both win.
    withLedgerLock(expected, () => {
        const ledger = JSON.parse(read("run-ledger.json").toString("utf8"));
        if (!object(ledger) || ledger.run_id !== run_id || !object(ledger.owner) ||
            ledger.owner.status !== "running" || ledger.stop_reason)
            throw new Error("expected an active run");
        if (!Array.isArray(ledger.admitted) || !ledger.admitted.includes(issue))
            throw new Error("issue not admitted");
        if (!object(ledger.outcomes) || Object.hasOwn(ledger.outcomes, issue))
            throw new Error("invalid or existing outcome");
        if (!fs.lstatSync(path.join(expected, "events.jsonl")).isFile())
            throw new Error("expected an ordinary event log");
        appendRecordUnderLock(expected, (seq, _previous, prev) => {
            const chain = walkPhysicalChain(read("events.jsonl"));
            const rows = chain.records;
            if (chain.status !== "verified" || chain.torn_tail || !rows.some(e => object(e) && e.type === "run-start") ||
                rows.some(e => !object(e) || e.run_id !== run_id || e.type === "run-end"))
                throw new Error("expected an intact open run");
            const seen = (type, phase) => rows.some(e => object(e) && e.issue === issue &&
                e.type === type && (phase === undefined || e.phase === phase));
            if (!seen("issue-admitted", "run"))
                throw new Error("missing admission event");
            if (seen("build-start") || seen("issue-outcome"))
                throw new Error("build already started or finished");
            return { schema: 2, run_id, seq, ts: new Date().toISOString(), prev, phase: "build", type: "build-start", issue };
        });
    });
}
function cmdPrepareBuild(args, resolve) {
    const { values, errors } = parseArgs(args, spec);
    if (errors.length || !values["--executor"])
        return usageError(errors, usage);
    try {
        const input = readStdinCapped(VALIDATE_MAX_BYTES);
        if (input.over)
            throw new Error("unit exceeds one MiB");
        const unit = JSON.parse(input.text);
        const prepared = prepareBuild(unit, values["--executor"], values["--root"], resolve);
        if (values["--record-start"])
            recordStart(values["--root"], prepared.dispatch);
        process.stdout.write(JSON.stringify(prepared) + "\n");
        return 0;
    }
    catch (err) {
        process.stderr.write("faff dispatch prepare-build: " + (err instanceof Error ? err.message : String(err)) + "\n");
        return 2;
    }
}
