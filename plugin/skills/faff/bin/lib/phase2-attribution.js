"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.attributionPath = attributionPath;
exports.buildAttribution = buildAttribution;
exports.writeAttribution = writeAttribution;
// === region:governance — phase2-attribution — the record of which provider and model gave a code review's second opinion ===
const node_fs_1 = require("node:fs");
const node_crypto_1 = require("node:crypto");
const node_path_1 = require("node:path");
const { resolveFaffVersion } = require("./faff-version");
const SHA256_HEX = /^[0-9a-f]{64}$/;
const FOLDER = "phase2-attribution";
const text = (value) => typeof value === "string" && value.trim().length > 0;
const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
function attributionPath(runDir, diffSha256) {
    if (!SHA256_HEX.test(diffSha256))
        throw new Error("diff hash must be 64 lowercase hex characters");
    return (0, node_path_1.join)(runDir, FOLDER, diffSha256 + ".json");
}
function buildAttribution(diffSha256, winner, completedAt) {
    attributionPath("", diffSha256);
    if (!isRecord(winner) || !text(winner.model) ||
        typeof winner.chain_index !== "number" || !Number.isInteger(winner.chain_index) || winner.chain_index < 0) {
        throw new Error("winner report is malformed");
    }
    return {
        schema_version: 1,
        faff_version: resolveFaffVersion().version,
        status: "completed",
        diff_sha256: diffSha256,
        provider: text(winner.provider) ? winner.provider : "unknown",
        model: winner.model,
        chain_index: winner.chain_index,
        host_source: text(winner.host_source) ? winner.host_source : "unknown",
        completed_at: completedAt.toISOString(),
    };
}
function writeAttribution(runDir, record) {
    const target = attributionPath(runDir, record.diff_sha256);
    const folder = (0, node_path_1.join)(runDir, FOLDER);
    try {
        (0, node_fs_1.mkdirSync)(folder, { mode: 0o700 });
    }
    catch (error) {
        if (!isRecord(error) || error.code !== "EEXIST")
            throw error;
    }
    if (!(0, node_fs_1.lstatSync)(folder).isDirectory())
        throw new Error(FOLDER + " is not a real directory");
    const targetStat = (0, node_fs_1.lstatSync)(target, { throwIfNoEntry: false });
    if (targetStat !== undefined && !targetStat.isFile())
        throw new Error("existing record is not a regular file");
    const temp = (0, node_path_1.join)(folder, "." + record.diff_sha256 + "." + (0, node_crypto_1.randomBytes)(6).toString("hex") + ".tmp");
    const fd = (0, node_fs_1.openSync)(temp, node_fs_1.constants.O_WRONLY | node_fs_1.constants.O_CREAT | node_fs_1.constants.O_EXCL | node_fs_1.constants.O_NOFOLLOW, 0o600);
    try {
        (0, node_fs_1.writeSync)(fd, JSON.stringify(record) + "\n");
        (0, node_fs_1.closeSync)(fd);
        (0, node_fs_1.renameSync)(temp, target);
    }
    catch (error) {
        try {
            (0, node_fs_1.closeSync)(fd);
        }
        catch { /* already closed */ }
        try {
            (0, node_fs_1.unlinkSync)(temp);
        }
        catch { /* nothing to remove */ }
        throw error;
    }
}
