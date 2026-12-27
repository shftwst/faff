// ===========================================================================
// === region:factory — project-next — FAFF-248/259: the container (project | parent-issue) ===
// state-coherence + DoD-gated-Done transition predicate. PURE: the caller (the
// /faff-tidy orchestrator-lane sweep) maps a container's live status CATEGORY +
// its child-issue rollup into flags; the CLI returns the legal forward-only
// transition. It NEVER reads or writes the tracker (parity with
// `next`/`contain`/`eligible`). Forward-only + monotonic: an `advance` is
// emitted ONLY when the desired category ranks STRICTLY ABOVE the current one —
// a container is never moved backward (status-monotonicity floor, mirroring
// issue-claim one level down).
//
// Scope (v1.1) — four children-derived, reversible, state-coherence transitions:
//   project      → started   when a first child starts;
//   parent-issue → started   when any child is in progress;
//   project      → completed when ALL children are done AND the project has NO
//                            DoD/release-gate (--has-dod absent);
//   project      → completed when ALL children are done AND the project HAS a
//                            DoD AND its release gate is satisfied (--has-dod
//                            --dod-met — FAFF-259). All-children-done with an
//                            unmet/unverified gate holds the project open — the
//                            DoD only ever TIGHTENS Done, never loosens it
//                            (ADR: DoD release gate only tightens a container's
//                            Done). `--dod-met` without `--has-dod` is a
//                            malformed rollup (a gate result for a gate-less
//                            project is a caller bug) → error, exit 2.
// Parent-issue → Done remains out of scope: a parent often carries its own work
// beyond its children, so all-children-done is not sufficient to call it done.
// ===========================================================================


const PN_CATEGORIES = ["planned", "started", "completed", "cancelled"];
const PN_KINDS = ["project", "issue"];
const PN_RANK = { planned: 0, started: 1, completed: 2 }; // cancelled is terminal, unranked

// PURE predicate. Returns { kind, current, desired, action: "advance"|"noop", reason }
// or { error } for a malformed rollup (mapped to a usage exit by the caller).
function projectNext({ current, kind, total, active, done, hasDod, dodMet }) {
  // 0. --dod-met without --has-dod is a malformed rollup (a gate result for a gate-less
  // project is a caller bug) — checked first, ahead of every other validation.
  if (dodMet && !hasDod) return { error: "--dod-met requires --has-dod (a gate result for a gate-less project is a caller bug)" };
  if (!PN_CATEGORIES.includes(current)) return { error: `unknown --current '${current}' (expect ${PN_CATEGORIES.join("|")})` };
  if (!PN_KINDS.includes(kind)) return { error: `unknown --kind '${kind}' (expect ${PN_KINDS.join("|")})` };
  for (const [name, v] of [["--total", total], ["--active", active], ["--done", done]]) {
    if (!Number.isInteger(v) || v < 0) return { error: `${name} must be a non-negative integer` };
  }
  if (active + done > total) return { error: `--active + --done (${active}+${done}) cannot exceed --total (${total})` };

  const noop = (reason) => ({ kind, current, desired: current, action: "noop", reason });
  const advance = (desired, reason) => ({ kind, current, desired, action: "advance", reason });

  // 1. Terminal — never auto-revert out of a completed/cancelled container.
  if (current === "completed" || current === "cancelled") return noop("terminal — never auto-revert");
  // 2. Nothing to derive from.
  if (total === 0) return noop("no children — nothing to derive");

  const allDone = done === total;                          // total > 0 here
  const startedSignal = active > 0 || (done > 0 && done < total);

  // 3. All children done → Done coherence (project + no DoD, or project + DoD-gated), forward-only.
  if (allDone) {
    if (kind === "project" && !hasDod) {
      // forward-only guard: advance to completed only when it ranks above current.
      if (PN_RANK.completed > PN_RANK[current]) return advance("completed", "all children done — state-coherence (no DoD)");
      return noop("already completed");                    // defensive — completed is handled at step 1
    }
    if (kind === "project" && hasDod && dodMet) {
      // forward-only guard: advance to completed only when it ranks above current.
      if (PN_RANK.completed > PN_RANK[current]) return advance("completed", "all children done and release gate passed (DoD-gated Done)");
      return noop("already completed");                    // defensive — completed is handled at step 1
    }
    if (kind === "project") return noop("all-children-done: release gate not passed — held open (DoD authoritative)"); // hasDod, !dodMet
    return noop("all-children-done: parent-issue Done is out of scope");                                   // kind === issue
  }

  // 4. First child started → In Progress, forward-only (only from planned).
  if (current === "planned" && startedSignal) return advance("started", "first child started");

  return noop("no transition");
}

const { parseArgs, usageError } = require("./argv");
const { captureDecision } = require("./decision-capture");
const PROJECT_NEXT_SPEC = { flags: {
  "--json": { arity: 0 }, // --json is accepted (output is always JSON); declared so it isn't rejected
  "--current": { arity: 1 }, "--kind": { arity: 1 },
  "--total": { arity: 1 }, "--active": { arity: 1 }, "--done": { arity: 1 },
  "--has-dod": { arity: 0 }, "--dod-met": { arity: 0 },
} };

function cmdProjectNext(args) {
  const { values, errors } = parseArgs(args, PROJECT_NEXT_SPEC);
  if (errors.length) return usageError(errors, "usage: faff project-next --current CAT --kind project|initiative --total N --active N --done N [--has-dod] [--dod-met]");
  const get = (f) => (values[f] === undefined ? null : values[f]);
  const num = (f) => { const v = get(f); return v === null ? 0 : Number(v); }; // non-int/negative → error in projectNext
  const state = {
    current: (get("--current") || "").toLowerCase(),
    kind: (get("--kind") || "project").toLowerCase(),
    total: num("--total"),
    active: num("--active"),
    done: num("--done"),
    hasDod: !!values["--has-dod"],
    dodMet: !!values["--dod-met"],
  };
  const r = projectNext(state);
  if (r.error) { process.stderr.write(`faff project-next: ${r.error}\n`); return 2; }
  console.log(JSON.stringify(r));
  // FAFF-956: deterministic in-kernel decision-capture — best-effort, flag-guarded,
  // authority-inert. `issue` is the real container id (a project or initiative), supplied by
  // the orchestrator via $FAFF_DECISION_ISSUE; a container rollup is action-uncaptured by
  // design (there is no single downstream action to join).
  captureDecision({ kernel: "project-next", normalised_inputs: state, verdict: r, issue: process.env.FAFF_DECISION_ISSUE || "" });
  return 0;
}


module.exports = { PN_CATEGORIES, PN_KINDS, PN_RANK, cmdProjectNext, projectNext };
