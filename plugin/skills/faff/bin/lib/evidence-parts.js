"use strict";
// ===========================================================================
// === region:factory — evidence-parts — a review evidence comment too long for one tracker comment, posted in checked parts ===
// `splitEvidenceComment` turns the whole `## Spec-review evidence` comment into numbered parts that each fit
// the tracker's comment limit, and `joinEvidenceParts` rebuilds the whole comment from the parts and checks it.
// A part never carries the plain evidence heading or the `faff-contract:spec-review-verdict` fence, so a
// reader that does not know about parts finds no evidence in it. `trackerCommentLimit` reads the limit from
// configuration. Pure: strings in, strings out, no filesystem and no network.
// ===========================================================================
Object.defineProperty(exports, "__esModule", { value: true });
exports.CommentLimitError = exports.COMMENT_LIMIT_KEY = exports.PART_MARGIN = exports.KNOWN_COMMENT_LIMITS = void 0;
exports.trackerCommentLimit = trackerCommentLimit;
exports.splitEvidenceComment = splitEvidenceComment;
exports.joinEvidenceParts = joinEvidenceParts;
const nodeCrypto = require("node:crypto");
const configTree = require("./shared-infra");
const evidenceCollate = require("./evidence-collate");
exports.KNOWN_COMMENT_LIMITS = { linear: 100000 };
exports.PART_MARGIN = 1000;
exports.COMMENT_LIMIT_KEY = "tracking.comment_max_chars";
const WHOLE_HEADING = "## Spec-review evidence";
const WHOLE_FENCE = "```faff-contract:spec-review-verdict";
const PART_FENCE = "```faff-contract:spec-review-verdict-part";
const CLOSING_FENCE = "```";
const PART_HEADING_RE = /^## Spec-review evidence, part ([1-9][0-9]*) of ([1-9][0-9]*)$/;
const DIGEST_LINE_RE = /^sha256: ([0-9a-f]{64})\s*$/;
const HEX64_RE = /^[0-9a-f]{64}$/;
const ALNUM_RE = /^[A-Za-z0-9]$/;
const sha256Hex = (text) => nodeCrypto.createHash("sha256").update(text, "utf8").digest("hex");
const isRecord = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
const fail = (error) => ({ ok: false, error });
class CommentLimitError extends Error {
}
exports.CommentLimitError = CommentLimitError;
// The most characters the configured tracker accepts in one comment, or null when no limit is known.
// `config` is the merged configuration tree. An invalid `tracking.comment_max_chars` throws CommentLimitError.
function trackerCommentLimit(config) {
    const raw = configTree.dig(config, exports.COMMENT_LIMIT_KEY);
    if (raw !== null && raw !== undefined && raw !== "") {
        const value = typeof raw === "string" && /^[0-9]+$/.test(raw.trim()) ? Number(raw.trim()) : raw;
        if (typeof value === "number" && Number.isSafeInteger(value) && value > 0)
            return value;
        throw new CommentLimitError(`${exports.COMMENT_LIMIT_KEY} must be a positive integer (got ${JSON.stringify(raw)})`);
    }
    const tracker = configTree.dig(config, "tracking.tracker");
    const name = typeof tracker === "string" ? tracker.trim().toLowerCase() : "";
    return Object.hasOwn(exports.KNOWN_COMMENT_LIMITS, name) ? (exports.KNOWN_COMMENT_LIMITS[name] ?? null) : null;
}
function parseWhole(text) {
    const lines = text.split("\n");
    const fence = lines.indexOf(WHOLE_FENCE);
    if (lines[0] !== WHOLE_HEADING || fence < 1 || lines.length !== fence + 5)
        return null;
    const block = lines[fence + 1] ?? "";
    const digest = DIGEST_LINE_RE.exec(lines[fence + 3] ?? "")?.[1];
    if (lines[fence + 2] !== CLOSING_FENCE || lines[fence + 4] !== "" || digest === undefined || sha256Hex(block) !== digest)
        return null;
    return { preamble: lines.slice(1, fence), block, digest };
}
function partText(index, of, whole, preamble, slice) {
    const header = JSON.stringify({ part: index, of, sha256: whole.digest });
    return [
        `${WHOLE_HEADING}, part ${index} of ${of}`,
        ...preamble,
        PART_FENCE,
        header,
        slice,
        CLOSING_FENCE,
        ...(index === of ? [`sha256: ${whole.digest}`] : []),
        "",
    ].join("\n");
}
// The end of the next slice: the whole rest of the block when it fits, else the furthest cut at or before
// `room` characters that falls between two ASCII letters or digits. Null when there is no such cut.
function cutPoint(block, at, room) {
    if (room <= 0)
        return null;
    if (at + room >= block.length)
        return block.length;
    for (let cut = at + room; cut > at; cut--) {
        if (ALNUM_RE.test(block[cut - 1] ?? "") && ALNUM_RE.test(block[cut] ?? ""))
            return cut;
    }
    return null;
}
function layout(whole, budget, of) {
    const parts = [];
    let line = 0;
    let at = 0;
    for (let index = 1; index <= of; index++) {
        let room = budget - partText(index, of, whole, [], "").length;
        if (room < 0)
            return { kind: "refuse", error: `the comment limit ${budget + exports.PART_MARGIN} leaves no room for a part` };
        const taken = [];
        for (let next = whole.preamble[line]; next !== undefined && next.length + 1 <= room; next = whole.preamble[line]) {
            room -= next.length + 1;
            taken.push(next);
            line++;
        }
        let slice = "";
        const unplaced = whole.preamble[line];
        if (unplaced !== undefined) {
            if (taken.length === 0 && index < of) {
                return { kind: "refuse", error: `preamble line ${line + 1} is ${unplaced.length} characters, longer than a part allows (${room})` };
            }
            if (taken.length === 0)
                return { kind: "retry" };
        }
        else if (at < whole.block.length) {
            const end = cutPoint(whole.block, at, room);
            if (end !== null) {
                slice = whole.block.slice(at, end);
                at = end;
            }
            else if (taken.length === 0) {
                if (index === of)
                    return { kind: "retry" };
                const last = Math.max(room, 0);
                return { kind: "refuse", error: `no safe cut in part ${index}: characters ${at + 1} to ${at + last} of the block hold no two adjacent ASCII letters or digits` };
            }
        }
        parts.push(partText(index, of, whole, taken, slice));
    }
    return line === whole.preamble.length && at === whole.block.length ? { kind: "parts", parts } : { kind: "retry" };
}
// Splits the whole comment into parts that each fit `budget` characters. A comment that fits comes back
// as the one-element list holding it untouched.
function splitEvidenceComment(whole, budget) {
    const parsed = parseWhole(whole);
    if (parsed === null)
        return fail("not a whole evidence comment");
    if (whole.length <= budget)
        return { ok: true, value: [whole] };
    if (budget <= partText(2, 2, parsed, [], "").length) {
        return fail(`the comment limit ${budget + exports.PART_MARGIN} leaves no room for a part`);
    }
    const ceiling = parsed.preamble.length + parsed.block.length + 2;
    for (let of = 2; of <= ceiling; of++) {
        const result = layout(parsed, budget, of);
        if (result.kind === "parts")
            return { ok: true, value: result.parts };
        if (result.kind === "refuse")
            return fail(result.error);
    }
    return fail(`the comment limit ${budget + exports.PART_MARGIN} leaves no room for a part`);
}
function parsePart(text, position) {
    const notPart = fail(`file ${position} is not an evidence part`);
    const lines = text.split(/\r?\n/);
    const at = (from, wanted) => lines.findIndex((l, i) => i >= from && l.trimEnd() === wanted);
    const heading = lines.findIndex((l) => PART_HEADING_RE.test(l.trimEnd()));
    const headingMatch = PART_HEADING_RE.exec((lines[heading] ?? "").trimEnd());
    const fence = at(heading + 1, PART_FENCE);
    if (heading < 0 || headingMatch === null || fence < 0)
        return notPart;
    let header;
    try {
        header = JSON.parse(lines[fence + 1] ?? "");
    }
    catch {
        return notPart;
    }
    if (!isRecord(header))
        return notPart;
    const { part, of, sha256 } = header;
    if (Object.keys(header).join(",") !== "part,of,sha256" || typeof sha256 !== "string" || !HEX64_RE.test(sha256) ||
        !Number.isSafeInteger(part) || !Number.isSafeInteger(of) || Number(part) < 1 || Number(part) > Number(of) ||
        Number(headingMatch[1]) !== part || Number(headingMatch[2]) !== of)
        return notPart;
    const closing = at(fence + 2, CLOSING_FENCE);
    const sliceLines = closing < 0 ? [] : lines.slice(fence + 2, closing);
    if (closing < 0 || sliceLines.length > 1)
        return fail(`part ${part} of ${of} has a malformed block slice`);
    const digest = lines.slice(closing + 1).map((l) => DIGEST_LINE_RE.exec(l)).find((m) => m !== null)?.[1] ?? null;
    return { ok: true, value: { index: Number(part), of: Number(of), sha256, preamble: lines.slice(heading + 1, fence), slice: sliceLines[0] ?? "", digest } };
}
// Rebuilds the whole comment from its parts, given in any order, and checks it.
function joinEvidenceParts(texts) {
    const parts = [];
    for (const [position, text] of texts.entries()) {
        const parsed = parsePart(text, position + 1);
        if (!parsed.ok)
            return parsed;
        parts.push(parsed.value);
    }
    const first = parts[0];
    if (first === undefined)
        return fail("no evidence parts given");
    const { of, sha256 } = first;
    const foreign = parts.findIndex((p) => p.of !== of || p.sha256 !== sha256);
    if (foreign >= 0)
        return fail(`file ${foreign + 1} belongs to a different evidence than file 1`);
    const byIndex = new Map();
    for (const part of parts) {
        if (byIndex.has(part.index))
            return fail(`part ${part.index} of ${of} is given more than once`);
        byIndex.set(part.index, part);
    }
    const ordered = [];
    for (let index = 1; index <= of; index++) {
        const part = byIndex.get(index);
        if (part === undefined)
            return fail(`part ${index} of ${of} is missing`);
        ordered.push(part);
    }
    const block = ordered.map((p) => p.slice).join("");
    if (sha256Hex(block) !== sha256)
        return fail("digest mismatch: the evidence block was changed after it was rendered");
    const digest = ordered[of - 1]?.digest ?? null;
    if (digest === null)
        return fail(`no sha256 line after part ${of}`);
    if (digest !== sha256)
        return fail(`the sha256 line after part ${of} does not match the digest in the part headers`);
    const whole = `${WHOLE_HEADING}\n${ordered.flatMap((p) => p.preamble).map((l) => `${l}\n`).join("")}${WHOLE_FENCE}\n${block}\n${CLOSING_FENCE}\nsha256: ${digest}\n`;
    try {
        evidenceCollate.parseSpecReviewComment(whole);
    }
    catch (e) {
        return fail(e instanceof Error ? e.message : String(e));
    }
    return { ok: true, value: whole };
}
module.exports = { KNOWN_COMMENT_LIMITS: exports.KNOWN_COMMENT_LIMITS, PART_MARGIN: exports.PART_MARGIN, COMMENT_LIMIT_KEY: exports.COMMENT_LIMIT_KEY, CommentLimitError, trackerCommentLimit, splitEvidenceComment, joinEvidenceParts };
