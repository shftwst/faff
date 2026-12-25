// ===========================================================================
// === region:factory — discovered-scope-priority — FAFF-1399: the discovered-scope ===
// priority function. PURE: a total lookup over two closed enums (relationship, source)
// plus one boolean (gate_defect) — the SAME table every autonomous/interactive filing
// chokepoint consults, so a `blocker`-relationship item lands "high" whether beep-boop,
// interactive graft, or tidy's chain-gap filing created the ticket. Mirrors `eligible`/
// `contain`: a small single-purpose pure function wired as a `faff` subcommand, directly
// unit-testable, no tracker/network call. The caller judges `relationship`/`source`/
// `gate_defect` once at capture time (unchanged); this is table lookup over that
// judgement, never a second independent judgement.
//
// First-match-wins table (spec §3 "Where is the Medium/Low split drawn, and is it
// mechanical?"), checked top to bottom:
//   gate_defect == true                        -> high   (a faff gate/evidence check
//                                                  produced a wrong result — FAFF-1397)
//   relationship == "blocker"                   -> high   (blocks other work)
//   source in {post-merge, ci-triage}           -> high   (a regression on main)
//   relationship in {blocked-by, parent}        -> medium (known to follow immediately,
//                                                  or a deliverable the active ticket's
//                                                  own spec already committed to)
//   source == "review"                          -> medium (human-judgement-shaped review
//                                                  flagged it, not an opportunistic note)
//   (none of the above)                         -> low    (relationship in {peer, none}
//                                                  and source in {build, orchestrator,
//                                                  chain-gap} — an opportunistic peer item)
//
// Every combination the two closed enums + one boolean can produce has a defined
// answer — there is no "unknown" result and no non-zero exit for a valid input.
// ===========================================================================

"use strict";

const RELATIONSHIPS = ["blocker", "blocked-by", "peer", "parent", "none"];
const SOURCES = ["build", "review", "post-merge", "ci-triage", "orchestrator", "chain-gap"];
const PRIORITIES = ["high", "medium", "low"];

// discoveredScopePriority({ relationship, source, gateDefect }) -> "high" | "medium" | "low"
// PURE. Callers must pass a relationship from RELATIONSHIPS and a source from SOURCES —
// this function does not validate (the CLI layer below owns enum validation via argv's
// closed-enum flag spec); an out-of-table combination is a programming error upstream,
// not a runtime "unknown" the function itself produces.
function discoveredScopePriority({ relationship, source, gateDefect }) {
  if (gateDefect) return "high";
  if (relationship === "blocker") return "high";
  if (source === "post-merge" || source === "ci-triage") return "high";
  if (relationship === "blocked-by" || relationship === "parent") return "medium";
  if (source === "review") return "medium";
  return "low";
}

const { parseArgs, usageError } = require("./argv");

const DISCOVERED_SCOPE_PRIORITY_SPEC = {
  flags: {
    "--relationship": { arity: 1, enum: RELATIONSHIPS },
    "--source": { arity: 1, enum: SOURCES },
    "--gate-defect": { arity: 0 },
  },
};
const DISCOVERED_SCOPE_PRIORITY_USAGE =
  "usage: faff discovered-scope-priority --relationship <blocker|blocked-by|peer|parent|none> --source <build|review|post-merge|ci-triage|orchestrator|chain-gap> [--gate-defect]";

function cmdDiscoveredScopePriority(args) {
  const { values, errors } = parseArgs(args, DISCOVERED_SCOPE_PRIORITY_SPEC);
  if (errors.length) return usageError(errors, DISCOVERED_SCOPE_PRIORITY_USAGE);
  if (!values["--relationship"] || !values["--source"]) {
    return usageError(
      [{ code: "missing-value", detail: "both --relationship and --source are required" }],
      DISCOVERED_SCOPE_PRIORITY_USAGE
    );
  }
  const relationship = values["--relationship"];
  const source = values["--source"];
  const gateDefect = Boolean(values["--gate-defect"]);
  const verdict = discoveredScopePriority({ relationship, source, gateDefect });
  console.log(verdict);
  return 0;
}

module.exports = {
  RELATIONSHIPS,
  SOURCES,
  PRIORITIES,
  discoveredScopePriority,
  cmdDiscoveredScopePriority,
};
