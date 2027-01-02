"use strict";
// ===========================================================================
// === region:factory — spec-review-round — FAFF-1417: prep's post-dispatch spec-review sequence as one verb ===
//
// `faff spec-review round` runs what faff-prep's Spec-review gate did by hand after the
// `spec_review` occupant returned: window governance, locating the single verdict block, the
// write-before-pipe round record, the `spec-review-verdict` contract, the reject-approach route,
// churn, the appetite cap and the convergence yield, in that order. Each step calls the existing
// pure function in process, so no trigger, threshold or vocabulary is restated here. The routing
// is the pure `decideRound`, which returns one typed `action`; tracker writes, the park protocol,
// the judge and re-spec stay with the skill. Where the prose was silent the code takes the branch
// that parks or holds sooner.
// ===========================================================================
Object.defineProperty(exports, "__esModule", { value: true });
const prep_attach_ts_1 = require("./prep-attach.js");
const reviewed_attachment_ts_1 = require("./reviewed-attachment.js");
const fs = require("node:fs");
const path = require("node:path");
const windowApi = require("./spec-review-window");
const contractApi = require("./contract-defs-review");
const routeApi = require("./spec-review");
const churnApi = require("./spec-review-churn");
const convergenceApi = require("./spec-review-convergence");
const capApi = require("./spec-review-iteration-cap");
const configApi = require("./config-core");
const appetiteApi = require("./config-resolve");
const sharedInfra = require("./shared-infra");
const argvApi = require("./argv");
const readingApi = require("./answer-reading");
// --- Untyped-JSON helpers. ---
function isRecord(v) {
    return typeof v === "object" && v !== null && !Array.isArray(v);
}
function field(o, key) {
    return isRecord(o) ? Reflect.get(o, key) : undefined;
}
function str(v) {
    return typeof v === "string" ? v : undefined;
}
// FAFF-1463: a failed main-checkout probe passes through to the dispatch arm, which names git's message.
function isProbeFailure(e) {
    return e instanceof Error && e.message === "git-probe-failed";
}
function errText(e) {
    return e instanceof Error ? e.message : String(e);
}
function parseJson(text) {
    try {
        const v = JSON.parse(text);
        return v;
    }
    catch {
        return undefined;
    }
}
function isNonNegInt(v) {
    return typeof v === "number" && Number.isInteger(v) && v >= 0;
}
const ERROR_TEXT_LIMIT = 200;
// contractWarning(error, objections) -> the one-line `contract:` note for one piece of contract error
// text. An `objection[<i>]` or `objections[<i>]` reference in the text names that objection's lens,
// severity and the first 60 characters of its claim. The error text is cut at 200 characters, not 80, so
// the field it names is never cut off.
function contractWarning(error, objections) {
    const quote = readingApi.quoteReviewerText;
    const word = (v) => (typeof v === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(v) ? v : quote(v));
    const ref = /objections?\[(\d+)\]/.exec(error);
    const index = ref === null ? undefined : ref[1];
    const objection = index === undefined ? undefined : objections[parseInt(index, 10)];
    const text = quote(error, ERROR_TEXT_LIMIT);
    if (ref === null || !isRecord(objection))
        return `contract: ${text}`;
    const claim = str(field(objection, "claim")) ?? "";
    return `contract: ${ref[0]} (${word(field(objection, "lens"))}, ${word(field(objection, "severity"))}, ${quote([...claim].slice(0, 60).join(""))}) ${text}`;
}
// A fault the verb maps to exit 2 with `{action: "errored", reason}`.
class RoundFault extends Error {
}
// --- Vocabulary (§3, §4.3). ---
const SEVERITIES = ["blocker", "major", "minor"];
const LOOP_VERDICTS = ["revise", "reject-approach"];
const BLOCK_INFO = "faff-contract:spec-review-verdict";
const CAUSE = {
    contract2: "spec-review contract not satisfied (exit 2)",
    contract1: "spec-review contract not satisfied (exit 1)",
    route: "spec-review route failed (exit 2)",
    plot: "spec-review reject-approach (methodology at major or above) — needs /faff-plot re-slice",
};
const RETAIN = "spec-review: approve";
function objectionsOf(rec) {
    const o = field(rec, "objections");
    return Array.isArray(o) ? o : [];
}
function lensSeverity(o) {
    const lens = str(field(o, "lens"));
    const severity = str(field(o, "severity"));
    return lens !== undefined && severity !== undefined ? { lens, severity } : null;
}
function lensList(objections) {
    return objections.map(lensSeverity).filter((x) => x !== null).map((x) => `${x.lens}:${x.severity}`).join(", ");
}
// summarise(objections) -> the latest round's severities and lenses, so an interactive skill can
// apply the operator's rule without re-reading the records.
function summarise(objections) {
    const counts = { blocker: 0, major: 0, minor: 0 };
    const lenses = new Set();
    for (const o of objections) {
        const ls = lensSeverity(o);
        if (ls === null)
            continue;
        lenses.add(ls.lens);
        if (ls.severity === "blocker")
            counts.blocker++;
        else if (ls.severity === "major")
            counts.major++;
        else if (ls.severity === "minor")
            counts.minor++;
    }
    const max = SEVERITIES.find((s) => (s === "blocker" ? counts.blocker : s === "major" ? counts.major : counts.minor) > 0) ?? null;
    return { max_severity: max, counts, lenses: [...lenses].sort() };
}
// outagedLenses(record) -> the lenses of an `unavailable` record's objections that carry no
// `claim`: aggregate.mjs names a down lens as a bare {lens, severity}, while every gating
// objection from a served lens carries a claim.
function outagedLenses(record) {
    const out = new Set();
    for (const o of objectionsOf(record)) {
        const lens = str(field(o, "lens"));
        const claim = field(o, "claim");
        if (lens !== undefined && (claim === undefined || claim === null || claim === ""))
            out.add(lens);
    }
    return [...out].sort();
}
// outageAttempt(records, n, heldAtRound) -> the count of consecutive `unavailable` records ending
// at n, numbered above heldAtRound: the dispatches of this round that came back unavailable.
function outageAttempt(records, n, heldAtRound) {
    let attempt = 0;
    for (let k = n; k > heldAtRound; k--) {
        if (str(field(records.get(k), "verdict")) !== "unavailable")
            break;
        attempt++;
    }
    return attempt;
}
function capUsed(records, from, n, ratified) {
    let used = 0;
    for (let k = Math.max(1, from); k <= n; k++) {
        const v = str(field(records.get(k), "verdict"));
        if (v !== undefined && LOOP_VERDICTS.includes(v) && !ratified.has(k))
            used++;
    }
    return used;
}
function decideRound(i) {
    const used = capUsed(i.records, i.capFrom, i.n, i.ratified);
    const cap = { limit: i.capLimit, used, from_round: i.capFrom, reached: used >= i.capLimit, yielded: false };
    const base = { action: "", cause: null, carried_design_objections: [], outaged_lenses: [], attempt: null, retry_limit: null, churn: null, convergence: null, retain: null, cap };
    const curr = i.records.get(i.n);
    const verdict = str(field(i.contractData, "verdict"));
    const objections = objectionsOf(i.contractData);
    const wouldPark = (cause, extra) => ({
        ...base, ...extra, action: i.mode === "autonomous" && (i.level === "L3" || i.level === "L4") ? "judge" : "park", cause,
    });
    if (verdict === "approve")
        return { ...base, action: "approve", retain: RETAIN };
    if (verdict === "needs-human")
        return { ...base, action: "park", cause: `spec-review needs-human — ${lensList(objections)}` };
    if (verdict === "unavailable") {
        const outaged = outagedLenses(curr);
        if (i.mode === "interactive")
            return { ...base, action: "surface-outage", outaged_lenses: outaged };
        const attempt = outageAttempt(i.records, i.n, i.heldAtRound);
        return { ...base, action: attempt <= i.retryLimit ? "retry-outage" : "hold-outage", outaged_lenses: outaged, attempt, retry_limit: i.retryLimit };
    }
    if (verdict === "reject-approach") {
        const r = routeApi.routeRejectApproach(i.contractData);
        if (r.error !== undefined)
            return { ...base, action: "park", cause: CAUSE.route };
        if (str(field(r.route, "destination")) === "plot") {
            const carriedRaw = field(r.route, "carried_design_objections");
            const carried = (Array.isArray(carriedRaw) ? carriedRaw : []).map(lensSeverity).filter((x) => x !== null);
            if (i.mode === "autonomous" && i.level === "L4")
                return { ...base, action: "re-slice", carried_design_objections: carried };
            const cause = carried.length ? `${CAUSE.plot}; design-lens objections carried: ${carried.map((c) => `${c.lens}:${c.severity}`).join(", ")}` : CAUSE.plot;
            return { ...base, action: "park", cause, carried_design_objections: carried };
        }
    }
    // revise, or a prep-destined reject-approach: the bounded loop.
    const earlier = [];
    for (let k = Math.max(1, i.windowStart); k <= i.n - 1; k++) {
        if (i.records.has(k))
            earlier.push({ round: k, record: i.records.get(k) });
    }
    let churn = null;
    const last = earlier[earlier.length - 1];
    if (last !== undefined) {
        churn = churnApi.detectSpecReviewChurnInWindow(earlier, curr);
        if (field(churn, "churn") === true) {
            const lenses = field(churn, "parking_lenses");
            const named = Array.isArray(lenses) ? lenses.filter((l) => typeof l === "string").join(", ") : "";
            return wouldPark(`spec-review churn detected — new objecting lens(es) since round ${last.round}: ${named}`, { churn });
        }
    }
    if (used < i.capLimit)
        return { ...base, action: "fix-and-rerun", churn };
    const window = [];
    for (let k = Math.max(1, i.windowStart); k <= i.n; k++)
        if (i.records.has(k))
            window.push(i.records.get(k));
    const convergence = convergenceApi.detectSpecReviewConvergence(window);
    if (field(convergence, "converging") === true)
        return { ...base, action: "fix-and-rerun", churn, convergence, cap: { ...cap, yielded: true } };
    return wouldPark(`spec-review loop cap reached — ${verdict ?? "unknown"}`, { churn, convergence });
}
// --- Disk reads. ---
function readJsonFile(p) {
    let raw;
    try {
        raw = fs.readFileSync(p, "utf8");
    }
    catch (e) {
        return field(e, "code") === "ENOENT" ? { absent: true } : { bad: errText(e) };
    }
    const v = parseJson(raw);
    return v === undefined ? { bad: `${p} is not valid JSON` } : { value: v };
}
function writeJsonAtomic(p, value) {
    const tmp = `${p}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`);
    fs.renameSync(tmp, p);
}
// readRecords(dir) -> every round-<k>.json on disk; a present-but-unparseable record is a fault.
function readRecords(dir) {
    const out = new Map();
    let files;
    try {
        files = convergenceApi.roundFilesInDir(dir);
    }
    catch {
        return out;
    }
    for (const f of files) {
        const r = churnApi.readRoundRecord(f.path);
        if (r.malformed !== undefined)
            throw new RoundFault(`${f.path} is not valid JSON (${r.malformed})`);
        if (r.missing === true)
            throw new RoundFault(`${f.path} could not be read`);
        out.set(f.n, r.record);
    }
    return out;
}
const SIDECAR = {
    decision: (n) => `decision-${n}.json`,
    ratified: (n) => `ratified-${n}.json`,
    capReset: "cap-reset.json",
};
function numberedFiles(dir, re) {
    let names;
    try {
        names = fs.readdirSync(dir);
    }
    catch {
        return [];
    }
    const out = [];
    for (const name of names) {
        const m = re.exec(name);
        const g = m ? m[1] : undefined;
        if (g !== undefined)
            out.push(parseInt(g, 10));
    }
    return out.sort((a, b) => a - b);
}
function readCapFrom(dir) {
    const r = readJsonFile(path.join(dir, SIDECAR.capReset));
    if (r.absent === true)
        return 1;
    const from = field(r.value, "from_round");
    if (r.bad !== undefined || typeof from !== "number" || !Number.isInteger(from) || from < 1)
        throw new RoundFault(`${SIDECAR.capReset} is unreadable or has no integer from_round`);
    return from;
}
// The hold store's held_at_round, or 0. A missing or unreadable store reads 0 here: the hold
// verb itself parks a corrupt store before it could change any counter.
function readHeldAtRound(root, issue) {
    const r = readJsonFile(path.join(root, ".faff", "resume", issue, "spec-review-hold.json"));
    const h = field(r.value, "held_at_round");
    return isNonNegInt(h) ? h : 0;
}
// The run level as a whitelist: only the exact strings L3 and L4 count.
function readLevel(runDir) {
    if (runDir === null || runDir === "")
        return null;
    const lv = field(readJsonFile(path.join(runDir, "run-ledger.json")).value, "level");
    return lv === "L3" || lv === "L4" ? lv : null;
}
// namedRunDir(flag) -> the run dir a call names: a non-empty --run-dir, else a non-empty
// $FAFF_RUN_DIR, else null. An empty string names nothing, so `--run-dir ""` cannot mask the env.
function namedRunDir(flag) {
    const f = str(flag);
    if (f !== undefined && f !== "")
        return f;
    const e = process.env["FAFF_RUN_DIR"];
    return e !== undefined && e !== "" ? e : null;
}
// refuseUnderRun(what, runDir) -> throws when any run is named. --open-window and
// --mark-ratified lift a termination bound and stand for a present human (prep's "human unpark"
// and ratify), and interactive prep runs with no run dir by design; so a named run dir refuses at
// any level, and so does one whose ledger cannot be read.
function refuseUnderRun(what, runDir) {
    if (runDir === null)
        return;
    const r = readJsonFile(path.join(runDir, "run-ledger.json"));
    const lv = field(r.value, "level");
    const state = r.value !== undefined ? `run ${runDir} (level ${typeof lv === "string" ? lv : "unset"})` : `run dir ${runDir}, whose ledger cannot be read`;
    throw new RoundFault(`${what} is refused under ${state}: only a present human with no run in flight does this`);
}
// resolvedAppetite(root) -> the appetite exactly as `faff config get appetite` resolves it:
// FAFF_APPETITE, then a live L4 run forcing `full`, then config, then the default.
function resolvedAppetite(root) {
    let data;
    try {
        data = configApi.loadConfig(root)[0];
    }
    catch (e) {
        if (isProbeFailure(e))
            throw e;
        throw new RoundFault(`config unreadable: ${errText(e)}`);
    }
    const v = appetiteApi.resolveAppetite(data, process.env);
    return typeof v === "string" ? v : String(v);
}
function capFor(appetite) {
    const r = capApi.resolveReviewIterationCap(appetite);
    if (r.error !== undefined || r.cap === undefined)
        throw new RoundFault(r.error ?? "appetite did not resolve");
    return r.cap;
}
// configValue(root, key) -> the dotted key from .faff/config.yaml, else the registry default.
function configValue(root, key) {
    let data;
    try {
        data = configApi.loadConfig(root)[0];
    }
    catch (e) {
        if (isProbeFailure(e))
            throw e;
        throw new RoundFault(`config unreadable: ${errText(e)}`);
    }
    let cur = data;
    for (const part of key.split("."))
        cur = field(cur, part);
    if (typeof cur === "string" || typeof cur === "number" || typeof cur === "boolean")
        return String(cur);
    return configApi.DEFAULTS[key];
}
function parseLimit(raw, name) {
    if (raw === undefined || !/^\d+$/.test(raw.trim()))
        throw new RoundFault(`${name} is not an integer >= 0 (got ${JSON.stringify(raw ?? null)})`);
    return parseInt(raw.trim(), 10);
}
// verdictBlocks(text) -> the bodies of every fenced faff-contract:spec-review-verdict block.
function verdictBlocks(text) {
    const blocks = [];
    let open = null;
    let body = null;
    for (const raw of text.split("\n")) {
        const line = raw.replace(/\r$/, "");
        const m = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
        const fence = m ? m[1] : undefined;
        const info = m ? m[2] : undefined;
        if (open !== null) {
            if (fence !== undefined && fence[0] === open[0] && fence.length >= open.length && (info ?? "").trim() === "") {
                if (body !== null)
                    blocks.push(body.join("\n"));
                open = null;
                body = null;
            }
            else if (body !== null)
                body.push(line);
        }
        else if (fence !== undefined) {
            open = fence;
            body = (info ?? "").trim() === BLOCK_INFO ? [] : null;
        }
    }
    return blocks;
}
const realDeps = () => ({ govern: windowApi.govern });
// Hold only across short local receipt/decision writes, never a provider wait.
function withRoundLock(dir, fn) {
    fs.mkdirSync(dir, { recursive: true });
    return require("./fs-lock").withFileLock(path.join(dir, "spec-review-round.lock"), fn);
}
function runRound(o, deps = realDeps()) {
    try {
        fs.mkdirSync(o.dir, { recursive: true });
    }
    catch (e) {
        throw new RoundFault(`scratch dir ${o.dir} cannot be created: ${errText(e)}`);
    }
    const n = windowApi.nextRoundNumber(o.dir);
    let windowStart;
    try {
        windowStart = windowApi.readWindowStart(o.dir);
    }
    catch (e) {
        throw new RoundFault(errText(e));
    }
    if (o.occupant === "adversarial" && o.served === null)
        throw new RoundFault("--occupant adversarial requires --served any|none");
    if (o.occupant === "single-pass" && o.served !== null)
        throw new RoundFault("--occupant single-pass takes no --served");
    if (o.occupant === "single-pass" && fs.existsSync(path.join(o.dir, `served-${n}.json`)))
        throw new RoundFault(`--occupant single-pass but served-${n}.json is present: this round was adversarial`);
    // The ceilings: the resolved values, which a flag may lower; under a run a flag may never raise them.
    const underRun = o.runDir !== null && o.runDir !== "";
    const resolvedCap = capFor(resolvedAppetite(o.root));
    let capLimit = resolvedCap;
    if (o.appetite !== null) {
        capLimit = capFor(o.appetite);
        if (underRun && capLimit > resolvedCap)
            throw new RoundFault(`--appetite ${o.appetite} (cap ${capLimit}) raises the resolved cap ${resolvedCap} under a run; a flag may only lower it`);
    }
    let retryLimit;
    if (o.retryLimit === null)
        retryLimit = parseLimit(configValue(o.root, "prep.spec_review_outage_retry_limit"), "prep.spec_review_outage_retry_limit");
    else {
        retryLimit = o.retryLimit;
        if (underRun) {
            const configured = parseLimit(configValue(o.root, "prep.spec_review_outage_retry_limit"), "prep.spec_review_outage_retry_limit");
            if (retryLimit > configured)
                throw new RoundFault(`--retry-limit ${retryLimit} raises the configured ${configured} under a run; a flag may only lower it`);
        }
    }
    const capLimitRes = { cap: capLimit };
    const level = readLevel(o.runDir);
    const warnings = [...(o.extraWarnings ?? [])];
    // 3. Window governance, adversarial occupant only.
    let governance = null;
    if (o.occupant === "adversarial") {
        const g = deps.govern(o.dir, n, o.served === "any" ? "any-served" : "no-lens");
        if (isRecord(g.result)) {
            const ws = field(g.result, "window_start");
            windowStart = typeof ws === "number" && Number.isInteger(ws) ? ws : n;
            const anomaly = field(g.result, "anomaly");
            governance = { action: field(g.result, "action"), window_start: windowStart };
            if (anomaly !== null && anomaly !== undefined)
                governance.anomaly = anomaly;
            if (g.code !== 0) {
                windowStart = n; // a governance fault never compares across a boundary it cannot prove (P5)
                governance.window_start = n;
                warnings.push(`govern-fault: ${String(anomaly ?? g.detail ?? "exit 2")}`);
            }
            else if (anomaly !== null && anomaly !== undefined) {
                const reason = str(field(readJsonFile(path.join(o.dir, "pin-capture.json")).value, "reason"));
                warnings.push(`govern-anomaly: ${String(field(g.result, "action"))} ${String(anomaly)}${reason === undefined ? "" : ` (pin-capture: ${reason})`}`);
            }
        }
        else {
            windowStart = n;
            warnings.push(`govern-fault: ${g.detail ?? `exit ${g.code}`}`);
        }
        const rec = readJsonFile(path.join(o.dir, `governance-${n}.json`));
        if (rec.value === undefined) {
            windowStart = n;
            warnings.push("govern-record-missing");
        }
    }
    const capFrom = readCapFrom(o.dir);
    const ratified = new Set(numberedFiles(o.dir, /^ratified-(\d+)\.json$/));
    const heldAtRound = readHeldAtRound(o.root, o.issue);
    let records = readRecords(o.dir);
    const finish = (verdict, objections, d) => {
        const result = {
            action: d.action, round: n, window_start: windowStart, verdict, cause: d.cause,
            carried_design_objections: d.carried_design_objections, outaged_lenses: d.outaged_lenses,
            attempt: d.attempt, retry_limit: d.retry_limit, cap: d.cap, churn: d.churn, convergence: d.convergence,
            governance, summary: summarise(objections), level, retain: d.retain, warnings,
        };
        if (d.action === "approve" && o.reviewedSha) {
            result.attachment = (0, reviewed_attachment_ts_1.prepareApprovedAttachment)(o, result, o.reviewedSha, records);
        }
        if (o.retryEntries)
            result.retry_entries = o.retryEntries;
        writeJsonAtomic(path.join(o.dir, SIDECAR.decision(n)), result);
        if (result.attachment?.status === "prepared") {
            const staged = (0, prep_attach_ts_1.stageOnApproval)(o.root, o.issue, result.attachment.spec_path, result.attachment.mode === "git-only");
            if (staged !== undefined)
                result.staged_attachment = staged;
        }
        return result;
    };
    const parkEarly = (verdict, objections, cause) => {
        const used = capUsed(records, capFrom, n, ratified);
        const cap = { limit: capLimitRes.cap ?? 0, used, from_round: capFrom, reached: used >= (capLimitRes.cap ?? 0), yielded: false };
        return finish(verdict, objections, { action: "park", cause, carried_design_objections: [], outaged_lenses: [], attempt: null, retry_limit: null, churn: null, convergence: null, retain: null, cap });
    };
    // A round that ran leaves a record even when the contract refuses it.
    const rejectRound = (verdict, objections, cause, errors, written) => {
        writeJsonAtomic(path.join(o.dir, `round-${n}.rejected.json`), {
            verdict, objections, rejected: { cause, error: errors.join("; "), at: new Date().toISOString() },
        });
        if (written !== undefined)
            fs.rmSync(written, { force: true });
        for (const e of errors.flatMap((text) => text.split("; ")))
            warnings.push(contractWarning(e, objections));
        return parkEarly(verdict, objections, cause);
    };
    // 4. Locate exactly one block.
    const blocks = verdictBlocks(o.verdictText);
    const only = blocks.length === 1 ? blocks[0] : undefined;
    const block = only === undefined ? undefined : parseJson(only);
    if (!isRecord(block)) {
        const error = only === undefined ? `expected one spec-review-verdict block, found ${blocks.length}` : block === undefined ? "the block is not valid JSON" : "the block is not a JSON object";
        return rejectRound(null, [], CAUSE.contract2, [error]);
    }
    const verdict = str(field(block, "verdict")) ?? null;
    const roundRecord = { verdict: verdict ?? "", objections: objectionsOf(block) };
    if (verdict === null || !Array.isArray(field(block, "objections")))
        return rejectRound(verdict, objectionsOf(block), CAUSE.contract2, ["verdict or objections missing"]);
    // 5–6. Write the record, then pipe it with round_recorded read from disk.
    const recordPath = path.join(o.dir, `round-${n}.json`);
    writeJsonAtomic(recordPath, { verdict: roundRecord.verdict, objections: roundRecord.objections });
    let roundRecorded = false;
    try {
        roundRecorded = convergenceApi.roundFilesInDir(o.dir).length > 0;
    }
    catch {
        roundRecorded = false;
    }
    const c = contractApi.contractSpecReviewVerdict({ verdict: roundRecord.verdict, objections: roundRecord.objections, round_recorded: roundRecorded });
    if ((c.failLoud !== undefined && c.failLoud !== null) || c.contractData === undefined) {
        return rejectRound(verdict, roundRecord.objections, CAUSE.contract2, [str(c.failLoud) ?? "the contract returned no data"], recordPath);
    }
    if (field(c.contractData, "conformant") !== true) {
        const found = field(c.contractData, "violations");
        const violations = (Array.isArray(found) ? found : []).map(str).filter((v) => v !== undefined);
        return rejectRound(verdict, roundRecord.objections, CAUSE.contract1, violations.length > 0 ? violations : ["the contract is not conformant"], recordPath);
    }
    records = readRecords(o.dir);
    const d = decideRound({
        n, records, windowStart, capFrom, ratified, heldAtRound, capLimit: capLimitRes.cap, retryLimit,
        mode: o.mode, level, contractData: c.contractData,
    });
    const decision = finish(verdict, roundRecord.objections, d);
    return presentRound(decision, o.actionGuide === true, o.mode, roundRecord.objections);
}
// --- --open-window and --mark-ratified (§4.1). ---
function latestDecision(dir) {
    const ks = numberedFiles(dir, /^decision-(\d+)\.json$/);
    const k = ks.length ? ks[ks.length - 1] : undefined;
    if (k === undefined)
        return null;
    return { k, action: str(field(readJsonFile(path.join(dir, SIDECAR.decision(k))).value, "action")) };
}
function openWindow(dir) {
    const last = latestDecision(dir);
    if (last === null || (last.action !== "park" && last.action !== "judge")) {
        throw new RoundFault("--open-window needs a recorded stop: the latest decision is not park or judge");
    }
    const n = windowApi.nextRoundNumber(dir);
    windowApi.writeWindowStart(dir, n);
    writeJsonAtomic(path.join(dir, SIDECAR.capReset), { from_round: n, reason: "human-unpark", after_decision: last.k, ts: new Date().toISOString() });
    return { window_start: n, cap_from: n };
}
function markRatified(dir, n, commentId) {
    const rec = readJsonFile(path.join(dir, `round-${n}.json`));
    const v = str(field(rec.value, "verdict"));
    if (v === undefined || !LOOP_VERDICTS.includes(v))
        throw new RoundFault(`round-${n}.json is not a loop round (revise or reject-approach)`);
    const dec = str(field(readJsonFile(path.join(dir, SIDECAR.decision(n))).value, "action"));
    if (dec !== "fix-and-rerun" && dec !== "park")
        throw new RoundFault(`decision-${n}.json action is ${JSON.stringify(dec ?? null)}, not fix-and-rerun or park`);
    writeJsonAtomic(path.join(dir, SIDECAR.ratified(n)), { round: n, comment_id: commentId, ts: new Date().toISOString() });
    return { round: n, ratified: true };
}
// --- The verb. ---
const ROUND_SPEC = {
    flags: {
        "--assessment": { arity: 1 },
        "--issue": { arity: 1 },
        "--dir": { arity: 1 },
        "--verdict-file": { arity: 1 },
        "--prepare-attachment": { arity: 1 },
        "--mode": { arity: 1, enum: ["interactive", "autonomous"] },
        "--occupant": { arity: 1, enum: ["adversarial", "single-pass"] },
        "--served": { arity: 1, enum: ["any", "none"] },
        "--run-dir": { arity: 1 },
        "--appetite": { arity: 1, enum: ["low", "medium", "high", "full"] },
        "--retry-limit": { arity: 1 },
        "--root": { arity: 1 },
        "--open-window": { arity: 0 },
        "--mark-ratified": { arity: 1 },
        "--comment-id": { arity: 1 },
        "--json": { arity: 0 },
        "--action-guide": { arity: 0 },
    },
};
const ROUND_USAGE = [
    "usage: faff spec-review round --issue <ID> --dir <scratch> --verdict-file <file|-> --mode interactive|autonomous [--assessment FILE]",
    "                              --occupant adversarial|single-pass [--served any|none] [--run-dir <dir>] [--appetite low|medium|high|full]",
    "                              [--retry-limit N] [--root <dir>] [--prepare-attachment <reviewed-stage-sha256>] [--json [--action-guide]]",
    "       faff spec-review round --open-window --dir <scratch> [--json]",
    "       faff spec-review round --mark-ratified <n> --comment-id <id> --dir <scratch> --mode interactive [--json]",
].join("\n");
const ISSUE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
// Presentation only. Never store the guide in the decision or change its routing.
function presentRound(result, includeGuide, mode, objections = []) {
    if (!includeGuide)
        return result;
    let file;
    if (result.action === "judge")
        file = "spec-review-judge.md";
    else if (result.action === "re-slice")
        file = "spec-review-reslice.md";
    else if (mode === "interactive" && result.verdict !== "unavailable" && objections.some(o => {
        const item = lensSeverity(o);
        return item && item.lens !== "methodology" && (item.severity === "major" || item.severity === "minor");
    }))
        file = "spec-review-ratify.md";
    else
        return result;
    try {
        return { ...result, action_guide: fs.readFileSync(path.join(__dirname, "../../references", file), "utf8") };
    }
    catch {
        // Partial installations still return the recorded decision. Prep can consult its reference.
        return result;
    }
}
function emitFault(json, reason) {
    if (json)
        process.stdout.write(`${JSON.stringify({ action: "errored", reason })}\n`);
    process.stderr.write(`faff spec-review round: ${reason}\n`);
    return 2;
}
function cmdSpecReviewRound(argv) {
    const { values, errors } = argvApi.parseArgs(argv, ROUND_SPEC);
    if (errors.length)
        return argvApi.usageError(errors, ROUND_USAGE);
    const json = values["--json"] === true;
    if (values["--action-guide"] && (!json || values["--open-window"] || values["--mark-ratified"] !== undefined)) {
        return argvApi.usageError([{ code: "bad-value", detail: "--action-guide requires a normal JSON round" }], ROUND_USAGE);
    }
    if (values["--assessment"]) {
        try {
            const gate = require("./verification-assessment").assessmentReviewGate(values["--assessment"]);
            if (gate) {
                console.log(JSON.stringify(gate));
                return 1;
            }
        }
        catch (error) {
            return emitFault(json, `invalid AC assessment: ${error instanceof Error ? error.message : String(error)}`);
        }
    }
    const dir = str(values["--dir"]);
    if (dir === undefined || dir === "")
        return argvApi.usageError([{ code: "missing-required", detail: "--dir <scratch> is required" }], ROUND_USAGE);
    try {
        const reviewedSha = str(values["--prepare-attachment"]);
        if (reviewedSha !== undefined && (!/^[0-9a-f]{64}$/.test(reviewedSha) || !json || values["--open-window"] || values["--mark-ratified"] !== undefined)) {
            throw new RoundFault("--prepare-attachment requires a reviewed stage SHA-256 and a normal JSON round");
        }
        if (values["--open-window"] === true) {
            refuseUnderRun("--open-window", namedRunDir(values["--run-dir"]));
            const r = openWindow(dir);
            process.stdout.write(json ? `${JSON.stringify(r)}\n` : `window opened at round ${r.window_start}\n`);
            return 0;
        }
        const markRaw = str(values["--mark-ratified"]);
        if (markRaw !== undefined) {
            if (!/^\d+$/.test(markRaw) || parseInt(markRaw, 10) < 1)
                throw new RoundFault("--mark-ratified expects a round number >= 1");
            if (values["--mode"] !== "interactive")
                throw new RoundFault("--mark-ratified requires --mode interactive");
            const commentId = str(values["--comment-id"]);
            if (commentId === undefined || commentId === "")
                throw new RoundFault("--mark-ratified requires --comment-id <id>");
            refuseUnderRun("--mark-ratified", namedRunDir(values["--run-dir"]));
            const r = markRatified(dir, parseInt(markRaw, 10), commentId);
            process.stdout.write(json ? `${JSON.stringify(r)}\n` : `round ${r.round} ratified\n`);
            return 0;
        }
        const issue = str(values["--issue"]);
        if (issue === undefined || !ISSUE_RE.test(issue))
            throw new RoundFault("--issue <ID> is required and must match ^[A-Za-z0-9][A-Za-z0-9._-]*$");
        const verdictFile = str(values["--verdict-file"]);
        if (verdictFile === undefined || verdictFile === "")
            throw new RoundFault("--verdict-file <file|-> is required");
        const mode = values["--mode"] === "interactive" ? "interactive" : values["--mode"] === "autonomous" ? "autonomous" : null;
        if (mode === null)
            throw new RoundFault("--mode interactive|autonomous is required");
        const occupant = values["--occupant"] === "adversarial" ? "adversarial" : values["--occupant"] === "single-pass" ? "single-pass" : null;
        if (occupant === null)
            throw new RoundFault("--occupant adversarial|single-pass is required");
        const served = values["--served"] === "any" ? "any" : values["--served"] === "none" ? "none" : null;
        let verdictText;
        try {
            verdictText = verdictFile === "-" ? fs.readFileSync(0, "utf8") : fs.readFileSync(verdictFile, "utf8");
        }
        catch (e) {
            throw new RoundFault(`--verdict-file unreadable: ${errText(e)}`);
        }
        const retryRaw = str(values["--retry-limit"]);
        const result = withRoundLock(dir, () => runRound({
            issue, dir, verdictText, mode, occupant, served, actionGuide: values["--action-guide"] === true, ...(reviewedSha ? { reviewedSha } : {}),
            runDir: namedRunDir(values["--run-dir"]),
            appetite: str(values["--appetite"]) ?? null,
            retryLimit: retryRaw === undefined ? null : parseLimit(retryRaw, "--retry-limit"),
            root: str(values["--root"]) ?? sharedInfra.findRoot(),
        }));
        process.stdout.write(json ? `${JSON.stringify(result)}\n` : `${result.action} round ${result.round}${result.cause === null ? "" : `: ${result.cause}`}\n`);
        return 0;
    }
    catch (e) {
        if (isProbeFailure(e))
            throw e;
        if (e instanceof RoundFault)
            return emitFault(json, e.message);
        return emitFault(json, `unexpected: ${errText(e)}`);
    }
}
module.exports = { cmdSpecReviewRound, presentRound, isProbeFailure, decideRound, runRound, withRoundLock, realDeps, namedRunDir, outageAttempt, outagedLenses, verdictBlocks, summarise, readLevel, configValue, parseLimit, RoundFault, ROUND_USAGE, CAUSE };
