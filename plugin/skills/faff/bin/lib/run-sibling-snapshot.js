"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.readSiblingCapture = readSiblingCapture;
exports.captureSiblingStates = captureSiblingStates;
// === region:factory — store first observations against the admissions covered by this run ===
const fs = require("node:fs");
const path = require("node:path");
const { withLedgerLock } = require("./heartbeat");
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
// Store observations only. The caller supplies the members and the meaning of each state.
// Reconciliation decides whether the evidence supports a verdict.
function captureSiblingStates(dir, wave, values) {
    const observed = observations(values);
    if (observed.malformed)
        throw new Error("invalid sibling ID or state");
    withLedgerLock(dir, () => {
        const ledgerPath = path.join(dir, "run-ledger.json");
        if (!fs.lstatSync(ledgerPath).isFile())
            throw new Error("invalid ledger file");
        const ledger = JSON.parse(fs.readFileSync(ledgerPath, "utf8"));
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
        for (const [id, terminal] of observed.states) {
            if (!admitted.has(id) && !first.has(id))
                first.set(id, terminal);
        }
        writeOwnerOnlyJson(file, { version: 2, run_id: ledger.run_id, admitted: [...covered], sibling_states: Object.fromEntries(first) });
    });
}
