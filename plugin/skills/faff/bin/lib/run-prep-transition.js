"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.finishPrep = finishPrep;
exports.cmdPrepStart = cmdPrepStart;
// === region:factory — record prep handoffs in the existing run and hook records ===
const fs = require("node:fs");
const path = require("node:path");
const { parseArgs, usageError } = require("./argv");
const { withFileLock } = require("./fs-lock");
const PREP_OUTCOMES = [
    "spec-review-held", "spec-review-pending",
    "refreshed", "promoted", "promoted-needs-review", "re-slice-handoff", "ineligible", "parked", "errored",
];
function object(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}
function read(file) {
    if (!fs.lstatSync(file).isFile())
        throw new Error("expected an ordinary file");
    const data = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!object(data))
        throw new Error("expected a JSON object");
    return data;
}
// Keep the hook's marker and the run's existing event chain. Neither a dispatch nor a
// completion can be inferred from admission, elapsed time or the presence of a spec.
function record(dir, item, append) {
    const start = item.type === "prep-start";
    const issue = item.issue;
    const { cmdInflightcheck, markerPath, resolveOwnerScope } = require("./inflightcheck");
    const { isValidIssueId } = require("./heartbeat");
    const { walkPhysicalChain } = require("./events");
    if (!isValidIssueId(issue))
        throw new Error("invalid issue");
    const root = path.resolve(dir, "../../..");
    const runId = path.basename(dir);
    if (dir !== path.join(root, ".faff", "runs", runId) ||
        (process.env.FAFF_RUN_DIR && fs.realpathSync(process.env.FAFF_RUN_DIR) !== dir)) {
        throw new Error("wrong run directory");
    }
    // Producers use the bare issue in the same hook scope. A leading underscore
    // is a valid hook key but cannot begin an issue ID.
    const scope = resolveOwnerScope(process.env);
    const parent = "_prep-" + issue;
    const key = markerPath(root, scope, parent);
    const producer = markerPath(root, scope, issue);
    withFileLock(path.join(dir, "prep-transition.lock"), () => {
        const ledger = read(path.join(dir, "run-ledger.json"));
        if (ledger.run_id !== runId || !object(ledger.owner) ||
            (start && (ledger.owner.status !== "running" || ledger.stop_reason)))
            throw new Error("invalid or stopped run");
        const events = path.join(dir, "events.jsonl");
        if (!fs.lstatSync(events).isFile())
            throw new Error("expected an ordinary event log");
        const chain = walkPhysicalChain(fs.readFileSync(events));
        const rows = chain.records;
        if (chain.status !== "verified" || chain.torn_tail || !rows.some(e => object(e) && e.type === "run-start") ||
            rows.some(e => !object(e) || e.run_id !== runId || e.type === "run-end"))
            throw new Error("expected an intact open run");
        let pending = false;
        for (const event of rows) {
            if (!object(event) || event.phase !== "prep" || event.issue !== issue)
                continue;
            if (event.type !== "prep-start" && event.type !== "prep-done")
                continue;
            if (pending === (event.type === "prep-start"))
                throw new Error("ambiguous prep history");
            pending = !pending;
        }
        if (fs.lstatSync(producer, { throwIfNoEntry: false }))
            throw new Error("issue marker still in flight");
        if (start) {
            if (pending || fs.lstatSync(key, { throwIfNoEntry: false }))
                throw new Error("prep already in flight");
            if (cmdInflightcheck(["--open", "--key", parent, "--describe", "prep", "--root", root]) !== 0) {
                throw new Error("cannot open prep marker");
            }
            try {
                append(item);
            }
            catch (err) {
                // No dispatch was returned. A start that reached disk remains visible on retry.
                cmdInflightcheck(["--close", "--key", parent, "--root", root]);
                throw err;
            }
            return;
        }
        if (!pending)
            throw new Error("no matching prep start");
        const marker = read(key);
        if (marker.key !== parent || marker.describe !== "prep" || !object(marker.owner) ||
            marker.owner.run_dir !== process.env.FAFF_RUN_DIR) {
            throw new Error("expected the caller's prep marker");
        }
        append(item);
        if (cmdInflightcheck(["--close", "--key", parent, "--root", root]) !== 0 || fs.existsSync(key)) {
            throw new Error("completion recorded but marker remains open");
        }
    }, { code: "PREP_LOCKED", label: "prep transition lock" });
}
function finishPrep(runDir, issue, outcome, append) {
    if (!PREP_OUTCOMES.includes(outcome))
        throw new Error("invalid prep outcome");
    record(fs.realpathSync(runDir), { phase: "prep", type: "prep-done", issue, data: { outcome } }, append);
}
function cmdPrepStart(args) {
    const usage = "usage: faff run prep-start --run-dir DIR --issue ID";
    const { values, errors } = parseArgs(args, {
        flags: { "--run-dir": { arity: 1 }, "--issue": { arity: 1 } }, positionals: { min: 0, max: 0 },
    });
    if (errors.length || !values["--run-dir"] || !values["--issue"])
        return usageError(errors, usage);
    try {
        const dir = fs.realpathSync(values["--run-dir"]);
        const issue = values["--issue"];
        record(dir, { phase: "prep", type: "prep-start", issue }, row => {
            require("./events").appendEventRecord(dir, path.basename(dir), row);
        });
        process.stdout.write(JSON.stringify({ issue, started: true }) + "\n");
        return 0;
    }
    catch (err) {
        process.stderr.write("faff run prep-start: " + (err instanceof Error ? err.message : "cannot record start") + "\n");
        return 2;
    }
}
