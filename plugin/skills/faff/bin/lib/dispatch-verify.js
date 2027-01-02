"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.cmdVerifyMember = cmdVerifyMember;
// === region:factory — verify run custody before member evidence ===
const run_timing_1 = require("./run-timing");
const node_crypto_1 = require("node:crypto");
const node_util_1 = require("node:util");
const node_fs_1 = require("node:fs");
const node_path_1 = require("node:path");
const run_custody_1 = require("./run-custody");
const { parseArgs, usageError } = require("./argv");
const { diffAgainstManifest } = require("./integrity-digest");
const { guardWriterPaths, claimFromStdin, claimFromLedgerDocument, verifyReturn } = require("./evidence");
const { mutateLedgerUnderLock, atomicWriteSingleValueFile, redactLedgerDocument, memberReturnFileName, writeMemberReturnFile } = require("./heartbeat");
const { appendEventRecord, walkPhysicalChain } = require("./events");
const { readLeafNoFollow } = require("./leaf-read");
const { rebaselineFold } = require("./integrity-digest");
const usage = "usage: faff dispatch verify-member --run-dir DIR --issue ID (--return JSON|null [--record] | --against-ledger) [--manifest -] < held-manifest";
const spec = {
    flags: { "--manifest": { arity: 1, enum: ["-"] }, "--against-ledger": { arity: 0 }, "--record": { arity: 0 }, "--run-dir": { arity: 1 }, "--issue": { arity: 1 }, "--return": { arity: 1 } },
    positionals: { min: 0, max: 0 },
};
function object(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}
function unavailable(scope, issue, err) {
    const reason = err instanceof Error ? err.message : String(err);
    const label = scope === "run" ? "integrity-digest" : "evidence-return";
    console.log(JSON.stringify({ scope, issue, verdict: "unavailable", park_cause: label + " verification unavailable — " + reason.split("\n")[0], tampered_paths: [] }));
    return 2;
}
const ledgerName = "run-ledger.json";
const digest = (bytes) => (0, node_crypto_1.createHash)("sha256").update(bytes).digest("hex");
function readBytes(file) {
    const leaf = readLeafNoFollow(file);
    if (leaf.kind !== "regular")
        throw new Error("expected a regular file: " + (0, node_path_1.basename)(file));
    return leaf.bytes;
}
function appended(ledger, entry) {
    const entries = ledger.evidence_persisted ?? [];
    if (!Array.isArray(entries))
        throw new Error("invalid evidence_persisted");
    return { ...ledger, evidence_persisted: [...entries, entry] };
}
// The recovery copy is untrusted. Authenticate the exact input bytes with the
// caller's held digest and derive the permitted output from the verified entry.
function intendedHash(before, held, entry) {
    if (digest(before) !== held)
        throw new Error("recovery preimage differs from held ledger");
    const ledger = JSON.parse(before.toString("utf8"));
    const doc = { schema_version: 1, ...appended(ledger, entry) };
    return digest(JSON.stringify(redactLedgerDocument(doc), null, 2) + "\n");
}
function recordEntry(dir, manifest, entry) {
    const member = manifest.members[ledgerName];
    const events = manifest.members["events.jsonl"];
    if (!object(member) || typeof member.sha256 !== "string" || !object(events) || !object(events.events)) {
        throw new Error("recording requires a held ledger and an existing event log");
    }
    const held = member.sha256;
    const recovery = (0, node_path_1.join)(dir, ".verified-return-before");
    let intended = held;
    const write = mutateLedgerUnderLock(dir, (ledger, state) => {
        const differences = diffAgainstManifest(dir, manifest);
        if (differences.some(p => p !== ledgerName))
            throw new Error("shared custody changed: " + differences.join(", "));
        const current = readBytes((0, node_path_1.join)(dir, ledgerName));
        if (digest(current) !== state.beforeSha256)
            throw new Error("ledger changed during verification");
        if (state.beforeSha256 !== held) {
            intended = intendedHash(readBytes(recovery), held, entry);
            if (intended !== state.beforeSha256)
                throw new Error("ledger differs from intended write");
            // A crash can occur between the ledger rename and its chained event.
            const chain = walkPhysicalChain(readBytes((0, node_path_1.join)(dir, "events.jsonl")));
            if (chain.status !== "verified" || chain.torn_tail)
                throw new Error("event chain unavailable for retry");
            const last = chain.records.filter((r) => r.type === "ledger-write").at(-1);
            if (last?.data?.ledger_sha256 !== intended) {
                if (last && last.data?.ledger_sha256 !== held)
                    throw new Error("unexpected intervening ledger write");
                appendEventRecord(dir, (0, node_path_1.basename)(dir), { phase: "run", type: "ledger-write", data: { ledger_sha256: intended } });
            }
            return null;
        }
        if (!Array.isArray(ledger.admitted) || !ledger.admitted.includes(entry.issue))
            throw new Error("member not admitted");
        const rows = ledger.evidence_persisted ?? [];
        if (!Array.isArray(rows))
            throw new Error("invalid evidence_persisted");
        const last = rows.filter(r => r.issue === entry.issue).at(-1);
        if ((0, node_util_1.isDeepStrictEqual)(last, entry))
            return null;
        intended = intendedHash(current, held, entry);
        atomicWriteSingleValueFile(recovery, current);
        return appended(ledger, entry);
    });
    if (write.written && write.after_sha256 !== intended)
        throw new Error("ledger writer returned an unexpected digest");
    if (intended === held) {
        if (diffAgainstManifest(dir, manifest).length)
            throw new Error("custody changed after verification");
        return manifest;
    }
    const next = rebaselineFold(dir, manifest, ledgerName, intended, null, true);
    if (!next.ok)
        throw new Error(next.reason);
    const chain = walkPhysicalChain(readBytes((0, node_path_1.join)(dir, "events.jsonl")));
    const last = chain.records.filter((r) => r?.type === "ledger-write").at(-1);
    if (chain.status !== "verified" || chain.torn_tail || last?.data?.ledger_sha256 !== intended) {
        throw new Error("ledger write event unconfirmed; retry with original manifest");
    }
    return next.manifest;
}
function tampered(issue, paths) {
    console.log(JSON.stringify({ scope: "run", issue, verdict: "tampered", park_cause: "integrity-digest tampered — " + paths.join(", "), tampered_paths: paths }));
    return 1;
}
// A matching evidence return alone cannot settle an unfinished tracker step.
// Older runs and paths without a PR may have no checkpoint.
function checkPostOpen(issueDir, issue) {
    const leaf = readLeafNoFollow((0, node_path_1.join)(issueDir, "post-open.json"));
    if (leaf.kind === "absent")
        return;
    if (leaf.kind !== "regular")
        throw new Error("post-open checkpoint is not a regular file");
    const { phase } = require("./pr-open").parsePostOpen(leaf.bytes.toString("utf8"), issue);
    if (phase !== "complete")
        throw new Error("post-open tracker transition is " + phase);
}
// Sentry reads this file with the ledger entry to tell a verified return from a running member.
// A replay that appends nothing keeps an existing file, so its time never passes a later dispatch.
// Counts evidence_persisted entries, which only this command appends, so another writer's
// change to the ledger between the two reads is not taken for an append.
function persistedEntries(dir) {
    const ledger = JSON.parse(readBytes((0, node_path_1.join)(dir, ledgerName)).toString("utf8"));
    return object(ledger) && Array.isArray(ledger.evidence_persisted) ? ledger.evidence_persisted.length : 0;
}
function recordReturn(dir, issue, appended) {
    try {
        if (appended || !(0, node_fs_1.existsSync)((0, node_path_1.join)(dir, memberReturnFileName(issue)))) {
            writeMemberReturnFile(dir, issue, new Date().toISOString());
        }
    }
    catch (err) {
        console.error("faff dispatch verify-member: could not write " + memberReturnFileName(issue) + ": " + (err instanceof Error ? err.message : String(err)));
    }
}
function cmdVerifyMember(args) {
    const { values, errors } = parseArgs(args, spec);
    const dir = values["--run-dir"], issue = values["--issue"];
    const againstLedger = Boolean(values["--against-ledger"]);
    const hasReturn = values["--return"] !== undefined;
    if (errors.length || !dir || !issue || againstLedger === hasReturn || (againstLedger && values["--record"])) {
        return usageError(errors, usage);
    }
    let ledger;
    const started = new Date().toISOString();
    let manifest;
    let retry = false;
    try {
        manifest = (0, run_custody_1.readManifest)(dir);
        const paths = diffAgainstManifest(dir, manifest);
        retry = values["--record"] && paths.length === 1 && paths[0] === ledgerName;
        if (paths.length && !retry)
            return tampered(issue, paths);
        if (againstLedger) {
            // Use the very bytes authenticated by the held digest. A second lookup
            // by path after verification could read a different member claim.
            const held = manifest.members[ledgerName];
            if (!object(held) || held.present !== true || typeof held.sha256 !== "string") {
                return unavailable("run", issue, "merge verification requires a held ledger");
            }
            const bytes = readBytes((0, node_path_1.join)(dir, ledgerName));
            if (digest(bytes) !== held.sha256)
                return tampered(issue, [ledgerName]);
            ledger = JSON.parse(bytes.toString("utf8"));
        }
    }
    catch (err) {
        return unavailable("run", issue, err);
    }
    try {
        const issueDir = guardWriterPaths(dir, issue);
        if (!againstLedger && process.env.FAFF_WORKER_TIMING === "1")
            (0, run_timing_1.noteTiming)(dir, issue, "member-verify-start", started);
        const claim = againstLedger
            ? claimFromLedgerDocument(ledger, issue)
            : claimFromStdin(values["--return"], issue);
        const { verdict, park_cause, tampered_paths, evidence_persisted } = verifyReturn(issueDir, issue, claim);
        if (againstLedger && verdict === "agree")
            checkPostOpen(issueDir, issue);
        if (retry && (verdict !== "agree" || !evidence_persisted))
            return unavailable("run", issue, "unconfirmed ledger change");
        let baseline;
        if (values["--record"] && verdict === "agree") {
            const entriesBefore = persistedEntries(dir);
            try {
                baseline = evidence_persisted ? recordEntry(dir, manifest, evidence_persisted) : manifest;
            }
            catch (err) {
                return unavailable("run", issue, err);
            }
            recordReturn(dir, issue, persistedEntries(dir) !== entriesBefore);
        }
        console.log(JSON.stringify({ scope: "member", issue, verdict, park_cause, tampered_paths, evidence_persisted, baseline }));
        return verdict === "agree" ? 0 : 1;
    }
    catch (err) {
        return unavailable(retry ? "run" : "member", issue, err);
    }
}
