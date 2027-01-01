"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.classifyEnvironment = classifyEnvironment;
exports.readEnvironmentSources = readEnvironmentSources;
exports.environmentNotice = environmentNotice;
// === region:factory — holdout-environment, FAFF-1522: tell the operator, before the holdout offer is answered, when nothing can be stood up ===
// Reads the four inputs the default environment provisioner builds from, as states only (never a path), and
// words the notice the offer shows. Every lookup is the one the commands already use: `profileSources`,
// `ENV_COMPOSE_NAMES` and `validateManifest`. The architecture proposal fence is the one parse done here.
// ===========================================================================
const fs = require("node:fs");
const path = require("node:path");
const { dig } = require("./shared-infra");
const { DEFAULTS } = require("./config-core");
const { ENV_COMPOSE_NAMES } = require("./env");
const { profileSources } = require("./profile");
const { validateManifest } = require("./manifest");
const SOURCE_NAMES = ["architecture_proposal", "infra_profile", "compose_file", "binding_manifest"];
const SOURCE_LABELS = {
    architecture_proposal: "architecture proposal", infra_profile: "infra profile",
    compose_file: "compose file", binding_manifest: "binding manifest",
};
const ENV_SLOT_KEY = "slots.env";
const PROPOSAL_FENCE = /^```faff-contract:architecture-proposal[ \t]*\r?\n([\s\S]*?)\r?\n```[ \t]*$/m;
function classifyEnvironment(envSlot, defaultSlot, sources) {
    const states = SOURCE_NAMES.map((name) => sources[name]);
    let state = "unknown";
    if (envSlot !== defaultSlot)
        state = "unknown";
    else if (states.includes("unread"))
        state = "unknown";
    else if (states.includes("present"))
        state = "some";
    else if (states.every((s) => s === "absent"))
        state = "none";
    return { state, env_slot: envSlot, sources: { ...sources } };
}
function readProposal(specText) {
    const match = PROPOSAL_FENCE.exec(specText);
    if (!match || match[1] === undefined)
        return "absent";
    try {
        JSON.parse(match[1]);
        return "present";
    }
    catch {
        return "absent";
    }
}
function readProfile(root, config) {
    const found = profileSources(root, config);
    if (found.hasOverride)
        return "present";
    if (found.storedState === "parsed")
        return "present";
    // A failed read is not a broken source: throw so the caller records the profile as unread.
    if (found.storedState === "unreadable")
        throw new Error("infra profile unreadable");
    return found.storedState === "unparseable" ? "unusable" : "absent";
}
function readCompose(root) {
    return ENV_COMPOSE_NAMES.some((name) => fs.existsSync(path.join(root, name))) ? "present" : "absent";
}
function readManifest(root) {
    const file = path.join(root, ".faff", "binding-manifest.json");
    if (!fs.existsSync(file))
        return "absent";
    const text = fs.readFileSync(file, "utf8"); // a read failure throws: the caller records the source as unread
    try {
        return validateManifest(JSON.parse(text)).length === 0 ? "present" : "unusable";
    }
    catch {
        return "unusable";
    }
}
function readEnvironmentSources(root, specText, config) {
    const defaultSlot = DEFAULTS[ENV_SLOT_KEY] ?? "";
    const read = {
        architecture_proposal: "unread", infra_profile: "unread", compose_file: "unread", binding_manifest: "unread",
    };
    let envSlot = "";
    try {
        const configured = dig(config, ENV_SLOT_KEY);
        // Unset or blank means the default. Any other value, a non-string included, names another occupant.
        // A non-string is kept in its JSON form, so a list holding the default's name is never read as the default.
        const named = configured === undefined || configured === null ? ""
            : typeof configured === "string" ? configured.trim() : JSON.stringify(configured) ?? "non-string";
        envSlot = named !== "" ? named : defaultSlot;
        read.architecture_proposal = readProposal(specText);
        read.infra_profile = readProfile(root, config);
        read.compose_file = readCompose(root);
        read.binding_manifest = readManifest(root);
        return classifyEnvironment(envSlot, defaultSlot, read);
    }
    catch {
        return { state: "unknown", env_slot: envSlot, sources: read };
    }
}
function environmentNotice(environment, judgedCount, withheldCount) {
    const counts = `criteria to judge: ${judgedCount}; withheld from the builder: ${withheldCount}`;
    const tail = withheldCount > 0
        ? " The withheld ones would be checked by neither the builder nor the holdout. If you decline, they stay in the builder's acceptance checks."
        : "";
    if (environment.state === "none") {
        return "Nothing in this checkout can be stood up for the holdout: the spec has no architecture proposal, and there is no infra profile, compose file or binding manifest. " +
            `If you accept, the holdout is expected to judge nothing (${counts}).${tail}`;
    }
    const values = SOURCE_NAMES.map((name) => environment.sources[name]);
    const defaultSlot = DEFAULTS[ENV_SLOT_KEY] ?? "";
    if (environment.state === "unknown" && environment.env_slot === defaultSlot &&
        !values.includes("present") && !values.includes("unread") && values.includes("unusable")) {
        const names = SOURCE_NAMES.filter((name) => environment.sources[name] === "unusable").map((name) => SOURCE_LABELS[name]);
        return `An environment source was found in this checkout but could not be used (${names.join(", ")}). ` +
            `If you accept, the holdout may judge nothing (${counts}).${tail}`;
    }
    return null;
}
