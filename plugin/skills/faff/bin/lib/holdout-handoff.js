"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.HOLDOUT_RECEIPT_SPEC = exports.HOLDOUT_OFFER_SPEC = exports.HOLDOUT_CRITERIA_SPEC = void 0;
exports.cmdHoldoutCriteria = cmdHoldoutCriteria;
exports.cmdHoldoutOffer = cmdHoldoutOffer;
exports.cmdHoldoutReceipt = cmdHoldoutReceipt;
// === region:factory — project evaluator criteria and read the writer's existing receipt ===
const argv = require("./argv");
const fs = require("node:fs");
const path = require("node:path");
const { findRoot, readLedger, writeOwnerOnlyJson } = require("./shared-infra");
const writer = require("./holdout-record");
const environmentModule = require("./holdout-environment");
const contract = require("./contract-defs-evidence");
const criteriaUsage = "usage: faff holdout criteria --spec FILE [--counts]";
exports.HOLDOUT_CRITERIA_SPEC = { flags: { "--spec": { arity: 1 }, "--counts": { arity: 0 } } };
function cmdHoldoutCriteria(args, classify) {
    const { values, errors } = argv.parseArgs(args, exports.HOLDOUT_CRITERIA_SPEC);
    if (errors.length || !values["--spec"] || values["--spec"] === "-")
        return argv.usageError(errors, criteriaUsage);
    try {
        const source = fs.readFileSync(values["--spec"], "utf8");
        const { criteria, judged_count, integration_count, delegated_count } = classify(source);
        const result = values["--counts"] ? { judged_count, integration_count, delegated_count } : {
            criteria: criteria.filter((row) => row.verification_tier === "running-stack")
                .map(({ id, text, class: kind, holdout }) => ({
                id, text, class: kind, holdout,
                ...(kind === "prose" ? {
                    verdict: "needs-human", evidence_present: false,
                    reason: "prose scenario: no machine check and no delegate verifier", reason_code: "human-only",
                } : {}),
            })),
        };
        process.stdout.write(JSON.stringify(result) + "\n");
        return 0;
    }
    catch {
        process.stderr.write("faff holdout criteria: could not read or classify the full spec\n");
        return 2;
    }
}
const offerUsage = "usage: faff holdout offer --spec FILE --issue ID --run-dir DIR --mode interactive|autonomous [--holdout] [--answer yes|no]";
exports.HOLDOUT_OFFER_SPEC = { flags: {
        "--spec": { arity: 1 }, "--issue": { arity: 1 }, "--run-dir": { arity: 1 }, "--mode": { arity: 1 },
        "--holdout": { arity: 0 }, "--answer": { arity: 1 },
    } };
const OFFER_QUESTION = "Run the code-blind holdout after build completes? (y/n)";
const NEXT_WITH_NOTICE = "Show the operator the notice, then the question, and stop. Only pass --answer with their explicit reply.";
const NEXT_WITHOUT_NOTICE = "Put the question to the operator and stop. Only pass --answer with their explicit reply.";
function cmdHoldoutOffer(args, classify, resolveRunDir) {
    const { values, errors } = argv.parseArgs(args, exports.HOLDOUT_OFFER_SPEC);
    const { "--issue": issue, "--spec": spec, "--mode": mode, "--answer": answer, "--run-dir": dir } = values;
    if (errors.length || !writer.isSafeHoldoutKey(issue) || !spec || spec === "-" || !dir ||
        !["autonomous", "interactive"].includes(mode) ||
        (answer !== undefined && (mode !== "interactive" || !["yes", "no"].includes(answer)))) {
        return argv.usageError(errors, offerUsage);
    }
    try {
        const root = findRoot();
        const runDir = resolveRunDir(root, dir);
        if (!runDir)
            throw new Error("unavailable run");
        const ledger = readLedger(runDir);
        if (!ledger || typeof ledger !== "object" || !("level" in ledger))
            throw new Error("unavailable ledger");
        const file = writer.resolveContained(runDir, path.join(issue, "holdout-offer.json"));
        if (!file)
            throw new Error("unavailable marker");
        const source = fs.readFileSync(spec);
        const specText = source.toString("utf8");
        const { judged_count, integration_count, delegated_count, holdout_counts } = classify(specText);
        const counts = { judged_count, integration_count, delegated_count };
        const withheld_count = holdout_counts.holdout;
        const config = require("./config-core").loadConfig(root)[0];
        const environment = environmentModule.readEnvironmentSources(root, specText, config);
        const notice = environmentModule.environmentNotice(environment, judged_count, withheld_count);
        const posture = require("./config-resolve").verificationPosture(ledger, config, values);
        const attended = mode === "interactive";
        let decision = "skip";
        if (judged_count > 0) {
            if (!attended)
                decision = posture.unattended ? "auto" : "skip";
            else if (answer !== undefined)
                decision = answer === "yes" ? "accept" : "decline";
            else if (posture.legs.holdout)
                decision = "accept";
            else {
                process.stdout.write(JSON.stringify({
                    action: "ask", question: OFFER_QUESTION, ...(notice === null ? {} : { notice }),
                    next: notice === null ? NEXT_WITHOUT_NOTICE : NEXT_WITH_NOTICE, ...counts, withheld_count, environment,
                }) + "\n");
                return 0;
            }
        }
        const marker = { issue, source_sha256: require("node:crypto").createHash("sha256").update(source).digest("hex"), decision, attended, ...counts, withheld_count, environment, decided_at: new Date().toISOString() };
        fs.mkdirSync(path.dirname(file), { recursive: true });
        writeOwnerOnlyJson(file, marker);
        const shown = decision === "accept" && notice !== null ? { notice } : {};
        process.stdout.write(JSON.stringify({ action: "recorded", ...marker, ...shown }) + "\n");
        return 0;
    }
    catch {
        process.stderr.write("faff holdout offer: could not read the full spec and run, or write the offer marker\n");
        return 2;
    }
}
const receiptUsage = "usage: faff holdout receipt --key KEY --run-dir DIR --writer-exit CODE [--caged] [--root DIR]";
exports.HOLDOUT_RECEIPT_SPEC = { flags: {
        "--key": { arity: 1 }, "--run-dir": { arity: 1 }, "--writer-exit": { arity: 1 }, "--caged": { arity: 0 }, "--root": { arity: 1 },
    } };
function failed(reason) {
    process.stdout.write(JSON.stringify({ aggregate: "needs-human", reason }) + "\n");
    return 1;
}
function cmdHoldoutReceipt(args, resolveRunDir, boundary) {
    const { values, errors } = argv.parseArgs(args, exports.HOLDOUT_RECEIPT_SPEC);
    if (errors.length)
        return argv.usageError(errors, receiptUsage);
    const key = values["--key"];
    const suppliedDir = values["--run-dir"];
    const exit = values["--writer-exit"];
    if (!writer.isSafeHoldoutKey(key) || !suppliedDir || typeof exit !== "string" || !/^\d+$/.test(exit)) {
        process.stderr.write(receiptUsage + "\n");
        return 2;
    }
    if (Number(exit) !== 0)
        return failed("writer-failed");
    try {
        const root = values["--root"] ?? findRoot();
        const runDir = resolveRunDir(root, suppliedDir);
        if (runDir === null || !fs.statSync(runDir, { throwIfNoEntry: false })?.isDirectory())
            return failed("run-unavailable");
        const intent = boundary(runDir);
        if (intent.dispatch === "indeterminate")
            return failed("invalid-lane-boundary");
        const store = writer.resolveContained(path.join(root, ".faff", "holdout"), `${key}.json`);
        if (store === null)
            return failed("record-unavailable");
        const storeBytes = fs.readFileSync(store);
        const requireSpawnerAttested = values["--caged"] === true || intent.cage;
        if (requireSpawnerAttested) {
            const record = writer.resolveContained(runDir, path.join(key, "holdout.json"));
            if (record === null)
                return failed("record-unavailable");
            if (!storeBytes.equals(fs.readFileSync(record)))
                return failed("record-copies-differ");
        }
        const doc = JSON.parse(storeBytes.toString("utf8"));
        if (!doc || typeof doc !== "object" || !("issue" in doc) || doc.issue !== key) {
            return failed("record-key-mismatch");
        }
        const { contractData } = contract.contractHoldoutVerdict(doc, { requireSpawnerAttested });
        if (!contractData || contractData.violations.length !== 0)
            return failed("record-refused");
        process.stdout.write(JSON.stringify({ aggregate: contractData.aggregate, spawner_attested: contractData.spawner_attested === true }) + "\n");
        return 0;
    }
    catch {
        return failed("record-unavailable");
    }
}
