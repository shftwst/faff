"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.awaitReturn = awaitReturn;
exports.cmdAwaitReturn = cmdAwaitReturn;
// === region:factory — bounded idle supervision for parallel build workers ===
const node_perf_hooks_1 = require("node:perf_hooks");
const dispatch_verify_1 = require("./dispatch-verify");
const run_timing_1 = require("./run-timing");
const { parseArgs, usageError } = require("./argv");
const { diffAgainstManifest, rebaselineFold } = require("./integrity-digest");
const { guardWriterPaths } = require("./evidence");
const { runCheckpoint, realDeps, exitFor } = require("./run-checkpoint");
const usage = "faff dispatch await-return --run-dir DIR --root DIR --session-id ID [--timeout-ms 0..180000] ISSUE... < held-manifest";
const ledger = "run-ledger.json";
function clean(dir, held) {
    const paths = diffAgainstManifest(dir, held);
    if (paths.length)
        throw Object.assign(new Error("tampered: " + paths.join(", ")), { paths });
}
function advance(dir, held, result) {
    const receipt = result.ledger_write;
    if (result.faults.includes("custody-ledger-receipt-gap"))
        throw Error("checkpoint receipt gap");
    if (!receipt)
        return held;
    const member = held.members[ledger];
    if (!member || typeof member !== "object" || !("sha256" in member) ||
        member.sha256 !== receipt.ledger_sha256_before)
        throw Error("checkpoint receipt does not match held ledger");
    const next = rebaselineFold(dir, held, ledger, receipt.ledger_sha256_after, null, true);
    if (!next.ok)
        throw Error(next.reason);
    return next.manifest;
}
// Stop on every non-idle result, including an advisory that permits dispatch.
// A worker hint changes only the wake time. It cannot advance custody.
function awaitReturn(dir, held, issues, ms, deps) {
    const end = deps.now() + ms;
    let baseline = held;
    for (let checkpoints = 1;; checkpoints++) {
        clean(dir, baseline);
        const { readyAt, ...signal } = deps.wait(dir, issues, Math.max(0, Math.min(60000, end - deps.now())));
        clean(dir, baseline);
        const result = deps.checkpoint();
        const wait = { ...signal, checkpoints };
        try {
            baseline = advance(dir, baseline, result);
            clean(dir, baseline);
        }
        catch (e) {
            // Keep abort and park decisions visible even if their write was not confirmed.
            throw Object.assign(e instanceof Error ? e : Error("checkpoint unavailable"), { checkpoint: result, wait });
        }
        const idle = result.action === "continue" && result.intervention === "continue" &&
            !result.verdicts.length && !result.needs_judgement.length && !result.forbidden && !result.faults.length;
        if (idle && signal.wake === "evidence-ready" && readyAt !== undefined) {
            // The CLI mark precedes delivery of the worker's terminal message. An overdue checkpoint
            // must run first. A stale mark adds no delay and even a future timestamp cannot extend the cap.
            const grace = Math.min(end - deps.now(), readyAt + 13000 - deps.wallClock(), 13000);
            if (grace > 0) {
                deps.settle(grace);
                clean(dir, baseline);
            }
        }
        if (signal.wake !== "checkpoint" || !idle || checkpoints >= 3 || deps.now() >= end) {
            const { ledger_write: _receipt, ...last } = result;
            return { ...last, wait, baseline };
        }
    }
}
function cmdAwaitReturn(args) {
    const { values, errors, positionals } = parseArgs(args, {
        flags: Object.fromEntries(["--run-dir", "--root", "--session-id", "--timeout-ms"].map(k => [k, { arity: 1 }])),
        positionals: { min: 1 },
    });
    if (errors.length)
        return usageError(errors, usage);
    const runDir = values["--run-dir"], root = values["--root"], sessionId = values["--session-id"];
    const limit = values["--timeout-ms"] ?? "180000";
    if (!runDir || !root || !sessionId || !/^\d+$/.test(limit) || Number(limit) > 180000 ||
        !positionals.every((id) => /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id) && !id.includes("..")))
        return usageError([{ code: "bad-value", detail: "expected a run, root, session, bounded wait and issue IDs" }], usage);
    try {
        for (const id of positionals)
            guardWriterPaths(runDir, id, root);
        const held = (0, dispatch_verify_1.readManifest)(runDir);
        for (const name of [ledger, "events.jsonl"]) {
            const member = held.members[name];
            if (!member || typeof member !== "object" || !("present" in member) || !member.present ||
                (name === ledger
                    ? !("sha256" in member) || typeof member.sha256 !== "string"
                    : !("events" in member) || !member.events || typeof member.events !== "object" || Array.isArray(member.events)))
                throw Error("held ledger and event chain required");
        }
        const result = awaitReturn(runDir, held, positionals, Number(limit), {
            wait: run_timing_1.waitForBuild, now: () => node_perf_hooks_1.performance.now(), wallClock: Date.now,
            settle: ms => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); },
            checkpoint: () => runCheckpoint({ runDir, root, sessionId, phase: "build" }, realDeps()),
        });
        console.log(JSON.stringify(result));
        return exitFor(result.action);
    }
    catch (e) {
        const reason = e instanceof Error ? e.message : "checkpoint unavailable";
        const paths = e instanceof Error && "paths" in e ? e.paths : undefined;
        const checkpoint = e instanceof Error && "checkpoint" in e ? e.checkpoint : undefined;
        console.error(reason);
        console.log(JSON.stringify({ action: "fail-closed", reason, paths, checkpoint }));
        return paths ? 1 : 2;
    }
}
