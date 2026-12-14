"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.readManifest = readManifest;
exports.verifyHeld = verifyHeld;
exports.advanceHeld = advanceHeld;
// === region:factory — verify and advance a held run manifest across a receipted ledger write ===
const node_fs_1 = require("node:fs");
const node_path_1 = require("node:path");
const node_util_1 = require("node:util");
const { MANIFEST_VERSION, memberRels, diffAgainstManifest, rebaselineFold } = require("./integrity-digest");
function object(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}
function readManifest(dir, source = (0, node_fs_1.readFileSync)(0, "utf8")) {
    const manifest = JSON.parse(source);
    if (!object(manifest) || manifest.version !== MANIFEST_VERSION || manifest.grain !== "run" || !object(manifest.members)) {
        throw new Error("expected the held run-grain manifest on stdin");
    }
    const roster = memberRels(dir, null, true);
    const members = manifest.members;
    if (Object.keys(members).length !== roster.length || !roster.every((key) => {
        const member = members[key];
        return Object.hasOwn(members, key) && object(member) && typeof member.present === "boolean";
    })) {
        throw new Error("incomplete run-grain manifest with events");
    }
    return { ...manifest, members };
}
const ledger = "run-ledger.json";
const digest = (s) => typeof s === "string" && /^[a-f0-9]{64}$/.test(s);
function unavailable(reason) {
    return { custody: "unavailable", reason, paths: [] };
}
function tampered(paths, reason = "run evidence changed") {
    return { custody: "tampered", paths, reason };
}
function heldLedger(manifest) {
    const file = manifest.members[ledger];
    const log = manifest.members["events.jsonl"];
    const corrective = manifest.members.corrective;
    if (!object(file) || !file.present || file.dir || file.events || file.symlink || !digest(file.sha256) ||
        !object(log) || !log.present || log.symlink || !object(log.events) || !digest(log.events.prefix_sha256) ||
        typeof log.events.length !== "number" || !Number.isSafeInteger(log.events.length) || log.events.length <= 0 ||
        !object(corrective) || (corrective.present && (corrective.dir !== true || !object(corrective.files) ||
        corrective.symlink || corrective.events)))
        return null;
    return file.sha256;
}
// An empty directory and a file have the same set of children. Check the kind too.
function changes(dir, held) {
    const paths = diffAgainstManifest(dir, held);
    if (paths.length === 0 && object(held.members.corrective) && held.members.corrective.present &&
        !(0, node_fs_1.lstatSync)((0, node_path_1.join)(dir, "corrective")).isDirectory())
        return ["corrective"];
    return paths;
}
function verifyHeld(dir, source) {
    try {
        const held = readManifest(dir, source);
        if (!heldLedger(held))
            return unavailable("expected a ledger, corrective roster and event prefix");
        const paths = changes(dir, held);
        if (paths.length)
            return tampered(paths);
        return { custody: "verified", held };
    }
    catch {
        return unavailable("cannot read or verify the held run manifest");
    }
}
// No receipt means no ledger change is permitted. In that case keep the original
// manifest in the caller, including its original append-only event prefix.
function advanceHeld(dir, held, receipt) {
    try {
        if (!receipt) {
            const paths = changes(dir, held);
            return paths.length ? tampered(paths) : { custody: "unchanged" };
        }
        const after = receipt.ledger_sha256_after;
        if (!digest(receipt.ledger_sha256_before) || !digest(after)) {
            return unavailable("custody-ledger-receipt-gap");
        }
        if (receipt.ledger_sha256_before !== heldLedger(held)) {
            return tampered([ledger], "writer started from a different ledger");
        }
        const next = rebaselineFold(dir, held, ledger, after, null, true);
        if (!next.ok) {
            if (next.code !== 1)
                return unavailable(next.reason);
            // Compare with the intended digest only to name the unexpected changes.
            const paths = changes(dir, { ...held, members: { ...held.members, [ledger]: { present: true, sha256: after } } });
            return tampered(paths.length ? paths : [ledger], next.reason);
        }
        const baseline = next.manifest;
        if (heldLedger(baseline) !== after)
            return unavailable("invalid ledger or event baseline");
        if (!(0, node_util_1.isDeepStrictEqual)(held.members.corrective, baseline.members.corrective)) {
            return tampered(["corrective"], "unexpected evidence change");
        }
        return { custody: "advanced", baseline };
    }
    catch {
        return unavailable("cannot verify the ledger write");
    }
}
