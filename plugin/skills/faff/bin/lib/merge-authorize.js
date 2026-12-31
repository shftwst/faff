"use strict";
// ===========================================================================
// === region:factory — merge-authorize — FAFF-1426: `faff merge authorize|observe`, the merge-step Commissaire grants from the run's own facts ===
//
// A governed graft that stops at PR open never reaches graft Step 10, where the merge-step grants
// were written by hand. This command writes them from the run itself: the level from the committed
// anchor at the head `merge-gate` will enforce, attendance from verificationUnattended at that level,
// and the holdout through readHoldout. No flag supplies any of the three, so a caller cannot present
// a `needs-human` holdout as `meets-spec`.
//
// It is the orchestrating step's half of ADR-0064's split: `merge-gate` keeps verifying grants and
// never writes them. Commissaire is reached only through its existing facade CLI (`faff commissaire
// effect declare|authorize|observe`), so no commissaire module changes and the signed records are the
// ones graft's prose wrote before. An ungoverned run writes nothing and exits 0.
//
// Exit codes: 0 granted (or ungoverned) / 1 denied, already merged, or observe without a merge record
// / 2 an input could not be established (usage, PR identity, anchor level, a facade call failing).
// ===========================================================================
Object.defineProperty(exports, "__esModule", { value: true });
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const argv = require("./argv");
const gh = require("./merge-gate-gh");
const floor = require("./merge-gate-floor");
const effects = require("./merge-gate-effects");
const local = require("./merge-gate-local");
const configResolve = require("./config-resolve");
const config = require("./config");
const sharedInfra = require("./shared-infra");
const events = require("./events");
const ledgerEffects = require("./effects");
const inheritedAnchor = require("./merge-gate-inherited-anchor");
const FAFF_BIN = path.resolve(__dirname, "..", "faff");
const STEP = "merge";
const USAGE = "usage: faff merge authorize|observe --run-dir DIR --issue ID (--pr N [--delete-branch] | --local [--base B] [--branch BR]) [--json]";
const MERGE_SPEC = {
    flags: {
        "--run-dir": { arity: 1 }, "--issue": { arity: 1 }, "--pr": { arity: 1 }, "--base": { arity: 1 }, "--branch": { arity: 1 },
        "--delete-branch": { arity: 0 }, "--local": { arity: 0 }, "--json": { arity: 0 },
    },
    positionals: { min: 1, max: 1, name: "subcommand" },
};
function isRecord(v) {
    return typeof v === "object" && v !== null && !Array.isArray(v);
}
function str(v) { return typeof v === "string" && v !== "" ? v : null; }
// A failure the command reports and exits on; `code` is the process exit code.
class MergeAuthorizeError extends Error {
    code;
    constructor(code, message) { super(message); this.code = code; }
}
// --- Inputs ---------------------------------------------------------------------------------------
// The PR or local-branch identity the grants target, resolved exactly as `merge-gate` resolves it.
function resolvePrTarget(pr, deleteBranch, cwd) {
    const hv = gh.ghJson(["pr", "view", pr, "--json", "headRefOid,headRefName,baseRefName,state,url"]);
    const data = isRecord(hv.data) ? hv.data : null;
    const headSha = data ? str(data["headRefOid"]) : null;
    if (!hv.ok || data === null || headSha === null)
        throw new MergeAuthorizeError(2, `cannot establish PR identity for #${pr}: ${hv.stderr || "no headRefOid"}`);
    const base = str(data["baseRefName"]);
    if (base === null)
        throw new MergeAuthorizeError(2, `cannot establish PR identity for #${pr}: response lacks baseRefName`);
    const head = str(data["headRefName"]);
    if (deleteBranch && head === null)
        throw new MergeAuthorizeError(2, `cannot establish PR identity for #${pr}: response lacks headRefName`);
    // FAFF-1212: the repository is the PR's own, from its url, never the checkout's remote.
    const slug = effects.repoSlugFromPrUrl(data["url"]);
    const repo = slug !== "" ? slug : gh.ghRepoSlug(null);
    const trust = effects.makeTrustContext({ transport: "remote", repo_dir: cwd, repo_slug: slug, base_ref: base });
    return { base, head, headSha, merged: data["state"] === "MERGED", repo, pr: Number(pr), trust };
}
// The git-only form: the same base and branch `merge-gate --local` resolves, and no forge.
function resolveLocalTarget(baseFlag, branchFlag, cwd) {
    const branch = branchFlag ?? (() => { const r = floor.gitRun(cwd, ["rev-parse", "--abbrev-ref", "HEAD"]); return r.ok ? r.stdout : null; })();
    if (branch === null || branch === "" || branch === "HEAD")
        throw new MergeAuthorizeError(2, "cannot resolve the current branch (detached HEAD?); pass --branch explicitly");
    const base = local.resolveLocalBase(cwd, baseFlag);
    if (base === null)
        throw new MergeAuthorizeError(2, "cannot resolve a local base branch (no --base, and neither main nor master exists locally)");
    if (base === branch)
        throw new MergeAuthorizeError(2, `branch and base are the same ref (${branch})`);
    const sha = floor.gitRun(cwd, ["rev-parse", branch]);
    if (!sha.ok || sha.stdout === "")
        throw new MergeAuthorizeError(2, `cannot resolve the head of branch ${branch}`);
    const merged = floor.gitRun(cwd, ["merge-base", "--is-ancestor", branch, base]).ok;
    const trust = effects.makeTrustContext({ transport: "local", repo_dir: cwd, base_ref: base });
    return { base, head: null, headSha: sha.stdout, merged, repo: null, pr: null, trust };
}
// Level, attendance and holdout, each from the source `merge-gate` reads for the same decision.
// `faff pr open` (FAFF-1416) derives its pr-create grant inputs through this same function, so the
// two commands cannot disagree about a run's level, attendance or holdout.
function deriveGrantInputs(runDir, issue, at) {
    const { cwd } = at;
    const anchor = floor.resolveAnchorLevel(cwd, at.repo, runDir, issue, at.headSha);
    if (anchor.status !== "ok" || anchor.level === null) {
        throw new MergeAuthorizeError(2, `no trusted committed anchor level for run ${path.basename(runDir)} issue ${issue} at head ${at.headSha} (${anchor.status}); re-anchor (graft Step 9b) so the head carries .faff/anchors/…/run-ledger.json`);
    }
    let ledger = null;
    try {
        ledger = sharedInfra.readLedger(runDir);
    }
    catch {
        ledger = null;
        process.stderr.write(`faff merge: note: ${path.join(runDir, "run-ledger.json")} is unreadable; attended is derived from the anchor level and config alone\n`);
    }
    const cfg = config.loadConfig(cwd)[0];
    // Attendance is judged at the level that will be enforced, so the grant's level and attended agree.
    const atAnchor = isRecord(ledger) ? { ...ledger, level: anchor.level } : { level: anchor.level };
    const attended = !configResolve.verificationUnattended(atAnchor, cfg);
    return { level: anchor.level, attended, holdout: floor.readHoldout(runDir, issue) };
}
function deriveInputs(runDir, issue, target, cwd) {
    return { ...deriveGrantInputs(runDir, issue, { cwd, repo: target.repo, headSha: target.headSha }), base: target.base, head: target.head };
}
function effectSet(target, deleteBranch) {
    const set = [{ kind: "merge", target: target.base }];
    if (deleteBranch && target.head !== null)
        set.push({ kind: "branch-delete", target: target.head });
    return set;
}
// --- The run's ledger -----------------------------------------------------------------------------
function ledgerEntries(runDir) {
    let text = "";
    try {
        text = fs.readFileSync(path.join(runDir, "declared-effects.jsonl"), "utf8");
    }
    catch {
        return [];
    }
    return events.parseJsonlEntries(text).filter(isRecord);
}
// The producer the run was admitted under, from its seq-0 admission; the run id when absent.
function producerOf(runDir, entries) {
    const admission = entries.find((e) => e["schema"] === 3 && e["kind_of_entry"] === "admission");
    return (admission && str(admission["producer_id"])) ?? path.basename(runDir);
}
function entryEffect(e) {
    if (isRecord(e["effect"]))
        return e["effect"];
    const payload = e["payload"];
    return isRecord(payload) && isRecord(payload["effect"]) ? payload["effect"] : null;
}
// True when a schema:3 producer record of `kind_of_entry` at (issue, step merge) covers the effect.
function producerRecordCovers(entries, issue, kindOfEntry, eff) {
    return entries.some((e) => {
        if (e["schema"] !== 3 || e["kind_of_entry"] !== kindOfEntry || e["step"] !== STEP || !ledgerEffects.matchesUnit(e, issue))
            return false;
        const recorded = entryEffect(e);
        return recorded !== null && recorded["kind"] === eff.kind && ledgerEffects.effectTargetMatches(recorded["target"], eff.target);
    });
}
// The signed verdict at `seq`, when it records exactly these inputs. A grant decided on other facts
// (a lower level, an earlier holdout) is not reused.
function grantRecordsInputs(entries, seq, inputs) {
    const verdict = entries.find((e) => e["seq"] === seq && e["kind_of_entry"] === "effect-decision-verdict");
    const payload = verdict && isRecord(verdict["payload"]) ? verdict["payload"] : null;
    return payload !== null && payload["level"] === inputs.level && payload["attended"] === inputs.attended && payload["holdout"] === inputs.holdout;
}
// The covering grant's seq when the effect already holds a valid grant that records `inputs`.
function coveringGrantSeq(runDir, issue, eff, target, inputs, entries) {
    const check = eff.kind === "merge"
        ? effects.resolveCommissaireDecisionGrantDetail(runDir, issue, eff.target, target.trust)
        : effects.resolveBranchDeleteGrantDetail(runDir, issue, eff.target, target.trust);
    const seq = check.detail ? check.detail.verdict_seq : null;
    if (check.state !== "valid-grant" || typeof seq !== "number")
        return null;
    return grantRecordsInputs(entries, seq, inputs) ? seq : null;
}
// --- The facade ------------------------------------------------------------------------------------
function facade(verb, runDir, producer, issue, extra, input) {
    const r = spawnSync(process.execPath, [FAFF_BIN, "commissaire", "effect", verb, "--run-dir", runDir, "--producer", producer, "--unit-id", issue, "--step", STEP, ...extra], { input: JSON.stringify(input), encoding: "utf8", timeout: 120000 });
    if (r.error || r.status !== 0) {
        const why = String(r.stderr || (r.error ? r.error.message : "") || `exit ${r.status}`).trim();
        throw new MergeAuthorizeError(2, `faff commissaire effect ${verb} failed: ${why}`);
    }
    return String(r.stdout || "");
}
function authorizeEffect(runDir, producer, issue, eff, inputs) {
    const out = facade("authorize", runDir, producer, issue, ["--level", inputs.level], { effect: { kind: eff.kind, target: eff.target }, level: inputs.level, attended: inputs.attended, holdout: inputs.holdout });
    const lines = out.trim().split("\n");
    let parsed = null;
    try {
        parsed = JSON.parse(lines[lines.length - 1] ?? "");
    }
    catch {
        parsed = null;
    }
    if (!isRecord(parsed))
        throw new MergeAuthorizeError(2, "faff commissaire effect authorize printed no verdict");
    const verdict = str(parsed["verdict"]) ?? "unknown";
    const seq = parsed["verdict_seq"];
    return { kind: eff.kind, target: eff.target, verdict, reason: str(parsed["reason"]) ?? "", verdict_seq: typeof seq === "number" ? seq : null };
}
// FAFF-1545: the two refusals the merge gate makes, asked before a grant is written for a merge it would refuse.
function refuseOtherChange(c, cwd) {
    const { target } = c;
    const conflict = floor.mergeRecordConflict(c.runDir, c.issue, target.pr, target.headSha);
    if (conflict !== null)
        throw new MergeAuthorizeError(conflict.unreadable ? 2 : 1, conflict.unreadable ? conflict.line : `${conflict.line}; no grant is written`);
    const read = inheritedAnchor.readInheritedAnchor({
        transport: target.pr === null ? "local" : "remote", cwd, runDir: c.runDir, issue: c.issue, headSha: target.headSha,
        base: target.base, repoSlug: target.repo, pr: target.pr,
        rebaseBase: target.pr === null ? null : inheritedAnchor.stackedRebaseBase(cwd, c.runDir, c.issue, target.headSha),
    });
    const line = inheritedAnchor.inheritedAnchorBlocker(read);
    if (line === null)
        return;
    throw new MergeAuthorizeError(read.state === "unreadable" ? 2 : 1, read.state === "unreadable" ? line : `${line}; no grant is written`);
}
function authorize(c, cwd) {
    if (c.target.merged)
        throw new MergeAuthorizeError(1, "already-merged: no grant is written after the merge");
    const inputs = deriveInputs(c.runDir, c.issue, c.target, cwd);
    refuseOtherChange(c, cwd);
    let entries = ledgerEntries(c.runDir);
    const producer = producerOf(c.runDir, entries);
    const outcomes = [];
    let written = false;
    for (const eff of effectSet(c.target, c.deleteBranch)) {
        const covered = coveringGrantSeq(c.runDir, c.issue, eff, c.target, inputs, entries);
        if (covered !== null) {
            outcomes.push({ kind: eff.kind, target: eff.target, verdict: "grant", reason: "already-granted", verdict_seq: covered });
            continue;
        }
        if (!producerRecordCovers(entries, c.issue, "declare", eff)) {
            facade("declare", c.runDir, producer, c.issue, [], [{ kind: eff.kind, target: eff.target, reversible: true }]);
            written = true;
        }
        outcomes.push(authorizeEffect(c.runDir, producer, c.issue, eff, inputs));
        written = true;
        entries = ledgerEntries(c.runDir);
    }
    return { inputs, outcomes, written };
}
function observe(c) {
    if (!fs.existsSync(floor.mergeRecordPath(c.runDir, c.issue))) {
        throw new MergeAuthorizeError(1, `no merge record at ${floor.mergeRecordPath(c.runDir, c.issue)}: an observe must witness a merge merge-gate confirmed`);
    }
    const entries = ledgerEntries(c.runDir);
    const producer = producerOf(c.runDir, entries);
    const outcomes = [];
    let written = false;
    for (const eff of effectSet(c.target, c.deleteBranch)) {
        if (producerRecordCovers(entries, c.issue, "observe", eff)) {
            outcomes.push({ kind: eff.kind, target: eff.target, verdict: "observed", reason: "already-observed", verdict_seq: null });
            continue;
        }
        facade("observe", c.runDir, producer, c.issue, [], [{ kind: eff.kind, target: eff.target, reversible: true }]);
        outcomes.push({ kind: eff.kind, target: eff.target, verdict: "observed", reason: "observed", verdict_seq: null });
        written = true;
    }
    return { outcomes, written };
}
function emit(json, sub, governed, inputs, outcomes, written) {
    if (json) {
        process.stdout.write(JSON.stringify({ governed, inputs, effects: outcomes, written }) + "\n");
        return;
    }
    if (!governed) {
        process.stdout.write(`faff merge ${sub}: run is not governed; nothing written\n`);
        return;
    }
    if (inputs !== null)
        process.stdout.write(`inputs: level ${inputs.level}, attended ${inputs.attended}, holdout ${inputs.holdout}, base ${inputs.base}${inputs.head !== null ? `, head ${inputs.head}` : ""}\n`);
    for (const o of outcomes)
        process.stdout.write(`${o.kind} ${o.target}: ${o.verdict}${o.reason ? ` (${o.reason})` : ""}${o.verdict_seq !== null ? ` seq ${o.verdict_seq}` : ""}\n`);
}
function cmdMerge(args) {
    if (args[0] === "land-default")
        return require("./builtin-landing").cmdBuiltinLanding(args.slice(1));
    const parsed = argv.parseArgs(args, MERGE_SPEC);
    if (parsed.errors.length)
        return argv.usageError(parsed.errors, USAGE);
    const get = (f) => str(parsed.values[f]);
    const sub = parsed.positionals[0] ?? "";
    if (sub !== "authorize" && sub !== "observe")
        return argv.usageError([`unknown subcommand '${sub}'`], USAGE);
    const runDir = get("--run-dir");
    const issue = get("--issue");
    const pr = get("--pr");
    const isLocal = parsed.values["--local"] === true;
    const deleteBranch = parsed.values["--delete-branch"] === true;
    const json = parsed.values["--json"] === true;
    const fail = (msg) => { process.stderr.write(`faff merge ${sub}: ${msg}\n${USAGE}\n`); return 2; };
    if (runDir === null || issue === null)
        return fail("--run-dir and --issue are required");
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(issue) || issue.includes(".."))
        return fail(`--issue ${JSON.stringify(issue)} is not a valid issue id`);
    if ((pr === null) === !isLocal)
        return fail("pass exactly one of --pr N or --local");
    if (isLocal && deleteBranch)
        return fail("--delete-branch applies to --pr only; a local merge deletes no branch");
    if (!isLocal && (get("--base") !== null || get("--branch") !== null))
        return fail("--base and --branch apply to --local only");
    if (pr !== null && !/^[0-9]+$/.test(pr))
        return fail(`--pr ${JSON.stringify(pr)} is not a PR number`);
    const cwd = process.cwd();
    if (!effects.runIsGoverned(runDir)) {
        emit(json, sub, false, null, [], false);
        return 0;
    }
    try {
        const target = pr !== null ? resolvePrTarget(pr, deleteBranch, cwd) : resolveLocalTarget(get("--base"), get("--branch"), cwd);
        const common = { runDir, issue, deleteBranch, target };
        if (sub === "observe") {
            const r = observe(common);
            emit(json, sub, true, null, r.outcomes, r.written);
            return 0;
        }
        const r = authorize(common, cwd);
        emit(json, sub, true, r.inputs, r.outcomes, r.written);
        const denied = r.outcomes.filter((o) => o.verdict !== "grant");
        if (denied.length) {
            process.stderr.write(`faff merge authorize: denied: ${denied.map((o) => `${o.kind} ${o.target} (${o.reason})`).join(", ")}\n`);
            return 1;
        }
        return 0;
    }
    catch (e) {
        if (e instanceof MergeAuthorizeError) {
            process.stderr.write(`faff merge ${sub}: ${e.message}\n`);
            return e.code;
        }
        throw e;
    }
}
// Confirm a replay against the live target and its signed authorization before
// recording an observation. A local merge record alone cannot identify the base.
function resolveLanding(runDir, issue, pr, base, branch, recordSha) {
    const cwd = process.cwd();
    const target = pr === null ? resolveLocalTarget(base, branch, cwd) : resolvePrTarget(pr, true, cwd);
    if (!target.merged && recordSha === null)
        return { replay: false, head: target.head };
    if (!target.merged || target.headSha !== recordSha) {
        throw new Error("merge record and live target disagree or receipt missing; reconcile before continuing");
    }
    if (effects.runIsGoverned(runDir)) {
        const inputs = deriveInputs(runDir, issue, target, cwd);
        const entries = ledgerEntries(runDir);
        for (const effect of effectSet(target, pr !== null)) {
            if (coveringGrantSeq(runDir, issue, effect, target, inputs, entries) === null) {
                throw new Error("cannot establish the covering grant for " + effect.kind);
            }
        }
    }
    return { replay: true, head: target.head };
}
module.exports = { resolveLanding, cmdMerge, deriveGrantInputs, grantRecordsInputs, producerRecordCovers };
