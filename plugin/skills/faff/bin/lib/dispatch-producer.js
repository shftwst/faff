"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.resolveProducerHandoff = resolveProducerHandoff;
exports.cmdPrepareProducer = cmdPrepareProducer;
// === region:factory — resolve a producer handoff before invoking its skill ===
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { parseArgs, usageError } = require("./argv");
const { DEFAULTS, DISPATCH_LANES, legacyTreeGuard, loadConfig } = require("./config");
const { cmdInflightcheck, isValidKey } = require("./inflightcheck");
const { resolveDispatch } = require("./dispatch");
const { dig, findRoot } = require("./shared-infra");
const { bundledSlotStatus, SLOT_TYPES } = require("./validate-adapters");
const usage = "usage: faff dispatch prepare-producer <lane> [--in-context | --fresh-adversarial | --shared-spec-files] [--open-marker KEY] [--root DIR]";
const spec = {
    positionals: { min: 1, max: 1, name: "producer lane" },
    flags: { "--in-context": { arity: 0 }, "--fresh-adversarial": { arity: 0 }, "--shared-spec-files": { arity: 0 }, "--open-marker": { arity: 1 }, "--root": { arity: 1 } },
};
function resolveProducerHandoff(root, config, lane, inContext, freshAdversarial) {
    const key = "slots." + lane;
    const occupant = dig(config, key) ?? DEFAULTS[key];
    if (typeof occupant !== "string" || !occupant.trim())
        throw new Error(`invalid skill name for ${key}`);
    const validation = bundledSlotStatus(occupant.trim(), lane) === "bundled" ? "bundled" : "validate";
    if (inContext)
        return { occupant, validation, transport: "in-context" };
    const legacy = legacyTreeGuard(root);
    if (legacy)
        throw new Error(legacy);
    const resolved = resolveDispatch(config, lane);
    if (resolved.error)
        throw new Error(resolved.error);
    const { model, effort } = resolved;
    let transport = model.startsWith("engine:") ? "engine" : "agent";
    if (freshAdversarial && occupant === "faffter-dark-spec-review" && validation === "bundled" &&
        model === "inherit" && effort === "inherit") {
        transport = "spec-review-cli";
    }
    return { occupant, validation, transport, model, effort };
}
function cmdPrepareProducer(args) {
    const { positionals, values, errors } = parseArgs(args, spec);
    if (errors.length)
        return usageError(errors, usage);
    const [lane] = positionals;
    if (!DISPATCH_LANES.includes(lane) || !Object.hasOwn(SLOT_TYPES, lane)) {
        return usageError([{ code: "invalid-value", detail: `no dispatchable producer slot ${lane}` }], usage);
    }
    const marker = values["--open-marker"];
    if (marker !== undefined && !isValidKey(marker)) {
        return usageError([{ code: "invalid-value", detail: "--open-marker requires a valid inflight key" }], usage);
    }
    const sharedSpecFiles = values["--shared-spec-files"];
    if (sharedSpecFiles && (lane !== "spec" || values["--in-context"])) {
        return usageError([{ code: "invalid-value", detail: "--shared-spec-files requires a dispatched spec producer" }], usage);
    }
    const freshAdversarial = values["--fresh-adversarial"];
    if (freshAdversarial && (lane !== "spec_review" || values["--in-context"])) {
        return usageError([{ code: "invalid-value", detail: "--fresh-adversarial requires a fresh spec_review handoff" }], usage);
    }
    try {
        const root = values["--root"] || findRoot();
        const [config] = loadConfig(root);
        const handoff = resolveProducerHandoff(root, config, lane, Boolean(values["--in-context"]), Boolean(freshAdversarial));
        const { occupant, validation, transport } = handoff;
        let scratch;
        try {
            const output = handoff;
            if (sharedSpecFiles && transport === "agent" && validation === "bundled" &&
                ["faffter-noon-spec", "faffter-dark-nlspec"].includes(occupant.trim())) {
                scratch = fs.mkdtempSync(path.resolve(os.tmpdir(), "faff-spec-"));
                output.output_files = { spec: path.join(scratch, "spec.md"), review: path.join(scratch, "self-review.md") };
            }
            if (marker && transport === "agent" && validation === "bundled") {
                const status = cmdInflightcheck(["--open", "--key", marker, "--describe", lane, "--root", root]);
                if (status !== 0)
                    throw new Error("could not open the producer marker");
                output.open_marker = marker;
            }
            console.log(JSON.stringify(output));
        }
        catch (error) {
            if (scratch)
                fs.rmSync(scratch, { recursive: true, force: true });
            throw error;
        }
        return 0;
    }
    catch (error) {
        process.stderr.write("faff dispatch prepare-producer: " + (error instanceof Error ? error.message : String(error)) + "\n");
        return 2;
    }
}
