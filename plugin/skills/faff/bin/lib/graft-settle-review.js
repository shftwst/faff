"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.SETTLE_REVIEW_USAGE = void 0;
exports.cmdGraftSettleReview = cmdGraftSettleReview;
// === region:factory — graft-settle-review — validate a settled return before recording evidence ===
const node_fs_1 = require("node:fs");
const node_path_1 = require("node:path");
const { withFileLock } = require("./fs-lock");
const { parseArgs, usageError } = require("./argv");
const { reviewVerdictInput } = require("./review-vocab");
const { contractReviewVerdict } = require("./contract-defs-review");
const { runWriter, recordReviewRound, writeCollatedReviewVerdict, WriterFault, SchemaUnavailable } = require("./evidence");
const label = "faff graft settle-review";
exports.SETTLE_REVIEW_USAGE = "usage: faff graft settle-review --run-dir DIR --issue ID --round N < verdict.json";
// Only settled review outside dialogue comes here. Dialogue and judge receipts have their own
// recorders. Never let a malformed input become the contract's fallback signal.
function outsideDialogue(input, secrets) {
    if (input === null || typeof input !== "object" || Array.isArray(input))
        return false;
    if ("receipt" in input || "author_replies" in input || "admitted_by" in input)
        return false;
    if (!("escalated_criticals" in input))
        return true;
    if (!Array.isArray(input.escalated_criticals))
        return false;
    if (!input.escalated_criticals.length)
        return true;
    return require("./build-review-round").canParkWithoutDialogue(input, secrets);
}
function cmdGraftSettleReview(args) {
    if (args.length === 1 && args[0] === "--help") {
        console.log(exports.SETTLE_REVIEW_USAGE + "\nOutside dialogue, supply one review-verdict fence or JSON. Start at round 1."
            + "\nA pass with an unsettled finding exits 1 and records nothing: settle each named finding and send the settled verdict with the same round number."
            + "\nRetry exits 2 and 3 unchanged, with the same input and round.");
        return 0;
    }
    const { values, errors } = parseArgs(args, { flags: {
            "--run-dir": { arity: 1 }, "--issue": { arity: 1 }, "--round": { arity: 1 },
        }, positionals: { max: 0 } });
    if (errors.length)
        return usageError(errors, exports.SETTLE_REVIEW_USAGE);
    const dir = values["--run-dir"], issue = values["--issue"], number = values["--round"];
    const round = Number(number);
    if (!dir || !issue || !/^[1-9]\d*$/.test(number) || !Number.isSafeInteger(round)) {
        console.error(exports.SETTLE_REVIEW_USAGE);
        return 2;
    }
    let recorded = false;
    const status = runWriter(label, values, (secrets) => {
        let text;
        try {
            text = reviewVerdictInput((0, node_fs_1.readFileSync)(0, "utf8"));
        }
        catch {
            throw new WriterFault("could not read the reviewer input");
        }
        let input;
        try {
            input = JSON.parse(text);
        }
        catch {
            return { refused: ["expected one review-verdict fence or JSON object"] };
        }
        if (!outsideDialogue(input, secrets))
            return { refused: ["expected an ordinary review verdict outside dialogue"] };
        const verdict = contractReviewVerdict(input).contractData;
        if (!verdict?.conformant || verdict.signal !== input.signal) {
            return { refused: ["invalid review-verdict contract"] };
        }
        const signal = verdict.signal;
        if (signal === "unavailable") {
            return { written: JSON.stringify({ signal, recorded_round: null, terminal: false }) };
        }
        // runWriter has checked both path arguments. Serialise the two writes
        // per issue, and pin the round across retries after a lost response.
        try {
            return withFileLock((0, node_path_1.join)(dir, `settle-review-${issue}.lock`), () => {
                const result = recordReviewRound(dir, issue, text, secrets, undefined, { round, latest: true });
                if (result.refused)
                    return result;
                recorded = true;
                const terminal = signal === "pass" || signal === "needs-human";
                if (!terminal)
                    return { written: JSON.stringify({ signal, recorded_round: round, terminal }), warnings: result.warnings };
                const final = writeCollatedReviewVerdict(dir, issue, secrets, { recordedRound: round });
                if (final.refused)
                    return { ...final, warnings: result.warnings };
                const { rounds_total, findings_count, resolved_count } = final.summary;
                const receipt = { signal, recorded_round: round, terminal, rounds_total, findings_count, resolved_count };
                return { written: JSON.stringify(receipt), warnings: result.warnings };
            }, { code: "SETTLEMENT_BUSY", label: "review settlement" });
        }
        catch (error) {
            if (error instanceof WriterFault || error instanceof SchemaUnavailable)
                throw error;
            throw new WriterFault("could not lock or inspect the review evidence");
        }
    });
    if (status && recorded) {
        console.error(`${label}: round ${round} recorded, verdict incomplete. Retry the same input and round.`);
        return 3;
    }
    return status;
}
