// ===========================================================================
// === region:factory — findings-reconcile — FAFF-569: resolved-elsewhere correlation ===
// A finding-ticket (a bug captured from an autonomous run's findings log)
// frequently gets fixed under a DIFFERENT ticket number — a split child, a
// re-scoped slice, or an independently-filed fix — and nothing walks back from
// the merged fix to notice the finding is now stale, so it sits open (often
// Urgent) poisoning every wtf/map/next read. This module is the DETERMINISTIC
// half of tidy's resolved-elsewhere structural diagnostic: given the agent-
// fetched finding-tickets + a fix corpus on stdin, it computes the two
// mechanical correlations — findings-log ANCHOR CO-REFERENCE and TRACKER/
// CITATION RELATION to a merged fix — and emits evidence-bearing candidates.
// It does NOT compute symptom similarity (that recall layer is genuine LLM
// judgement tidy adds on top, weak-only) and it NEVER dispositions: surface,
// never close (FAFF-569 spec — the disposition itself is the settled FAFF-565
// convention, applied by a human). PURE: no tracker, no network, no writes —
// parity with `faff next` / `faff contain` / `faff queue-state`.
// ===========================================================================

// --- The anchor grammar (FAFF-569 spec §3) ---------------------------------
// A finding-ticket is identified by a findings-log path in its description;
// its anchor is the (log_path, finding_id) pair. The path is an OPAQUE
// IDENTITY KEY — it may live in a different repo and `.faff/logs/` is
// gitignored, so it is matched as a string, never read as a file. The
// finding-id is optional (a ticket may cite a log with no F-id).
const LOG_PATH_RE = /[^\s`"'()\[\]<>]+-findings\.md/; // stateless — no /g: only the first match is ever consumed (adversarial-review fix)
const FINDING_ID_RE = /\bfinding\s+F(\d+)\b/i;

// extractAnchor(text) -> { log_path, finding_id } | null. First findings-log
// path wins (a description citing two logs is unheard of; first-cited is the
// durable convention). finding_id normalises to "F<n>".
function extractAnchor(text) {
  if (typeof text !== "string" || text === "") return null;
  const pathMatch = LOG_PATH_RE.exec(text);
  if (!pathMatch) return null;
  const idMatch = FINDING_ID_RE.exec(text);
  return { log_path: pathMatch[0], finding_id: idMatch ? `F${idMatch[1]}` : null };
}

// --- Terminal-status check (name-based, gateway "What counts as cancelled" ---
// --- + Done-category fallback) — the CLI is pure (no tracker categories in ---
// --- hand), so a live status STRING is classified by name. Unrecognisable  ---
// --- statuses stay non-terminal: over-surfacing a candidate costs a human  ---
// --- glance; under-surfacing hides a stale finding (the bug this exists    ---
// --- for). The caller feeds LIVE statuses (Always-pull-fresh).             ---
const TERMINAL_STATUS_NAMES = new Set([
  "done", "completed", "complete", "closed", "shipped",
  "cancelled", "canceled", "duplicate", "won't fix", "wont fix", "won't do", "wont do",
]);

function isTerminalStatus(status) {
  return typeof status === "string" && TERMINAL_STATUS_NAMES.has(status.trim().toLowerCase());
}

// --- Input validation (fail-loud: exit 2 on malformed, NEVER a silent ------
// --- empty result — a garbled payload must not read as "no candidates") ----
function validateInput(input) {
  const errs = [];
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return ["input is not a JSON object"];
  }
  if (!Array.isArray(input.finding_tickets)) errs.push("finding_tickets is not an array");
  if (!Array.isArray(input.fix_corpus)) errs.push("fix_corpus is not an array");
  if (errs.length) return errs;
  input.finding_tickets.forEach((ft, i) => {
    if (!ft || typeof ft !== "object" || typeof ft.id !== "string" || ft.id === "") {
      errs.push(`finding_tickets[${i}]: missing/invalid string id`);
      return;
    }
    if (typeof ft.status !== "string") {
      errs.push(`finding_tickets[${i}].status: must be a string (the live tracker status)`);
    }
    // A SUPPLIED anchor must be well-shaped: object-or-null, log_path a
    // non-empty string, finding_id null or F<n>. The finding_id shape check is
    // load-bearing — correlate() interpolates it into a RegExp, so a free-form
    // value (e.g. "F(3") must be refused loudly here (exit 2), never allowed
    // to crash the tighten branch with an uncaught SyntaxError.
    if (ft.anchor !== undefined && ft.anchor !== null) {
      const a = ft.anchor;
      if (typeof a !== "object" || Array.isArray(a) || typeof a.log_path !== "string" || a.log_path === "") {
        errs.push(`finding_tickets[${i}].anchor: not null or { log_path: string, finding_id: F<n>|null }`);
      } else if (a.finding_id != null && !/^F\d+$/.test(a.finding_id)) {
        errs.push(`finding_tickets[${i}].anchor.finding_id: must be null or "F<n>" (got ${JSON.stringify(a.finding_id)})`);
      }
    }
  });
  input.fix_corpus.forEach((fx, i) => {
    if (!fx || typeof fx !== "object") { errs.push(`fix_corpus[${i}]: not an object`); return; }
    if (typeof fx.ref !== "string" || fx.ref === "") errs.push(`fix_corpus[${i}]: missing/invalid string ref`);
    if (typeof fx.merged !== "boolean") errs.push(`fix_corpus[${i}]: missing/invalid boolean merged`);
  });
  return errs;
}

// --- The pure correlation core (FAFF-569 spec §4). Evidence kinds emitted ---
// --- here are the two DETERMINISTIC ones only; `symptom-similarity` is ---
// --- appended later by tidy (weak-only) and never computed here. ------------
//
// Self-reference guard (applied FIRST, pinned by the spec's FAFF-552 scenario):
// a fix shipped under the finding-ticket's OWN number is the ticket being
// worked normally, not "resolved elsewhere" — such a FixRecord is excluded
// wholesale before either correlation runs. Consequence: the spec pseudocode's
// `fx.source_ticket == ft.id` arm of the tracker-relation branch is
// unreachable post-guard (the guard supersedes it by design); the relation
// match is therefore cited_ticket_ids only.
function correlate(findingTickets, fixCorpus) {
  const candidates = [];
  for (const ft of findingTickets) {
    if (isTerminalStatus(ft.status)) continue; // terminal finding: never a candidate
    // anchor: honour a supplied anchor object / explicit null; derive from
    // symptom_text via the grammar only when the field is absent — so the
    // caller may pre-extract or delegate, and both paths meet the same grammar.
    const anchor = ft.anchor !== undefined ? ft.anchor : extractAnchor(ft.symptom_text || "");
    const anchorEvidence = [];
    const relationEvidence = [];
    for (const fx of fixCorpus) {
      if (fx.source_ticket === ft.id || fx.ref === ft.id) continue; // self-reference guard
      const fxAnchors = Array.isArray(fx.anchors) ? fx.anchors : [];
      const fxCited = Array.isArray(fx.cited_ticket_ids) ? fx.cited_ticket_ids : [];
      const fxText = typeof fx.text === "string" ? fx.text : "";
      // (a) anchor co-reference — shared log path; tighten on finding-id when
      // both sides carry one (log-path-only still counts).
      if (anchor && anchor.log_path && fxAnchors.includes(anchor.log_path)) {
        const idMatch =
          anchor.finding_id == null ||
          fxAnchors.includes(anchor.finding_id) ||
          new RegExp(`\\b${anchor.finding_id}\\b`, "i").test(fxText);
        if (idMatch) {
          anchorEvidence.push({
            kind: "anchor-coref", fix_ref: fx.ref,
            detail: anchor.finding_id ? `${anchor.log_path} (${anchor.finding_id})` : anchor.log_path,
            merged: fx.merged,
          });
        }
      }
      // (b) tracker/citation relation — the fix names the finding-ticket's id.
      if (fxCited.includes(ft.id)) {
        relationEvidence.push({ kind: "tracker-relation", fix_ref: fx.ref, detail: `cites ${ft.id}`, merged: fx.merged });
      }
    }
    const evidence = [...anchorEvidence, ...relationEvidence]; // deterministic-first ordering within the CLI's own kinds
    if (evidence.length === 0) continue;
    const strength = evidence.some((e) => e.merged === true) ? "strong" : "weak";
    candidates.push({ finding: ft.id, evidence, strength });
  }
  return candidates;
}

// --- CLI shell: stdin JSON in, candidates JSON out --------------------------
function readStdin() {
  const fs = require("node:fs");
  try { return fs.readFileSync(0, "utf8"); } catch { return ""; }
}

const { parseArgs, usageError } = require("./argv");
const FINDINGS_RECONCILE_SPEC = { flags: { "--stdin": { arity: 0 } } };

function cmdFindingsReconcile(args) {
  const { errors } = parseArgs(args, FINDINGS_RECONCILE_SPEC);
  if (errors.length) return usageError(errors, "usage: faff findings-reconcile  (reads { finding_tickets, fix_corpus } JSON on stdin)");
  // TTY guard (adversarial-review fix): fs.readFileSync(0) BLOCKS forever on an
  // interactive terminal with nothing piped — refuse loudly instead of hanging.
  if (process.stdin.isTTY) {
    process.stderr.write("faff findings-reconcile: expects { finding_tickets, fix_corpus } JSON on stdin (pipe it in; nothing was piped)\n");
    return 2;
  }
  const raw = readStdin();
  let input;
  try { input = JSON.parse(raw); } catch (e) {
    process.stderr.write(`faff findings-reconcile: stdin is not valid JSON: ${e.message}\n`);
    return 2;
  }
  const errs = validateInput(input);
  if (errs.length) {
    process.stderr.write(`faff findings-reconcile: malformed input:\n${errs.map((x) => `  - ${x}`).join("\n")}\n`);
    return 2;
  }
  const candidates = correlate(input.finding_tickets, input.fix_corpus);
  console.log(JSON.stringify({ candidates }));
  return 0; // report-only (parity with next/queue-state): the verdict is in the payload
}

module.exports = {
  cmdFindingsReconcile,
  correlate,
  extractAnchor,
  isTerminalStatus,
  validateInput,
};
