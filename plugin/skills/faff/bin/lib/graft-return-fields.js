"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.cmdGraftReturnFields = cmdGraftReturnFields;
// === region:factory — graft-return-fields — summarize the dispatched build's disk-backed return ===
const path = require("node:path");
const { parseArgs, usageError } = require("./argv");
const { guardWriterPaths, evidenceReturn } = require("./evidence");
const { readLeafNoFollow } = require("./leaf-read");
function cmdGraftReturnFields(args) {
    const usage = "usage: faff graft return-fields --run-dir DIR --issue ID";
    const { values, errors } = parseArgs(args, { flags: {
            "--run-dir": { arity: 1 }, "--issue": { arity: 1 },
        }, positionals: { max: 0 } });
    if (errors.length)
        return usageError(errors, usage);
    const runDir = values["--run-dir"];
    const issue = values["--issue"];
    if (!runDir || !issue) {
        process.stderr.write(usage + "\n");
        return 2;
    }
    try {
        const dir = guardWriterPaths(runDir, issue);
        const file = path.join(dir, "discovered-scope.json");
        const leaf = readLeafNoFollow(file);
        const runs = path.dirname(path.dirname(dir));
        const scope = { concrete: 0, vague: 0, path: path.basename(runs) === "runs" && path.basename(path.dirname(runs)) === ".faff"
                ? path.relative(path.dirname(path.dirname(runs)), file) : file };
        if (leaf.kind !== "absent") {
            if (leaf.kind !== "regular")
                throw new Error("discovered-scope.json is not a regular file");
            let items;
            try {
                items = JSON.parse(leaf.bytes.toString("utf8"));
            }
            catch {
                throw new Error("discovered-scope.json contains invalid JSON");
            }
            if (!Array.isArray(items))
                throw new Error("expected a discovered scope array");
            for (const item of items) {
                if (item?.confidence === "concrete")
                    scope.concrete++;
                else if (item?.confidence === "vague")
                    scope.vague++;
                else
                    throw new Error("missing or unknown discovered scope confidence");
            }
        }
        console.log(JSON.stringify({ EvidenceReturn: evidenceReturn(runDir, issue), discovered_scope: scope }));
        return 0;
    }
    catch (error) {
        process.stderr.write("faff graft return-fields: " + (error instanceof Error ? error.message : String(error)) + "\n");
        return 2;
    }
}
