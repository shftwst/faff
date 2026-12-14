"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.cmdWaveConsult = cmdWaveConsult;
// === region:factory — assemble wave inputs for the run termination kernel ===
const fs = require("node:fs");
const path = require("node:path");
const { parseArgs, usageError } = require("./argv");
const { dig, findRoot, readLedger, ensureOwnerOnlyDir, writeOwnerOnlyJson } = require("./shared-infra");
const run_wave_mode_1 = require("./run-wave-mode");
const run_stop_reason_1 = require("./run-stop-reason");
const { loadConfig } = require("./config");
const { mutateLedgerUnderLock } = require("./heartbeat");
const { auditRun } = require("./runcheck");
const { readQueueInputs, deriveQueueState } = require("./queue-state");
const { computeRunDoneVerdict } = require("./run-done");
const { parseChecklist, buildCoverage } = require("./prd-checklist");
const { schemaCheck } = require("./contract-engine");
const { mintConsultCorrelationId, captureDecision } = require("./decision-capture");
const usage = "usage: faff run wave-consult --run-dir DIR --wave N --budget JSON (--git-only | --queue JSON) (--no-prd | --prd PATH | --coverage JSON) [--policy JSON] [--admitted-work yes|no | --non-convergence] [--root DIR]";
const spec = {
    positionals: { max: 0 },
    flags: { "--run-dir": { arity: 1 }, "--wave": { arity: 1 }, "--root": { arity: 1 },
        "--budget": { arity: 1 }, "--git-only": { arity: 0 }, "--queue": { arity: 1 },
        "--prd": { arity: 1 }, "--no-prd": { arity: 0 }, "--coverage": { arity: 1 },
        "--policy": { arity: 1 }, "--admitted-work": { arity: 1 }, "--non-convergence": { arity: 0 } },
};
function record(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
function decode(raw) { return JSON.parse(raw); }
// Same-run filing receipts give a lower bound, never an admission decision.
// Splits and chain gaps also carry receipts. Only the intake marker distinguishes
// these from discoveries. Ignore incomplete proof and preserve higher totals.
function discoveryFloor(root, dir, previous) {
    const { readLeafNoFollow } = require("./leaf-read");
    const { eventViolations, verifyChain, walkPhysicalChain } = require("./events");
    try {
        const log = readLeafNoFollow(path.join(dir, "events.jsonl"));
        if (log.kind !== "regular" || !log.bytes.includes('"discovered-scope-filed"'))
            return 0;
        const eligible = (0, run_wave_mode_1.discoveredInWave)(root, dir);
        if (eligible.size <= previous)
            return 0;
        const chain = walkPhysicalChain(log.bytes);
        if (chain.status !== "verified" || chain.torn_tail)
            return 0;
        const checked = verifyChain(dir);
        if (checked.status !== "verified" || checked.torn_tail || checked.head_sha256 !== chain.head_sha256)
            return 0;
        const run = path.basename(dir);
        const folder = path.join(fs.realpathSync(root), ".faff", "provenance");
        if (fs.realpathSync(folder) !== folder)
            return 0;
        const counted = new Set();
        let started = false;
        for (const row of chain.records) {
            if (row.run_id !== run || row.type === "run-end")
                return 0;
            if (row.phase !== "run")
                continue;
            if (row.type === "run-start") {
                if (started)
                    return 0;
                started = true;
            }
            const id = row.issue;
            if (!started || row.type !== "discovered-scope-filed" || row.data?.source !== "contained" ||
                !eligible.has(id) || counted.has(id) || !/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(id) || eventViolations(row, true).length)
                continue;
            const leaf = readLeafNoFollow(path.join(folder, id + ".json"));
            if (leaf.kind !== "regular")
                continue;
            let marker;
            try {
                marker = decode(leaf.bytes.toString("utf8"));
            }
            catch {
                continue;
            }
            if (!record(marker) || marker.issue !== id || !record(marker.intake) || marker.intake.via !== "jot" ||
                marker.initiated !== "autonomous")
                continue;
            const created = marker.created_in_run;
            if (record(created) && created.run_id === run && created.source === "discovered" &&
                created.containment === "contained")
                counted.add(id);
        }
        return counted.size;
    }
    catch {
        return 0;
    }
}
// Store the ordinal with the counter in one ledger write. A replay may repeat the same
// admission fact; an older or conflicting wave cannot revise the current boundary.
function recordProgress(root, dir, wave, admitted) {
    const raw = dig(loadConfig(root)[0], "convergence.max_waves") ?? 6;
    const limit = typeof raw === "string" && /^[1-9]\d*$/.test(raw) ? Number(raw) : raw;
    if (!Number.isSafeInteger(limit) || limit < 1)
        throw new Error("convergence.max_waves must be a positive integer");
    const snapshot = readLedger(dir);
    const owner = snapshot?.owner ?? {};
    const floor = discoveryFloor(root, dir, snapshot?.discovered_scope_filed ?? 0);
    let restored = 0;
    let count = 0;
    const result = mutateLedgerUnderLock(dir, (ledger) => {
        if (!record(ledger) || ledger.run_id !== path.basename(dir) || ledger.stop_reason ||
            (record(ledger.owner) && ledger.owner.status !== "running")) {
            throw new Error("wave progress requires the active run ledger");
        }
        const previous = ledger.no_progress_waves ?? 0;
        if (typeof previous !== "number" || !Number.isSafeInteger(previous) || previous < 0) {
            throw new Error("invalid no_progress_waves in run ledger");
        }
        const last = ledger.last_progress_wave;
        if (last !== undefined) {
            if (typeof last !== "number" || !Number.isSafeInteger(last) || last < 1 || wave < last || wave > last + 1) {
                throw new Error("wave progress is out of sequence");
            }
            if (last === wave) {
                if (admitted !== (previous === 0))
                    throw new Error("conflicting admission for this wave");
                count = previous;
                return null;
            }
        }
        count = admitted ? 0 : previous + 1;
        if (!Number.isSafeInteger(count))
            throw new Error("wave progress counter overflow");
        const current = ledger.discovered_scope_filed ?? 0;
        if (typeof current === "number" && Number.isSafeInteger(current) && current >= 0 && floor > current)
            restored = floor;
        return { ...ledger, no_progress_waves: count, last_progress_wave: wave,
            ...(restored && { discovered_scope_filed: restored }) };
    }, owner);
    if (result.yielded)
        throw new Error("a newer owner holds this run");
    return { no_progress_waves: count, stalled: count >= limit,
        ...(restored && { discovered_scope_filed: restored }),
        ledger_sha256_before: result.before_sha256, ledger_sha256_after: result.after_sha256 };
}
function cmdWaveConsult(args) {
    const { values: v, errors } = parseArgs(args, spec);
    if (errors.length)
        return usageError(errors, usage);
    const admission = v["--admitted-work"];
    if (admission !== undefined && (!["yes", "no"].includes(admission) || v["--non-convergence"] ||
        !Number.isSafeInteger(Number(v["--wave"]))))
        return usageError([usage], usage);
    if (!v["--run-dir"] || !/^[1-9]\d*$/.test(v["--wave"] ?? "") || !v["--budget"] ||
        Boolean(v["--git-only"]) === Boolean(v["--queue"]) ||
        [v["--no-prd"], v["--prd"], v["--coverage"]].filter(Boolean).length !== 1 ||
        (v["--prd"] && !v["--git-only"]) || (v["--coverage"] && v["--git-only"]))
        return usageError([usage], usage);
    try {
        const root = path.resolve(v["--root"] || findRoot());
        const dir = path.resolve(v["--run-dir"]);
        const run = path.basename(dir);
        const wave = v["--wave"];
        const warnings = [];
        const budget = decode(v["--budget"]);
        if (budget !== null && !(record(budget) && Array.isArray(budget.breached) &&
            budget.breached.every(d => typeof d === "string") && ["stop", "escalate", "narrow", "none"].some(o => o === budget.outcome))) {
            throw new Error("expected the budget returned by the wave checkpoint");
        }
        if (budget === null)
            warnings.push("budget-unavailable");
        const policy = v["--policy"] ? decode(v["--policy"]) : null;
        let satisfied = null;
        if (v["--prd"]) {
            try {
                const coverage = buildCoverage(parseChecklist(fs.readFileSync(path.resolve(root, v["--prd"]), "utf8")));
                if (schemaCheck(coverage, "prd-coverage") || typeof coverage.satisfied !== "boolean")
                    throw new Error("invalid coverage");
                satisfied = coverage.satisfied;
            }
            catch {
                warnings.push("coverage-unavailable");
            }
        }
        else if (v["--coverage"]) {
            const coverage = decode(v["--coverage"]);
            if (!record(coverage) || typeof coverage.satisfied !== "boolean")
                throw new Error("coverage requires a boolean satisfied");
            satisfied = coverage.satisfied;
        }
        function capture(kernel, inputs, verdict, ordinal) {
            const id = mintConsultCorrelationId(root, run, "__run__", kernel, ordinal, true);
            captureDecision({ root, run: dir, issue: "__run__", kernel, normalised_inputs: inputs, verdict, correlationId: id });
            return id;
        }
        let queue;
        if (v["--git-only"]) {
            try {
                const inputs = readQueueInputs(root, dir);
                queue = deriveQueueState(inputs);
                capture("queue-state", inputs, queue);
            }
            catch {
                warnings.push("queue-unavailable");
            }
        }
        else {
            queue = decode(v["--queue"]);
            if (!record(queue) || typeof queue.queue_empty !== "boolean" || typeof queue.all_parked !== "boolean") {
                throw new Error("queue requires boolean queue_empty and all_parked");
            }
        }
        let clean = false;
        try {
            clean = auditRun(dir).clean;
        }
        catch {
            warnings.push("ledger-unavailable");
        }
        const progress = admission === undefined ? null : recordProgress(root, dir, Number(wave), admission === "yes");
        const signals = { queue_empty: record(queue) && queue.queue_empty === true,
            all_parked: record(queue) && queue.all_parked === true, ledger_clean: clean, prd_satisfied: satisfied,
            budget: budget ?? { breached: [], outcome: "none" }, inflection: "none", non_convergence: progress?.stalled ?? Boolean(v["--non-convergence"]) };
        const decision = computeRunDoneVerdict(signals, policy);
        const violation = schemaCheck(decision, "run-termination");
        if (violation)
            throw new Error(violation);
        const correlation_id = capture("run-done", signals, decision, wave);
        try {
            const waveDir = path.join(dir, "wave-" + wave);
            ensureOwnerOnlyDir(waveDir);
            writeOwnerOnlyJson(path.join(waveDir, "run-done.json"), { run_id: run, wave: Number(wave), verdict: decision.verdict,
                reason: decision.reason, stop_reason: (0, run_stop_reason_1.stopReasonFor)(decision.verdict, decision.reason), ledger_digest: (0, run_stop_reason_1.readLedgerDigest)(dir), correlation_id });
        }
        catch {
            warnings.push("run-done-record-unwritable");
        }
        console.log(JSON.stringify({ verdict: decision.verdict, reason: decision.reason, correlation_id, warnings, ...(progress && { progress }) }));
        return 0;
    }
    catch (error) {
        process.stderr.write("faff run wave-consult: " + (error instanceof Error ? error.message : String(error)) + "\n");
        return 2;
    }
}
