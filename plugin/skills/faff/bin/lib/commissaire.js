"use strict";
// ===========================================================================
// === region:factory — commissaire — FAFF-828: the external Commissaire facade (schema:3 governed records, verb-3 protected-effect decisions) ===
//
// The minimal external governance facade a producer drives to produce authenticated
// governed facts, request a Commissaire-signed protected-effect decision, reconcile
// observed-minus-declared, conclude a terminal verdict, and seal a run-close recovery
// bundle. FAFF-1034 promotes faff's OWN runner onto this facade as a producer for the
// merge effect at every level, via an IN-PROCESS governor (custody option 3): the runner
// mints and holds SK_commissaire in the run dir alongside the effect ledger. That earns
// authenticated, author-bound, hash-chained, `audit verify`-checkable, chokepoint-mediated
// merges — NOT independence or unforgeability against the orchestrator (it holds the key).
// The `--governor-dir` seam relocates SK for the future out-of-process (option 1) upgrade.
// Verbs 3, 5, and 6 (request-decision,
// terminal-verdict, seal-bundle) are all built to depth in-process (FAFF-1000; the
// terminal verdict hardened by FAFF-1008) — none shells out to the faff bin.
//
// Six conceptual facade verbs → seven core CLI subcommands: verb 4 ("Observe + reconcile") is
// exposed as two atomic ops (`observe` + `reconcile`) rather than one compound command — the
// compound-verb split the spec's U1 defers (decides: architecture). The `audit` object then
// adds two more read/export operations (`audit export`, FAFF-1000; `audit verify`, FAFF-977),
// for NINE dispatched subcommands in all. The mapping:
//   1 Admission        -> admit
//   2 Declare          -> declare
//   3 Request decision -> request-decision   (built to depth)
//   4 Observe+reconcile-> observe, reconcile  (two atomic ops)
//   5 Terminal verdict -> terminal-verdict    (built to depth, in-process)
//   6 Seal+bundle      -> seal-bundle         (built to depth, in-process)
//   + audit export     -> audit export        (copy a sealed bundle to --dest; FAFF-1000)
//   + audit verify     -> audit verify        (secret-free replay of the auth leg; FAFF-977)
// Later read verbs sit beside these: `contract admit-required` (FAFF-1140), `audit anchor` (FAFF-1015)
// and `contract status` (FAFF-1176, the governed/custody read the runner's skills use).
//
// The facade delivers a DECISION, not an enforcement: it makes a grant unforgeable
// and verifiable (Commissaire signs with Ed25519; a producer holds only a symmetric
// HMAC key). PREVENTION is a separate act a chokepoint on the effect path performs by
// verifying that signed decision (the worked chokepoint is merge-gate's pre-merge
// floor). Detection (observe-and-reconcile, computeEscapes) runs alongside.
//
// Region FACTORY: the shell (external CLI, admission, key delivery, PK publication)
// requires the governance cores (producer-auth.js, events.js, effects.js) — a
// factory→governance edge is legal; the reverse is not, which is why the pure
// split-key cores live in governance and this shell in factory. Zero-dependency,
// node:crypto via producer-auth only.
//
// TypeScript (FAFF-1170): every input boundary (CLI argv, stdin JSON, on-disk JSON/JSONL,
// subprocess stdout, cross-module call args) is read through a runtime validator — strFlag for
// argv, readStdinJson/readJson for payloads, parseGovernedRecord/parseAdmissionRecord for on-disk
// records — with NO `as`/`<T>`/`!`/`satisfies` cast crossing a boundary. The one typed cross-module
// binding is `const producerAuth: ProducerAuthApi = require("./producer-auth")`; the brand bites at
// the admit mint (producerAuth.admitProducerKey with asProducerId/asContractRevisionId) and nowhere
// else — the ledger-read verify path reads producer_id/contract_revision back as plain `string` and
// passes them to deriveKey unchanged (ratified `ledger-read-fields-stay-plain-string`). The outer
// `.js` importers and the require edges into ./events, ./effects and the other governance cores stay
// untyped (`any`) this slice.
// ===========================================================================
Object.defineProperty(exports, "__esModule", { value: true });
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
// The one typed cross-module binding (the boundary checker's allow-listed require): the brand types
// flow in via `import type` above, and the runtime surface is pinned to ProducerAuthApi so a raw
// string handed to the admission API is a TS2345 rather than silently degrading to `any`.
const producerAuth = require("./producer-auth");
const { deriveKey, signRecord, verifyRecord, mintGovernorKeypair, pkFingerprint, signDecision, verifyDecision, producerAuthSelftest, buildEnvelope, assertEnvelopeBody, } = producerAuth;
const { appendRecordsUnderLock, verifyEffectsChain, sha256Hex, parseJsonlEntries, mintIssueAnchor, tailReadState } = require("./events");
const { effectDescriptorViolations, normEffect, computeEscapes, readRunEffects, matchesUnit, conclusionKindOf, isProtectedKind, CONCLUSION_KIND } = require("./effects");
const { evaluateDecisionRequest, evaluateLevelPolicy, composeDecision, chokepointPermit, grantCoverage } = require("./decision-policy");
const { ENTRYPOINT, findRoot, readLedger, requiresSelfConsistencyStamp, ensureOwnerOnlyDir, writeOwnerOnlyJson } = require("./shared-infra");
// FAFF-1140 — the run-start `admit-required` read resolves `unattended` from the SAME shared abort-axis
// resolver the sentry-poller uses (never a second definition), and the governance config the same way
// the poller does. Both requires stay within the standalone-independence guard (sentry.js and budget.js
// reach no orchestration module — proven by the FAFF-999 require-graph walk).
const { resolveAbortAxisUnattended } = require("./sentry");
const { readGovernanceConfig } = require("./budget");
// FAFF-1179 — the runner-side governor client. When a governor is configured, admit / request-decision
// / verdict conclude ask it for a signed record instead of signing in-process. The client reaches only
// budget / shared-infra / producer-auth (NEVER config.js) and stays out of the denylisted closure; the
// ledger mechanics (position read, append-under-lock) are built here and injected into its retry driver.
const governorClient = require("./commissaire-governor-client");
// FAFF-1178 — the one key-resolution core (governance region): verifyAuthLeg and `audit verify` bind the
// Commissaire key to the seq-0 admission through it, and read the trust file through commissaire-trust.
const commissaireVerify = require("./commissaire-verify");
const commissaireTrust = require("./commissaire-trust");
// FAFF-1000 — `audit seal`/`export` build and read the run-close recovery bundle IN-PROCESS via the
// denylist-clean sealing core (never `faff bundle publish`, never `./bundle`, `./config`, or
// `./contract-defs`, all of which reach the standalone-commissaire DENYLIST). This is the ONLY new
// require the seal/export depth adds; its whole transitive graph is proven clean by FAFF-999's
// import-independence walk (test/commissaire-standalone.test.mjs).
const { buildBundle, localBundleStore, requiredMembersFor } = require("./bundle-seal-core");
function isRecord(v) {
    return typeof v === "object" && v !== null && !Array.isArray(v);
}
const str = (v) => (typeof v === "string" ? v : undefined);
const num = (v) => (typeof v === "number" ? v : undefined);
// The verb-typed record kinds the schema:3 envelope carries, and which author writes each.
const KIND_AUTHOR = {
    admission: "commissaire",
    declare: "producer",
    observe: "producer",
    "effect-decision-request": "producer",
    "effect-decision-verdict": "commissaire",
    reconcile: "producer",
    conformed_to_contract: "commissaire",
    decision: "producer",
    "required-decision": "producer",
};
const DECISION_VERDICTS = new Set(["grant", "deny"]);
// The declared-effects ledger the schema:3 records chain into — SAME file + lock as the
// schema:2 effects ledger, so computeEscapes (verb-4 detection) reads them unchanged and the
// integrity leg re-hashes one chain. A fresh schema:3 run uses a fresh run dir ⇒ a distinct
// run_id / genesis, so it never shares a canonical history with a pre-cutover schema:2 ledger.
const LEDGER_CFG = { ledgerFile: "declared-effects.jsonl", lock: { code: "EFFECTS_LOCKED", label: "effects lock" } };
const governorDirOf = (runDir, override) => override || path.join(runDir, "commissaire", "governor");
const producerDirOf = (runDir, override) => override || path.join(runDir, "commissaire", "producer");
const producerFileOf = (producerDir, id) => path.join(producerDir, "producers", `${id}.json`);
const pkFileOf = (producerDir) => path.join(producerDir, "pk.json");
const governorFileOf = (governorDir) => path.join(governorDir, "governor.json");
// On-disk JSON reader — `unknown` out (never `any`): callers narrow via parse*/isRecord before use.
const readJson = (p) => { try {
    return JSON.parse(fs.readFileSync(p, "utf8"));
}
catch {
    return null;
} };
// The one read of the governor file (SK + master + PK). Every in-module consumer goes through it, so a
// later custody move (FAFF-1177: SK out of the run dir) changes this function and nothing else.
const readGovernorRecord = (runDir, governorDirOverride) => parseGovernedRecord(readJson(governorFileOf(governorDirOf(runDir, governorDirOverride))));
const writeJson = (p, obj) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(obj, null, 2) + "\n"); };
const readLedgerEntries = (runDir) => {
    const p = path.join(runDir, LEDGER_CFG.ledgerFile);
    if (!fs.existsSync(p))
        return [];
    const raw = parseJsonlEntries(fs.readFileSync(p, "utf8"));
    const out = [];
    for (const line of raw) {
        const rec = parseGovernedRecord(line);
        if (rec)
            out.push(rec);
    }
    return out;
};
// Field-by-field construction with runtime validation, NO `as` cast crossing the boundary. Returns
// null ONLY for a structurally-unusable line (a non-object / non-parseable JSONL line), which the
// caller drops — mirroring parseJsonlEntries' own `.filter(Boolean)` drop, so NO new null→deny path
// is introduced. All fields are preserved verbatim so the auth image (canonicalBytes) is byte-for-
// byte the on-disk record; the auth-relevant producer_id/contract_revision are read back plain.
function parseGovernedRecord(raw) {
    if (!isRecord(raw))
        return null;
    const rec = {};
    for (const k of Object.keys(raw))
        rec[k] = raw[k];
    return rec;
}
function parseAdmissionRecord(raw) {
    if (!isRecord(raw))
        return null;
    const rec = {};
    for (const k of Object.keys(raw))
        rec[k] = raw[k];
    return rec;
}
// Resolves the profile and warms the schema cache, so call it before taking the lock.
function recordSchemaCheck() {
    const check = require("./evidence").logRecordChecker("declared-effects.jsonl"); // lazy — keeps the load graph unchanged
    return (rec) => {
        if (!check)
            return { violations: [], unavailable: null };
        const r = check(rec);
        if (r.unavailable)
            return { violations: [], unavailable: str(r.unavailable) ?? "declared-effects.jsonl" };
        return { violations: r.violations, unavailable: null };
    };
}
function refuseOffSchema(verdict) {
    if (verdict.violations.length === 0)
        return verdict.unavailable;
    const e = new Error(`record refused by the v0.3 declared-effect schema: ${verdict.violations.join("; ")}`);
    throw Object.assign(e, { code: "RECORD_SCHEMA", violations: verdict.violations });
}
function noteUnavailable(runDir, where) {
    if (where !== null)
        require("./evidence").noteSchemaUnavailable(runDir, "commissaire", where);
}
// A governor-returned record is appended verbatim, so it is checked before the append: the
// violations go to stderr and the caller refuses it as an unverified record.
function governorRecordConforms(runDir, rec) {
    const verdict = recordSchemaCheck()(rec);
    noteUnavailable(runDir, verdict.unavailable);
    for (const x of verdict.violations)
        process.stderr.write(`faff commissaire: governor record refused by the v0.3 declared-effect schema: ${x}\n`);
    return verdict.violations.length === 0;
}
// Append N producer-authored records (HMAC'd under K_producer) as one atomic chained batch.
function appendProducerRecords(runDir, key, producerId, contractRevision, bodies, ts, opts) {
    bodies.forEach(assertEnvelopeBody);
    const runId = path.basename(runDir);
    const check = recordSchemaCheck();
    let unavailable = null;
    const written = appendRecordsUnderLock(runDir, LEDGER_CFG, bodies.length, (index, seq, _prev, prevHash) => {
        const rec = buildEnvelope(runId, seq, prevHash, "producer", producerId, contractRevision, bodies[index] ?? {}, ts);
        rec.producer_hmac = signRecord(rec, key);
        unavailable = refuseOffSchema(check(rec)) ?? unavailable;
        return rec;
    }, opts);
    noteUnavailable(runDir, unavailable);
    return written;
}
// Append one Commissaire-authored record (Ed25519-signed under SK) as a chained record.
function appendCommissaireRecord(runDir, sk, producerId, contractRevision, body, ts) {
    assertEnvelopeBody(body);
    const runId = path.basename(runDir);
    const check = recordSchemaCheck();
    let unavailable = null;
    const written = appendRecordsUnderLock(runDir, LEDGER_CFG, 1, (_i, seq, _prev, prevHash) => {
        const rec = buildEnvelope(runId, seq, prevHash, "commissaire", producerId, contractRevision, body, ts);
        rec.commissaire_sig = signDecision(rec, sk);
        unavailable = refuseOffSchema(check(rec));
        return rec;
    });
    noteUnavailable(runDir, unavailable);
    return written === null ? null : written[0];
}
// --- Governor-client mode (FAFF-1179): ask the governor instead of signing in-process -----
// Resolve the governor switch for a verb. A governance read-error (legacy-config-name /
// base-parse-error) PROPAGATES unchanged to the dispatch boundary (fail-closed, exit 2, never a
// silent degrade to in-process); a malformed switch VALUE is a config fault the verb surfaces as a
// clean exit 2. The marker `governorConfigFault` separates the two.
function resolveGovernorForVerb(runDir) {
    try {
        return { kind: "ok", resolved: governorClient.resolveGovernor(findRoot(runDir), process.env) };
    }
    catch (e) {
        if (isRecord(e) && (e.message === "base-parse-error" || e.message === "legacy-config-name"))
            throw e;
        if (isRecord(e) && e.governorConfigFault === true)
            return { kind: "fault", message: str(e.message) ?? "malformed commissaire.governor" };
        throw e;
    }
}
// Human-readable endpoint label for stderr / the governor-unreachable signal the orchestrator names.
function endpointLabel(ep) {
    return ep.kind === "unix" ? ep.socket_path : `${ep.host}:${ep.port}`;
}
// The raw NDJSON bytes sent to the governor VERBATIM (never re-serialised — a JSON round trip would
// reorder keys / restyle whitespace and fail the governor's chain + HMAC re-verification) plus the
// next (seq, prev) the append lock will assign. The position is taken from the lock's OWN tail-read
// (`tailReadState` + the identical `sha256Hex(prevLineBuf ?? sha256(run_id))` genesis rule), so it
// matches the lock by construction on every ledger shape — including a torn tail, where a
// physical-line count would diverge and park spuriously. The governor independently rejects a torn
// ledger as chain-invalid, so the position only has to be right on a ledger it accepts.
function governorLedgerSnapshot(runDir) {
    const ledgerPath = path.join(runDir, LEDGER_CFG.ledgerFile);
    const { seq, prevLineBuf } = tailReadState(ledgerPath);
    const prev = sha256Hex(prevLineBuf === null ? Buffer.from(path.basename(runDir), "utf8") : prevLineBuf);
    let ledger = "";
    try {
        ledger = fs.readFileSync(ledgerPath, "utf8");
    }
    catch (e) {
        if (!(isRecord(e) && e.code === "ENOENT"))
            throw e;
    }
    return { ledger, at: { seq, prev } };
}
// Append a governor-returned record VERBATIM under the ledger lock. The callback compares the record's
// signed (seq, prev) to the lock-assigned position and returns null on a mismatch — a clean abort that
// writes nothing (never relying on appendRecordsUnderLock's thrown Error), so the driver can retry.
function appendVerbatimGovernorRecord(runDir, record) {
    const written = appendRecordsUnderLock(runDir, LEDGER_CFG, 1, (_i, seq, _prev, prevHash) => (record.seq === seq && record.prev === prevHash) ? record : null);
    return written === null ? null : written[0];
}
// Print a governor-mode park (a named, needs-human stop that writes no verdict) and exit non-zero.
// The orchestrator's run-start / graft prose performs the park ceremony (park event, andon); the CLI
// names the reason so they can be told apart (governor-unreachable-at-authorize vs governor-lost-race
// vs governor-admission-lost vs governor-record-unverified).
function parkGovernor(reason, unit) {
    console.log(JSON.stringify({ parked: true, reason, unit_id: unit, issue: unit }));
    process.stderr.write(`faff commissaire: governor park — ${reason}\n`);
    return 2;
}
// --- Auth leg (consumed by governance-check.js, factory→governance is legal) --------------
// The Commissaire public key a run dir's records verify under, and whether the producer-dir
// pk.json disagrees with the governor's fingerprint. Shared by the auth leg and `verdict conclude`.
function commissairePublicKey(runDir, governorDir, producerDir, gov = readGovernorRecord(runDir, governorDir)) {
    const pkRec = parseGovernedRecord(readJson(pkFileOf(producerDirOf(runDir, producerDir))));
    // FAFF-978: the governor file is the AUTHORITATIVE source of PK_commissaire — prefer it. The
    // producer-dir pk.json is producer-writable (the less-trusted custodian), so it must never be
    // the source of truth for verifying Commissaire signatures; a producer could otherwise swap it
    // for their own key and self-sign a "commissaire" verdict. Fall back to it only when no governor
    // material is present (a pure-audit context reading a published PK). When BOTH exist, cross-check
    // the producer-dir fingerprint against the governor's and fail closed on a mismatch (tamper signal).
    const pk = gov ? gov.pk : (pkRec ? pkRec.pk : null);
    let fingerprintTampered = false;
    if (gov && pkRec) {
        let fp = null;
        try {
            fp = pkFingerprint(pkRec.pk);
        }
        catch {
            fp = null;
        }
        fingerprintTampered = fp !== gov.pk_fingerprint;
    }
    return { pk, fingerprintTampered };
}
// Re-authenticate every schema:3 record in a run dir's ledger: producer records verify under
// the master-re-derived key AND their producer must be admitted (non-revoked); commissaire
// records verify under PK. Records at schema < 3 are skipped (frozen pre-cutover history —
// classified, never re-authenticated). Returns { pass, failures: [{seq, reason}], unverifiable: [] }.
//
// The honest symmetric limit is NON-GATING: verifying a producer CLAIM needs the symmetric key,
// so when the governor material (master) is absent — e.g. a committed anchor that deliberately
// never carries the secret master — producer records are recorded as `unverifiable`, not failures,
// and `pass` stays true. Commissaire DECISIONS are always checkable (PK is public), so a forged or
// tampered decision fails-closed regardless. When the master IS present (a local run dir), a
// producer-auth mismatch or a revoked/unadmitted producer fails-closed. `pass` = no GATING failures.
function verifyAuthLeg(runDir, governorDir, producerDir, trust = { not_read: true }, runId) {
    const entries = readLedgerEntries(runDir);
    const gov = readGovernorRecord(runDir, governorDir);
    // FAFF-1178: the Commissaire key is the one the seq-0 admission names, never whatever pk.json holds.
    const key = commissaireVerify.resolveAdmittedKey(runDir, trust, governorDir, producerDir, runId);
    const failures = [];
    const unverifiable = [];
    if (key.failure !== null)
        failures.push({ seq: null, reason: key.failure });
    for (const e of entries) {
        if (e.schema !== 3)
            continue; // frozen pre-cutover line — never re-authenticated
        if (e.author === "producer") {
            // Parity (FAFF-1170 review): `== null` matches the pre-conversion guard. A present-but-non-string
            // master_secret (a corrupted/tampered governor file) must NOT narrow to a fail-open `unverifiable`;
            // it flows to deriveKey (which String-coerces), the HMAC mismatches, and the record fails the auth
            // leg (producer-auth-mismatch, fail-closed). deriveKey's masterSecret param is `unknown` by design.
            if (!gov || gov.master_secret == null) {
                unverifiable.push({ seq: e.seq, reason: "no-master" });
                continue;
            }
            const pk = deriveKey(gov.master_secret, str(e.producer_id), str(e.contract_revision));
            if (!verifyRecord(e, pk)) {
                failures.push({ seq: e.seq, reason: "producer-auth-mismatch" });
                continue;
            }
            const admission = parseAdmissionRecord(readJson(producerFileOf(producerDirOf(runDir, producerDir), str(e.producer_id))));
            if (!admission || admission.status === "revoked") {
                failures.push({ seq: e.seq, reason: "producer-not-admitted" });
            }
        }
        else if (e.author === "commissaire") {
            if (key.pk === null || !verifyDecision(e, key.pk)) {
                failures.push({ seq: e.seq, reason: "commissaire-sig-invalid" });
            }
        }
    }
    return { pass: failures.length === 0, failures, unverifiable, key };
}
// Whether a run dir carries a schema:3 governance context at all (any schema:3 record). Cheap
// gate the integrity leg / merge chokepoint uses to stay a no-op on ordinary ungoverned runs.
function hasGovernanceContext(runDir) {
    return readLedgerEntries(runDir).some((e) => e.schema === 3);
}
// FAFF-977: `audit verify` — the secret-free external replay entry point, the first operation
// under the ADR-0123 `audit` object namespace. A thin READ-ONLY projection of verifyAuthLeg onto
// a stable, versioned JSON contract (AuditVerifyOutput) that FAFF-360's independent portable
// verifier reproduces by hand and is tested against as the conformance oracle. It writes NO
// signature or HMAC logic of its own — verifyAuthLeg is the one core, called exactly once. The
// three-way producer classification (verified / unverifiable_without_secret / failed) maps
// directly onto that core's { pass, failures, unverifiable } return; unverifiable is NEVER folded
// into a pass, because a claim the secret-free consumer cannot check is not authenticated.
//
// Exit contract (a public part of the oracle, deliberately distinct from the sibling verbs' 0/2/3):
//   0  valid decisions, honest producer classification (auth.pass true, a governance context exists)
//   1  verification failure (any verifyAuthLeg failure — a failed record, or a record-less
//      ledger-level failure such as pk-fingerprint-tampered)
//   2  invalid invocation or setup (missing/non-directory --run-dir, or no schema-3 governance
//      context) — nothing is written to stdout, the diagnostic goes to stderr
const AUDIT_REPO_RE = /^[A-Za-z0-9_-][A-Za-z0-9_.-]*\/[A-Za-z0-9_-][A-Za-z0-9_.-]*$/;
const AUDIT_BASE_RE = /^[A-Za-z0-9_][A-Za-z0-9_./-]*$/;
const AUDIT_RUN_ID_RE = /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/;
// FAFF-1178: the run id a directory's records are bound to: the <run> segment of an anchor path
// `.faff/anchors/<run>/<unit>/`, else the directory's basename.
function expectedRunIdForDir(dir) {
    const segments = path.resolve(dir).split(path.sep);
    const n = segments.length;
    const run = segments[n - 2];
    if (n >= 4 && segments[n - 4] === ".faff" && segments[n - 3] === "anchors" && run !== undefined && AUDIT_RUN_ID_RE.test(run))
        return run;
    return path.basename(dir);
}
// --run-id wins over the directory-derived id (null => invalid --run-id, a setup error).
function auditExpectedRunId(flags, runDir) {
    const given = strFlag(flags, "--run-id");
    if (given === undefined)
        return expectedRunIdForDir(runDir);
    if (AUDIT_RUN_ID_RE.test(given))
        return given;
    process.stderr.write(`faff commissaire audit verify: --run-id ${JSON.stringify(given)} is not a valid run id\n`);
    return null;
}
// FAFF-1178: turn --base / --trust-transport / --repo into the trust input verifyAuthLeg classifies
// against. Flags are validated by auditTrustFlagsValid first: both values reach `git show` and
// `gh api` as arguments and URL segments, so a bad value is a setup error, never a trust-file-invalid result.
function auditTrustInput(flags) {
    const base = strFlag(flags, "--base");
    const repo = strFlag(flags, "--repo");
    const transport = strFlag(flags, "--trust-transport") ?? "remote";
    if (base === undefined)
        return { not_read: true };
    const attempted = transport === "local" ? "local-ref" : "remote-base";
    return { read: commissaireTrust.readTrustFile({ repoDir: findRoot(), ref: base, transport: transport === "local" ? "local" : "remote", ...(repo === undefined ? {} : { repoSlug: repo }) }), attempted };
}
// The flag-shape checks that need no filesystem or network; false (after a stderr line) is a setup error.
function auditTrustFlagsValid(flags) {
    const fail = (msg) => { process.stderr.write(`faff commissaire audit verify: ${msg}\n`); return false; };
    const base = strFlag(flags, "--base");
    const repo = strFlag(flags, "--repo");
    const transport = strFlag(flags, "--trust-transport") ?? "remote";
    if (transport !== "remote" && transport !== "local")
        return fail(`--trust-transport must be remote or local, got ${JSON.stringify(transport)}`);
    if (repo !== undefined && (!AUDIT_REPO_RE.test(repo) || repo.includes("..")))
        return fail(`--repo ${JSON.stringify(repo)} is not a valid owner/name`);
    if (base !== undefined && (!AUDIT_BASE_RE.test(base) || base.includes("..")))
        return fail(`--base ${JSON.stringify(base)} is not a valid ref name`);
    if (base !== undefined && transport === "remote" && repo === undefined)
        return fail("--repo <owner/name> is required with --base on the remote trust transport");
    return true;
}
// Governance material in the FAFF-1178 sense: a schema:3 record, producer/pk.json or governor/governor.json.
function hasGovernanceMaterial(runDir, governorDir, producerDir) {
    return hasGovernanceContext(runDir) || fs.existsSync(pkFileOf(producerDirOf(runDir, producerDir))) || fs.existsSync(governorFileOf(governorDirOf(runDir, governorDir)));
}
function cmdAuditVerify(flags) {
    if (!auditTrustFlagsValid(flags))
        return 2;
    const runDir = strFlag(flags, "--run-dir");
    if (!runDir || !fs.existsSync(runDir) || !fs.statSync(runDir).isDirectory()) {
        process.stderr.write("faff commissaire audit verify: --run-dir <dir> is required and must be an existing directory\n");
        return 2;
    }
    if (!hasGovernanceMaterial(runDir, strFlag(flags, "--governor-dir"), strFlag(flags, "--producer-dir"))) {
        process.stderr.write(`faff commissaire audit verify: no schema-3 governance context in ${runDir} — nothing to replay\n`);
        return 2;
    }
    // The ONE core call. governor/producer dir overrides pass straight through; a secret-free
    // consumer supplies neither and the defaults resolve to <run-dir>/commissaire/{governor,producer}.
    const runId = auditExpectedRunId(flags, runDir);
    if (runId === null)
        return 2;
    const trust = auditTrustInput(flags);
    const auth = verifyAuthLeg(runDir, strFlag(flags, "--governor-dir"), strFlag(flags, "--producer-dir"), trust, runId);
    // Split the core's failures into record-level (a seq) and ledger-level (seq == null, e.g. the
    // FAFF-978 pk-fingerprint-tampered cross-check) — the latter matches no ledger record, so it is
    // surfaced under ledger_failures rather than silently dropped from the projection.
    const ledgerFailures = [];
    const failBySeq = new Map();
    for (const f of auth.failures) {
        if (f.seq == null)
            ledgerFailures.push({ reason: f.reason, ...(f.reason === "trust-file-invalid" && auth.key.failure_detail !== null ? { detail: auth.key.failure_detail } : {}) });
        else
            failBySeq.set(f.seq, f.reason);
    }
    const unverBySeq = new Map();
    for (const u of auth.unverifiable)
        unverBySeq.set(u.seq, u.reason);
    const entries = readLedgerEntries(runDir).filter((e) => e.schema === 3);
    const records = [];
    const producer = { verified: 0, unverifiable_without_secret: 0, failed: 0 };
    const commissaire = { verified: 0, failed: 0 };
    for (const e of entries) {
        let cls;
        let reason = null;
        if (e.author === "producer") {
            if (unverBySeq.has(e.seq)) {
                cls = "unverifiable_without_secret";
                reason = unverBySeq.get(e.seq) ?? null;
            }
            else if (failBySeq.has(e.seq)) {
                cls = "failed";
                reason = failBySeq.get(e.seq) ?? null;
            }
            else {
                cls = "verified";
            }
            producer[cls] = (producer[cls] ?? 0) + 1;
        }
        else if (e.author === "commissaire") {
            // A public-key decision is always checkable — it never lands in `unverifiable`.
            if (failBySeq.has(e.seq)) {
                cls = "failed";
                reason = failBySeq.get(e.seq) ?? null;
            }
            else {
                cls = "verified";
            }
            commissaire[cls] = (commissaire[cls] ?? 0) + 1;
        }
        else {
            continue; // no other author writes a schema:3 record; skip defensively rather than misclassify
        }
        records.push({ seq: e.seq, author: e.author, kind_of_entry: e.kind_of_entry, classification: cls, reason, ...(e.author === "commissaire" ? { key_classification: cls === "verified" ? auth.key.classification : null } : {}) });
    }
    const pkRec = parseGovernedRecord(readJson(pkFileOf(producerDirOf(runDir, strFlag(flags, "--producer-dir")))));
    const out = {
        version: 1,
        result: auth.pass ? "pass" : "fail",
        governance_context: true,
        producer_claims: producer,
        commissaire_decisions: commissaire,
        pk_fingerprint: pkRec ? (pkRec.pk_fingerprint ?? null) : null,
        ledger_failures: ledgerFailures,
        custody: auth.key.custody,
        signer_fingerprint: auth.key.signer_fingerprint,
        trust: {
            source: auth.key.trust_source,
            present: "read" in trust && trust.read.ok ? trust.read.value.present : null,
            require_pinned_governor: auth.key.require_pinned_governor,
        },
        records,
    };
    console.log(JSON.stringify(out));
    return auth.pass ? 0 : 1;
}
// Mint-disposition (spec §3): mint on `pass`/`legacy`; refuse on `fail` and `error` (the latter
// includes the `schema_unavailable` fault, carried on an `error`). Refusing `error` fails CLOSED on
// the one seam — an unavailable/faulting validator — where minting unchecked is the exact bug this
// closes. `legacy` mints unqualified, matching every other anchor path's `--legacy-policy pass`
// disposition (so the schema-1 round-trip and the external pre-v0.3 consumer still mint as today).
function auditAnchorRefuses(status) {
    return status === "fail" || status === "error";
}
// The redacted refusal lines (spec §4 PROCEDURE emit_refusal): a one-line summary naming `--dest`,
// then up to 5 `  <path>: <status>, <N> violation(s)` lines (and a `(+N more files)` line past 5),
// mirroring `warnOnEvidenceSchema`'s cap. `check.reason` / `check.files[].path` are already sanitised
// by `checkAnchorDir`; `issue`/`dest` are passed through `sanitise` (evidence.sanitiseDisplay) here.
// Returned as lines (not written) so the disposition is unit-testable without capturing a subprocess.
function auditAnchorRefusalLines(check, issue, dest, sanitise) {
    const who = sanitise(issue);
    const dst = sanitise(dest);
    if (check.status === "error") {
        // Only checkAnchorDir's own sanitised reason — never a re-derived report (spec anti-pattern).
        return [`faff commissaire audit anchor: evidence-schema refusal: error ${who}: ${check.reason}; nothing written to ${dst}`];
    }
    const lines = [`faff commissaire audit anchor: evidence-schema refusal: ${check.status} ${who} (${check.files.length} non-conforming file(s)); nothing written to ${dst}`];
    for (const f of check.files.slice(0, 5))
        lines.push(`  ${f.path}: ${f.status}, ${f.violations} violation(s)`);
    if (check.files.length > 5)
        lines.push(`  (+${check.files.length - 5} more files)`);
    return lines;
}
function cmdAuditAnchor(flags) {
    const runDir = requireRunDir(flags, "audit anchor");
    if (!runDir)
        return 3;
    const issue = strFlag(flags, "--unit-id");
    if (!issue) {
        process.stderr.write("faff commissaire audit anchor: --unit-id <id> is required\n");
        return 2;
    }
    // Mirrors `faff events anchor`'s --issue shape guard (defence-in-depth): a bare unit-id token
    // only, so a malformed/malicious value can't walk the read path outside --run-dir via "..".
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(issue) || issue.includes("..")) {
        process.stderr.write(`faff commissaire audit anchor: --unit-id ${JSON.stringify(issue)} is not a valid unit id\n`);
        return 2;
    }
    let dest = strFlag(flags, "--dest");
    if (!dest) {
        let root = strFlag(flags, "--root");
        if (!root) {
            root = findRoot();
            // findRoot() never returns a falsy value — absent any discoverable .git/.faff marker it
            // falls back to returning the starting (cwd) directory verbatim, never null. So the
            // "no resolvable root" guard the spec calls for (an external consumer invoked outside any
            // repo) must assert the marker itself, or it can never fire and the default --dest would
            // silently anchor into whatever directory the consumer happened to be in.
            if (!fs.existsSync(path.join(root, ".git")) && !fs.existsSync(path.join(root, ".faff"))) {
                process.stderr.write("faff commissaire audit anchor: cannot resolve a repo root for the default --dest; pass --dest explicitly\n");
                return 2;
            }
        }
        // The conventional per-issue placement WITHIN a run-close anchor tree (the exact path an
        // external consumer would otherwise mint to by hand) — a convenience default, never an
        // assertion that this single mint alone yields a sealable tree (spec §3).
        const seg = path.basename(runDir);
        if (seg === "" || seg === "." || seg === ".." || seg.includes(path.sep)) {
            process.stderr.write("faff commissaire audit anchor: --run-dir basename is not a safe path segment; pass --dest explicitly\n");
            return 2;
        }
        dest = path.join(root, ".faff", "anchors", seg, issue);
    }
    // FAFF-1333: mint into an ISSUE-named staging dir OUTSIDE the --dest subtree, validate THAT dir, and
    // place it under --dest only on a mint disposition. The inner basename MUST equal the issue:
    // `checkAnchorDir` folds in the FAFF-1347 events_scope leg, whose `resolveAnchorScope` keys off
    // `path.basename(anchorDir)` (a mismatch → PATH_DISAGREES → whole-file gating), so validating a
    // random mkdtemp root would diverge from --dest's verdict on a multi-issue run. Staging in
    // os.tmpdir() keeps every byte out of the --dest subtree until a pass (so a refusal leaves nothing
    // under --dest or its default anchors/<seg> parent); the recursive copy — not a rename — avoids EXDEV
    // and carries the nested commissaire/producer/pk.json layout intact. mintIssueAnchor (the SAME
    // byte-copy core) and checkAnchorDir (the ONE validator) are reused unchanged; the only new surface
    // is this stage → validate → place wrapper.
    // dest is resolved above (explicit --dest, or the default computed in the if-block); this guard
    // narrows it to string by control flow (never a cast — no `!`/`as` may cross an input boundary) and
    // captures it before the try (TS resets let-narrowing inside a try). The branch is unreachable today.
    if (dest === undefined) {
        process.stderr.write("faff commissaire audit anchor: internal error — --dest unresolved\n");
        return 2;
    }
    const destPath = dest;
    const staging = fs.mkdtempSync(path.join(os.tmpdir(), "faff-audit-anchor-"));
    try {
        const inner = path.join(staging, issue); // basename(inner) === issue — load-bearing (scope leg)
        const result = mintIssueAnchor(runDir, issue, inner); // SAME core as today; writes only under staging
        if (!result.ok) {
            // no-events / genesis-invalid: mintIssueAnchor refused before writing; validation never runs and
            // the existing exit 3 / 2 mapping is preserved. --dest was never touched (staging only).
            process.stderr.write(`faff commissaire audit anchor: ${result.message}\n`);
            return result.code === "no-events" ? 3 : 2;
        }
        const { checkAnchorDir, sanitiseDisplay } = require("./evidence"); // lazy — keeps the module load graph unchanged
        const check = checkAnchorDir(inner, {}); // validate the ISSUE-named dir, never the tmp root
        if (auditAnchorRefuses(check.status)) {
            for (const line of auditAnchorRefusalLines(check, issue, destPath, sanitiseDisplay))
                process.stderr.write(line + "\n");
            return 4; // NEW — schema refusal, distinct from usage (2) and no-events (3)
        }
        // pass / legacy → place under --dest. cpSync is the identical overwrite-in-place mintIssueAnchor
        // does today (create-only — never deletes a caller-supplied path), so a pre-existing --dest is
        // overwritten-in-place exactly as before and a refusal above never reached this copy. The copy
        // source is the staged <issue> dir, so what lands at --dest is byte-for-byte the tree just validated.
        fs.cpSync(inner, destPath, { recursive: true });
        console.log(JSON.stringify({
            minted: true,
            issue,
            unit_id: issue,
            dest: destPath, // the REAL --dest, never the staging dir
            head: result.head,
            copied_floor_files: result.copiedFloorFiles,
            effects_anchored: result.effectsAnchored,
        }));
        return 0;
    }
    finally {
        // Best-effort — the disposition is already authoritative (--dest reflects it; the exit code
        // reflects it), so a cleanup fault must not change either. Scratch only; --dest is never here.
        try {
            fs.rmSync(staging, { recursive: true, force: true });
        }
        catch { /* scratch cleanup is best-effort */ }
    }
}
// --- CLI shell --------------------------------------------------------------------------
function usage() {
    process.stderr.write("usage: faff commissaire <object> <action> ...  (ADR-0123 object-verb grammar; the flat verbs are retained aliases)\n" +
        "  contract admit    --run-dir DIR --producer ID --contract-revision R [--scope kind,kind] [--governor-dir D] [--producer-dir D] [--force]   (alias: admit)\n" +
        "  contract admit-required --run-dir DIR [--json]   (pure run-start read: {governance_required, unattended, dispatch_state}; exit 0 always; alias: admit-required)\n" +
        "  contract status   --run-dir DIR [--governor-dir D] [--json]   (read-only: {governed, custody, pk_fingerprint}; exit 0, or 2 when the run dir is missing)\n" +
        "  effect declare    --run-dir DIR --producer ID --unit-id U --step S   (stdin: EffectDescriptor[])   (alias: declare)\n" +
        "  effect authorize  --run-dir DIR --producer ID --unit-id U --step S [--level L]   (stdin: {effect, evidence_seq?, level?, attended?, holdout?})   (alias: request-decision)\n" +
        "  effect observe    --run-dir DIR --producer ID --unit-id U --step S   (stdin: EffectDescriptor[])   (alias: observe)\n" +
        "  effect reconcile  --run-dir DIR --unit-id U   (alias: reconcile)\n" +
        "  verdict conclude  --run-dir DIR --unit-id U [--producer ID] [--governor-dir D] [--producer-dir D] [--ts T]   (append the signed conformed_to_contract record, or a refusal; alias: terminal-verdict)\n" +
        "      conformed_to_contract: the run kept to its contract; every protected effect was declared, granted and observed, with no escapes. It does not mean the work was accepted.\n" +
        "      kind_of_entry reports the name stored in the ledger; verdict reports the current name.\n" +
        "  audit seal        --run-dir DIR [--root R] [--bundle-store local]   (build + write the run-close recovery bundle in-process; alias: seal-bundle)\n" +
        "  audit export      --run-dir DIR --dest DIR [--root R] [--bundle-store local]   (copy an already-sealed bundle's manifest + members to DIR)\n" +
        "  (--issue is accepted as a deprecated alias of --unit-id for one release; passing both is a usage error)\n" +
        "  audit verify      --run-dir DIR [--governor-dir D] [--producer-dir D] [--run-id ID] [--base REF [--trust-transport remote|local] [--repo OWNER/NAME]] [--json]   (secret-free replay of the auth leg; exit 0 pass / 1 verify-fail / 2 setup)\n" +
        "      --base reads .commissaire/trust.toml from REF: remote (default, needs --repo) via gh api, local via git show. Only trust.source \"remote-base\" with key_classification \"pinned\" is evidence of a pinned governor;\n" +
        "      \"local-ref\" and \"not-read\" never are. signer_fingerprint is bound to the seq-0 admission; pk_fingerprint is read from pk.json and is unauthenticated.\n" +
        "  audit anchor      --run-dir DIR --unit-id U [--dest DIR] [--root R]   (mint ONE per-unit anchor subdir via mintIssueAnchor; evidence-schema validated at mint — refuses exit 4 on a schema-failing/unvalidatable anchor, writing nothing under --dest; no self-verify, no merge-floor gate)\n" +
        "  governor start    [--key-dir D] [--socket P] [--listen HOST:PORT [--listen-allow-dns NAME|IP | --listen-unrestricted]] [--socket-group-access]   (run the out-of-process governor; the only holder of the signing key; a non-loopback --listen needs one of the two)\n" +
        "  governor rotate   [--key-dir D]   (mint a new signing keypair, keep the root secret, archive the prior fingerprint)\n" +
        "  governor install  --runner-user U --from-tag faff--vX.Y.Z [--admin-user U] [--key-dir D] [--socket-dir D] [--install-prefix D] [--node P] [--json]   (Linux, run as root: install the governor as its own OS user behind a systemd service)\n" +
        "  governor pin      (--socket PATH | --fly-app APP) --runner-user NAME --repo OWNER/NAME [--base BRANCH] [--dry-run]   (run as the human: open a pull request pinning the governor's key fingerprint in .commissaire/trust.toml; refuses a governor it can show is not independent; --fly-app reads the key through fly ssh console)\n" +
        "  governor identify [--socket PATH] [--key-dir D] --json   (print the local governor's identify reply as JSON; run inside the governor's machine)\n" +
        "  governor status   [--socket PATH] [--runner-user NAME] [--repo OWNER/NAME] [--base BRANCH] [--runner-login LOGIN]   (run as the human: report whether a governor's runs can count as independent evidence; exit 0)\n" +
        "  governor uninstall [--purge-key] [--key-dir D] [--socket-dir D] [--install-prefix D] [--json]   (Linux, run as root: remove the service and account; the key directory is kept, owned by root, unless --purge-key)\n");
}
function parseCommissaireArgs(args) {
    const flags = {};
    const rest = [];
    const single = new Set(["--run-dir", "--run", "--producer", "--contract-revision", "--scope", "--unit-id", "--issue", "--step", "--governor-dir", "--producer-dir", "--ts", "--root", "--dest", "--bundle-store", "--level", "--key-dir", "--socket", "--listen", "--run-id", "--base", "--trust-transport", "--repo", "--runner-user", "--admin-user", "--from-tag", "--socket-dir", "--install-prefix", "--node", "--runner-login", "--listen-allow-dns", "--fly-app"]);
    for (let i = 0; i < args.length; i++) {
        const a = args[i];
        if (a === undefined)
            continue;
        if (single.has(a))
            flags[a] = args[++i];
        else if (a === "--json")
            flags["--json"] = true;
        else if (a === "--force")
            flags["--force"] = true;
        else if (a === "--purge-key")
            flags["--purge-key"] = true;
        else if (a === "--dry-run")
            flags["--dry-run"] = true;
        else if (a === "--socket-group-access")
            flags["--socket-group-access"] = true;
        else if (a === "--listen-unrestricted")
            flags["--listen-unrestricted"] = true;
        else
            rest.push(a);
    }
    return { flags, rest };
}
// Argv boundary validator: a single-valued flag read back as a plain `string` (never the
// boolean form), so an fs/path call can never be handed a `true`.
function strFlag(flags, name) {
    const v = flags[name];
    return typeof v === "string" ? v : undefined;
}
function readStdinJson() {
    let raw;
    try {
        raw = fs.readFileSync(0, "utf8");
    }
    catch {
        return { err: "cannot read payload from stdin" };
    }
    try {
        return { value: JSON.parse(raw) };
    }
    catch {
        return { err: "malformed payload (invalid JSON)" };
    }
}
function requireRunDir(flags, verb) {
    const dir = strFlag(flags, "--run-dir");
    if (!dir) {
        process.stderr.write(`faff commissaire ${verb}: --run-dir <dir> is required\n`);
        return null;
    }
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
        process.stderr.write(`faff commissaire ${verb}: run dir missing (${dir}) — initialise the run first\n`);
        return null;
    }
    return dir;
}
// FAFF-1179 — admit in governor-client mode: ask the governor to admit, verify the reply (admission
// signature under the reply's pk AND a matching pk_fingerprint), write the reply's producer key and
// public key locally (owner-only), append the signed admission record at seq 0, and write NO secret.
// Fail-closed throughout: a verification failure, a refusal, or an unreachable governor writes and
// appends nothing and exits non-zero (an unreachable admit is what the run-start path stops on).
function clientAdmit(runDir, producerId, contractRevision, scope, endpoint, force, producerDir, ts) {
    // Re-admit guard — gated on the producer file / pk.json only (no local governor.json in client mode);
    // the governor's admit mints a fresh key, so a second admit without --force would orphan prior records.
    if (!force && (fs.existsSync(producerFileOf(producerDir, producerId)) || fs.existsSync(pkFileOf(producerDir)))) {
        process.stderr.write(`faff commissaire admit: producer ${producerId} is already admitted — re-admit mints a fresh governor key and orphans every record signed under the old material. Pass --force to rotate deliberately.\n`);
        return 2;
    }
    const timeouts = governorClient.resolveTimeouts(findRoot(runDir));
    const res = governorClient.governorRequest(endpoint, { op: "admit", run_id: path.basename(runDir), producer_id: producerId, contract_revision: contractRevision, admitted_scope: scope }, timeouts);
    if (res.unreachable) {
        console.log(JSON.stringify({ admitted: false, governor_unreachable: true, governor: endpointLabel(endpoint) }));
        process.stderr.write(`faff commissaire admit: governor unreachable at ${endpointLabel(endpoint)} (${res.detail})\n`);
        return 2;
    }
    const reply = res.reply;
    if (reply.ok === false) {
        process.stderr.write(`faff commissaire admit: governor refused: ${str(reply.reason) ?? "unknown"}\n`);
        return 2;
    }
    if (!governorClient.verifyAdmitReply(reply)) {
        process.stderr.write("faff commissaire admit: governor admission record failed signature/fingerprint verification — refusing, nothing written\n");
        return 2;
    }
    // The admission record appends at seq 0, so refuse BEFORE persisting any key material when the
    // ledger is already non-empty — otherwise a failed seq-0 append would orphan the producer key /
    // pk.json with no matching admission, and the re-admit guard would then demand --force for nothing.
    const ledgerPath = path.join(runDir, LEDGER_CFG.ledgerFile);
    if (fs.existsSync(ledgerPath) && fs.statSync(ledgerPath).size > 0) {
        process.stderr.write("faff commissaire admit: the ledger is not empty — a governor admission must be the first record (nothing written)\n");
        return 2;
    }
    const admissionRecord = isRecord(reply.admission_record) ? reply.admission_record : {};
    if (!governorRecordConforms(runDir, admissionRecord)) {
        process.stderr.write("faff commissaire admit: governor admission record failed the v0.3 schema — refusing, nothing written\n");
        return 2;
    }
    const admittedScope = Array.isArray(reply.admitted_scope) ? reply.admitted_scope : scope;
    const admittedAt = ts || new Date().toISOString();
    ensureOwnerOnlyDir(producerDir);
    ensureOwnerOnlyDir(path.dirname(producerFileOf(producerDir, producerId)));
    writeOwnerOnlyJson(producerFileOf(producerDir, producerId), {
        producer_id: producerId, contract_revision: contractRevision, key_hex: str(reply.k_producer_hex),
        pk: reply.pk, pk_fingerprint: reply.pk_fingerprint, admitted_scope: admittedScope, status: "admitted", admitted_at: admittedAt,
    });
    writeOwnerOnlyJson(pkFileOf(producerDir), { pk: reply.pk, pk_fingerprint: reply.pk_fingerprint });
    const appended = appendVerbatimGovernorRecord(runDir, admissionRecord);
    if (appended === null) {
        process.stderr.write("faff commissaire admit: could not append the governor admission record at seq 0 (ledger not empty?)\n");
        return 2;
    }
    console.log(JSON.stringify({ admitted: true, producer_id: producerId, admitted_scope: admittedScope, pk_fingerprint: str(reply.pk_fingerprint) ?? null, custody: "governor" }));
    return 0;
}
function cmdAdmit(flags) {
    const runDir = requireRunDir(flags, "admit");
    if (!runDir)
        return 3;
    const producerId = strFlag(flags, "--producer");
    const contractRevision = strFlag(flags, "--contract-revision");
    if (!producerId || !contractRevision) {
        process.stderr.write("faff commissaire admit: --producer and --contract-revision are required\n");
        return 2;
    }
    const scope = (strFlag(flags, "--scope") || "").split(",").map((s) => s.trim()).filter((s) => s !== "");
    const governorDir = governorDirOf(runDir, strFlag(flags, "--governor-dir"));
    const producerDir = producerDirOf(runDir, strFlag(flags, "--producer-dir"));
    // FAFF-1179 — governor-client mode: a configured governor is asked to admit (the runner holds no
    // secret); a not-configured run is in-process below, unchanged. A read-error fails closed (the
    // throw propagates to the dispatch boundary); a malformed switch value is a clean exit 2.
    const g = resolveGovernorForVerb(runDir);
    if (g.kind === "fault") {
        process.stderr.write(`faff commissaire admit: ${g.message}\n`);
        return 2;
    }
    if (g.resolved.configured) {
        return clientAdmit(runDir, producerId, contractRevision, scope, g.resolved.endpoint, !!flags["--force"], producerDir, strFlag(flags, "--ts"));
    }
    if (path.resolve(governorDir) === path.resolve(producerDir)) {
        process.stderr.write("faff commissaire admit: --governor-dir and --producer-dir must differ (the SK and a producer key must never share one custodian)\n");
        return 2;
    }
    // FAFF-978: admit is NOT idempotent by construction — a second admit mints a fresh keypair +
    // master, which would silently orphan every record already signed under the old material (the
    // whole audit trail becomes unverifiable). Refuse when governor OR this producer's material
    // already exists, unless --force is given (a deliberate key rotation the operator owns).
    if (!flags["--force"] && (fs.existsSync(governorFileOf(governorDir)) || fs.existsSync(producerFileOf(producerDir, producerId)))) {
        process.stderr.write(`faff commissaire admit: producer ${producerId} (or its governor) is already admitted — re-admitting mints a new keypair + master and orphans every record signed under the old material. Pass --force to rotate deliberately.\n`);
        return 2;
    }
    // Governor half: mint the keypair + master, hold SK + master in the governor dir only.
    // FAFF-1140 — guard the mint: a crypto failure here must surface as a clean exit 4 (admit internal
    // failure) with NOTHING written, never an unguarded throw the run-start prose cannot branch on. The
    // guard wraps ONLY the mint — the first secret write below (ensureOwnerOnlyDir, then
    // writeOwnerOnlyJson) is the earliest side-effect, so an exit 4 leaves no partial governor.json.
    // Exits 0/2/3 are unchanged.
    let kp;
    let masterSecret;
    try {
        kp = mintGovernorKeypair();
        masterSecret = require("node:crypto").randomBytes(32).toString("hex");
    }
    catch (e) {
        process.stderr.write(`faff commissaire admit: keypair/master mint failed: ${e instanceof Error ? e.message : String(e)}\n`);
        return 4;
    }
    ensureOwnerOnlyDir(governorDir);
    writeOwnerOnlyJson(governorFileOf(governorDir), { sk: kp.sk, pk: kp.pk, pk_fingerprint: kp.pk_fingerprint, master_secret: masterSecret });
    // Producer half: derive + deliver K_producer (never SK, never master); publish PK. The branded
    // admission API is the mint/admission edge: producerId/contractRevision are freshly minted here
    // from trusted CLI input and a raw string would be a TS2345 on this production path.
    const admittedProducerId = producerAuth.asProducerId(producerId);
    const admittedContractRevision = producerAuth.asContractRevisionId(contractRevision);
    const key = producerAuth.admitProducerKey(masterSecret, admittedProducerId, admittedContractRevision);
    const admittedAt = strFlag(flags, "--ts") || new Date().toISOString();
    ensureOwnerOnlyDir(producerDir);
    ensureOwnerOnlyDir(path.dirname(producerFileOf(producerDir, producerId)));
    writeOwnerOnlyJson(producerFileOf(producerDir, producerId), {
        producer_id: producerId, contract_revision: contractRevision, key_hex: key.toString("hex"),
        pk: kp.pk, pk_fingerprint: kp.pk_fingerprint, admitted_scope: scope, status: "admitted", admitted_at: admittedAt,
    });
    writeJson(pkFileOf(producerDir), { pk: kp.pk, pk_fingerprint: kp.pk_fingerprint });
    // Append a signed admission record to the ledger (author = commissaire) for the audit trail.
    appendCommissaireRecord(runDir, kp.sk, producerId, contractRevision, {
        kind_of_entry: "admission", unit_id: "-", step: "admit",
        payload: { producer_id: producerId, contract_revision: contractRevision, admitted_scope: scope, pk_fingerprint: kp.pk_fingerprint, admitted_at: admittedAt },
    }, strFlag(flags, "--ts"));
    const out = { admitted: true, producer_id: producerId, admitted_scope: scope, pk_fingerprint: kp.pk_fingerprint, governor_dir: governorDir, producer_dir: producerDir };
    console.log(JSON.stringify(out));
    return 0;
}
// FAFF-1140 — `contract admit-required` (flat alias `admit-required`): the pure run-start projection
// the fail-closed gate consults after a failed admit. It answers "was this run REQUIRED to be governed?"
// so the orchestrator can refuse a required run rather than silently proceed ungoverned. Read-only,
// total, exit 0 always — it writes nothing and never throws. `unattended` is resolved from the SAME
// shared abort-axis resolver the sentry-poller uses (no second definition of unattended); `dispatch_state`
// is "absent" (a self-drain run-start has no dispatch cut above it — the fail-closed default). A
// malformed/unreadable ledger cannot prove the run optional, so it resolves fail-closed (unattended:true).
function cmdAdmitRequired(flags) {
    const runDir = strFlag(flags, "--run-dir");
    const dispatch_state = "absent";
    let unattended;
    let ledger = null;
    try {
        ledger = readLedger(runDir);
    }
    catch {
        ledger = null;
    }
    if (!ledger) {
        unattended = true; // cannot prove optional ⇒ required (fail-closed)
    }
    else {
        let cfg = {};
        let cfgFault = false;
        try {
            cfg = readGovernanceConfig(findRoot(runDir));
        }
        catch {
            cfg = {};
            cfgFault = true;
        }
        // An UNREADABLE config cannot prove the run optional: an L3 run declares its unattendedness in
        // config (the fly-ci-l3-runner's autonomous.unattended:true), so a config that throws must
        // fail-closed exactly like a malformed ledger, never silently resolve unattended:false. A readable
        // config that simply lacks the key is legitimately optional (fail-open). L4 needs no config —
        // resolveAbortAxisUnattended short-circuits on the ledger level before the config is consulted.
        if (cfgFault && ledger.level !== "L4")
            unattended = true;
        else
            unattended = resolveAbortAxisUnattended(ledger, cfg);
    }
    const governance_required = requiresSelfConsistencyStamp(unattended, dispatch_state);
    console.log(JSON.stringify({ governance_required, unattended, dispatch_state }));
    return 0;
}
// FAFF-1176 / FAFF-1179 — `contract status`: the read the runner's skills use to decide whether a run
// is governed and under which custody. Custody is READ from the admission record (the authoritative,
// present-for-both-custodies source): `payload.custody: "governor"` ⇒ governor, absent ⇒ in-process
// by convention. A governor run writes pk.json but NO governor.json, so `governed` can no longer be
// mere governor-file existence; it is `custody != null`, where custody is governor (the admission
// label), else in-process when an admission record, a governor.json, or a pk.json exists, else null.
// The output is built from three named fields only, so SK / master never reach stdout. For a governor
// run, where pk.json is available the read verifies the admission signature under it before reporting
// governor, and never claims more than the bytes on disk support. Read-only; exit 0 for any run dir.
function cmdContractStatus(flags) {
    const runDir = requireRunDir(flags, "contract status");
    if (!runDir)
        return 2;
    const override = strFlag(flags, "--governor-dir");
    const producerDir = strFlag(flags, "--producer-dir");
    const admission = readLedgerEntries(runDir).find((e) => e.kind_of_entry === "admission" && e.author === "commissaire") ?? null;
    const admissionCustody = admission && isRecord(admission.payload) ? str(admission.payload.custody) : undefined;
    const govFileExists = fs.existsSync(governorFileOf(governorDirOf(runDir, override)));
    const pkExists = fs.existsSync(pkFileOf(producerDirOf(runDir, producerDir)));
    let out;
    if (admissionCustody === "governor") {
        // Governor custody: the label is the authoritative, recorded value (contract status reads the
        // ledger, it never probes the socket). The fingerprint is a stronger claim, so it is presented
        // ONLY when the held public key actually verifies the admission signature — where pk.json is
        // absent or does not verify, the read reports null rather than claim more than the bytes support.
        const pkRec = parseGovernedRecord(readJson(pkFileOf(producerDirOf(runDir, producerDir))));
        const verified = pkRec != null && admission != null && verifyDecision(admission, pkRec.pk);
        const recordedFp = (admission && isRecord(admission.payload) ? str(admission.payload.pk_fingerprint) : undefined) ?? null;
        out = { governed: true, custody: "governor", pk_fingerprint: verified ? recordedFp : null };
    }
    else if (admission || govFileExists || pkExists) {
        const gov = readGovernorRecord(runDir, override);
        out = { governed: true, custody: "in-process", pk_fingerprint: (gov && str(gov.pk_fingerprint)) ?? null };
    }
    else {
        out = { governed: false, custody: null, pk_fingerprint: null };
    }
    console.log(JSON.stringify(out));
    return 0;
}
function loadProducerKey(runDir, flags, producerId, verb) {
    const producerDir = producerDirOf(runDir, strFlag(flags, "--producer-dir"));
    const admission = parseAdmissionRecord(readJson(producerFileOf(producerDir, producerId)));
    if (!admission) {
        process.stderr.write(`faff commissaire ${verb}: producer ${producerId} is not admitted (run \`admit\` first)\n`);
        return null;
    }
    // FAFF-978: refuse a REVOKED producer here, BEFORE any ledger append — otherwise a revoked
    // producer's request/declare/observe record lands in the ledger (polluting the audit trail) and
    // is only rejected later by evaluateDecisionRequest / the auth leg. This does NOT change the
    // killed-producer property: records written BEFORE revocation still fail the auth leg fail-closed.
    if (admission.status === "revoked") {
        process.stderr.write(`faff commissaire ${verb}: producer ${producerId} is revoked — no further records may be written\n`);
        return null;
    }
    const keyHex = str(admission.key_hex);
    if (keyHex === undefined) {
        process.stderr.write(`faff commissaire ${verb}: producer ${producerId} admission is missing its key material\n`);
        return null;
    }
    return { admission, key: Buffer.from(keyHex, "hex"), producerDir };
}
function cmdProducerLedger(flags, verb, kindOfEntry) {
    const runDir = requireRunDir(flags, verb);
    if (!runDir)
        return 3;
    const producerId = strFlag(flags, "--producer"), unit = strFlag(flags, "--unit-id"), step = strFlag(flags, "--step");
    if (!producerId || !unit || !step) {
        process.stderr.write(`faff commissaire ${verb}: --producer, --unit-id and --step are required\n`);
        return 2;
    }
    const loaded = loadProducerKey(runDir, flags, producerId, verb);
    if (!loaded)
        return 2;
    const payload = readStdinJson();
    if (payload.err) {
        process.stderr.write(`faff commissaire ${verb}: ${payload.err}\n`);
        return 2;
    }
    const descriptors = Array.isArray(payload.value) ? payload.value : [payload.value];
    if (descriptors.length === 0) {
        process.stderr.write(`faff commissaire ${verb}: no effect descriptors in payload\n`);
        return 1;
    }
    for (let i = 0; i < descriptors.length; i++) {
        const v = effectDescriptorViolations(descriptors[i]);
        if (v.length) {
            for (const x of v)
                process.stderr.write(`- descriptor[${i}]: ${x}\n`);
            return 1;
        }
    }
    const bodies = descriptors.map((d) => ({ kind_of_entry: kindOfEntry, unit_id: unit, step, effect: normEffect(d) }));
    const written = appendProducerRecords(runDir, loaded.key, producerId, str(loaded.admission.contract_revision), bodies, strFlag(flags, "--ts"));
    console.log(JSON.stringify(written.length === 1 ? written[0] : written));
    return 0;
}
function cmdRequestDecision(flags) {
    const runDir = requireRunDir(flags, "request-decision");
    if (!runDir)
        return 3;
    const producerId = strFlag(flags, "--producer"), unit = strFlag(flags, "--unit-id"), step = strFlag(flags, "--step");
    if (!producerId || !unit || !step) {
        process.stderr.write("faff commissaire request-decision: --producer, --unit-id and --step are required\n");
        return 2;
    }
    const loaded = loadProducerKey(runDir, flags, producerId, "request-decision");
    if (!loaded)
        return 2;
    // FAFF-1179 — resolve the governor switch. In-process mode needs the local governor material
    // (SK + master); governor-client mode needs the public key (pk.json) to verify the returned
    // verdict. A read-error propagates (fail-closed); a malformed switch value is a clean exit 2.
    const g = resolveGovernorForVerb(runDir);
    if (g.kind === "fault") {
        process.stderr.write(`faff commissaire request-decision: ${g.message}\n`);
        return 2;
    }
    const governed = g.resolved.configured;
    const gov = governed ? null : readGovernorRecord(runDir, strFlag(flags, "--governor-dir"));
    const governorPk = governed ? commissairePublicKey(runDir, strFlag(flags, "--governor-dir"), strFlag(flags, "--producer-dir")).pk : null;
    if (!governed && !gov) {
        process.stderr.write("faff commissaire request-decision: no governor material (run `admit` first)\n");
        return 2;
    }
    if (governed && !governorPk) {
        process.stderr.write("faff commissaire request-decision: no governor public key (run `admit` against the governor first)\n");
        return 2;
    }
    const payload = readStdinJson();
    if (payload.err) {
        process.stderr.write(`faff commissaire request-decision: ${payload.err}\n`);
        return 2;
    }
    const req = isRecord(payload.value) ? payload.value : {};
    const contractRevision = str(loaded.admission.contract_revision);
    // FAFF-1034: the level policy inputs — level from --level (wins) or the stdin payload, attended
    // and holdout from the payload. All optional; when level is absent the composed verdict is
    // byte-identical to today (evaluateLevelPolicy passes an absent level, and undefined payload keys
    // drop out of both the physical JSON line and the HMAC image).
    const levelFlag = strFlag(flags, "--level");
    const level = levelFlag !== undefined ? levelFlag : req.level;
    const attended = req.attended;
    const holdout = req.holdout;
    // Producer half: build + HMAC the request record, append it (author = producer).
    const requestBody = { kind_of_entry: "effect-decision-request", unit_id: unit, step, payload: { effect: req.effect, declared_ref: req.declared_ref ?? null, evidence_seq: req.evidence_seq, level, attended, holdout } };
    // FAFF-979: read the full-ledger snapshot INSIDE the same append lock as the request record,
    // so the freshness/coverage legs evaluate exactly the ledger as it stood the instant the
    // request was chained (no unlocked re-read that a concurrent append could slip into).
    const { minted, snapshot } = appendProducerRecords(runDir, loaded.key, producerId, contractRevision, [requestBody], strFlag(flags, "--ts"), { withSnapshot: true });
    const requestRecord = minted[0];
    // FAFF-979 test seam: FAFF_TEST_LEDGER_INTERLEAVE names a file whose raw bytes are appended
    // to the ledger AFTER the lock released, simulating a concurrent append landing in the old
    // interleave window. Because evaluation uses the pinned `snapshot` (captured under the lock,
    // excluding this append), the verdict is unaffected. Test-only; a no-op unless the env is set.
    if (process.env.FAFF_TEST_LEDGER_INTERLEAVE) {
        try {
            fs.appendFileSync(path.join(runDir, LEDGER_CFG.ledgerFile), fs.readFileSync(process.env.FAFF_TEST_LEDGER_INTERLEAVE));
        }
        catch { /* seam is best-effort */ }
    }
    // FAFF-1179 — governor-client mode: the request is chained; now ask the governor to sign the
    // verdict at the next position, verify it under the held pk.json, and append it under the lock
    // with the lost-race retry. No in-process signing on this path (ADR 0135 decision 1).
    if (governed && g.resolved.configured) {
        const endpoint = g.resolved.endpoint;
        const timeouts = governorClient.resolveTimeouts(findRoot(runDir));
        const buildAuthorizeRequest = () => {
            const snap = governorLedgerSnapshot(runDir);
            return {
                op: "authorize", run_id: path.basename(runDir), producer_id: producerId, unit_id: unit, step,
                ledger: snap.ledger, at: snap.at, request_seq: requestRecord.seq,
                effect: req.effect, declared_ref: req.declared_ref ?? null, evidence_seq: req.evidence_seq, level, attended, holdout,
            };
        };
        const result = governorClient.appendGovernorRecordWithRetry({
            ask: () => governorClient.classifyAskResult(governorClient.governorRequest(endpoint, buildAuthorizeRequest(), timeouts)),
            verify: (rec) => verifyDecision(rec, governorPk) && governorRecordConforms(runDir, rec),
            appendVerbatim: (rec) => appendVerbatimGovernorRecord(runDir, rec),
        });
        if ("unreachable" in result)
            return parkGovernor("governor-unreachable-at-authorize", unit);
        if ("park" in result)
            return parkGovernor(result.park, unit);
        if ("refused" in result) {
            process.stderr.write(`faff commissaire request-decision: governor refused: ${result.refused.reason}\n`);
            return 2;
        }
        const rec = result.record;
        const vp = isRecord(rec.payload) ? rec.payload : {};
        console.log(JSON.stringify({ verdict: str(vp.verdict) ?? null, reason: str(vp.reason) ?? null, verdict_seq: rec.seq, request_seq: requestRecord.seq }));
        return 0;
    }
    // Commissaire half (in-process): re-derive the key from master, authenticate, evaluate, sign the verdict.
    const key = deriveKey(str(gov && gov.master_secret), producerId, contractRevision);
    const decision = evaluateDecisionRequest(loaded.admission, requestRecord, key, snapshot);
    // FAFF-1034: compose the level policy ABOVE the pure verdict. grant iff BOTH pass; else deny with
    // the first failing reason (the pure legs are named first, then the level policy). The policy
    // result AND its inputs are recorded in the verdict payload beside the pure reason for replay.
    const levelPolicy = evaluateLevelPolicy({ level, attended, holdout });
    const composed = composeDecision(decision, levelPolicy);
    // The pure-verdict/level-policy metadata is recorded only when a level was actually supplied, so a
    // no-level (ungoverned-style) authorize writes a verdict record byte-identical to today; undefined
    // level/attended/holdout drop out of both the JSON line and the signature image regardless.
    const verdictPayload = { request_seq: requestRecord.seq, verdict: composed.verdict, reason: composed.reason, effect: req.effect, level, attended, holdout };
    if (level != null) {
        verdictPayload.level_policy = levelPolicy;
        verdictPayload.pure_verdict = decision.verdict;
        verdictPayload.pure_reason = decision.reason;
    }
    const verdictBody = { kind_of_entry: "effect-decision-verdict", unit_id: unit, step, payload: verdictPayload };
    const verdictRecord = appendCommissaireRecord(runDir, gov && gov.sk, producerId, contractRevision, verdictBody, strFlag(flags, "--ts"));
    console.log(JSON.stringify({ verdict: composed.verdict, reason: composed.reason, verdict_seq: verdictRecord.seq, request_seq: requestRecord.seq }));
    return 0;
}
function cmdReconcile(flags) {
    const runDir = requireRunDir(flags, "reconcile");
    if (!runDir)
        return 3;
    const unit = strFlag(flags, "--unit-id") || null;
    const result = readRunEffects(runDir, unit);
    console.log(JSON.stringify({ ...result, escapes: withUnitId(result.escapes) }));
    return 0;
}
// --- verb 5: `verdict conclude` (in-process, FAFF-1000) ----------------------------------
// A refusal is a COMPLETED evaluation that concluded "not yet", not an error: it is printed and
// exits 0 (mirroring evaluateDecisionRequest's grant/deny-is-not-an-error convention) and writes
// NOTHING to the ledger (a negative `outcome_rejected` record is out of scope — spec §2). The one
// setup error, `no-governor` (admit was never run), exits 2, matching cmdRequestDecision.
// One-release dual output (FAFF-1167): every escape carries `unit_id` beside the legacy `issue`.
function withUnitId(escapes) {
    return escapes.map((e) => ({ ...e, unit_id: e.issue }));
}
function refuseVerdict(reason, unit, detail) {
    console.log(JSON.stringify({ verdict: "refused", reason, issue: unit, unit_id: unit, ...(detail || {}) }));
    return reason === "no-governor" ? 2 : 0;
}
// `verdict conclude` — the record only Commissaire may issue (V5 master doc). Validate the run dir
// and governor, resolve which producer's contract this concludes, check the three preconditions the
// issue names against the EXISTING ledger (producer admitted, no unreconciled escape, evidence
// present), and — only if all three pass — append one signed schema:3 `conformed_to_contract`
// record. Idempotent: a repeat call for an already-concluded issue returns the existing seq.
function cmdTerminalVerdict(flags) {
    const runDir = requireRunDir(flags, "verdict conclude");
    if (!runDir)
        return 3;
    const issue = strFlag(flags, "--unit-id");
    if (!issue) {
        process.stderr.write("faff commissaire verdict conclude: --unit-id is required\n");
        return 2;
    }
    const ledger = readLedgerEntries(runDir);
    const entries = ledger.filter((e) => matchesUnit(e, issue));
    if (entries.length === 0)
        return refuseVerdict("no-evidence", issue);
    // Idempotent re-conclude: a prior authenticated conclusion (current or legacy kind) for this issue is
    // returned, never doubled. The key is the governor's whenever governor material exists, so a
    // tampered producer-dir pk.json never decides; audit verify still reports the tamper.
    const { pk: concludedKey } = commissairePublicKey(runDir, strFlag(flags, "--governor-dir"), strFlag(flags, "--producer-dir"));
    const existing = entries.find((e) => conclusionKindOf(e) !== null && e.author === "commissaire" && concludedKey != null && verifyDecision(e, concludedKey));
    if (existing) {
        console.log(JSON.stringify({ verdict: CONCLUSION_KIND, kind_of_entry: conclusionKindOf(existing), issue, unit_id: issue, idempotent: true, seq: existing.seq }));
        return 0;
    }
    const producerIds = [...new Set(entries.map((e) => str(e.producer_id)).filter((x) => x != null && x !== "-"))];
    const flagProducer = strFlag(flags, "--producer");
    let producerId;
    if (flagProducer) {
        if (!producerIds.includes(flagProducer))
            return refuseVerdict("no-evidence", issue, { producer_id: flagProducer });
        producerId = flagProducer;
    }
    else if (producerIds.length === 1) {
        const only = producerIds[0];
        if (only === undefined)
            return refuseVerdict("no-evidence", issue);
        producerId = only;
    }
    else {
        return refuseVerdict("ambiguous-producer", issue, { producers: producerIds });
    }
    const admission = parseAdmissionRecord(readJson(producerFileOf(producerDirOf(runDir, strFlag(flags, "--producer-dir")), producerId)));
    if (!admission || admission.status === "revoked")
        return refuseVerdict("producer-not-admitted", issue, { producer_id: producerId });
    // Over the whole ledger with the unit filter, so a dual-key record (unattributable, so possibly
    // this unit's) surfaces as a rejected-unit-key escape and refuses the conclusion.
    const escapeResult = readRunEffects(runDir, issue);
    if (escapeResult.any_escape)
        return refuseVerdict("unreconciled-escape", issue, { escapes: withUnitId(escapeResult.escapes) });
    // FAFF-1179 — governor-client conclude: the local preconditions above (admitted, no escape,
    // evidence present, idempotency) ran as today; now run the remaining checks that do NOT need the
    // local governor file (grant coverage + a single honest revision, keyed on pk.json), then ask the
    // governor to sign the conclusion, verify it under pk.json, and append with the lost-race retry. An
    // idempotent reply returns the existing seq without appending; an unreachable governor parks —
    // conclude NEVER signs in-process on a configured run (ADR 0135 decision 1, the terminal record).
    {
        const gc = resolveGovernorForVerb(runDir);
        if (gc.kind === "fault") {
            process.stderr.write(`faff commissaire verdict conclude: ${gc.message}\n`);
            return 2;
        }
        if (gc.resolved.configured) {
            if (concludedKey == null)
                return refuseVerdict("no-governor-key", issue);
            const admissionFp = str(admission.pk_fingerprint);
            // Fail closed at the SAME fingerprint invariant the in-process path enforces (FAFF-1008): the
            // admission record's recorded fingerprint must match the governor public key (pk.json) that will
            // verify the returned conclusion. In governor mode the pinned key IS pk.json, so compare against
            // pkFingerprint(concludedKey) — unconditional, not only when a protected effect was observed.
            let keyFp = null;
            try {
                keyFp = pkFingerprint(concludedKey);
            }
            catch {
                keyFp = null;
            }
            if (admissionFp == null || keyFp == null || admissionFp !== keyFp) {
                return refuseVerdict("pk-fingerprint-mismatch", issue, { producer_id: producerId, producer_pk_fingerprint: admission.pk_fingerprint ?? null, governor_pk_fingerprint: keyFp });
            }
            const observedProtectedG = ledger.filter((e) => e.kind_of_entry === "observe" && matchesUnit(e, issue) && isRecord(e.effect) && isProtectedKind(e.effect.kind));
            if (observedProtectedG.length > 0) {
                const coverage = grantCoverage(ledger, issue, concludedKey, admissionFp);
                if (!coverage.covered)
                    return refuseVerdict("ungranted-protected-effect", issue, { uncovered: coverage.uncovered });
            }
            const revsG = [...new Set(entries.map((e) => str(e.contract_revision)).filter((x) => x != null))];
            if (revsG.length > 1)
                return refuseVerdict("ambiguous-contract-revision", issue, { contract_revisions: revsG.slice().sort() });
            const endpoint = gc.resolved.endpoint;
            const timeouts = governorClient.resolveTimeouts(findRoot(runDir));
            const buildConcludeRequest = () => {
                const snap = governorLedgerSnapshot(runDir);
                return { op: "conclude", run_id: path.basename(runDir), unit_id: issue, producer_id: producerId, ledger: snap.ledger, at: snap.at };
            };
            const result = governorClient.appendGovernorRecordWithRetry({
                ask: () => governorClient.classifyAskResult(governorClient.governorRequest(endpoint, buildConcludeRequest(), timeouts)),
                verify: (rec) => verifyDecision(rec, concludedKey) && governorRecordConforms(runDir, rec),
                appendVerbatim: (rec) => appendVerbatimGovernorRecord(runDir, rec),
            });
            if ("unreachable" in result)
                return parkGovernor("governor-unreachable-at-conclude", issue);
            if ("park" in result)
                return parkGovernor(result.park, issue);
            if ("refused" in result)
                return refuseVerdict(result.refused.reason, issue, { producer_id: producerId });
            if ("idempotent" in result) {
                console.log(JSON.stringify({ verdict: CONCLUSION_KIND, kind_of_entry: conclusionKindOf(result.record) ?? CONCLUSION_KIND, issue, unit_id: issue, idempotent: true, seq: result.record.seq }));
                return 0;
            }
            console.log(JSON.stringify({ verdict: CONCLUSION_KIND, kind_of_entry: CONCLUSION_KIND, issue, unit_id: issue, producer_id: producerId, seq: result.record.seq }));
            return 0;
        }
    }
    const gov = readGovernorRecord(runDir, strFlag(flags, "--governor-dir"));
    if (!gov)
        return refuseVerdict("no-governor", issue); // setup error — exit 2, not a governed refusal
    // FAFF-1008 item 2: fail closed at conclude time when the admission and governor custodians
    // disagree on the public-key fingerprint (a missing fingerprint on either side counts as a
    // mismatch). The audit-leg check in verifyAuthLeg stays the authority; this catches the common
    // mismatched-dirs case before the record is signed rather than at audit.
    const admissionFp = str(admission.pk_fingerprint);
    const govFp = str(gov.pk_fingerprint);
    if (admissionFp == null || govFp == null || admissionFp !== govFp) {
        return refuseVerdict("pk-fingerprint-mismatch", issue, {
            producer_id: producerId,
            producer_pk_fingerprint: admission.pk_fingerprint ?? null,
            governor_pk_fingerprint: gov.pk_fingerprint ?? null,
        });
    }
    // FAFF-1225: grant coverage — refuse unless every observed protected effect (merge /
    // branch-delete / pr-create) carries a signed covering grant earlier in the chain. Placed here
    // because the check needs gov.pk_fingerprint, the pinned fingerprint the two checks above read
    // and agree on; concludedKey (the governor PK) was already resolved at the idempotency read.
    // chokepointPermit is the one grant verifier, reused not re-derived. A run observing no protected
    // effect falls through unchanged; only an observed protected effect gates the conclusion.
    const observedProtected = ledger.filter((e) => e.kind_of_entry === "observe" && matchesUnit(e, issue) && isRecord(e.effect) && isProtectedKind(e.effect.kind));
    if (observedProtected.length > 0) {
        if (concludedKey == null)
            return refuseVerdict("no-governor-key", issue);
        const coverage = grantCoverage(ledger, issue, concludedKey, str(gov.pk_fingerprint));
        if (!coverage.covered)
            return refuseVerdict("ungranted-protected-effect", issue, { uncovered: coverage.uncovered });
    }
    // FAFF-1008 item 1: label the terminal record from the signed ledger, not the live admission
    // file. A single distinct revision over the issue's entries is the honest label; more than one
    // means the evidence spans revisions and there is no honest label to stamp — refuse rather than
    // guess. The `> 1` guard (not `!= 1`) lets an empty set fall back to the admission's revision so a
    // non-governed edge (no entry carries a revision) cannot crash conclude.
    const revs = [...new Set(entries.map((e) => str(e.contract_revision)).filter((x) => x != null))];
    if (revs.length > 1)
        return refuseVerdict("ambiguous-contract-revision", issue, { contract_revisions: revs.slice().sort() });
    const firstRev = revs[0];
    const concludedRevision = (revs.length === 1 && firstRev !== undefined) ? firstRev : str(admission.contract_revision);
    const seqs = entries.map((e) => num(e.seq)).filter((s) => s !== undefined && Number.isInteger(s));
    const body = {
        kind_of_entry: CONCLUSION_KIND, unit_id: issue, step: "conclude",
        payload: {
            producer_id: producerId, contract_revision: concludedRevision,
            evidence_seq_range: [Math.min(...seqs), Math.max(...seqs)], escapes_checked: true,
        },
    };
    const record = appendCommissaireRecord(runDir, gov.sk, producerId, concludedRevision, body, strFlag(flags, "--ts"));
    console.log(JSON.stringify({ verdict: CONCLUSION_KIND, kind_of_entry: CONCLUSION_KIND, issue, unit_id: issue, producer_id: producerId, seq: record.seq }));
    return 0;
}
// The facade reaches only the LOCAL BundleStore occupant in-process. The git-remote occupant lives
// in bundle.js (it needs node:child_process + config.js), which the denylist-clean facade must never
// require — so `--bundle-store git-remote` is refused here, never silently downgraded to local.
function resolveFacadeStore(flags, verb) {
    const name = strFlag(flags, "--bundle-store") || "local";
    if (name !== "local") {
        process.stderr.write(`faff commissaire ${verb}: --bundle-store ${name} is not reachable from the standalone facade — only the local occupant runs in-process (the git-remote occupant requires the config-coupled bundle path FAFF-999's import independence excludes)\n`);
        return null;
    }
    const root = strFlag(flags, "--root") || findRoot();
    return { store: localBundleStore(root), root };
}
// A monotonic boundary_seq scoped to (run_id, run_segment_id), resolved from the store's own listing
// — the same rule publishBundle's nextBoundarySeq applies (a re-seal of the SAME boundary_key gets
// back its OWN seq so the idempotent-no-op digest holds). The seq is one past the max over ALL
// boundaries in the segment, so run-close is 0 only in an otherwise-empty segment — it is max+1 when
// issue-merge-floor siblings coexist, exactly as publishBundle produces (the store keys the bundle
// dir by boundary_key, not boundary_seq, so headDigest/member still find it at any seq — see
// cmdAuditExport). Inlined rather than imported: nextBoundarySeq lives in the denylisted bundle.js,
// and this is a trivial store-listing helper, not forked integrity logic.
function facadeNextBoundarySeq(store, run_id, run_segment_id, boundary_key) {
    const existing = store.listBoundaries(run_id, run_segment_id) || [];
    const mine = existing.find((b) => b.boundary_key === boundary_key);
    if (mine && Number.isInteger(mine.boundary_seq))
        return mine.boundary_seq;
    return existing.reduce((max, b) => Math.max(max, Number.isInteger(b.boundary_seq) ? b.boundary_seq : -1), -1) + 1;
}
// --- verb 6: `audit seal` (in-process, FAFF-1000) ----------------------------------------
// Build the run-close bundle from the run dir's own ledger/anchor bytes and write it to the local
// store — the same bytes `faff bundle publish --boundary-kind run-close` would produce, without
// spawning it. boundary_key is the LITERAL constant "run-close" (NOT basename(runDir): buildBundle
// requires boundary_key === "run-close" for a run-close bundle, so the old stub's basename always
// threw and `audit seal` never once sealed a bundle — the reproduced pre-existing bug).
function cmdSealBundle(flags) {
    const runDir = requireRunDir(flags, "audit seal");
    if (!runDir)
        return 3;
    const resolved = resolveFacadeStore(flags, "audit seal");
    if (!resolved)
        return 2;
    const { store, root } = resolved;
    const run_id = path.basename(runDir);
    const buildAt = (boundary_seq) => buildBundle(runDir, { run_id, boundary_kind: "run-close", boundary_key: "run-close", boundary_seq }, root);
    let built;
    try {
        built = buildAt(0); // probe build — learns run_segment_id from buildBundle's own single ledger read
        const seq = facadeNextBoundarySeq(store, run_id, built.manifest.identity.run_segment_id, "run-close");
        if (seq !== 0)
            built = buildAt(seq);
    }
    catch (e) {
        process.stderr.write(`faff commissaire audit seal: ${e instanceof Error ? e.message : String(e)}\n`);
        return 1;
    }
    const { manifest, memberBytes } = built;
    const result = store.put(manifest.identity, memberBytes, manifest);
    console.log(JSON.stringify({
        sealed: result.ok !== false, idempotent: !!result.idempotent,
        identity: manifest.identity, bundle_manifest_digest: manifest.bundle_manifest_digest,
    }));
    // ok (including store_unavailable, which never fails the run — same rule as `bundle publish`) -> 0;
    // a genuine failure (e.g. identity-conflict) -> 1.
    if (result.ok === false && result.reason !== "store_unavailable")
        return 1;
    return 0;
}
// --- `audit export` (new, FAFF-1000) -----------------------------------------------------
// Copy an ALREADY-sealed run-close bundle's manifest + member bytes to --dest. Never seals
// implicitly (that is `audit seal`'s job): a bundle the store cannot head is `not-sealed`. Refuses a
// non-empty --dest rather than merge/overwrite — an export is a clean, verifiable copy.
function cmdAuditExport(flags) {
    const runDir = requireRunDir(flags, "audit export");
    if (!runDir)
        return 3;
    const dest = strFlag(flags, "--dest");
    if (!dest) {
        process.stderr.write("faff commissaire audit export: --dest <dir> is required\n");
        return 2;
    }
    const resolved = resolveFacadeStore(flags, "audit export");
    if (!resolved)
        return 2;
    const store = resolved.store;
    const run_id = path.basename(runDir);
    // run_segment_id — the SAME read buildBundle does (owner.epoch off run-ledger.json).
    let run_segment_id;
    try {
        const ledgerObj = parseGovernedRecord(JSON.parse(fs.readFileSync(path.join(runDir, "run-ledger.json"), "utf8")));
        const owner = ledgerObj && isRecord(ledgerObj.owner) ? ledgerObj.owner : undefined;
        run_segment_id = Number((owner && owner.epoch) || 0);
    }
    catch (e) {
        process.stderr.write(`faff commissaire audit export: cannot read run-ledger.json (${e instanceof Error ? e.message : String(e)})\n`);
        return 1;
    }
    const identity = { run_id, run_segment_id, boundary_kind: "run-close", boundary_key: "run-close", boundary_seq: 0 };
    const head = store.headDigest(identity);
    if (head.status !== "ok") {
        console.log(JSON.stringify({ exported: false, reason: "not-sealed" }));
        return 1;
    }
    // --dest must be absent or empty — never blend a partial prior export with a new one.
    if (fs.existsSync(dest)) {
        let names;
        try {
            names = fs.readdirSync(dest);
        }
        catch {
            names = ["<unreadable>"];
        }
        if (names.length > 0) {
            console.log(JSON.stringify({ exported: false, reason: "dest-not-empty" }));
            return 1;
        }
    }
    fs.mkdirSync(dest, { recursive: true });
    const manifest = { version: head.version, identity: head.identity, members: head.memberRefs, bundle_manifest_digest: head.digest };
    fs.writeFileSync(path.join(dest, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
    for (const name of requiredMembersFor(head.version)) {
        const member = store.member(identity, name);
        if (member.status !== "ok") {
            console.log(JSON.stringify({ exported: false, reason: "not-sealed", member: name }));
            return 1;
        }
        fs.writeFileSync(path.join(dest, `${name}.bin`), member.bytes);
    }
    console.log(JSON.stringify({ exported: true, dest, identity: head.identity, bundle_manifest_digest: head.digest }));
    return 0;
}
// === ADR-0123 noun-verb object grammar (FAFF-980) =======================================
// The Commissaire surface is `commissaire <object> <action>` over the governed objects, with the
// seven FAFF-828 flat verbs retained as compatibility aliases. Two module-level tables replace the
// ad-hoc verb switch: a canonical dispatch table (the ONLY place a handler is named) and a flat-
// verb → canonical-key alias map (an alias is a second spelling, never a second implementation).
// First-token object namespaces.
const OBJECT_TOKENS = new Set(["contract", "effect", "verdict", "audit", "governor"]);
// Canonical key (object-verb string) → the single handler invocation. `audit verify` is FAFF-977's
// handler, wired in here so the unified resolver keeps it working; its body is untouched.
const COMMISSAIRE_DISPATCH = {
    "contract admit": (flags) => cmdAdmit(flags),
    "contract admit-required": (flags) => cmdAdmitRequired(flags), // FAFF-1140 — pure run-start governance-required read
    "contract status": (flags) => cmdContractStatus(flags), // FAFF-1176 — is this run governed, and with what key
    "effect declare": (flags) => cmdProducerLedger(flags, "declare", "declare"),
    "effect authorize": (flags) => cmdRequestDecision(flags),
    "effect observe": (flags) => cmdProducerLedger(flags, "observe", "observe"),
    "effect reconcile": (flags) => cmdReconcile(flags),
    "verdict conclude": (flags) => cmdTerminalVerdict(flags),
    "audit seal": (flags) => cmdSealBundle(flags),
    "audit export": (flags) => cmdAuditExport(flags), // FAFF-1000
    "audit verify": (flags) => cmdAuditVerify(flags), // FAFF-977, retained (not this ticket's key)
    "audit anchor": (flags) => cmdAuditAnchor(flags), // FAFF-1015
    "governor start": (flags) => require("./governor").governorStart(flags), // FAFF-1177
    "governor rotate": (flags) => require("./governor").governorRotate(flags), // FAFF-1177
    "governor install": (flags) => require("./governor-install").governorInstall(flags), // FAFF-1216
    "governor uninstall": (flags) => require("./governor-install").governorUninstall(flags), // FAFF-1216
    "governor pin": (flags) => require("./governor-admin").governorPin(flags), // FAFF-1217
    "governor status": (flags) => require("./governor-admin").governorStatus(flags), // FAFF-1217
    "governor identify": (flags) => require("./governor-admin").governorIdentify(flags), // FAFF-1181
};
// Flat verb (FAFF-828 spelling) → canonical key. An alias never appears as a COMMISSAIRE_DISPATCH
// key: it resolves to one before dispatch, so there is exactly one handler per operation.
const COMMISSAIRE_ALIASES = {
    "admit": "contract admit",
    "admit-required": "contract admit-required", // FAFF-1140
    "declare": "effect declare",
    "request-decision": "effect authorize",
    "observe": "effect observe",
    "reconcile": "effect reconcile",
    "terminal-verdict": "verdict conclude",
    "seal-bundle": "audit seal",
};
// Required flags per canonical key — the single source COMMISSAIRE_SURFACE.subcommands derives from,
// so the declared grammar cannot drift from dispatch. `effect reconcile` requires only `--unit-id`
// (FAFF-978 removed the phantom `--producer` requirement; cmdReconcile gates on nothing else).
const REQUIRED_FLAGS_BY_CANONICAL = {
    "contract admit": ["--producer", "--contract-revision"],
    "contract admit-required": ["--run-dir"], // FAFF-1140
    "contract status": ["--run-dir"], // FAFF-1176
    "effect declare": ["--producer", "--unit-id", "--step"],
    "effect authorize": ["--producer", "--unit-id", "--step"],
    "effect observe": ["--producer", "--unit-id", "--step"],
    "effect reconcile": ["--unit-id"],
    "verdict conclude": ["--unit-id"],
    "audit seal": [],
    "audit export": ["--dest"], // FAFF-1000
    "audit verify": ["--run-dir"], // FAFF-977, retained
    "audit anchor": ["--run-dir", "--unit-id"], // FAFF-1015
    "governor start": [], // FAFF-1177
    "governor rotate": [], // FAFF-1177
    "governor install": ["--runner-user", "--from-tag"], // FAFF-1216
    "governor uninstall": [], // FAFF-1216
    "governor pin": ["--runner-user", "--repo"], // FAFF-1217
    "governor status": [], // FAFF-1217
    "governor identify": [], // FAFF-1181
};
// Resolve one or two leading non-flag tokens to a canonical COMMISSAIRE_DISPATCH key, or null.
function resolveCommissaireKey(rest) {
    if (!rest.length)
        return null;
    const first = rest[0];
    if (first === undefined)
        return null;
    if (OBJECT_TOKENS.has(first)) {
        const key = first + " " + (rest[1] || ""); // "contract admit" — or "contract " when no action
        return Object.prototype.hasOwnProperty.call(COMMISSAIRE_DISPATCH, key) ? key : null;
    }
    if (Object.prototype.hasOwnProperty.call(COMMISSAIRE_ALIASES, first)) {
        const canonical = COMMISSAIRE_ALIASES[first];
        return canonical === undefined ? null : canonical;
    }
    return null;
}
// FAFF-1167: `--issue` is the deprecated alias of `--unit-id` for one release. A lone `--issue` is
// moved to `--unit-id` with one stderr notice; both together are refused, so no precedence rule exists.
function normaliseUnitFlag(flags) {
    const hasIssue = flags["--issue"] !== undefined, hasUnit = flags["--unit-id"] !== undefined;
    if (hasIssue && hasUnit) {
        process.stderr.write("faff commissaire: pass --unit-id only (--issue is its deprecated alias)\n");
        return false;
    }
    if (hasIssue) {
        flags["--unit-id"] = flags["--issue"];
        delete flags["--issue"];
        process.stderr.write("faff commissaire: --issue is deprecated; use --unit-id\n");
    }
    return true;
}
function cmdCommissaire(args) {
    if (args.includes("--selftest"))
        return commissaireSelftest();
    const { flags, rest } = parseCommissaireArgs(args);
    if (!normaliseUnitFlag(flags))
        return 2;
    const key = resolveCommissaireKey(rest);
    if (!key) {
        usage();
        return 2;
    }
    const handler = COMMISSAIRE_DISPATCH[key];
    if (!handler) {
        usage();
        return 2;
    }
    // The install commands take no positional arguments: an unrecognised flag (for instance a clone
    // source override, which does not exist) is refused rather than silently ignored.
    if ((key === "governor install" || key === "governor uninstall" || key === "governor pin" || key === "governor status" || key === "governor identify") && rest.length > 2) {
        process.stderr.write(`faff commissaire ${key}: unknown argument: ${rest.slice(2).join(" ")}\n`);
        return 2;
    }
    try {
        return handler(flags);
    }
    catch (e) {
        if (!(isRecord(e) && e.code === "RECORD_SCHEMA" && Array.isArray(e.violations)))
            throw e;
        process.stderr.write(`faff commissaire ${key}: record refused by the v0.3 declared-effect schema, nothing written\n`);
        for (const x of e.violations)
            process.stderr.write(`- ${String(x)}\n`);
        return 2;
    }
}
// The CLI surface grammar (cli-surface.js DISPATCH_SURFACES entry).
const COMMISSAIRE_SPEC = { flags: {
        "--run-dir": { arity: 1 }, "--run": { arity: 1 }, "--producer": { arity: 1 }, "--contract-revision": { arity: 1 },
        "--scope": { arity: 1 }, "--unit-id": { arity: 1 }, "--issue": { arity: 1 }, "--step": { arity: 1 }, "--governor-dir": { arity: 1 },
        "--producer-dir": { arity: 1 }, "--ts": { arity: 1 },
        "--root": { arity: 1 }, "--dest": { arity: 1 }, "--bundle-store": { arity: 1 }, // FAFF-1000 (audit seal/export)
        "--key-dir": { arity: 1 }, "--socket": { arity: 1 }, "--listen": { arity: 1 }, // FAFF-1177 (governor start/rotate)
        "--runner-user": { arity: 1 }, "--admin-user": { arity: 1 }, "--from-tag": { arity: 1 }, "--socket-dir": { arity: 1 }, // FAFF-1216 (governor install/uninstall)
        "--install-prefix": { arity: 1 }, "--node": { arity: 1 }, "--purge-key": { arity: 0 }, "--socket-group-access": { arity: 0 },
        "--listen-allow-dns": { arity: 1 }, "--listen-unrestricted": { arity: 0 }, "--fly-app": { arity: 1 }, // FAFF-1181 (governor start / pin)
        "--dry-run": { arity: 0 }, "--runner-login": { arity: 1 }, // FAFF-1217 (governor pin/status)
        "--run-id": { arity: 1 }, "--base": { arity: 1 }, "--trust-transport": { arity: 1 }, "--repo": { arity: 1 }, // FAFF-1178 (audit verify trust read)
        "--force": { arity: 0 }, "--json": { arity: 0 }, "--selftest": { arity: 0 },
    } };
// Derive the declared surface from the single source (REQUIRED_FLAGS_BY_CANONICAL +
// COMMISSAIRE_ALIASES): every canonical compound key plus every flat alias key, each alias carrying
// its canonical's required_flags. Compound string keys stay on the flat `subcommands` map (mirroring
// the hyphenated `request-decision` key and FAFF-977's `audit verify`), so buildCliSurface /
// acceptedFlags / cliSurfaceSelftest need no change. Listing an alias here is not a second
// implementation — dispatch still resolves it through COMMISSAIRE_ALIASES to one handler.
function buildCommissaireSubcommands() {
    const subs = {};
    for (const [canonical, required] of Object.entries(REQUIRED_FLAGS_BY_CANONICAL)) {
        subs[canonical] = { required_flags: required };
    }
    for (const [alias, canonical] of Object.entries(COMMISSAIRE_ALIASES)) {
        subs[alias] = { required_flags: REQUIRED_FLAGS_BY_CANONICAL[canonical] ?? [] };
    }
    return subs;
}
const COMMISSAIRE_SURFACE = {
    kind: "subcommand_dispatch",
    spec: COMMISSAIRE_SPEC,
    subcommands: buildCommissaireSubcommands(),
};
// In-memory selftest: the split-key cores (delegated to producer-auth) + the facade's own pure
// cores (evaluateDecisionRequest legs, chokepointPermit) + a full mkdtemp round trip through the
// CLI verbs (admit → declare → request-decision → reconcile), asserting the chain verifies and
// the split-key custody holds.
function commissaireSelftest() {
    let failed = 0;
    const fail = (m) => { process.stderr.write(`commissaire selftest FAIL: ${m}\n`); failed++; };
    if (producerAuthSelftest() !== 0)
        fail("producer-auth cores");
    if (require("./governor").governorSelftest() !== 0)
        fail("governor");
    // --- pure evaluateDecisionRequest legs ---
    const admission = { status: "admitted", admitted_scope: ["merge"], contract_revision: "r1" };
    const key = deriveKey("m", "P1", "r1");
    const mkReq = (extra) => {
        const rec = { schema: 3, author: "producer", producer_id: "P1", contract_revision: "r1", seq: 1,
            kind_of_entry: "effect-decision-request", unit_id: "FAFF-1", step: "merge",
            payload: { effect: { kind: "merge", target: "main", reversible: true }, ...extra } };
        rec.producer_hmac = signRecord(rec, key);
        return rec;
    };
    const declareEntry = { kind_of_entry: "declare", unit_id: "FAFF-1", step: "merge", effect: { kind: "merge", target: "main", reversible: true }, seq: 0 };
    // grant on the clean covered path
    if (evaluateDecisionRequest(admission, mkReq(), key, [declareEntry]).verdict !== "grant")
        fail("clean covered request grants");
    // FAFF-1167 compatibility read: a frozen issue-keyed declare still covers a unit_id request
    const legacyDeclare = { kind_of_entry: "declare", issue: "FAFF-1", step: "merge", effect: { kind: "merge", target: "main", reversible: true }, seq: 0 };
    if (evaluateDecisionRequest(admission, mkReq(), key, [legacyDeclare]).verdict !== "grant")
        fail("an issue-keyed declare covers a unit_id request");
    // FAFF-1167 dual-key rejection: a dual-key request, or a dual-key record anywhere in the snapshot
    const dualReq = { schema: 3, author: "producer", producer_id: "P1", contract_revision: "r1", seq: 1,
        kind_of_entry: "effect-decision-request", issue: "A", unit_id: "B", step: "merge",
        payload: { effect: { kind: "merge", target: "main", reversible: true } } };
    dualReq.producer_hmac = signRecord(dualReq, key);
    const dualDeclare = { kind_of_entry: "declare", issue: "A", unit_id: "B", step: "merge", effect: { kind: "merge", target: "main", reversible: true }, seq: 0 };
    if (evaluateDecisionRequest(admission, dualReq, key, [dualDeclare]).reason !== "invalid-unit-key")
        fail("a dual-key request → invalid-unit-key");
    if (evaluateDecisionRequest(admission, mkReq(), key, [declareEntry, dualDeclare]).reason !== "invalid-unit-key")
        fail("a dual-key record in the snapshot → invalid-unit-key");
    // not admitted
    if (evaluateDecisionRequest({ status: "revoked", admitted_scope: ["merge"] }, mkReq(), key, [declareEntry]).reason !== "producer-not-admitted")
        fail("revoked → producer-not-admitted");
    // bad HMAC → producer-auth-failed
    const tampered = mkReq();
    tampered.seq = 99;
    if (evaluateDecisionRequest(admission, tampered, key, [declareEntry]).reason !== "producer-auth-failed")
        fail("tampered request → producer-auth-failed");
    // out of scope
    const deployReq = { schema: 3, author: "producer", producer_id: "P1", contract_revision: "r1", seq: 1,
        kind_of_entry: "effect-decision-request", unit_id: "FAFF-1", step: "merge",
        payload: { effect: { kind: "deploy", target: "prod", reversible: true } } };
    deployReq.producer_hmac = signRecord(deployReq, key);
    if (evaluateDecisionRequest(admission, deployReq, key, [declareEntry]).reason !== "effect-out-of-scope")
        fail("out-of-scope kind → effect-out-of-scope");
    // not declared → effect-not-declared
    if (evaluateDecisionRequest(admission, mkReq(), key, []).reason !== "effect-not-declared")
        fail("uncovered effect → effect-not-declared");
    // stale evidence
    const staleLedger = [declareEntry, { kind_of_entry: "observe", unit_id: "FAFF-1", step: "merge", seq: 5, effect: { kind: "merge", target: "main" } }];
    if (evaluateDecisionRequest(admission, mkReq({ evidence_seq: 0 }), key, staleLedger).reason !== "stale-evidence")
        fail("evidence older than latest observe → stale-evidence");
    // assurance floor: a declare record presented as a request
    const declareAsReq = { schema: 3, author: "producer", producer_id: "P1", kind_of_entry: "declare", unit_id: "FAFF-1", step: "merge", seq: 1, effect: { kind: "merge", target: "main" } };
    if (evaluateDecisionRequest(admission, declareAsReq, key, [declareEntry]).reason !== "assurance-floor")
        fail("J-D declare presented as request → assurance-floor");
    // --- chokepointPermit ---
    const gov = mintGovernorKeypair();
    const effect = { kind: "merge", target: "main", reversible: true };
    const grant = { author: "commissaire", payload: { verdict: "grant", effect } };
    grant.commissaire_sig = signDecision(grant, gov.sk);
    const cp = chokepointPermit(effect, grant, gov.pk, gov.pk_fingerprint);
    if (!cp.permit)
        fail("chokepoint permits a genuine covering grant");
    // forged (producer HMAC) → refuse
    const forged = { author: "commissaire", payload: { verdict: "grant", effect } };
    forged.commissaire_sig = signRecord(forged, key);
    if (chokepointPermit(effect, forged, gov.pk, gov.pk_fingerprint).permit)
        fail("chokepoint refuses a producer-HMAC'd forged grant");
    // producer-authored verdict → refuse
    if (chokepointPermit(effect, { author: "producer", payload: { verdict: "grant", effect }, commissaire_sig: "x" }, gov.pk).permit)
        fail("chokepoint refuses a producer-authored verdict");
    // fingerprint mismatch → refuse
    if (chokepointPermit(effect, grant, gov.pk, "0".repeat(64)).permit)
        fail("chokepoint refuses on a fingerprint pin mismatch");
    // deny verdict → refuse
    const deny = { author: "commissaire", payload: { verdict: "deny", effect } };
    deny.commissaire_sig = signDecision(deny, gov.sk);
    if (chokepointPermit(effect, deny, gov.pk, gov.pk_fingerprint).permit)
        fail("chokepoint refuses a deny verdict");
    // --- grantCoverage (FAFF-1225): every observed protected effect needs a signed covering grant ---
    {
        const mkGrant = (seq, kind, target, verdict = "grant") => {
            const r = { schema: 3, author: "commissaire", kind_of_entry: "effect-decision-verdict", unit_id: "FAFF-1", step: "merge", seq, payload: { verdict, effect: { kind, target } } };
            r.commissaire_sig = signDecision(r, gov.sk);
            return r;
        };
        const mkObs = (seq, kind, target) => ({ schema: 3, author: "producer", kind_of_entry: "observe", unit_id: "FAFF-1", step: "merge", seq, effect: { kind, target } });
        const cov = (ledger) => grantCoverage(ledger, "FAFF-1", gov.pk, gov.pk_fingerprint);
        if (!cov([mkGrant(1, "merge", "main"), mkObs(2, "merge", "main")]).covered)
            fail("grantCoverage: an earlier covering grant covers the observed merge");
        let gc = cov([mkObs(2, "merge", "main")]);
        if (gc.covered || gc.uncovered[0]?.sub_reason !== "no-grant")
            fail("grantCoverage: a never-granted protected effect is uncovered/no-grant");
        gc = cov([mkGrant(1, "merge", "main", "deny"), mkObs(2, "merge", "main")]);
        if (gc.covered || gc.uncovered[0]?.sub_reason !== "denied")
            fail("grantCoverage: a denied grant is uncovered/denied");
        gc = cov([mkGrant(1, "merge", "other"), mkObs(2, "merge", "main")]);
        if (gc.covered || gc.uncovered[0]?.sub_reason !== "descriptor-mismatch")
            fail("grantCoverage: a different-target grant is uncovered/descriptor-mismatch");
        gc = cov([mkObs(1, "merge", "main"), mkGrant(2, "merge", "main")]);
        if (gc.covered || gc.uncovered[0]?.sub_reason !== "grant-after-effect")
            fail("grantCoverage: a grant minted after the effect is uncovered/grant-after-effect");
        if (!cov([mkObs(1, "tracker-write", "ISSUE-1")]).covered)
            fail("grantCoverage: an unprotected observed effect is never gated");
    }
    // --- evaluateLevelPolicy (FAFF-1034) — the L1/L2/L3/L4 truth table ---
    if (!evaluateLevelPolicy({ level: "L1", attended: true }).pass)
        fail("L1 attended → pass");
    if (evaluateLevelPolicy({ level: "L1", attended: false }).pass)
        fail("L1 unattended → deny");
    if (!evaluateLevelPolicy({ level: "L2", attended: true }).pass)
        fail("L2 attended → pass");
    if (evaluateLevelPolicy({ level: "L2", attended: false }).pass)
        fail("L2 unattended → deny");
    if (!evaluateLevelPolicy({ level: "L3", attended: false }).pass)
        fail("L3 → pass (base floor governs)");
    if (!evaluateLevelPolicy({ level: "L4", holdout: "meets-spec" }).pass)
        fail("L4 meets-spec → pass");
    if (evaluateLevelPolicy({ level: "L4", holdout: "fails" }).pass)
        fail("L4 non-meets-spec → deny");
    if (!evaluateLevelPolicy({ attended: false }).pass)
        fail("absent level → pass (back-compat)");
    // --- full CLI round trip under BOTH spellings (flat + object-verb) ---
    // The chain admit → declare → request-decision → reconcile is run once with the flat verbs and
    // once with the object-verb forms; both must exit and verdict-match identically, proving each
    // alias resolves to the same handler as its object-verb form (ADR-0123, FAFF-980).
    const spellings = {
        flat: { admit: ["admit"], declare: ["declare"], authorize: ["request-decision"], reconcile: ["reconcile"] },
        "object-verb": { admit: ["contract", "admit"], declare: ["effect", "declare"], authorize: ["effect", "authorize"], reconcile: ["effect", "reconcile"] },
    };
    for (const [label, tok] of Object.entries(spellings)) {
        const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "faff-commissaire-"));
        try {
            const runDir = path.join(tmp, ".faff", "runs", "RUN-C1");
            fs.mkdirSync(runDir, { recursive: true });
            const run = (a, input) => spawnSync(process.execPath, [ENTRYPOINT, "commissaire", ...a], { encoding: "utf8", input: input ?? "" });
            let r = run([...tok.admit, "--run-dir", runDir, "--producer", "P1", "--contract-revision", "r1", "--scope", "merge"]);
            if (r.status !== 0)
                fail(`[${label}] admit exited ${r.status}: ${r.stderr}`);
            r = run([...tok.declare, "--run-dir", runDir, "--producer", "P1", "--unit-id", "FAFF-1", "--step", "merge"], JSON.stringify([{ kind: "merge", target: "main" }]));
            if (r.status !== 0)
                fail(`[${label}] declare exited ${r.status}: ${r.stderr}`);
            r = run([...tok.authorize, "--run-dir", runDir, "--producer", "P1", "--unit-id", "FAFF-1", "--step", "merge"], JSON.stringify({ effect: { kind: "merge", target: "main" } }));
            if (r.status !== 0)
                fail(`[${label}] request-decision exited ${r.status}: ${r.stderr}`);
            let verdict = null;
            try {
                verdict = JSON.parse(r.stdout.trim());
            }
            catch { /* */ }
            if (!verdict || verdict.verdict !== "grant")
                fail(`[${label}] request-decision granted on the covered path (got ${r.stdout.trim()})`);
            // the ledger chain verifies
            if (verifyEffectsChain(runDir, {}).status !== "verified")
                fail(`[${label}] the schema:3 ledger verifies`);
            // the auth leg passes over the whole run
            if (!verifyAuthLeg(runDir).pass)
                fail(`[${label}] the auth leg passes on a clean run (${JSON.stringify(verifyAuthLeg(runDir).failures)})`);
            // split-key custody: the governor file holds SK + master, never a producer key; the producer
            // file holds K_producer, never SK/master.
            const govJson = parseGovernedRecord(readJson(governorFileOf(governorDirOf(runDir))));
            const prodJson = parseAdmissionRecord(readJson(producerFileOf(producerDirOf(runDir), "P1")));
            if (!govJson || !prodJson) {
                fail(`[${label}] governor/producer files are objects`);
            }
            else {
                if (!govJson.sk || !govJson.master_secret)
                    fail(`[${label}] governor file holds SK + master`);
                if (govJson.key_hex)
                    fail(`[${label}] governor file must NOT hold a producer key`);
                if (!prodJson.key_hex)
                    fail(`[${label}] producer file holds K_producer`);
                if (prodJson.sk || prodJson.master_secret)
                    fail(`[${label}] producer file must NOT hold SK or master`);
            }
            // FAFF-1195: key material is owner-only from the moment admit writes it.
            const modeOf = (p) => fs.statSync(p).mode & 0o777;
            for (const f of [governorFileOf(governorDirOf(runDir)), producerFileOf(producerDirOf(runDir), "P1")]) {
                if (modeOf(f) !== 0o600)
                    fail(`[${label}] ${path.basename(f)} is mode ${modeOf(f).toString(8)}, want 600`);
            }
            for (const d of [governorDirOf(runDir), producerDirOf(runDir)]) {
                if (modeOf(d) !== 0o700)
                    fail(`[${label}] ${path.basename(d)}/ is mode ${modeOf(d).toString(8)}, want 700`);
            }
            // reconcile reports no escape on the fully-declared/observed-free run
            r = run([...tok.reconcile, "--run-dir", runDir, "--unit-id", "FAFF-1"]);
            if (r.status !== 0)
                fail(`[${label}] reconcile exited ${r.status}`);
            // FAFF-1167: new records carry unit_id and never issue; --issue is a deprecated alias
            if (readLedgerEntries(runDir).some((e) => e.unit_id === undefined || Object.prototype.hasOwnProperty.call(e, "issue")))
                fail(`[${label}] every new record carries unit_id and no issue`);
            r = run([...tok.reconcile, "--run-dir", runDir, "--issue", "FAFF-1"]);
            if (r.status !== 0 || !/--issue is deprecated/.test(r.stderr))
                fail(`[${label}] --issue alone runs with one deprecation line (exit ${r.status})`);
            r = run([...tok.reconcile, "--run-dir", runDir, "--issue", "FAFF-1", "--unit-id", "FAFF-1"]);
            if (r.status !== 2)
                fail(`[${label}] --issue with --unit-id is a usage error (exit ${r.status})`);
        }
        finally {
            fs.rmSync(tmp, { recursive: true, force: true });
        }
    }
    // --- `audit anchor` mint round trip (FAFF-1015) ---
    // A seeded run dir mints an anchor subdir with no self-verify / merge-floor gate: a "shipped"
    // issue carrying NEITHER ac-checklist.json NOR review-verdict.json still mints exit 0 — the
    // observable proxy for "this is not anchor-run" (spec DoD).
    {
        const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "faff-commissaire-anchor-"));
        try {
            const runDir = path.join(tmp, "RUN-ANCHOR-1");
            fs.mkdirSync(runDir, { recursive: true });
            const eventsLine = JSON.stringify({ schema: 1, run_id: "RUN-ANCHOR-1", seq: 0, ts: new Date().toISOString(), phase: "run", type: "run-start" }) + "\n";
            fs.writeFileSync(path.join(runDir, "events.jsonl"), eventsLine);
            fs.writeFileSync(path.join(runDir, "run-ledger.json"), JSON.stringify({ admitted: ["FAFF-1"], outcomes: { "FAFF-1": "shipped" } }) + "\n");
            const dest = path.join(tmp, "anchor-out");
            const run = (a) => spawnSync(process.execPath, [ENTRYPOINT, "commissaire", "audit", "anchor", ...a], { encoding: "utf8" });
            const r = run(["--run-dir", runDir, "--unit-id", "FAFF-1", "--dest", dest]);
            if (r.status !== 0)
                fail(`audit anchor: shipped-issue-no-floor-files mint exited ${r.status}: ${r.stderr}`);
            if (!fs.existsSync(path.join(dest, "chain-head.json")))
                fail("audit anchor: chain-head.json missing from the minted anchor");
            let copiedEvents;
            try {
                copiedEvents = fs.readFileSync(path.join(dest, "events.jsonl"));
            }
            catch {
                copiedEvents = null;
            }
            if (!copiedEvents || !copiedEvents.equals(fs.readFileSync(path.join(runDir, "events.jsonl"))))
                fail("audit anchor: events.jsonl is not a byte-for-byte copy");
            if (fs.existsSync(path.join(dest, "ac-checklist.json")) || fs.existsSync(path.join(dest, "review-verdict.json")))
                fail("audit anchor: no self-verify — merge-floor files must not be required/forged");
            let out = null;
            try {
                out = JSON.parse(r.stdout.trim());
            }
            catch { /* */ }
            if (!out || out.minted !== true || !out.head || !out.head.schema_floor)
                fail(`audit anchor: stdout did not parse as AuditAnchorOutput (got ${r.stdout.trim()})`);
            // no-events → exit 3
            const emptyRunDir = path.join(tmp, "RUN-ANCHOR-EMPTY");
            fs.mkdirSync(emptyRunDir, { recursive: true });
            const r2 = run(["--run-dir", emptyRunDir, "--unit-id", "FAFF-1", "--dest", path.join(tmp, "anchor-out-2")]);
            if (r2.status !== 3)
                fail(`audit anchor: no-events should exit 3, got ${r2.status}`);
            // malformed --unit-id → exit 2
            const r3 = run(["--run-dir", runDir, "--unit-id", "../escape", "--dest", path.join(tmp, "anchor-out-3")]);
            if (r3.status !== 2)
                fail(`audit anchor: invalid --unit-id should exit 2, got ${r3.status}`);
            // no --dest, no --root, invoked from a cwd with no discoverable .git/.faff marker anywhere
            // in its ancestry → exit 2, nothing written (spec §3 "no resolvable root" guard). findRoot()
            // itself never returns falsy (it falls back to returning cwd verbatim), so this asserts the
            // guard's OWN marker check, not a findRoot()-returns-null path that can never occur.
            const noRepoCwd = path.join(tmp, "outside-any-repo");
            fs.mkdirSync(noRepoCwd, { recursive: true });
            const noRootDest = path.join(tmp, "anchor-out-4");
            const r4 = spawnSync(process.execPath, [ENTRYPOINT, "commissaire", "audit", "anchor", "--run-dir", runDir, "--unit-id", "FAFF-1"], { encoding: "utf8", cwd: noRepoCwd });
            if (r4.status !== 2)
                fail(`audit anchor: no resolvable root should exit 2, got ${r4.status}: ${r4.stderr}`);
            if (fs.existsSync(noRootDest) || fs.existsSync(path.join(noRepoCwd, ".faff")))
                fail("audit anchor: no resolvable root must write nothing");
        }
        finally {
            fs.rmSync(tmp, { recursive: true, force: true });
        }
    }
    // --- `audit anchor` evidence-schema validation at mint (FAFF-1333) ---
    // The mint is now gated by checkAnchorDir: a schema-failing anchor is refused at mint (exit 4),
    // writing nothing under --dest/parent; a conforming/legacy anchor still mints exit 0 as today.
    {
        // Unit: the mint-disposition predicate (spec §3) — pass/legacy mint; fail/error (incl.
        // schema_unavailable, carried on an error) refuse.
        if (auditAnchorRefuses("pass"))
            fail("audit anchor: `pass` must mint, not refuse");
        if (auditAnchorRefuses("legacy"))
            fail("audit anchor: `legacy` must mint, not refuse");
        if (!auditAnchorRefuses("fail"))
            fail("audit anchor: `fail` must refuse");
        if (!auditAnchorRefuses("error"))
            fail("audit anchor: `error` must refuse (fail closed)");
        // Unit: the redacted refusal-line builder (spec §4 PROCEDURE emit_refusal). The error branch
        // (incl. schema_unavailable) uses the `error <issue>: <reason>` format and prints only
        // checkAnchorDir's sanitised reason; the fail branch caps the per-file list at 5.
        const { sanitiseDisplay } = require("./evidence");
        const errLines = auditAnchorRefusalLines({ status: "error", files: [], reason: "schema-unavailable events.jsonl", schema_unavailable: true }, "FAFF-1", "/d/anchors/seg/FAFF-1", sanitiseDisplay);
        if (errLines.length !== 1 || !/evidence-schema refusal: error FAFF-1: schema-unavailable events\.jsonl; nothing written to \/d\/anchors\/seg\/FAFF-1$/.test(errLines[0] ?? "")) {
            fail(`audit anchor: error refusal line wrong: ${JSON.stringify(errLines)}`);
        }
        const manyFiles = Array.from({ length: 7 }, (_v, i) => ({ path: `f${i}.json`, status: "fail", violations: i + 1 }));
        const failLines = auditAnchorRefusalLines({ status: "fail", files: manyFiles, reason: null, schema_unavailable: false }, "FAFF-1", "/d/out", sanitiseDisplay);
        if (!/evidence-schema refusal: fail FAFF-1 \(7 non-conforming file\(s\)\); nothing written to \/d\/out$/.test(failLines[0] ?? ""))
            fail(`audit anchor: fail refusal summary wrong: ${failLines[0]}`);
        if (failLines.length !== 7)
            fail(`audit anchor: fail refusal must cap at 5 files + summary + overflow = 7 lines, got ${failLines.length}`);
        if ((failLines[1] ?? "") !== "  f0.json: fail, 1 violation(s)")
            fail(`audit anchor: fail per-file line wrong: ${failLines[1]}`);
        if ((failLines[6] ?? "") !== "  (+2 more files)")
            fail(`audit anchor: fail overflow line wrong: ${failLines[6]}`);
        const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "faff-commissaire-anchor-schema-"));
        try {
            const ts = new Date().toISOString();
            const runStart = (id) => ({ schema: 1, run_id: id, seq: 0, ts, phase: "run", type: "run-start" });
            const issueRow = (id, seq, issue) => ({ schema: 1, run_id: id, seq, ts, phase: "build", type: "issue-outcome", issue, data: { outcome: "shipped" } });
            // A valid envelope (mintIssueAnchor's genesis/chain check passes) carrying an evidence-INVALID
            // data.outcome: it gates under whole-file judgement but is scoped OUT when the anchor narrows to
            // another issue. Used to make the multi-issue fixture NON-VACUOUS (see below).
            const badIssueRow = (id, seq, issue) => ({ schema: 1, run_id: id, seq, ts, phase: "build", type: "issue-outcome", issue, data: { outcome: "not-a-valid-outcome-enum" } });
            const jsonl = (rows) => rows.map((r) => JSON.stringify(r)).join("\n") + "\n";
            // seedRun writes events.jsonl + run-ledger.json (+ optional extra files keyed by relpath).
            const seedRun = (name, rows, ledger, extra = {}) => {
                const dir = path.join(tmp, name);
                fs.mkdirSync(dir, { recursive: true });
                fs.writeFileSync(path.join(dir, "events.jsonl"), jsonl(rows));
                fs.writeFileSync(path.join(dir, "run-ledger.json"), JSON.stringify(ledger) + "\n");
                for (const [rel, content] of Object.entries(extra)) {
                    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
                    fs.writeFileSync(path.join(dir, rel), content);
                }
                return dir;
            };
            const run = (a) => spawnSync(process.execPath, [ENTRYPOINT, "commissaire", "audit", "anchor", ...a], { encoding: "utf8" });
            // (1) schema-failing v0.3 run-ledger (carries schema_version but an unknown top-level field) →
            // refuse exit 4; nothing at --dest or its parent; the refusal names the file + a count only.
            const failRun = seedRun("RUN-FAIL", [runStart("RUN-FAIL")], { schema_version: 1, run_id: "RUN-FAIL", admitted: ["FAFF-1"], bogus_extra_field: true });
            const failDest = path.join(tmp, "fail-out", "FAFF-1");
            const rf = run(["--run-dir", failRun, "--unit-id", "FAFF-1", "--dest", failDest]);
            if (rf.status !== 4)
                fail(`audit anchor: schema-failing anchor should exit 4, got ${rf.status}: ${rf.stderr}`);
            if (fs.existsSync(failDest) || fs.existsSync(path.dirname(failDest)))
                fail("audit anchor: a schema refusal must leave nothing at --dest or its parent");
            if (!/evidence-schema refusal: fail FAFF-1 \(1 non-conforming file\(s\)\); nothing written to/.test(rf.stderr))
                fail(`audit anchor: fail refusal summary line missing: ${rf.stderr}`);
            if (!/run-ledger\.json: fail, 1 violation\(s\)/.test(rf.stderr))
                fail(`audit anchor: fail per-file line missing: ${rf.stderr}`);
            // Redaction: the refusal carries counts/paths/statuses only — never the offending field name.
            if (/bogus_extra_field/.test(rf.stderr))
                fail("audit anchor: refusal stderr leaked a field value (bogus_extra_field)");
            // (2) conforming v0.3 anchor → mint exit 0 AND `faff evidence validate --require-evidence-schema` exits 0.
            const okRun = seedRun("RUN-OK", [runStart("RUN-OK"), issueRow("RUN-OK", 1, "FAFF-1")], { schema_version: 1, run_id: "RUN-OK", admitted: ["FAFF-1"], outcomes: { "FAFF-1": "shipped" } });
            const okDest = path.join(tmp, "ok-out", "FAFF-1");
            const ro = run(["--run-dir", okRun, "--unit-id", "FAFF-1", "--dest", okDest]);
            if (ro.status !== 0)
                fail(`audit anchor: conforming v0.3 anchor should mint exit 0, got ${ro.status}: ${ro.stderr}`);
            let okOut = null;
            try {
                okOut = JSON.parse(ro.stdout.trim());
            }
            catch { /* */ }
            if (!okOut || okOut.minted !== true || okOut.dest !== okDest)
                fail(`audit anchor: conforming mint stdout wrong (got ${ro.stdout.trim()})`);
            const rv = spawnSync(process.execPath, [ENTRYPOINT, "evidence", "validate", "--require-evidence-schema", okDest], { encoding: "utf8" });
            if (rv.status !== 0)
                fail(`audit anchor: minted conforming anchor must pass evidence validate --require-evidence-schema (exit ${rv.status}: ${rv.stdout}${rv.stderr})`);
            // (3) multi-issue fixture: two admitted issues; FAFF-A conforms, and FAFF-B carries an
            // evidence-INVALID row. Minting for FAFF-A exits 0 ONLY because the issue-named staging dir
            // (basename FAFF-A) narrows the scope leg to FAFF-A and scopes FAFF-B's row OUT — exactly as
            // --dest would. This is deliberately NON-VACUOUS: FAFF-B's invalid row WOULD gate under
            // whole-file judgement (what a random mkdtemp-root basename triggers via PATH_DISAGREES), so a
            // pass here cannot be explained by "both rows happen to be valid" — it proves the narrowing.
            // That is the guard against the staging-divergence defect the spec names load-bearing.
            const multiRun = seedRun("RUN-MULTI", [runStart("RUN-MULTI"), issueRow("RUN-MULTI", 1, "FAFF-A"), badIssueRow("RUN-MULTI", 2, "FAFF-B")], { schema_version: 1, run_id: "RUN-MULTI", admitted: ["FAFF-A", "FAFF-B"], outcomes: { "FAFF-A": "shipped", "FAFF-B": "shipped" } });
            const rm = run(["--run-dir", multiRun, "--unit-id", "FAFF-A", "--dest", path.join(tmp, "multi-out", "FAFF-A")]);
            if (rm.status !== 0)
                fail(`audit anchor: conforming multi-issue anchor should mint exit 0 (FAFF-A scoped, FAFF-B's invalid row scoped out), got ${rm.status}: ${rm.stderr}`);
            // (4) governed-run fixture: a run carrying commissaire/producer/pk.json (the FAFF-976 byte-copy),
            // otherwise conforming → mint exit 0 (pk.json is a named manifest entry, judged normally).
            const pk = JSON.stringify({ pk: "a".repeat(64), pk_fingerprint: "b".repeat(64) }) + "\n";
            const govRun = seedRun("RUN-GOV", [runStart("RUN-GOV"), issueRow("RUN-GOV", 1, "FAFF-1")], { schema_version: 1, run_id: "RUN-GOV", admitted: ["FAFF-1"], outcomes: { "FAFF-1": "shipped" } }, { "commissaire/producer/pk.json": pk });
            const govDest = path.join(tmp, "gov-out", "FAFF-1");
            const rg = run(["--run-dir", govRun, "--unit-id", "FAFF-1", "--dest", govDest]);
            if (rg.status !== 0)
                fail(`audit anchor: conforming governed anchor (pk.json) should mint exit 0, got ${rg.status}: ${rg.stderr}`);
            if (!fs.existsSync(path.join(govDest, "commissaire", "producer", "pk.json")))
                fail("audit anchor: governed mint must carry commissaire/producer/pk.json");
            // (5) refusal against a pre-existing --dest: a schema-failing re-mint leaves the prior --dest
            // entirely untouched (the pre-write refusal governs; placement is never reached).
            const preDest = path.join(tmp, "remint-out", "FAFF-1");
            const r5a = run(["--run-dir", okRun, "--unit-id", "FAFF-1", "--dest", preDest]);
            if (r5a.status !== 0)
                fail(`audit anchor: re-mint setup mint should exit 0, got ${r5a.status}: ${r5a.stderr}`);
            const beforeEvents = fs.readFileSync(path.join(preDest, "events.jsonl"));
            const beforeHead = fs.readFileSync(path.join(preDest, "chain-head.json"));
            const r5b = run(["--run-dir", failRun, "--unit-id", "FAFF-1", "--dest", preDest]);
            if (r5b.status !== 4)
                fail(`audit anchor: schema-failing re-mint should exit 4, got ${r5b.status}: ${r5b.stderr}`);
            if (!fs.readFileSync(path.join(preDest, "events.jsonl")).equals(beforeEvents) || !fs.readFileSync(path.join(preDest, "chain-head.json")).equals(beforeHead)) {
                fail("audit anchor: a schema-failing re-mint must leave the pre-existing --dest byte-for-byte unchanged");
            }
        }
        finally {
            fs.rmSync(tmp, { recursive: true, force: true });
        }
    }
    if (failed)
        return 1;
    console.log("commissaire selftest: ok");
    return 0;
}
module.exports = {
    KIND_AUTHOR, DECISION_VERDICTS, LEDGER_CFG, COMMISSAIRE_SPEC, COMMISSAIRE_SURFACE,
    OBJECT_TOKENS, COMMISSAIRE_DISPATCH, COMMISSAIRE_ALIASES, REQUIRED_FLAGS_BY_CANONICAL, resolveCommissaireKey,
    buildEnvelope, appendProducerRecords, appendCommissaireRecord,
    evaluateDecisionRequest, evaluateLevelPolicy, chokepointPermit, grantCoverage, verifyAuthLeg, hasGovernanceContext, expectedRunIdForDir,
    readLedgerEntries, governorDirOf, producerDirOf, governorFileOf, producerFileOf, pkFileOf,
    ensureOwnerOnlyDir, writeOwnerOnlyJson,
    cmdCommissaire, commissaireSelftest,
};
