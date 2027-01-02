"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.RECORD_CRITERIA_USAGE = exports.VERIFY_BUILD_USAGE = void 0;
exports.cmdGraftVerifyBuild = cmdGraftVerifyBuild;
exports.cmdRecordCriteria = cmdRecordCriteria;
// === region:factory — graft-verify-build — bundled gates through the first AC decision ===
const path = require("node:path");
const argv = require("./argv");
const { cmdGates } = require("./gates-cli");
const { criterionTextSha256, holdsForbiddenCharacter } = require("./ac-exception");
const { defaultDeps, ISSUE_RE, runSpecVerify } = require("./spec-commit");
exports.VERIFY_BUILD_USAGE = "usage: faff graft verify-build --worktree DIR --issue ID --spec FILE [--run-dir DIR] [--delivery ID]";
const SPEC = { flags: {
        "--worktree": { arity: 1 }, "--issue": { arity: 1 }, "--spec": { arity: 1 }, "--run-dir": { arity: 1 }, "--delivery": { arity: 1 },
    }, positionals: { max: 0 } };
async function cmdGraftVerifyBuild(args) {
    const { values, errors } = argv.parseArgs(args, SPEC);
    if (errors.length)
        return argv.usageError(errors, exports.VERIFY_BUILD_USAGE);
    if (!values["--worktree"] || !values["--spec"] || values["--run-dir"] === "" || !ISSUE_RE.test(values["--issue"] ?? "")) {
        process.stderr.write(exports.VERIFY_BUILD_USAGE + "\n");
        return 2;
    }
    const worktree = path.resolve(values["--worktree"]);
    const specPath = path.resolve(values["--spec"]);
    const runDir = values["--run-dir"] ? path.resolve(values["--run-dir"]) : null;
    const issue = values["--issue"];
    const gateArgs = ["run", "--json", "--resume", "--root", worktree];
    if (runDir)
        gateArgs.push("--run-dir", runDir, "--unit", issue);
    return cmdGates(gateArgs, (gate) => {
        const emit = (action, code, fields = {}) => {
            process.stdout.write(JSON.stringify({ action, gate, ...fields }) + "\n");
            return code;
        };
        if (gate.receipt.signal !== "pass") {
            return emit(gate.receipt.signal === "fail" ? "fix-gates" : "needs-human", 1);
        }
        const hasRunner = gate.discovery !== "none";
        let spec;
        try {
            spec = runSpecVerify({ worktree, issue, specPath, runDir, deliveryId: values["--delivery"], includeCriteria: hasRunner }, defaultDeps());
        }
        catch (error) {
            const reason = error instanceof Error ? error.message : String(error);
            spec = { issue, token: "errored", reason: "unexpected: " + reason };
        }
        if (spec.token !== "verified")
            return emit("refuse-spec", spec.token === "mismatch" ? 1 : 2, { spec });
        if (!hasRunner)
            return emit("needs-human", 1, { reason: "no-ac-runner", spec });
        return emit("verify-criteria", 0, { spec });
    });
}
exports.RECORD_CRITERIA_USAGE = "usage: faff graft record-criteria --worktree DIR --issue ID --spec FILE --run-dir DIR --builder-sha SHA256 [--pr-body FILE] [--delivery ID] [--require-verified] < JSON array of {ac_id, verified: string (observation), passed: boolean, verifications: [method, ...], exception?: {justification, built_instead}}";
const RECORD_SPEC = { ...SPEC, flags: { ...SPEC.flags, "--builder-sha": { arity: 1 }, "--pr-body": { arity: 1 }, "--require-verified": { arity: 0 } } };
function isPlainRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
function exceptionInputRefusal(row) {
    if (!Object.hasOwn(row, "exception"))
        return null;
    const exception = row.exception;
    if (!isPlainRecord(exception))
        return EXCEPTION_SHAPE_REFUSAL;
    const keys = Object.keys(exception);
    const { justification, built_instead: builtInstead } = exception;
    if (keys.length !== 2 || typeof justification !== "string" || !/\S/.test(justification) ||
        typeof builtInstead !== "string" || !/\S/.test(builtInstead))
        return EXCEPTION_SHAPE_REFUSAL;
    if (holdsForbiddenCharacter(justification) || holdsForbiddenCharacter(builtInstead))
        return "exception text holds a control or bidirectional character";
    if (row.passed || row.outcome === "passed")
        return "an excepted criterion stays unmet; record passed false";
    return null;
}
const EXCEPTION_SHAPE_REFUSAL = "an exception needs justification and built_instead, each with visible text";
function cmdRecordCriteria(args) {
    const { values, errors } = argv.parseArgs(args, RECORD_SPEC);
    if (errors.length)
        return argv.usageError(errors, exports.RECORD_CRITERIA_USAGE);
    const issue = values["--issue"];
    if (!ISSUE_RE.test(issue ?? "") || !values["--spec"] || !values["--worktree"] ||
        !values["--run-dir"] || !/^[a-f0-9]{64}$/.test(values["--builder-sha"] ?? "")) {
        process.stderr.write(exports.RECORD_CRITERIA_USAGE + "\n");
        return 2;
    }
    const fs = require("node:fs");
    const { runWriter, writeAcChecklist, writeEvidenceFile } = require("./evidence");
    let allMet = false;
    let excepted = 0;
    const status = runWriter("faff graft record-criteria", values, (secrets) => {
        const issueDir = path.join(values["--run-dir"], issue);
        try {
            if (fs.existsSync(issueDir) && fs.lstatSync(issueDir).isSymbolicLink())
                return { refused: ["issue evidence directory must not be a symbolic link"] };
            const previous = ["ac-checklist.json", "ac-tool-evidence.json"].filter(name => {
                try {
                    fs.lstatSync(path.join(issueDir, name));
                    return true;
                }
                catch (error) {
                    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT")
                        return false;
                    throw error;
                }
            });
            if (previous.length) {
                const history = path.join(issueDir, "grade-history");
                try {
                    if (fs.lstatSync(history).isSymbolicLink())
                        throw new Error("grade history must not be a symbolic link");
                }
                catch (error) {
                    if (!(error && typeof error === "object" && "code" in error && error.code === "ENOENT"))
                        throw error;
                }
                fs.mkdirSync(history, { recursive: true, mode: 0o700 });
                const snapshot = fs.mkdtempSync(path.join(history, "attempt-"));
                for (const name of previous)
                    fs.renameSync(path.join(issueDir, name), path.join(snapshot, name));
            }
        }
        catch {
            return { refused: ["prior criterion evidence could not be revoked"] };
        }
        let verified;
        try {
            verified = runSpecVerify({ worktree: path.resolve(values["--worktree"]), issue,
                specPath: values["--spec"], runDir: values["--run-dir"], deliveryId: values["--delivery"], includeCriteria: true }, defaultDeps());
        }
        catch {
            return { refused: ["could not verify builder spec"] };
        }
        if (verified.token !== "verified" || !verified.criteria || verified.builder_sha256 !== values["--builder-sha"]) {
            return { refused: ["builder spec no longer matches the graded revision"] };
        }
        let rows;
        try {
            rows = JSON.parse(fs.readFileSync(0, "utf8"));
        }
        catch {
            return { refused: ["expected a JSON array of grade rows"] };
        }
        if (!Array.isArray(rows) || rows.length !== verified.criteria.length)
            return { refused: ["expected one grade per DONE criterion"] };
        const grades = new Map();
        for (const row of rows) {
            let derivedUnverified = false;
            if (row?.assessment !== undefined) {
                try {
                    derivedUnverified = require("./verification-assessment").decideAssessment(row.assessment).status === "unverified";
                }
                catch (error) {
                    return { refused: [error instanceof Error ? error.message : String(error)] };
                }
            }
            if (!row || typeof row.ac_id !== "string" || grades.has(row.ac_id) || typeof row.passed !== "boolean" ||
                typeof row.verified !== "string" || !Array.isArray(row.verifications) || (!row.verifications.length && (row.passed || row.outcome !== "unverified" && !derivedUnverified))) {
                return { refused: ["each grade needs a unique ac_id, verified as a string describing the observed result, passed as a boolean, and verification methods (or outcome unverified with an empty array)"] };
            }
            const exceptionRefusal = exceptionInputRefusal(row);
            if (exceptionRefusal)
                return { refused: [exceptionRefusal] };
            grades.set(row.ac_id, row);
        }
        const criteria = [];
        const toolEntries = [];
        const { prepareToolEvidence } = require("./ac-tool-evidence");
        const { redactKnownSecrets } = require("./redact");
        for (const { ac_id, text, human_only } of verified.criteria) {
            const row = grades.get(ac_id);
            if (!row)
                return { refused: ["missing or mismatched criterion ID"] };
            grades.delete(ac_id);
            if (redactKnownSecrets(text, secrets) !== text)
                return { refused: ["a criterion's text contains a secret value; its digest cannot be recorded"] };
            const policy = require("./ac-verification-policy").criterionPolicy(text, human_only);
            if (policy.authoring_problem)
                return { refused: [policy.authoring_problem] };
            if (!human_only && row.verifications.some((method) => method?.kind === "human")) {
                return { refused: ["a machine-checkable criterion cannot become human QA; record the failed check or an unverified outcome"] };
            }
            if (row.outcome !== undefined && !["passed", "failed", "unverified"].includes(row.outcome))
                return { refused: ["outcome must be passed, failed or unverified"] };
            if (row.outcome !== undefined && row.passed !== (row.outcome === "passed"))
                return { refused: ["passed must agree with outcome"] };
            const assessmentApi = require("./verification-assessment");
            let assessment;
            if (row.assessment !== undefined) {
                try {
                    assessment = assessmentApi.parseAssessment(row.assessment);
                }
                catch (error) {
                    return { refused: [error instanceof Error ? error.message : String(error)] };
                }
                if (policy.approval_required && assessment.kind !== "approval")
                    return { refused: ["the source approval requirement cannot become QA or a machine-only check"] };
                const fault = assessmentApi.assessmentViolation({ ...row, human_only, assessment });
                if (fault)
                    return { refused: [fault] };
            }
            const methods = [];
            for (const method of row.verifications) {
                if (method?.kind === "tool") {
                    try {
                        const prepared = prepareToolEvidence({ issue, builderSha: verified.builder_sha256, acId: ac_id, verified: redactKnownSecrets(row.verified, secrets), passed: row.passed, method, issueDir });
                        toolEntries.push(prepared.entry);
                        methods.push(prepared.method);
                    }
                    catch (error) {
                        return { refused: [error instanceof Error ? error.message : "tool evidence could not be prepared"] };
                    }
                }
                else
                    methods.push(method);
            }
            if (policy.pr_content && row.passed) {
                if (!values["--pr-body"])
                    return { refused: ["passing PR-content criteria require --pr-body with the prepared narrative"] };
                try {
                    const pr = require("./pr-body");
                    const narrative = pr.sanitizePrBody(fs.readFileSync(values["--pr-body"], "utf8"), issue).trimEnd();
                    if (/^ {0,3}##[ \t]+Acceptance Criteria[ \t#]*$/im.test(narrative))
                        return { refused: ["the prepared narrative must omit the generated Acceptance Criteria section"] };
                    if (redactKnownSecrets(narrative, secrets) !== narrative)
                        return { refused: ["the prepared narrative contains a secret value"] };
                    const artifact = require("./pr-narrative-evidence").prNarrativeArtifact(issue, narrative);
                    writeEvidenceFile(issueDir, "pr-narrative.json", artifact);
                    const prepared = prepareToolEvidence({ issue, builderSha: verified.builder_sha256, acId: ac_id,
                        verified: redactKnownSecrets(row.verified, secrets), passed: true,
                        method: { kind: "tool", tool: "interaction", artifact: "pr-narrative.json", media_type: "application/json" }, issueDir });
                    toolEntries.push(prepared.entry);
                    methods.push(prepared.method);
                }
                catch {
                    return { refused: ["the prepared PR narrative could not be bound to its grade"] };
                }
            }
            if (human_only && (row.passed ? !methods.some(method => method?.kind === "tool") || methods.some(method => method?.kind === "human")
                : !methods.some(method => method?.kind === "tool") && (methods.length !== 1 || methods[0]?.kind !== "human"))) {
                return { refused: ["a human-verifiable criterion needs anchored tool evidence to pass, or an unchecked human verification"] };
            }
            criteria.push({ ac_id, human_only, ac: text, text_sha256: criterionTextSha256(text), ...(assessment ? { assessment } : {}),
                ...(row.exception ? { exception: { justification: row.exception.justification, built_instead: row.exception.built_instead, recorded_at: new Date().toISOString() } } : {}), verified: (row.outcome === "unverified" || (assessment && assessmentApi.decideAssessment(assessment).status === "unverified")) ? "Unverified: " + row.verified : row.verified, passed: row.passed, verifications: methods.length ? methods : null });
        }
        const input = criteria.length ? { all_verified: criteria.every(row => row.passed), criteria } : { all_verified: true };
        excepted = criteria.filter(row => "exception" in row).length;
        allMet = criteria.every(row => row.passed || "exception" in row);
        if (verified.delivery_id)
            Object.assign(input, { delivery_id: verified.delivery_id, delivery_scope_sha256: verified.delivery_scope_sha256 });
        if (toolEntries.length) {
            writeEvidenceFile(issueDir, "ac-tool-evidence.json", { schema_version: 1, issue, builder_sha256: verified.builder_sha256, entries: toolEntries });
        }
        else {
            try {
                fs.unlinkSync(path.join(issueDir, "ac-tool-evidence.json"));
            }
            catch (error) {
                if (!(error && typeof error === "object" && "code" in error && error.code === "ENOENT"))
                    throw error;
            }
        }
        return writeAcChecklist(values["--run-dir"], issue, JSON.stringify(input), secrets, { cwd: path.resolve(values["--worktree"]), headSha: "HEAD" });
    });
    // Preserve the writer's path and refusal codes. Only a successful save can
    // report a valid but incomplete checklist to a short-circuiting caller.
    if (status === 0 && values["--require-verified"] && !allMet) {
        process.stderr.write("faff graft record-criteria: checklist recorded with outstanding criteria\n");
        return 4;
    }
    if (status === 0 && excepted) {
        process.stderr.write(`faff graft record-criteria: ${excepted === 1 ? "1 criterion" : excepted + " criteria"} recorded unmet by exception\n`);
    }
    return status;
}
