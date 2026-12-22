"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.cmdDiscoveredScopeCapture = cmdDiscoveredScopeCapture;
// === region:factory — record a tooling defect without making a filing decision ===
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
const usage = "usage: faff discovered-scope-capture --facts FILE|- --skill beep-boop|prep|tidy [--run RUN-ID]";
const flags = { "--facts": { arity: 1 }, "--run": { arity: 1 }, "--skill": { arity: 1 } };
function text(v) {
    return typeof v === "string" && v.trim().length > 0;
}
function entry(facts) {
    if (!facts || typeof facts !== "object" || Array.isArray(facts) ||
        Object.keys(facts).some(k => !["title", "command", "step", "observed", "expected"].includes(k))) {
        throw new Error("expected a defect object with title, command or step, observed and optional expected");
    }
    const { title, command, step, observed, expected } = facts;
    if (!text(title) || !text(observed) || (expected !== undefined && !text(expected)) ||
        !(text(command) && step === undefined || text(step) && command === undefined)) {
        throw new Error("supply title, observed, optional expected and exactly one of command or step as nonempty strings");
    }
    const concrete = text(command) && text(expected);
    let priority = "absent";
    if (concrete) {
        try {
            priority = discoveredScopePriority({ relationship: "none", source: "orchestrator", gateDefect: false });
        }
        catch { /* Preserve the observation even if the optional classifier fails. */ }
    }
    return {
        title, description: "Observed: " + observed + (expected ? "\nExpected: " + expected : ""),
        source: "orchestrator", source_ref: command ?? step, confidence: concrete ? "concrete" : "vague",
        relationship: "none", gate_defect: false, containment: null, priority,
    };
}
// A missing run permits the standalone log. An unsafe path must never silently redirect a write.
function directory(root, segments, create) {
    let dir = root;
    for (const part of segments) {
        dir = path.join(dir, part);
        if (create) {
            try {
                fs.mkdirSync(dir, { mode: 0o700 });
            }
            catch (e) {
                if (e.code !== "EEXIST")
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
function destination(run, skill) {
    const root = findRoot();
    if (run) {
        const parts = [".faff", "runs", run];
        const here = directory(root, parts, false);
        const main = here ? null : mainWorktreeRoot(root);
        const dir = here ?? (main && directory(main, parts, false));
        if (dir) {
            const lane = directory(dir, ["orchestrator"], true);
            return path.join(lane, "discovered-scope.json");
        }
    }
    const now = new Date().toISOString();
    const logs = directory(root, [".faff", "logs", now.slice(0, 10)], true);
    return path.join(logs, now.slice(11, 19).replaceAll(":", "") + "-" + skill + "-discovered-scope.json");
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
    if (entries.some(row => row && typeof row === "object" && "title" in row && row.title === item.title &&
        "source_ref" in row && row.source_ref === item.source_ref)) {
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
        return 0;
    }
    const { values, errors } = parseArgs(args, { flags, positionals: { max: 0 } });
    const source = values["--facts"], run = values["--run"], skill = values["--skill"];
    if (errors.length || !source || !["beep-boop", "prep", "tidy"].includes(skill) ||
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
        const item = entry(facts);
        const file = destination(run, skill);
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
