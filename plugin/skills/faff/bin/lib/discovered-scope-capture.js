"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.cmdDiscoveredScopeCapture = cmdDiscoveredScopeCapture;
// === region:factory — record discoveries without making a filing decision ===
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { parseArgs, usageError } = require("./argv");
const { isSafeRunId } = require("./contain");
const { discoveredScopePriority } = require("./discovered-scope-priority");
const { withFileLock } = require("./fs-lock");
const { readLeafNoFollow } = require("./leaf-read");
const { readValidateInput } = require("./ratified-scope");
const { findRoot, mainWorktreeRoot } = require("./shared-infra");
const usage = "usage: faff discovered-scope-capture --facts FILE|- --skill beep-boop|prep|tidy [--run RUN-ID]\n" +
    "       faff discovered-scope-capture --facts FILE|- --skill graft --issue ID [--run RUN-ID]";
const flags = { "--facts": { arity: 1 }, "--run": { arity: 1 }, "--skill": { arity: 1 }, "--issue": { arity: 1 } };
function text(v) {
    return typeof v === "string" && v.trim().length > 0;
}
function record(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}
function priority(relationship, source, gateDefect, concrete) {
    if (concrete) {
        try {
            return discoveredScopePriority({ relationship, source, gateDefect });
        }
        catch { /* Keep the finding if the optional classifier fails. */ }
    }
    return "absent";
}
function buildEntry(facts) {
    const fields = ["title", "description", "source", "source_ref", "confidence", "relationship", "gate_defect"];
    if (!record(facts) || Object.keys(facts).some(k => !fields.includes(k))) {
        throw new Error("expected graft facts only: " + fields.join(", "));
    }
    const { title, description, source, source_ref, confidence, relationship, gate_defect = false } = facts;
    if (!text(title) || !text(description) || !text(source_ref) ||
        !text(source) || !["build", "review", "post-merge", "ci-triage"].includes(source) ||
        !text(relationship) || !["blocker", "blocked-by", "peer", "none"].includes(relationship) ||
        (confidence !== "concrete" && confidence !== "vague") || typeof gate_defect !== "boolean") {
        throw new Error("invalid graft facts: see discovered-scope-capture --help");
    }
    return {
        title, description, source, source_ref, confidence, relationship, gate_defect, containment: null,
        priority: priority(relationship, source, gate_defect, confidence === "concrete"),
    };
}
function entry(facts) {
    if (!record(facts) ||
        Object.keys(facts).some(k => !["title", "command", "step", "observed", "expected"].includes(k))) {
        throw new Error("expected a defect object with title, command or step, observed and optional expected");
    }
    const { title, command, step, observed, expected } = facts;
    if (!text(title) || !text(observed) || (expected !== undefined && !text(expected)) ||
        !(text(command) && step === undefined || text(step) && command === undefined)) {
        throw new Error("supply title, observed, optional expected and exactly one of command or step as nonempty strings");
    }
    const concrete = text(command) && text(expected);
    return {
        title, description: "Observed: " + observed + (expected ? "\nExpected: " + expected : ""),
        source: "orchestrator", source_ref: command ?? step, confidence: concrete ? "concrete" : "vague",
        relationship: "none", gate_defect: false, containment: null, priority: priority("none", "orchestrator", false, concrete),
    };
}
function directory(root, segments, create) {
    let dir = root;
    for (const part of segments) {
        dir = path.join(dir, part);
        if (create) {
            try {
                fs.mkdirSync(dir, { mode: 0o700 });
            }
            catch (e) {
                if (!record(e) || e.code !== "EEXIST")
                    throw e;
            }
        }
        const st = fs.lstatSync(dir, { throwIfNoEntry: false });
        if (!st && !create)
            return null;
        if (!st?.isDirectory())
            throw new Error("unsafe scope directory: " + dir);
    }
    return dir;
}
function destination(run, skill, issue) {
    const root = findRoot();
    if (run) {
        const parts = [".faff", "runs", run];
        const here = directory(root, parts, false);
        const main = here ? null : mainWorktreeRoot(root);
        const dir = here ?? (main && directory(main, parts, false));
        if (dir) {
            const lane = directory(dir, [issue ?? "orchestrator"], true);
            return path.join(lane, "discovered-scope.json");
        }
        if (issue)
            throw new Error("graft run not found: " + run);
    }
    const now = new Date().toISOString();
    const logs = directory(root, [".faff", "logs", now.slice(0, 10)], true);
    return path.join(logs, now.slice(11, 19).replaceAll(":", "") + "-" + skill + (issue ? "-" + issue : "") + "-discovered-scope.json");
}
function duplicate(row, item) {
    if (!record(row) || row.title !== item.title || row.source_ref !== item.source_ref)
        return false;
    if (item.source === "orchestrator")
        return true;
    return row.source === item.source && row.description === item.description &&
        row.relationship === item.relationship && row.confidence === item.confidence &&
        row.gate_defect === item.gate_defect;
}
function append(file, item) {
    const relative = (name) => path.relative(findRoot(), name);
    const leaf = readLeafNoFollow(file);
    let entries = [];
    let preserved;
    if (leaf.kind !== "absent") {
        if (leaf.kind !== "regular")
            throw new Error("unsafe scope file: " + file);
        try {
            const parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(leaf.bytes));
            if (!Array.isArray(parsed))
                throw new Error("expected a scope array");
            entries = parsed;
        }
        catch {
            // Link first, then replace the original atomically. No gap or lost original on a write error.
            preserved = file + ".malformed-" + Date.now() + "-" + randomUUID();
            fs.linkSync(file, preserved);
        }
    }
    if (entries.some(row => duplicate(row, item))) {
        return { path: relative(file), recorded: false };
    }
    const temp = file + ".tmp-" + randomUUID();
    try {
        fs.writeFileSync(temp, JSON.stringify([...entries, item], null, 2) + "\n", { flag: "wx", mode: 0o600 });
        fs.renameSync(temp, file);
    }
    catch (e) {
        if (preserved)
            process.stderr.write("Original saved at " + relative(preserved) + "\n");
        fs.rmSync(temp, { force: true });
        throw e;
    }
    return { path: relative(file), recorded: true, ...(preserved ? { preserved: relative(preserved) } : {}) };
}
function cmdDiscoveredScopeCapture(args) {
    if (args.length === 1 && args[0] === "--help") {
        console.log(usage + '\n{"title":"Missing receipt","command":"faff run checkpoint","observed":"No event","expected":"One event"}\nUse step instead of command if the failing command is unknown. Omit expected if unknown.');
        console.log('Graft: {"title":"Update search documentation","description":"The glossary lists a removed filter.",' +
            '"source":"build","source_ref":"glossary","confidence":"concrete","relationship":"peer","gate_defect":false}');
        console.log("Use build|review|post-merge|ci-triage, concrete|vague and blocker|blocked-by|peer|none. Omit priority and containment.");
        return 0;
    }
    const { values, errors } = parseArgs(args, { flags, positionals: { max: 0 } });
    const source = values["--facts"], run = values["--run"], skill = values["--skill"];
    const issue = values["--issue"];
    const validIssue = skill === "graft"
        ? text(issue) && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(issue) && !issue.includes("..") && issue.toLowerCase() !== "orchestrator"
        : issue === undefined;
    if (errors.length || !source || !validIssue || !["beep-boop", "prep", "tidy", "graft"].includes(skill) ||
        (run !== undefined && (!isSafeRunId(run) || run === "." || run.startsWith("-") || run.trim() !== run))) {
        return usageError(errors, usage);
    }
    try {
        const data = readValidateInput(source === "-" ? null : source);
        if (!data.ok)
            throw new Error("facts exceed one MiB");
        let facts;
        try {
            facts = JSON.parse(data.text);
        }
        catch {
            throw new Error("invalid JSON in supplied facts");
        }
        const item = skill === "graft" ? buildEntry(facts) : entry(facts);
        const file = destination(run, skill, issue);
        const lock = file + ".lock";
        const current = fs.lstatSync(lock, { throwIfNoEntry: false });
        if (current && !current.isFile())
            throw new Error("unsafe scope lock");
        const receipt = withFileLock(lock, () => append(file, item));
        console.log(JSON.stringify(receipt));
        return 0;
    }
    catch (error) {
        process.stderr.write("faff discovered-scope-capture: " + (error instanceof Error ? error.message : String(error)) + "\n");
        return 2;
    }
}
