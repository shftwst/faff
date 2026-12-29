// ===========================================================================
// === region:factory — prd-checklist — FAFF-557: read a checklist-style PRD's ===
// GFM task-list stop-conditions into the EXISTING `prd-coverage` contract shape
// (no new schema — reuses plugin/skills/faff/contracts/prd-coverage.schema.json,
// the same shape `faff prdr coverage` / `faff run-done --prd-coverage` consume).
//
// This is slice 2/3 of FAFF-551's git-only PRD gate: in git-only mode the
// orchestrator has no machine-readable PRD gate, so `faff run-done` can only
// receive `--no-prd`. A checklist PRD is machine-parseable — reading it lets
// the orchestrator pass a real `--prd-coverage` block instead.
//
// Design decision (the two-face mapping, spec §3): a checkbox carries one bit;
// prd-coverage has two faces (coverage: is a goal tracked at all; completion:
// is it actually done). Every parsed task-list item maps onto the COMPLETION
// face — `covered` is always true, `uncovered_goals` always empty — and the
// checkbox drives `completion.all_met` / `unmet_or_unverified` / `satisfied`.
// A ticked box means *done* (completion), not merely *tracked* (coverage);
// every listed checkbox is trivially tracked, so the coverage face is
// complete by construction.
//
// Governing safety constraint: NEVER a false `covered`/`satisfied`. Any
// ambiguous or unparseable input (empty file, no task-list items, a malformed
// goal) degrades to a loud non-zero exit with NO stdout block — never a block
// asserting the PRD is satisfied.
//
// Pure CLI: filesystem read of the named PRD file only. No tracker, no
// network, no subprocess, no writes — mirrors `faff prdr coverage`'s purity.
// ===========================================================================

const fs = require("node:fs");
const { schemaCheck } = require("./contract-engine");

// A goal line: optional leading whitespace, a list marker (-, *, +), whitespace,
// a checkbox [ ]/[x]/[X], then optionally-whitespace-then-label. Requires >=1
// space between the marker and `[`, per the spec's malformed-checkbox edge
// cases (`-[ ] foo` and `- [] foo` must NOT match). The label half is
// deliberately permissive (`\s*(.*)$`, zero-or-more) rather than requiring a
// mandatory separating space + >=1 label char: a bare `- [ ]` (nothing after
// the checkbox) or a trailing-whitespace-only checkbox must still MATCH as a
// task-list item (so its empty label is caught as a loud parse_error below),
// never silently fall through as "not a task-list item at all" — the
// fail-safe reading the spec's edge cases require.
const TASK_ITEM_RE = /^\s*[-*+]\s+\[([ xX])\]\s*(.*)$/;

// Code-fence delimiter: ``` or ~~~ (optionally with a trailing info string),
// at any leading indentation. Both fence kinds are tracked independently by
// their opening character so a ``` fence isn't closed by a ~~~ line or vice
// versa (GFM allows mixing, though rare in practice).
const FENCE_RE = /^\s*(```|~~~)/;

class PrdChecklistParseError extends Error {}

// --- Pure core: parse -------------------------------------------------------
// Walk the text line by line, tracking fence state, and collect every
// task-list item outside a fence as { checked, label }. Throws
// PrdChecklistParseError on a malformed goal (empty label) or when the whole
// file yields zero goals (not a checklist PRD, or vacuously so) — both are
// the fail-safe "degrade loudly, never a false satisfied" cases.
function parseChecklist(text) {
  const goals = [];
  let fenceMarker = null; // "```" | "~~~" | null
  const lines = text.split(/\r\n|\r|\n/);
  for (const line of lines) {
    const fenceMatch = line.match(FENCE_RE);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      if (fenceMarker === null) {
        fenceMarker = marker;
      } else if (fenceMarker === marker) {
        fenceMarker = null;
      }
      // A fence delimiter line is never itself a goal, whichever way it flips.
      continue;
    }
    if (fenceMarker !== null) continue;

    const m = line.match(TASK_ITEM_RE);
    if (!m) continue;
    const mark = m[1];
    const label = m[2].trim();
    if (label === "") throw new PrdChecklistParseError("task-list item with empty label");
    const checked = mark === "x" || mark === "X";
    goals.push({ checked, label });
  }
  // An unclosed fence at EOF is a malformed document, never treated as "everything
  // after the opening delimiter is legitimately fenced". Silently accepting it would
  // let real, unfenced goals below the dangling delimiter be dropped from the goal
  // set — exactly the "a false satisfied on a goal silently ignored" failure the
  // whole design forbids (a PRD that happens to have all its checked-before-the-fence
  // goals checked would wrongly report satisfied:true). Degrade loudly instead.
  if (fenceMarker !== null) {
    throw new PrdChecklistParseError(`unclosed fenced code block (${fenceMarker}) — malformed checklist PRD`);
  }
  if (goals.length === 0) {
    throw new PrdChecklistParseError("no GFM task-list stop-conditions found — not a checklist PRD");
  }
  return goals;
}

// --- Pure core: build the prd-coverage verdict ------------------------------
// Every parsed goal is covered by construction (a checklist item is always
// tracked); checkbox state drives the completion face and the `.satisfied`
// roll-up `run-done` reads. See the module header for the two-face mapping
// rationale.
function buildCoverage(goals) {
  const unchecked = goals.filter((g) => !g.checked).map((g) => g.label);
  const allMet = unchecked.length === 0;
  const satisfied = allMet;
  const reason = satisfied ? "" : `unchecked stop-conditions: ${unchecked.join("; ")}`;
  return {
    covered: true,
    uncovered_goals: [],
    satisfied,
    reason,
    completion: { all_met: allMet, unmet_or_unverified: unchecked },
    measure: { total_goals: goals.length, covered_goals: goals.length },
    conformant: true,
    violations: [],
  };
}

// --- Command entry -----------------------------------------------------------
const { parseArgs, usageError } = require("./argv");
const PRD_CHECKLIST_SPEC = { flags: {}, positionals: { min: 0, max: 1, name: "path" } };

function cmdPrdChecklist(args) {
  const { positionals, errors } = parseArgs(args, PRD_CHECKLIST_SPEC);
  if (errors.length) return usageError(errors, "usage: faff prd-checklist <path>");
  const path = positionals[0];
  if (!path) {
    process.stderr.write("usage: faff prd-checklist <path>\n");
    return 2;
  }

  let text;
  try {
    text = fs.readFileSync(path, "utf8");
  } catch (e) {
    process.stderr.write(`cannot read ${path}: ${e.message}\n`);
    return 2;
  }

  let goals;
  try {
    goals = parseChecklist(text);
  } catch (e) {
    if (e instanceof PrdChecklistParseError) {
      process.stderr.write(`faff prd-checklist: ${e.message}\n`);
      return 2;
    }
    throw e;
  }

  const verdict = buildCoverage(goals);

  // Belt-and-braces: the produced verdict must itself conform to the EXISTING
  // prd-coverage contract schema (no new schema introduced by this command).
  const schemaErr = schemaCheck(verdict, "prd-coverage");
  if (schemaErr) {
    process.stderr.write(`faff prd-checklist: ${schemaErr}\n`);
    return 2;
  }

  process.stdout.write(JSON.stringify(verdict) + "\n");
  return 0;
}

module.exports = { cmdPrdChecklist, parseChecklist, buildCoverage, PrdChecklistParseError };
