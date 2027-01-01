"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.withReviewHeartbeat = withReviewHeartbeat;
exports.cmdDispatch = cmdDispatch;
// === region:factory — run a complete bundled spec-review lens batch ===
const node_child_process_1 = require("node:child_process");
const node_fs_1 = require("node:fs");
const node_path_1 = require("node:path");
const answer_reading_ts_1 = require("./answer-reading.js");
const spec_review_results_ts_1 = require("./spec-review-results.js");
const { parseArgs, usageError } = require("./argv");
const { SPEC_REVIEW_LENSES } = require("./review-vocab");
const { nextRoundNumber } = require("./spec-review-window");
const { readGovernanceConfig } = require("./budget");
const { heartbeatStaleSecs } = require("./runcheck");
const { sentryThresholds } = require("./sentry");
const { dig, findRoot } = require("./shared-infra");
const { DEFAULTS, fmt, loadConfig } = require("./config");
const { specReviewDir } = require("./spec-review-pin");
const { cmdInflightcheck } = require("./inflightcheck");
const { runRound, withRoundLock } = require("./spec-review-round");
const { DEFAULT_RENEWAL_SECS, defaultHeartbeatTick, makeLease, withHeartbeatRenewal } = require("./supervisor");
const usage = "usage: faff spec-review dispatch --dir DIR --spec FILE [--enabled-lenses CSV | --retry-lenses CSV] [--context FILE]... [--root DIR] [--turn-budget-secs SECONDS] [--run-dir DIR] [--record-round interactive|autonomous --issue ID [--action-guide] [--prepare-attachment SHA256]]";
const flags = {
    "--action-guide": { arity: 0 },
    "--prepare-attachment": { arity: 1 },
    "--record-round": { arity: 1, enum: ["interactive", "autonomous"] }, "--issue": { arity: 1 },
    "--dir": { arity: 1 }, "--spec": { arity: 1 }, "--context": { arity: 1, repeatable: true },
    "--enabled-lenses": { arity: 1 }, "--retry-lenses": { arity: 1 }, "--run-dir": { arity: 1 }, "--root": { arity: 1 }, "--turn-budget-secs": { arity: 1 },
};
async function withReviewHeartbeat(runDir, seconds, wait) {
    const config = readGovernanceConfig(findRoot(runDir));
    const stall = sentryThresholds(config).stall_window_secs;
    const producerMax = Number(config.producer_tick_max_secs);
    const renewalSecs = Math.min(DEFAULT_RENEWAL_SECS, stall / 3, heartbeatStaleSecs() / 3, producerMax > 0 ? producerMax : DEFAULT_RENEWAL_SECS);
    const lease = makeLease({ name: "spec-review", run_dir: runDir, deadline_secs: seconds });
    defaultHeartbeatTick(runDir);
    return await withHeartbeatRenewal(lease, wait, { renewalSecs, heartbeatTick: () => {
            if (Date.now() < lease.expires_at)
                defaultHeartbeatTick(runDir);
        } });
}
async function runFanOut(args, out, seconds, runDir, supervise) {
    const stdio = ["ignore", out, "inherit"];
    const handlers = new Map();
    try {
        const wait = () => supervise({ deadlineSec: seconds ?? null, graceSec: 0, target: [process.execPath, ...args] }, {
            spawnFn: (cmd, argv, options) => (0, node_child_process_1.spawn)(cmd, argv, { ...options, stdio }),
            onSignal: (sig, handler) => { handlers.set(sig, handler); process.on(sig, handler); },
        });
        if (!runDir || seconds === undefined)
            return await wait();
        return await withReviewHeartbeat(runDir, seconds, wait);
    }
    finally {
        for (const [signal, handler] of handlers)
            process.off(signal, handler);
    }
}
function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
// The re-ask: one request per unread value to the backend that served the lens (FAFF-1559). The fixed
// template is the whole of the system prompt; the body names the finding and asks the one question.
const REASK_LIMIT = 8;
const REASK_UNBUDGETED_SECS = 60;
const REASK_MIN_MS = 1000;
const REASK_OUTPUT_CAP = 16 * 1024;
const REASK_SYSTEM = [
    "You are the reviewer who wrote the finding quoted below. One value in it could not be read.",
    "Reply with that value only, on one line, in the form the question asks for. Add no explanation.",
    "",
].join("\n");
const REASK_QUESTION = {
    severity: "Reply with one word: `critical`, `major` or `minor`.",
    remediation: "Reply with one word: `revise-spec` or `reslice`.",
    claim: "Reply with the claim in one sentence.",
};
const REASK_SEVERITIES = ["critical", "major", "minor"];
const REPLY_EDGE = /^[\s`*_"'\u201c\u201d\u2018\u2019]+|[\s`*_"'\u201c\u201d\u2018\u2019]+$/g;
function servedRows(file) {
    let rows;
    try {
        rows = JSON.parse((0, node_fs_1.readFileSync)(file, "utf8"));
    }
    catch {
        return [];
    }
    if (!Array.isArray(rows))
        return [];
    const served = [];
    for (const row of rows) {
        if (isRecord(row) && row.exit === 0 && typeof row.lens === "string" && typeof row.stdout === "string") {
            served.push({ lens: row.lens, stdout: row.stdout, truncated: row.truncated === true });
        }
    }
    return served;
}
// The chain entry that served a lens: the index its provenance header names, on the prepared chain, with the
// same model identity check as the pin capture. Anything else is unknown and the value takes its default.
function servingEntry(stdout, chain, parser) {
    const attribution = parser.servingAttribution(stdout);
    if (attribution === null || !Array.isArray(chain))
        return null;
    const entry = chain[attribution.index];
    if (!isRecord(entry) || typeof entry.provider !== "string" || typeof entry.model !== "string" || typeof entry.host !== "string" ||
        attribution.model !== `${entry.provider}/${entry.model}`)
        return null;
    return entry;
}
// The reply counts only as the one thing asked for: a bare severity or remediation word, or a first line
// for the claim. A severity counts only when it is critical, major or minor, so a re-ask never lowers a finding.
function readReply(field, reply) {
    const text = reply.trim();
    if (text === "")
        return null;
    if (field === "claim") {
        const line = (text.split(/\r?\n/)[0] ?? "").replace(REPLY_EDGE, "");
        return line === "" ? null : line;
    }
    if (/\r?\n/.test(text))
        return null;
    const read = (0, answer_reading_ts_1.readKeyword)(text, field === "severity" ? answer_reading_ts_1.REVIEW_SEVERITY : answer_reading_ts_1.REMEDIATION, { requireSeparator: false, checkRest: true });
    if (read.status === "unreadable" || read.rest !== null || read.value === null)
        return null;
    return field === "severity" && !REASK_SEVERITIES.includes(read.value) ? null : read.value;
}
function sendReAsk(reviewCall, args, limitMs) {
    return new Promise(done => {
        let out = "";
        let settled = false;
        const child = (0, node_child_process_1.spawn)(process.execPath, [reviewCall, ...args], { stdio: ["ignore", "pipe", "ignore"] });
        const finish = (failure) => {
            if (settled)
                return;
            settled = true;
            clearTimeout(timer);
            done({ reply: out.trim(), failure });
        };
        const timer = setTimeout(() => { child.kill("SIGKILL"); finish("re-ask cut short by the turn budget"); }, limitMs);
        child.stdout.on("data", chunk => { if (out.length < REASK_OUTPUT_CAP)
            out += String(chunk); });
        child.on("error", error => finish(`re-ask failed: ${error.message}`));
        child.on("close", (code, signal) => {
            if (code === 0)
                finish(null);
            else if (code === 8)
                finish("re-ask cut short by the turn budget");
            else
                finish(`re-ask failed: ${code === null ? `signal ${signal}` : `exit ${code}`}`);
        });
    });
}
// One re-ask per unread value of every served lens, to the chain entry that served it, in parallel, each
// bounded by the time left in the turn budget. A value that cannot be re-asked takes its documented default
// with the reason, and a failed re-ask never fails the dispatch.
async function runReAsks(rows, chainFile, scratch, parser, reviewCall, clock) {
    const resolutions = [];
    const jobs = [];
    const limitMs = clock.seconds === undefined ? REASK_UNBUDGETED_SECS * 1000 : clock.seconds * 1000 - (Date.now() - clock.startedAt);
    let chain;
    try {
        chain = JSON.parse((0, node_fs_1.readFileSync)(chainFile, "utf8"));
    }
    catch {
        chain = null;
    }
    const system = (0, node_path_1.join)(scratch, "reask-system.md");
    for (const row of rows) {
        const values = parser.unreadValues(row.stdout, row.lens, row.truncated);
        if (values.length === 0)
            continue;
        const entry = servingEntry(row.stdout, chain, parser);
        for (const [position, value] of values.entries()) {
            const fallback = (why) => resolutions.push({ lens: row.lens, section: value.section, field: value.field, via: "default", why });
            if (entry === null) {
                fallback("serving backend unknown");
                continue;
            }
            if (position >= REASK_LIMIT) {
                fallback("re-ask limit");
                continue;
            }
            if (limitMs < REASK_MIN_MS) {
                fallback("no turn budget left");
                continue;
            }
            const k = position + 1;
            const base = (0, node_path_1.join)(scratch, `reask-${row.lens}-${k}`);
            const body = `Finding heading: ${value.heading}\n\n${value.excerpt}\n\nQuestion about the ${value.field}: ${REASK_QUESTION[value.field]}\n`;
            (0, node_fs_1.writeFileSync)(system, REASK_SYSTEM, { mode: 0o600 });
            (0, node_fs_1.writeFileSync)(`${base}.body.md`, body, { mode: 0o600 });
            (0, node_fs_1.writeFileSync)(`${base}.backend.json`, JSON.stringify([entry]) + "\n", { mode: 0o600 });
            jobs.push({ value, k, request: `${REASK_SYSTEM}\n${body}`, args: [
                    "--backends-json", `${base}.backend.json`, "--system", system, "--diff", `${base}.body.md`, "--diff-kind", "prose",
                    "--expect", "contract", "--max-tokens", "64", "--deadline", String(Math.max(1, Math.floor(limitMs / 1000))),
                ] });
        }
    }
    const sendAll = () => Promise.all(jobs.map(job => sendReAsk(reviewCall, job.args, limitMs)));
    const outcomes = jobs.length === 0 ? [] : clock.runDir !== undefined && clock.seconds !== undefined
        ? await withReviewHeartbeat(clock.runDir, Math.max(1, Math.ceil(limitMs / 1000)), sendAll) : await sendAll();
    const attempts = [];
    for (const [index, job] of jobs.entries()) {
        const outcome = outcomes[index];
        if (outcome === undefined)
            continue;
        const { value } = job;
        const read = outcome.failure === null ? readReply(value.field, outcome.reply) : null;
        attempts.push({ lens: value.lens, k: job.k, request: job.request, reply: outcome.reply, status: outcome.failure ?? "answered" });
        if (read !== null)
            resolutions.push({ lens: value.lens, section: value.section, field: value.field, via: "re-ask", value: read, reply: outcome.reply });
        else
            resolutions.push({ lens: value.lens, section: value.section, field: value.field, via: "default", why: outcome.failure ?? "reply unreadable", reply: outcome.reply });
    }
    return { resolutions, attempts };
}
async function cmdDispatch(argv, faff, fanOut, supervise, recorder, parser) {
    const { values, errors } = parseArgs(argv, { flags, positionals: { min: 0, max: 0 } });
    const dir = values["--dir"], spec = values["--spec"];
    if (errors.length)
        return usageError(errors, usage);
    const mode = values["--record-round"];
    if (values["--action-guide"] && !mode)
        return usageError([{ code: "bad-value", detail: "--action-guide needs --record-round" }], usage);
    const reviewedSha = values["--prepare-attachment"];
    if (reviewedSha !== undefined && (!mode || !/^[0-9a-f]{64}$/.test(reviewedSha))) {
        return usageError([{ code: "bad-value", detail: "--prepare-attachment needs --record-round and a staged SHA-256" }], usage);
    }
    let budget = values["--turn-budget-secs"];
    if (mode && budget === undefined) {
        const key = "prep.spec_review_turn_budget_secs";
        const [config] = loadConfig(values["--root"] ?? findRoot());
        budget = fmt(dig(config, key) ?? DEFAULTS[key]);
    }
    const seconds = budget === undefined ? undefined : Number(budget);
    if (!dir || !spec || (seconds !== undefined && (!Number.isFinite(seconds) || seconds <= 0 || seconds * 1000 > 2147483647))) {
        return usageError([{ code: "bad-value", detail: "provide a directory, spec, and a valid positive budget when supplied" }], usage);
    }
    const runDir = values["--run-dir"];
    if (runDir !== undefined && (!runDir || seconds === undefined || !(0, node_fs_1.existsSync)((0, node_path_1.join)(runDir, "run-ledger.json")) ||
        (0, node_path_1.resolve)(dir) !== (0, node_path_1.resolve)(specReviewDir((0, node_path_1.basename)((0, node_path_1.dirname)((0, node_path_1.resolve)(dir))), runDir)))) {
        return usageError([{ code: "bad-value", detail: "--run-dir requires its own issue/spec-review directory, run ledger and a turn budget" }], usage);
    }
    const retry = values["--retry-lenses"];
    if (retry !== undefined && values["--enabled-lenses"] !== undefined) {
        return usageError([{ code: "bad-value", detail: "choose a fresh selection or a retry subset" }], usage);
    }
    const lenses = (retry ?? values["--enabled-lenses"])?.split(",").map((lens) => lens.trim()) ?? SPEC_REVIEW_LENSES;
    if (!(0, spec_review_results_ts_1.validLensSet)(lenses)) {
        return usageError([{ code: "bad-value", detail: "select a nonempty, distinct set of review lenses" }], usage);
    }
    const args = ["--dir", dir, "--spec", spec, "--lenses", lenses.join(",")];
    for (const file of values["--context"] ?? [])
        args.push("--context", file);
    if (values["--root"])
        args.push("--root", values["--root"]);
    if (reviewedSha)
        args.push("--snapshot-spec");
    const issue = values["--issue"];
    if (mode === undefined && issue === undefined) {
        return dispatchBatch(args, dir, lenses, seconds, runDir, retry !== undefined, faff, fanOut, supervise, (_round, recordArgs, retainVotes, reasks) => recorder(recordArgs, lenses, retainVotes, undefined, reasks), parser);
    }
    const root = values["--root"] ?? findRoot();
    if (!mode || typeof issue !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(issue) ||
        retry !== undefined || seconds === undefined || (!runDir && process.env.FAFF_RUN_DIR) ||
        (0, node_path_1.resolve)(dir) !== (runDir ? (0, node_path_1.resolve)(specReviewDir(issue, runDir)) : (0, node_path_1.resolve)(root, specReviewDir(issue)))) {
        return usageError([{ code: "bad-value", detail: "--record-round requires a fresh bounded selection, its --issue and its spec-review directory; pass the exact --run-dir under a run" }], usage);
    }
    // A prep dispatch for the same issue can already have its own marker in this owner's scope.
    const marker = ["--root", root, "--key", `spec-review.${issue}.${process.pid}`];
    const owner = runDir ? { ...process.env, FAFF_RUN_DIR: runDir } : process.env;
    const opened = cmdInflightcheck(["--open", ...marker, "--describe", "spec-review"], owner);
    if (opened !== 0)
        return opened;
    try {
        const finish = (round, recordArgs, retainVotes, reasks) => withRoundLock(dir, () => {
            if (nextRoundNumber(dir) !== round) {
                process.stderr.write(`spec-review dispatch: another caller advanced round ${round}; this batch was not recorded\n`);
                return 2;
            }
            let retryFile;
            const saveVotes = retainVotes && ((entries) => { retryFile = retainVotes(entries); });
            return recorder(recordArgs, lenses, saveVotes, (verdictText, served, notes) => {
                const decision = runRound({
                    actionGuide: values["--action-guide"] === true,
                    issue, dir, verdictText, mode, occupant: "adversarial", served: served ? "any" : "none",
                    runDir: runDir ?? null, root, appetite: null, retryLimit: null, retryEntries: retryFile, reviewedSha, extraWarnings: notes,
                });
                process.stdout.write(JSON.stringify(decision) + "\n");
            }, reasks);
        });
        return await dispatchBatch(args, dir, lenses, seconds, runDir, false, faff, fanOut, supervise, finish, parser, reviewedSha);
    }
    finally {
        cmdInflightcheck(["--close", ...marker], owner);
    }
}
async function dispatchBatch(args, dir, lenses, seconds, runDir, retry, faff, fanOut, supervise, finish, parser, reviewedSha) {
    const prepared = (0, node_child_process_1.spawnSync)(process.execPath, [faff, "spec-review", "prepare-requests", ...args], {
        encoding: "utf8", stdio: ["ignore", "pipe", "inherit"],
    });
    if (prepared.error || prepared.signal)
        throw prepared.error ?? new Error("request preparation interrupted");
    let descriptor;
    try {
        descriptor = JSON.parse(prepared.stdout);
    }
    catch { /* Use the ordinary no-results path. */ }
    if (reviewedSha && descriptor?.spec_unreadable)
        return 2;
    const round = Number.isSafeInteger(descriptor?.round) && descriptor.round > 0 ? descriptor.round : nextRoundNumber(dir);
    const recordArgs = ["--dir", dir, "--round", String(round)];
    if (retry)
        recordArgs.push("--receipts-only");
    const noResults = (cause) => {
        const code = finish(round, [...recordArgs, "--no-results", "--no-results-cause", cause]);
        if (!code)
            process.stderr.write(`spec-review: served 0/${lenses.length} lenses\n`);
        return code;
    };
    if (prepared.status !== 0 || typeof descriptor?.requests_path !== "string" ||
        typeof descriptor.backends_path !== "string" || typeof descriptor.strategy !== "string") {
        process.stderr.write(`spec-review dispatch: round ${round} preparation failed (exit ${prepared.status}); no lens results returned\n`);
        return noResults("preparation-failed");
    }
    // prepare-requests owns this private scratch directory. Both handoff files survive a recording failure.
    const scratch = (0, node_path_1.dirname)(descriptor.requests_path);
    if (reviewedSha && descriptor.spec_sha256 !== reviewedSha) {
        (0, node_fs_1.rmSync)(scratch, { recursive: true, force: true });
        process.stderr.write("spec-review dispatch: spec changed since the reviewed stage; restage before dispatch\n");
        return 2;
    }
    const results = (0, node_path_1.join)(scratch, "results.json");
    let keep = true;
    try {
        process.stderr.write("spec-review dispatch: round " + round + " prepared in " + scratch + "\n");
        const fd = (0, node_fs_1.openSync)(results, "wx", 0o600);
        const startedAt = Date.now();
        let outcome;
        try {
            outcome = await runFanOut([fanOut, "--requests", descriptor.requests_path, "--strategy", descriptor.strategy], fd, seconds, runDir, supervise);
        }
        finally {
            (0, node_fs_1.closeSync)(fd);
        }
        if (outcome.status === "killed-deadline" || outcome.status === "killed-abort" || outcome.signal) {
            keep = false;
            if (outcome.status === "killed-deadline") {
                process.stderr.write(`spec-review dispatch: round ${round} exceeded ${seconds}s turn budget; review pending; no verdict recorded\n`);
            }
            return outcome.status === "killed-deadline" ? 124 : 130;
        }
        const complete = outcome.status === "exited" && outcome.innerExit === 0;
        if (complete && (0, node_fs_1.readFileSync)(results, "utf8").trim().length > 0) {
            let savedVotes = false;
            const reasks = await runReAsks(servedRows(results), descriptor.backends_path, scratch, parser, (0, node_path_1.join)((0, node_path_1.dirname)(fanOut), "review-call.mjs"), { startedAt, seconds, runDir });
            const status = finish(round, [...recordArgs, "--results", results, "--backends-json", descriptor.backends_path, "--strategy", descriptor.strategy], entries => {
                const votes = (0, node_path_1.join)(scratch, "retry-entries.json");
                (0, node_fs_1.writeFileSync)(votes, JSON.stringify(entries) + "\n", { flag: "wx", mode: 0o600 });
                savedVotes = true;
                process.stderr.write("spec-review dispatch: carry prior lens entries from " + votes + "\n");
                return votes;
            }, reasks);
            keep = status !== 0 || savedVotes;
            return status;
        }
        const cause = complete ? "fan-out-empty" : "fan-out-failed";
        const diagnostic = complete ? "fan-out returned no results" : `fan-out failed (exit ${outcome.innerExit ?? "unknown"})`;
        process.stderr.write(`spec-review dispatch: round ${round} ${diagnostic}; review unavailable\n`);
        return noResults(cause);
    }
    finally {
        if (keep)
            process.stderr.write("spec-review dispatch: retained prepared requests and results for recovery in " + scratch + "\n");
        else
            (0, node_fs_1.rmSync)(scratch, { recursive: true, force: true });
    }
}
