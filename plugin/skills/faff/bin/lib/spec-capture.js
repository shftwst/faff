"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.captureHint = captureHint;
exports.cmdSpecCapture = cmdSpecCapture;
// === region:factory — byte capture from a confirmed live tracker comment ===
const node_crypto_1 = require("node:crypto");
const node_fs_1 = require("node:fs");
const node_path_1 = require("node:path");
const { parseArgs, usageError } = require("./argv");
const { readLeafNoFollow } = require("./leaf-read");
const { markerPath, confirmedSourcePath, fenceMask } = require("./prep-attach");
const usage = "faff spec capture --issue ID --receipt SHA256";
const sha = (s) => (0, node_crypto_1.createHash)("sha256").update(s).digest("hex");
function regular(file) {
    const leaf = readLeafNoFollow(file);
    if (leaf.kind !== "regular")
        throw Error();
    return leaf.bytes;
}
// The connector hook compares the full live body first. A receipt only
// identifies the matching local bytes and attempt. It grants no admission.
function current(root, issue) {
    if (!/^[A-Za-z][A-Za-z0-9_]*-[0-9]+$/.test(issue))
        throw Error();
    const base = (0, node_fs_1.realpathSync)(root);
    const prep = (0, node_path_1.join)(base, ".faff", "prep");
    if ((0, node_fs_1.realpathSync)(prep) !== prep)
        throw Error();
    const marker = JSON.parse(regular(markerPath(base, issue)).toString("utf8"));
    const run = marker.owner?.run_dir;
    if (marker.issue !== issue || marker.spec_produced !== true || marker.mode !== "tracker" ||
        marker.attached !== true || marker.confirmed_source !== true || marker.disposition ||
        typeof marker.comment_id !== "string" || !marker.comment_id.trim() ||
        marker.reviewed_attachment?.staged_sha256 !== marker.spec_sha256 ||
        typeof run !== "string" || run !== (0, node_path_1.resolve)(run) || (0, node_path_1.dirname)(run) !== (0, node_path_1.resolve)(root, ".faff/runs") ||
        (0, node_fs_1.realpathSync)(run) !== (0, node_path_1.join)(base, ".faff/runs", (0, node_path_1.basename)(run)))
        throw Error();
    const ledger = JSON.parse(regular((0, node_path_1.join)(run, "run-ledger.json")).toString("utf8"));
    const session = ledger.budget?.measure_session_id;
    if (ledger.owner?.status !== "running" || ledger.run_id !== (0, node_path_1.basename)(run) ||
        typeof session !== "string" || !session.trim())
        throw Error();
    const { walkPhysicalChain } = require("./events");
    const log = walkPhysicalChain(regular((0, node_path_1.join)(run, "events.jsonl")));
    if (log.status !== "verified" || log.torn_tail || log.any_prevless)
        throw Error();
    let start;
    for (const [seq, event] of log.records.entries()) {
        if (event.run_id !== ledger.run_id || event.seq !== seq || event.type === "run-end")
            throw Error();
        if (event.issue !== issue)
            continue;
        if (event.type === "build-start")
            start = event.phase === "build" ? seq : undefined;
        if (event.type === "issue-outcome")
            start = undefined;
    }
    if (start === undefined)
        throw Error();
    const bytes = regular(confirmedSourcePath(base, issue));
    const lines = bytes.toString("utf8").split("\n");
    const index = lines.findIndex(line => /^spec-review: approve\r?$/.test(line));
    if (sha(bytes) !== marker.spec_sha256 || index < 1 || fenceMask(lines)[index] ||
        lines.filter(line => line.startsWith("spec-review:")).length !== 1)
        throw Error();
    const receipt = sha(JSON.stringify([issue, marker.comment_id, marker.spec_sha256, ledger.run_id, session, start]));
    return { receipt, run, session, bytes, comment: marker.comment_id };
}
function captureHint(root, issue, session, comment, live) {
    try {
        const source = current(root, issue);
        if (session === source.session && comment === source.comment && source.bytes.equals(Buffer.from(live)))
            return `faff spec capture --issue ${issue} --receipt ${source.receipt}`;
    }
    catch { /* Unavailable local proof leaves the live page untouched. */ }
    return undefined;
}
function capture(root, issue, bytes) {
    let dir = (0, node_path_1.join)((0, node_fs_1.realpathSync)(root), ".faff");
    for (const part of ["graft", issue]) {
        dir = (0, node_path_1.join)(dir, part);
        (0, node_fs_1.mkdirSync)(dir, { recursive: true, mode: 0o700 });
        if ((0, node_fs_1.realpathSync)(dir) !== dir)
            throw Error();
    }
    const file = (0, node_path_1.join)(dir, "captured-spec.md");
    const prior = readLeafNoFollow(file);
    if (prior.kind === "regular" && bytes.equals(prior.bytes))
        return;
    if (prior.kind !== "absent")
        throw Error();
    // Publish complete bytes without replacing another attempt's capture.
    const tmp = (0, node_path_1.join)(dir, "." + (0, node_crypto_1.randomUUID)());
    (0, node_fs_1.writeFileSync)(tmp, bytes, { flag: "wx", mode: 0o600 });
    try {
        (0, node_fs_1.linkSync)(tmp, file);
    }
    finally {
        (0, node_fs_1.unlinkSync)(tmp);
    }
}
function cmdSpecCapture(args) {
    const { values, errors } = parseArgs(args, {
        flags: { "--issue": { arity: 1 }, "--receipt": { arity: 1 } },
        positionals: { min: 0, max: 0 },
    });
    if (errors.length)
        return usageError(errors, usage);
    const issue = values["--issue"];
    try {
        const root = process.cwd();
        const source = current(root, issue);
        if (source.receipt !== values["--receipt"] ||
            (process.env.FAFF_RUN_DIR && (0, node_fs_1.realpathSync)(process.env.FAFF_RUN_DIR) !== (0, node_fs_1.realpathSync)(source.run)))
            throw Error();
        capture(root, issue, source.bytes);
        console.log(JSON.stringify({ issue, captured: true, spec_sha256: sha(source.bytes) }));
        return 0;
    }
    catch {
        console.error("faff spec capture: unavailable or changed local proof or destination. Check the live spec and capture its exact bytes.");
        return 2;
    }
}
