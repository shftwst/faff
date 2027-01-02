"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.holdsForbiddenCharacter = exports.criterionTextSha256 = void 0;
exports.codeSpan = codeSpan;
exports.exceptionViolations = exceptionViolations;
exports.renderExceptions = renderExceptions;
// === region:governance — ac-exception — FAFF-1622: the rules for an acceptance criterion recorded unmet by exception ===
const node_crypto_1 = require("node:crypto");
const object = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const FORBIDDEN_TEXT = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/;
const UTC_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const criterionTextSha256 = (text) => (0, node_crypto_1.createHash)("sha256").update(text.replace(/^\s+|\s+$/g, "").replace(/\s+/g, " "), "utf8").digest("hex");
exports.criterionTextSha256 = criterionTextSha256;
const holdsForbiddenCharacter = (text) => FORBIDDEN_TEXT.test(text);
exports.holdsForbiddenCharacter = holdsForbiddenCharacter;
function codeSpan(text) {
    const fence = "`".repeat(longestBacktickRun(text) + 1);
    const pad = text.startsWith("`") || text.endsWith("`") ? " " : "";
    return `${fence}${pad}${text}${pad}${fence}`;
}
function longestBacktickRun(text) {
    return Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
}
function fenced(text) {
    const fence = "`".repeat(Math.max(3, longestBacktickRun(text) + 1));
    return `${fence}text\n${text}\n${fence}`;
}
function exceptionViolations(row, index) {
    if (!object(row))
        return [];
    const at = `criteria[${index}]`;
    const out = [];
    const exception = row.exception;
    if (object(exception)) {
        if (row.passed !== false)
            out.push(`${at}: an excepted criterion stays unmet`);
        if (typeof row.ac_id !== "string")
            out.push(`${at}: an excepted criterion needs its ac_id`);
        const recordedAt = exception.recorded_at;
        if (typeof recordedAt !== "string" || !UTC_TIME.test(recordedAt) || Number.isNaN(Date.parse(recordedAt))) {
            out.push(`${at}: exception recorded_at is malformed`);
        }
        if (row.text_sha256 === undefined)
            out.push(`${at}: an excepted criterion needs text_sha256`);
    }
    if (row.text_sha256 !== undefined && typeof row.ac === "string" && row.text_sha256 !== (0, exports.criterionTextSha256)(row.ac)) {
        out.push(`${at}: text_sha256 does not match the criterion text`);
    }
    if (object(exception) && [exception.justification, exception.built_instead].some((t) => typeof t === "string" && (0, exports.holdsForbiddenCharacter)(t))) {
        out.push(`${at}: exception text holds a control or bidirectional character`);
    }
    return out;
}
function decisionLines(decision) {
    if (decision === undefined)
        return ["Ratification: none", ""];
    const verb = decision.outcome === "ratified" ? "Ratified" : "Rejected";
    return [`${verb}: by ${codeSpan(decision.name)} on ${decision.recorded_at}`, "", "Reason:", "", fenced(decision.reason), ""];
}
function renderExceptions(criteria, decisions = new Map()) {
    const excepted = (Array.isArray(criteria) ? criteria : []).flatMap((c) => (object(c) && object(c.exception) ? [{ c, exception: c.exception }] : []));
    if (excepted.length === 0)
        return "";
    const allRatified = excepted.every(({ c }) => decisions.get(String(c.ac_id))?.outcome === "ratified");
    const one = excepted.length === 1;
    const sentence = `${one ? "1 acceptance criterion is" : `${excepted.length} acceptance criteria are`} unmet by exception. `
        + (allRatified ? `A person ratified ${one ? "it" : "each one"}.` : `Merging stays refused until a person ratifies ${one ? "it" : "each one"}.`);
    const sections = excepted.map(({ c, exception }) => {
        return [
            `### ${codeSpan(String(c.ac_id))}`,
            "",
            `Criterion: ${codeSpan(String(c.ac))}`,
            `Text digest: ${codeSpan(String(c.text_sha256))}`,
            `Recorded: ${String(exception.recorded_at)}`,
            ...decisionLines(decisions.get(String(c.ac_id))),
            "Justification:",
            "",
            fenced(String(exception.justification)),
            "",
            "Built instead:",
            "",
            fenced(String(exception.built_instead)),
        ].join("\n");
    });
    return ["## Exceptions", "", sentence, "", ...sections.flatMap((s) => [s, ""])].join("\n").replace(/\n+$/, "\n");
}
