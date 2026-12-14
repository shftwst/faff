"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.readSiblingCapture = readSiblingCapture;
exports.cmdPrepareWave = cmdPrepareWave;
// === region:factory — partition a build wave and capture the first reported sibling states ===
const fs = require("node:fs");
const path = require("node:path");
const build_queue_partition_1 = require("./build-queue-partition");
const { parseArgs, usageError } = require("./argv");
const { withLedgerLock } = require("./heartbeat");
const { readValidateInput } = require("./ratified-scope");
const { writeOwnerOnlyJson } = require("./shared-infra");
function record(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}
function validId(value) {
    return typeof value === "string" && value !== "" && value !== "." && value !== ".." && !/[\\/\0]/.test(value);
}
function admissions(value) {
    if (!Array.isArray(value))
        throw new Error("missing admissions");
    const ids = new Set();
    for (const id of value) {
        if (!validId(id) || /\s/.test(id) || ids.has(id))
            throw new Error("invalid or duplicate admission");
        ids.add(id);
    }
    return ids;
}
function observations(value) {
    if (!record(value))
        throw new Error("sibling_states must map issue IDs to booleans or null");
    const states = new Map();
    let malformed = false;
    for (const [id, terminal] of Object.entries(value)) {
        if (!validId(id) || /\s/.test(id) || (terminal !== null && typeof terminal !== "boolean"))
            malformed = true;
        else
            states.set(id, terminal);
    }
    return { states, malformed };
}
// An array belongs to a legacy run. Keep the observations but never invent wave membership.
function readSiblingCapture(file, runId) {
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!stat)
        return null;
    if (!stat.isFile())
        throw new Error("invalid sibling baseline file");
    const value = JSON.parse(fs.readFileSync(file, "utf8"));
    if (Array.isArray(value)) {
        const previous = new Map();
        let malformed = false;
        for (const row of value) {
            // A bad row invalidates coverage but cannot hide a separate observed transition.
            if (!record(row) || !validId(row.issue) || previous.has(row.issue) || typeof row.start_state_terminal !== "boolean") {
                malformed = true;
                continue;
            }
            previous.set(row.issue, row.start_state_terminal);
        }
        return { admitted: null, states: previous, malformed };
    }
    if (!record(value) || value.version !== 2 || typeof runId !== "string" || value.run_id !== runId) {
        throw new Error("invalid sibling baseline for this run");
    }
    return { admitted: admissions(value.admitted), ...observations(value.sibling_states) };
}
function captureWave(dir, wave, observed) {
    withLedgerLock(dir, () => {
        const fileLedger = path.join(dir, "run-ledger.json");
        if (!fs.lstatSync(fileLedger).isFile())
            throw new Error("invalid ledger file");
        const ledger = JSON.parse(fs.readFileSync(fileLedger, "utf8"));
        if (!record(ledger) || ledger.run_id !== path.basename(dir) || ledger.stop_reason ||
            !record(ledger.owner) || ledger.owner.status !== "running") {
            throw new Error("expected an active ledger for this run directory");
        }
        const admitted = admissions(ledger.admitted);
        const file = path.join(dir, "sibling-baseline.json");
        const prior = readSiblingCapture(file, ledger.run_id);
        if (prior?.malformed)
            throw new Error("invalid sibling baseline");
        const covered = prior?.admitted ?? new Set();
        if (!wave.length || [...covered, ...wave].some(id => !admitted.has(id))) {
            throw new Error("the wave and previous capture must belong to this run's admissions");
        }
        // Only cover the supplied wave. Copying the entire ledger here would hide an interrupted wave.
        for (const id of wave)
            covered.add(id);
        const first = prior?.states ?? new Map();
        for (const [id, terminal] of observed) {
            if (!admitted.has(id) && !first.has(id))
                first.set(id, terminal);
        }
        writeOwnerOnlyJson(file, { version: 2, run_id: ledger.run_id, admitted: [...covered], sibling_states: Object.fromEntries(first) });
    });
}
function cmdPrepareWave(args) {
    const usage = "usage: faff run prepare-wave --run-dir DIR --facts FILE|-";
    const { values, errors } = parseArgs(args, {
        flags: { "--run-dir": { arity: 1 }, "--facts": { arity: 1 } }, positionals: { min: 0, max: 0 },
    });
    if (errors.length)
        return usageError(errors, usage);
    const dir = values["--run-dir"];
    const file = values["--facts"];
    if (!dir || !file)
        return usageError([{ code: "missing-flag", detail: "--run-dir and --facts are required" }], usage);
    try {
        const facts = readValidateInput(file === "-" ? null : file);
        if (!facts.ok)
            throw new Error("facts exceed one MiB");
        const input = JSON.parse(facts.text);
        if (!record(input))
            throw new Error("expected wave facts");
        const plan = (0, build_queue_partition_1.partitionBuildQueue)(input);
        const observed = observations(input.sibling_states);
        if (observed.malformed)
            throw new Error("invalid sibling ID or state");
        captureWave(path.resolve(dir), [...plan.independents, ...plan.groups.flat()], observed.states);
        process.stdout.write(JSON.stringify(plan) + "\n");
        return 0;
    }
    catch (error) {
        const detail = error instanceof SyntaxError ? "invalid JSON" : error instanceof Error ? error.message : "invalid wave";
        process.stderr.write("faff run prepare-wave: " + detail + "\n");
        return 2;
    }
}
