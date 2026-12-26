// ===========================================================================
// === region:factory — next — FAFF-63: the legal-next-step transition function. PURE: the caller ===
// passes the issue's resolved state (the CLI has no tracker/MCP access); it
// computes the step. It NEVER executes the step or enforces the gate (FAFF-57).
// ===========================================================================

const { parseArgs, usageError } = require("./argv");
const { captureDecision } = require("./decision-capture");

const NEXT_SPEC = {
  flags: {
    "--status": { arity: 1 }, // value validated by nextStep (case-insensitive), not an enum here
    "--spec": { arity: 1 },   // value validated by nextStep
    "--not-eligible": { arity: 0 },
    "--held": { arity: 0 },   // deprecated fail-safe alias of --not-eligible
    "--parked": { arity: 0 },
    "--blocked": { arity: 0 },
    "--if-eligible": { arity: 0 },
    "--awaiting-spec-review": { arity: 0 },
    "--root": { arity: 1 },
  },
};
const NEXT_USAGE = "usage: faff next --status STATUS --spec none|low|medium|high [--not-eligible] [--parked] [--blocked] [--if-eligible] [--awaiting-spec-review] [--root DIR]";

const NEXT_STATUSES = ["backlog", "todo", "in-progress", "in-review", "done", "cancelled", "duplicate"];
// FAFF-484: the single terminal-state set (the one definition of "terminal" in the normalised-status
// layer). WORKABLE_STATUSES is derived from it, so the two never drift. The gateway's "Workable vs
// terminal states" prose owns the agent-facing per-tracker mapping that resolves TO these statuses.
const TERMINAL_STATUSES = ["done", "cancelled", "duplicate"];
const WORKABLE_STATUSES = NEXT_STATUSES.filter((s) => !TERMINAL_STATUSES.includes(s));
const NEXT_SPECS = ["none", "low", "medium", "high"];

// UNCHANGED signature (FAFF-1044): this options-object shape + its exact seven
// destructured keys is decision-capture's KERNEL_REGISTRY "next" contract —
// shadow-fidelity's `declaredInputKeys`/`optionalInputs` structurally introspects this
// exact function, so adding an eighth key here would break its "optionalInputs empty
// for every in-scope kernel" invariant (FAFF-826/956). The skip-ineligible reason still
// names the literal default "faff-automate" here; `renderNextReason` below (called by
// cmdNext, OUTSIDE the kernel) substitutes in the configured prefix as presentation only
// — it changes no gating decision, just the string a human reads.
function nextStep({ status, spec, eligible, parked, blocked, ifEligible, awaitingSpecReview }) {
  if (!NEXT_STATUSES.includes(status)) return ["error", `unknown --status '${status}'`];
  if (!NEXT_SPECS.includes(spec)) return ["error", `unknown --spec '${spec}'`];
  // FAFF-484: membership via TERMINAL_STATUSES; the two branches keep their distinct returns
  // (done → done; cancelled/duplicate → none). Not one collapsed literal — two semantics.
  if (TERMINAL_STATUSES.includes(status)) {
    return status === "done" ? ["done", "complete"] : ["none", "cancelled/duplicate — ignored"];
  }
  // FAFF-83: --if-eligible is advisory — when a not-eligible item carries it, bypass the
  // skip-ineligible short-circuit and compute the hypothetical route it WOULD take if cranked up.
  // Terminal states (above) still win; the live skip-ineligible path is unchanged when the flag is absent.
  if (!eligible && !ifEligible) return ["skip-ineligible", "not automation-eligible — human cranks it up (faff-automate)"];
  if (parked) return ["needs-human", "parked — human decision"];
  // FAFF-900: a spec-review-outage hold (Backlog + attached spec + faff-awaiting-spec-review,
  // NOT faff-parked) routes back to prep regardless of the spec's retained confidence rating — the
  // spec itself may be high-confidence, but review has not concluded, so it is not build-ready.
  // Checked before the spec-confidence branches below (and before --blocked, which is a build-side
  // concern) so the hold always wins over whatever the confidence rating alone would have returned.
  if (awaitingSpecReview) return ["prep", "awaiting spec-review resume — outage hold, auto-resumes at review next drain"];
  if (spec === "none") return ["prep", "no spec — needs prep"];
  if (spec === "low") return ["needs-human", "low-confidence spec"];
  if (spec === "medium") return ["needs-human", "needs-decision-first (medium spec)"];
  if (blocked) return ["blocked", "external blocker unmet"];
  return ["graft", "build-eligible / resume"];
}

// FAFF-1044: presentation-only prefix substitution on nextStep's reason string, kept
// OUTSIDE the kernel (see nextStep's comment above for why) — a pure, no-config-read
// string transform cmdNext applies to its own already-decided output. A no-op for any
// reason that doesn't mention the default automate label, and for the default prefix.
// FAFF-1091: substitute the RESOLVED automate name (an override, else `${prefix}-automate`) into
// the reason string, so a renamed `automate` reads natively. `automateName` is threaded by cmdNext.
// A resolved name of "faff-automate" (default prefix, no override) is a byte-identical no-op.
function renderNextReason(reason, prefix = "faff", automateName) {
  const resolved = automateName || `${prefix}-automate`;
  return resolved === "faff-automate" ? reason : reason.replace("faff-automate", resolved);
}

function cmdNext(args) {
  if (args[0] === "prep-queue" || args[0] === "routes") return require("./next-prep-queue").cmdPrepQueue(args.slice(1), nextStep, args[0]);
  const { values, errors } = parseArgs(args, NEXT_SPEC);
  if (errors.length) return usageError(errors, NEXT_USAGE);
  // FAFF-61: eligibility replaces the old --held flag. Default eligible (proceed);
  // --not-eligible marks a ticket the autonomous pipeline must skip. `--held` is kept
  // as a deprecated, fail-safe alias of --not-eligible (a held ticket is never eligible),
  // so an un-migrated caller still skips rather than silently proceeding.
  const state = {
    status: String(values["--status"] || "").toLowerCase(),
    spec: String(values["--spec"] || "none").toLowerCase(),
    eligible: !(values["--not-eligible"] || values["--held"]),
    parked: !!values["--parked"],
    blocked: !!values["--blocked"],
    ifEligible: !!values["--if-eligible"],   // FAFF-83: advisory hypothetical
    awaitingSpecReview: !!values["--awaiting-spec-review"],   // FAFF-900: spec-review-outage hold
  };
  const [next, rawReason] = nextStep(state);
  if (next === "error") { process.stderr.write(`faff next: ${rawReason}\n`); return 2; }
  // FAFF-1044: cmdNext is the command layer — resolve the configured prefix once (fail
  // loud on a malformed value) and render it into the ALREADY-DECIDED reason string via
  // renderNextReason (presentation-only, applied OUTSIDE nextStep — see that function's
  // comment for why: decision-capture's fixed seven-key "next" contract, FAFF-826/956).
  // `state` (below, captureDecision's normalised_inputs) stays the unmodified seven keys.
  const { resolveLabelPrefix, resolveControlLabels } = require("./config");
  const { findRoot } = require("./shared-infra");
  const root = values["--root"] || findRoot();
  const resolvedPrefix = resolveLabelPrefix(root);
  if (resolvedPrefix.error) { process.stderr.write(resolvedPrefix.error + "\n"); return 2; }
  // FAFF-1091: also resolve the per-role override map so a renamed `automate` reads natively.
  const resolvedNames = resolveControlLabels(root);
  if (resolvedNames.error) { process.stderr.write(resolvedNames.error + "\n"); return 2; }
  const reason = renderNextReason(rawReason, resolvedPrefix.prefix, resolvedNames.names.automate);
  // would_be_eligible is set only when the hypothetical path was actually taken: the item is
  // not eligible, --if-eligible bypassed the short-circuit, and it wasn't a terminal short-circuit.
  const hypothetical = !state.eligible && state.ifEligible && !TERMINAL_STATUSES.includes(state.status);
  console.log(JSON.stringify(hypothetical ? { next, reason, would_be_eligible: true } : { next, reason }));
  // FAFF-956: deterministic in-kernel decision-capture — best-effort, flag-guarded,
  // authority-inert (never changes the stdout above or the exit below). `state` carries all
  // seven canonical `nextStep` keys by construction, so the record is always input-complete.
  captureDecision({ kernel: "next", normalised_inputs: state, verdict: next, issue: process.env.FAFF_DECISION_ISSUE || "" });
  return 0;
}


module.exports = { NEXT_SPECS, NEXT_STATUSES, TERMINAL_STATUSES, WORKABLE_STATUSES, cmdNext, nextStep, renderNextReason };
