// ===========================================================================
// === region:factory — queue-state — FAFF-556: git-only queue_empty/all_parked derivation ===
// via stable item-keys ("gitkeys"). In git-only mode (no tracker MCP) the
// `/faff-beep-boop` orchestrator has no queue to read, so it cannot assemble the
// `queue_empty` / `all_parked` booleans `faff run-done` consumes. This module
// supplies BOTH halves: `new-key` mints the durable, content-independent key
// git-only creation paths (`/faff-plot` roadmaps, `/faff-jot` captures) stamp
// onto every buildable work item at creation time, and `derive` diffs the union
// of emitted keys (intake-roadmap markers + the spec-store filenames) against a
// run-ledger's `outcomes{}` by EXACT string match, emitting the same
// `{queue_empty, all_parked}` shape `run-done`'s `--queue-empty`/`--all-parked`
// flags expect. PURE: no tracker, no network, no writes — parity with `faff
// next` / `faff run-done`. Reimplements no other signal.
// ===========================================================================

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { findRoot, latestRunDir, readLedger } = require("./shared-infra");
const { activeProfile } = require("./governance-profile");

// --- The gitkey format: gk-<YYYYMMDD>-<6 lowercase base36 chars> -----------
// Minted once, persisted, NEVER recomputed from mutable content (a content hash
// of the roadmap line would change the instant the line is reworded — the
// failure mode this format exists to avoid). The date segment is cosmetic
// (rough chronological ordering in a directory listing); the random suffix is
// what makes the key stable under rewording. Filesystem-safe by construction
// (lowercase alphanumerics + hyphens only), so it doubles as a
// `.faff/specs/<key>.md` filename with no escaping.
const GITKEY_RE = /^gk-\d{8}-[0-9a-z]{6}$/;
const GITKEY_SUFFIX_SPACE = 36 ** 6; // 2176782336 — fits in an unsigned 32-bit read

function mintKey(now = new Date()) {
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, "0");
  const d = String(now.getUTCDate()).padStart(2, "0");
  const n = crypto.randomBytes(4).readUInt32BE(0) % GITKEY_SUFFIX_SPACE;
  const suffix = n.toString(36).padStart(6, "0");
  return `gk-${y}${m}${d}-${suffix}`;
}

function cmdNewKey(count = "1") {
  // Bound a single batch before minting anything or allocating its keys.
  if (!/^[1-9]\d*$/.test(count) || Number(count) > 10000) {
    return usageError(["--count must be a whole number from 1 to 10000"], "usage: faff queue-state new-key [--count N]");
  }
  const keys = new Set();
  while (keys.size < Number(count)) keys.add(mintKey());
  console.log([...keys].join("\n"));
  return 0;
}

// --- Store collectors (thin FS shells — no parsing beyond a marker regex / a ---
// --- filename stem; the pure core below takes the already-collected keys) -----

// Store A: intake roadmap/capture files. Every `<!-- gitkey:K -->` trailing
// marker across `<root>/.faff/intake/*.md` (mirrors the gateway's
// `<!-- faff-review-findings:<id> -->` marker idiom). Only buildable leaf
// lines carry a marker — containers (initiatives/projects) get none, so this
// collector need not distinguish line types; it only ever sees what was
// stamped. The capture group is intentionally permissive (so a slightly
// malformed marker is still visible for debugging) but every candidate is
// validated against GITKEY_RE before it is trusted as an item-key (below) —
// an arbitrary `<!-- gitkey:shipped -->` (or any other short/free-text
// string a human could paste in) must never silently masquerade as a real
// gitkey, since `deriveQueueState` does an EXACT string match against the
// ledger's `outcomes` keys and a colliding string could flip queue_empty
// while real work is still pending.
const GITKEY_MARKER_RE = /<!--\s*gitkey:([a-z0-9-]+)\s*-->/g;

function collectIntakeKeys(root) {
  const keys = [];
  const dir = path.join(root, ".faff", "intake");
  let names;
  try { names = fs.readdirSync(dir); } catch { return keys; }
  for (const name of names) {
    if (!name.endsWith(".md")) continue;
    let text;
    try { text = fs.readFileSync(path.join(dir, name), "utf8"); } catch { continue; }
    GITKEY_MARKER_RE.lastIndex = 0;
    let m;
    while ((m = GITKEY_MARKER_RE.exec(text)) !== null) {
      if (GITKEY_RE.test(m[1])) keys.push(m[1]); // reject a malformed/foreign marker value
    }
  }
  return keys;
}

// Store B: the spec store. The key IS the filename stem — no file is opened,
// no YAML parsed (the git-only `.faff/specs/<issue-id>.md` slot is simply
// filled by the gitkey; see the gateway's Spec discovery location 4 note).
// Only a gitkey-SHAPED stem is trusted as an item-key — a stray README, a
// pre-gitkey-era spec, or any other non-gitkey file that lands in the store
// must never silently count as a work item (it would inflate items_total
// and mask genuinely pending keys in items_pending, for no signal gained).
function collectSpecKeys(root) {
  const keys = [];
  const dir = path.join(root, ".faff", "specs");
  let names;
  try { names = fs.readdirSync(dir); } catch { return keys; }
  for (const name of names) {
    if (!name.endsWith(".md")) continue;
    const stem = name.slice(0, -3);
    if (GITKEY_RE.test(stem)) keys.push(stem);
  }
  return keys;
}

// Union of both stores, de-duped by exact string. Order is not load-bearing —
// callers only test membership / count.
function collectItemKeys(root) {
  return [...new Set([...collectIntakeKeys(root), ...collectSpecKeys(root)])];
}

// Read a run-ledger's outcomes map without conflating "no ledger yet" with "a
// corrupt one". A run that simply hasn't recorded any outcomes yet (no run
// dir resolved, or a run dir with no run-ledger.json) is a legitimate,
// non-drained state — never a fault. A PRESENT-but-unparseable ledger is a
// distinct, loud failure (parity with `runcheck`'s "never a silent 'not
// derailed'"). Returns { outcomes, malformed, error? }.
function readOutcomes(runDir) {
  if (!runDir) return { outcomes: {}, malformed: false };
  const ledgerPath = path.join(runDir, "run-ledger.json");
  if (!fs.existsSync(ledgerPath)) return { outcomes: {}, malformed: false };
  let ledger;
  try {
    ledger = readLedger(runDir);
  } catch (e) {
    return { outcomes: {}, malformed: true, error: e.message };
  }
  const outcomes = (ledger && typeof ledger.outcomes === "object" && ledger.outcomes && !Array.isArray(ledger.outcomes))
    ? ledger.outcomes : {};
  return { outcomes, malformed: false };
}

// --- The pure differ core, no I/O. Exercised directly by test/queue-state.test.mjs. ------
//
// Fail-safe toward NOT-empty at every turn:
//   - zero item-keys at all             -> not empty, reason "no-item-keys"
//   - any item absent from outcomes, or -> not empty, reason "work-remaining"
//     present with a non-terminal value
//   - every item terminal, all "parked" -> not empty, all_parked, reason "all-parked"
//   - every item terminal, >=1 shipped  -> empty, reason "drained"
function deriveQueueState({ itemKeys, outcomes, terminalStates }) {
  const termSet = new Set(terminalStates);
  const keys = [...new Set(itemKeys)];
  if (keys.length === 0) {
    return { queue_empty: false, all_parked: false, items_total: 0, items_terminal: 0, items_pending: [], reason: "no-item-keys" };
  }
  const pending = [];
  let items_terminal = 0;
  let allParked = true;
  for (const k of keys) {
    const outcome = Object.prototype.hasOwnProperty.call(outcomes, k) ? outcomes[k] : undefined;
    const isTerminal = typeof outcome === "string" && termSet.has(outcome);
    if (!isTerminal) { pending.push(k); allParked = false; continue; }
    items_terminal++;
    if (outcome !== "parked") allParked = false;
  }
  if (pending.length > 0) {
    return { queue_empty: false, all_parked: false, items_total: keys.length, items_terminal, items_pending: pending, reason: "work-remaining" };
  }
  if (allParked) {
    return { queue_empty: false, all_parked: true, items_total: keys.length, items_terminal, items_pending: [], reason: "all-parked" };
  }
  return { queue_empty: true, all_parked: false, items_total: keys.length, items_terminal, items_pending: [], reason: "drained" };
}

const { parseArgs, usageError } = require("./argv");
const { captureDecision } = require("./decision-capture");
const QUEUE_STATE_SPEC = { flags: { "--count": { arity: 1 }, "--root": { arity: 1 }, "--run-dir": { arity: 1 } }, positionals: { min: 0, max: 1, name: "verb" } };

function readQueueInputs(root, runDir) {
  const itemKeys = collectItemKeys(root);
  const { outcomes, malformed, error } = readOutcomes(runDir);
  if (malformed) {
    throw new Error(`run-ledger.json is present but unparseable at ${runDir}: ${error}`);
  }

  // May throw GovernanceProfileError on a bad $FAFF_GOVERNANCE_PROFILE override —
  // deliberately uncaught here, parity with run-done.js/profiles.js: bin/faff's
  // main() dispatch catches e.faffGovernanceProfileError uniformly and converts
  // it to a loud stderr line + exit 2. Never silently coerced to an empty
  // terminal-states set, which would misclassify every item as pending forever.
  const terminalStates = activeProfile().terminal_states;

  return { itemKeys, outcomes, terminalStates };
}

function cmdDerive(values) {
  const get = (f) => (values[f] === undefined ? null : values[f]);
  const root = get("--root") || findRoot();
  const runDir = get("--run-dir") || process.env.FAFF_RUN_DIR || latestRunDir(root) || null;

  let inputs;
  try { inputs = readQueueInputs(root, runDir); }
  catch (e) {
    if (e.faffGovernanceProfileError) throw e;
    process.stderr.write(`faff queue-state derive: ${e.message}\n`);
    return 2;
  }
  const result = deriveQueueState(inputs);
  console.log(JSON.stringify(result));
  // FAFF-956: deterministic in-kernel decision-capture — best-effort, flag-guarded,
  // authority-inert. A run-level read-model: `issue` is the `__run__` sentinel and the
  // record is action-uncaptured by design (no single downstream action to join).
  captureDecision({ kernel: "queue-state", normalised_inputs: inputs, verdict: result, issue: "__run__" });
  return 0; // report-only (parity with run-done/next): the verdict is in the payload, not the exit code
}

function cmdQueueState(args) {
  const { values, positionals, errors } = parseArgs(args, QUEUE_STATE_SPEC);
  if (errors.length) return usageError(errors, "usage: faff queue-state <new-key|derive> [--root DIR] [--run-dir DIR]");
  const sub = positionals[0];
  if (sub === "new-key") return cmdNewKey(values["--count"]);
  if (values["--count"] !== undefined) return usageError(["--count applies only to new-key"], "usage: faff queue-state new-key [--count N]");
  if (sub === "derive") return cmdDerive(values);
  process.stderr.write(`faff queue-state: unknown subcommand ${JSON.stringify(sub || "")} (expected new-key|derive)\n`);
  return 2;
}

module.exports = {
  GITKEY_RE,
  cmdDerive,
  cmdNewKey,
  cmdQueueState,
  collectIntakeKeys,
  collectItemKeys,
  readQueueInputs,
  collectSpecKeys,
  deriveQueueState,
  mintKey,
  readOutcomes,
};
