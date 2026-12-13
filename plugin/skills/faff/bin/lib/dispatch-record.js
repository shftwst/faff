"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.cmdRecordReturn = cmdRecordReturn;
// === region:factory — record a reconciled wave return under the dispatcher's held manifest ===
const node_path_1 = require("node:path");
const node_util_1 = require("node:util");
const dispatch_verify_1 = require("./dispatch-verify");
const run_return_map_1 = require("./run-return-map");
const { parseArgs, usageError } = require("./argv");
const { measureTokensByClass } = require("./budget");
const { guardWriterPaths } = require("./evidence");
const { advanceTokenCheckpoint, appendEventRecord, eventViolations, walkPhysicalChain } = require("./events");
const { mutateLedgerUnderLock } = require("./heartbeat");
const { diffAgainstManifest, rebaselineFold } = require("./integrity-digest");
const { readLeafNoFollow } = require("./leaf-read");
const { applyTerminalOutcome } = require("./run-ledger");
const { findRoot } = require("./shared-infra");
const usage = "usage: faff dispatch record-return --run-dir DIR --issue ID --outcome TOKEN --rework-turns N [--gate GATE] [--root DIR] [--session-id ID] < held-manifest";
const spec = {
    flags: Object.fromEntries(["--run-dir", "--issue", "--outcome", "--rework-turns", "--gate", "--root", "--session-id"].map(k => [k, { arity: 1 }])),
    positionals: { min: 0, max: 0 },
};
const ledgerName = "run-ledger.json";
function object(value) {
    return !!value && typeof value === "object" && !Array.isArray(value);
}
function bytes(dir, name) {
    const leaf = readLeafNoFollow((0, node_path_1.join)(dir, name));
    if (leaf.kind !== "regular")
        throw new Error("expected a regular " + name);
    return leaf.bytes;
}
function history(dir) {
    const chain = walkPhysicalChain(bytes(dir, "events.jsonl"));
    if (chain.status !== "verified" || chain.torn_tail)
        throw new Error("event chain unavailable");
    return chain.records;
}
function clean(dir, manifest) {
    const paths = diffAgainstManifest(dir, manifest);
    if (paths.length)
        throw Object.assign(new Error("run custody changed"), { paths });
}
function cmdRecordReturn(args) {
    const { values, errors } = parseArgs(args, spec);
    const dir = values["--run-dir"], issue = values["--issue"], gate = values["--gate"];
    const turns = values["--rework-turns"], session = values["--session-id"];
    const plan = (0, run_return_map_1.classifyReturn)(values["--outcome"]);
    if (errors.length)
        return usageError(errors, usage);
    if (!dir || !issue || !/^(0|[1-9]\d*)$/.test(turns) || !Number.isSafeInteger(Number(turns)) ||
        plan?.action !== "terminal" || (gate !== undefined && plan.bucket === "shipped")) {
        return usageError([{ code: "bad-value", detail: "expected a terminal return and nonnegative rework count, with a gate only on non-shipped returns" }], usage);
    }
    const { bucket, annotation } = plan;
    const data = { outcome: bucket, rework_turns: Number(turns), ...(gate !== undefined ? { gate } : {}) };
    const payload = { phase: "build", type: "issue-outcome", issue, data };
    const violations = eventViolations(payload, false);
    if (violations.length)
        return usageError([{ code: "bad-value", detail: violations.join(", ") }], usage);
    let written = false;
    try {
        const root = values["--root"] || findRoot();
        guardWriterPaths(dir, issue, root);
        const manifest = (0, dispatch_verify_1.readManifest)(dir);
        const ledger = manifest.members[ledgerName], events = manifest.members["events.jsonl"];
        if (!object(ledger) || !ledger.present || typeof ledger.sha256 !== "string" ||
            !object(events) || !events.present || !object(events.events))
            throw new Error("held ledger and event chain required");
        clean(dir, manifest);
        // Transcript I/O stays outside the lock. The held digest binds the meter and owner.
        const initial = JSON.parse(bytes(dir, ledgerName).toString("utf8"));
        const start = Date.parse(initial?.owner?.started_at);
        const measured = measureTokensByClass({ cwd: root, env: session ? { ...process.env, CLAUDE_CODE_SESSION_ID: session } : process.env,
            runStartMs: Number.isFinite(start) ? start : null, meter: initial?.transcript_meter });
        const run = (0, node_path_1.basename)(dir);
        // Keep transcript, chain and manifest walks out of the ledger critical section.
        const prior = history(dir).filter(e => e.type === "issue-outcome" && e.issue === issue);
        clean(dir, manifest);
        let replay;
        const receipt = mutateLedgerUnderLock(dir, (fresh, state) => {
            if (state.beforeSha256 !== ledger.sha256) {
                throw Object.assign(new Error("held ledger changed under lock"), { paths: [ledgerName] });
            }
            if (!object(fresh) || fresh.run_id !== run || !object(fresh.owner) || fresh.owner.status !== "running" ||
                !Array.isArray(fresh.admitted) || !fresh.admitted.includes(issue))
                throw new Error("expected an admitted issue in the live run");
            if (fresh.outcomes !== undefined && !object(fresh.outcomes))
                throw new Error("invalid outcomes");
            const outcomes = fresh.outcomes ?? {};
            // Several tokens share a bucket. The annotation distinguishes an outage or
            // suspended dialogue from a plain park, and resumable from ordinary open PRs.
            let annotated = false;
            for (const key of (0, run_return_map_1.returnAnnotations)()) {
                const members = fresh[key];
                if (members === undefined)
                    continue;
                if (!Array.isArray(members))
                    throw new Error("invalid outcome annotation");
                if (!members.includes(issue))
                    continue;
                if (key !== annotation)
                    throw new Error("conflicting outcome annotation");
                annotated = true;
            }
            if (Object.hasOwn(outcomes, issue) || prior.length) {
                const last = prior[0];
                if (!last || last.run_id !== run || last.phase !== "build" || prior.length !== 1 ||
                    outcomes[issue] !== bucket || last.data?.outcome !== bucket ||
                    !Object.hasOwn(last.data, "tokens") || eventViolations(last, true).length ||
                    last.data?.rework_turns !== data.rework_turns || last.data?.gate !== gate ||
                    (annotation && !annotated))
                    throw new Error("conflicting or incomplete prior outcome");
                replay = last.seq;
                return null;
            }
            if (annotation && !annotated) {
                const members = fresh[annotation];
                fresh[annotation] = Array.isArray(members) ? [...members, issue] : [issue];
            }
            data.tokens_source = measured.source === "transcript" ? "transcript" : "estimate";
            data.tokens = measured.source === "transcript" ? advanceTokenCheckpoint(fresh, measured.tokens) : null;
            if (eventViolations(payload, false).length)
                throw new Error("invalid measured outcome");
            return applyTerminalOutcome(fresh, issue, bucket, new Date().toISOString(), true);
        });
        let baseline = manifest;
        let seq = replay;
        if (replay === undefined) {
            written = receipt.written;
            if (!written || receipt.before_sha256 !== ledger.sha256)
                throw new Error("missing ledger receipt");
            // Before emitting a delta verify the persisted checkpoint and writer receipt.
            clean(dir, { ...manifest, members: { ...manifest.members, [ledgerName]: { ...ledger, sha256: receipt.after_sha256 } } });
            const after = history(dir);
            const last = after.filter(e => e.type === "ledger-write").at(-1);
            if (last?.data?.ledger_sha256 !== receipt.after_sha256)
                throw new Error("ledger write event unconfirmed");
            if (after.some(e => e.type === "issue-outcome" && e.issue === issue))
                throw new Error("concurrent issue outcome");
            if (data.tokens_source === "transcript") {
                data.ledger_sha256_before = receipt.before_sha256;
                data.ledger_sha256_after = receipt.after_sha256;
            }
            const emitted = appendEventRecord(dir, run, payload);
            // Protect both rows in the returned event prefix, including the metered outcome.
            const next = rebaselineFold(dir, manifest, ledgerName, receipt.after_sha256, null, true);
            if (!next.ok)
                throw new Error(next.reason);
            const outcomes = history(dir).filter(e => e.type === "issue-outcome" && e.issue === issue);
            if (outcomes.length !== 1 || !(0, node_util_1.isDeepStrictEqual)(outcomes[0], emitted))
                throw new Error("outcome event unconfirmed");
            seq = emitted.seq;
            baseline = next.manifest;
        }
        clean(dir, baseline);
        console.log(JSON.stringify({ issue, bucket, annotation, replayed: replay !== undefined, event_seq: seq, baseline }));
        return 0;
    }
    catch (e) {
        const paths = object(e) && Array.isArray(e.paths) ? e.paths : [];
        const detail = e instanceof Error ? e.message : "verification unavailable";
        console.log(JSON.stringify({ issue, scope: "run", verdict: paths.length ? "tampered" : "unavailable",
            ledger_written: written, tampered_paths: paths, park_cause: "record-return: " + detail.split("\n")[0] }));
        return paths.length ? 1 : 2;
    }
}
