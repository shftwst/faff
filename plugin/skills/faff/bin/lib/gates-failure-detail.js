"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.GateDiagnostic = void 0;
// === region:factory — gates-failure-detail — bounded excerpts for an unsuccessful gate ===
const { redactDetail } = require("./gates-progress");
const { resolveKnownSecretValues } = require("./redact");
const TEST = /^([ \t]*)(not ok |✖ |FAIL(?:ED)? )[^\r\n]{1,160}(?=\r?\n)/m;
const ERROR = /^[ \t]*(?:[\w.]*Error(?: \[\w+\])?|error):[ \t]+[^\r\n]{1,160}(?=\r?\n)/m;
const MAX_EXCERPT = 192;
const MAX_BLOCK = 1024;
function tapMessage(block, depth) {
    // Only complete lines indented under this test, before the next result or YAML terminator.
    const lines = block.split(/\r?\n/).slice(1, -1);
    for (const [i, line] of lines.entries()) {
        const content = line.trimStart();
        const indent = line.length - content.length;
        if (indent <= depth || content === "...")
            break;
        if (!content.startsWith("error: "))
            continue;
        if (!/^error: [|>][-+]?$/.test(content))
            return content;
        const next = lines[i + 1] || "";
        return next.length - next.trimStart().length > indent ? next.trim() : "";
    }
    return "";
}
class GateDiagnostic {
    pending = { stdout: "", stderr: "" };
    test = "";
    error = "";
    tap;
    depth = 0;
    block = "";
    observe(stream, chunk) {
        if (this.test) {
            if (stream === this.tap)
                this.block += chunk.slice(0, MAX_BLOCK - this.block.length);
            return;
        }
        const text = this.pending[stream] + chunk;
        // Avoid running both anchored expressions on every line of a passing suite.
        const match = /not ok |✖ |FAIL/.test(text) && TEST.exec(text);
        if (match) {
            this.test = match[0].trim();
            if (match[2] === "not ok ") {
                this.tap = stream;
                this.depth = match[1]?.length || 0;
                const from = match.index + match[0].length;
                this.block = text.slice(from, from + MAX_BLOCK);
            }
            return;
        }
        if (!this.error && /Error|error:/.test(text))
            this.error = ERROR.exec(text)?.[0].trim() || "";
        // Carry a split line across chunks. A clipped prefix must never look like a line start.
        this.pending[stream] = text.length <= MAX_EXCERPT ? text : "…" + text.slice(-MAX_EXCERPT);
    }
    render(tail, root) {
        this.observe("stdout", "\n");
        this.observe("stderr", "\n");
        const candidates = this.test ? [this.test, tapMessage(this.block, this.depth)] : [this.error];
        const lines = candidates.filter(line => line && line.length <= MAX_EXCERPT && !/[\u0000-\u001f\u007f\ufffd]/.test(line));
        if (lines.every(line => tail.includes(line)))
            return tail;
        try {
            const secrets = resolveKnownSecretValues(root);
            const safe = lines.map(line => redactDetail(line, secrets));
            const both = safe.join("\n");
            const excerpt = both.length <= MAX_EXCERPT ? both : safe[0];
            if (!excerpt || excerpt.length > MAX_EXCERPT)
                return tail;
            const label = "\n[earlier]\n";
            const available = 500 - label.length - excerpt.length;
            const previous = redactDetail(tail, secrets);
            let end = previous.slice(-available);
            if (previous.length > available)
                end = end.replace(/^[^\n]*\n(?=[^\n])/, "");
            const missing = excerpt.split("\n").filter(line => !end.includes(line));
            return missing.length ? end + label + missing.join("\n") : tail;
        }
        catch {
            return tail;
        }
    }
}
exports.GateDiagnostic = GateDiagnostic;
