// ===========================================================================
// === region:factory — eligible — FAFF-61/1097: the automation-eligibility function. PURE: resolves ===
// whether a ticket may be touched by the AUTONOMOUS pipeline from a single signal —
// the tracker-owned `faff-automate` label. Present ⇒ eligible, absent ⇒ not. One
// eligibility model everywhere (FAFF-1097, operator decision 2026-09-24): tracker and
// git-only mode alike default opt-in, so the `automation_default` opt-out and the
// FAFF-753 git-only exclude are retired. `automationDefault` / `trackerPresent` are
// retained ONLY to keep the fixed 3-arg signature decision-capture's KERNEL_REGISTRY
// "eligible" contract depends on (see the signature note below); neither affects the
// verdict. Read-only skills never gate on this. The agent calls this (passing the
// issue's labels) and feeds the result to `faff next` as --not-eligible.
// ===========================================================================


// UNCHANGED signature/body (FAFF-1044): this positional 3-arg shape is decision-capture's
// KERNEL_REGISTRY "eligible" contract (required_inputs: labels/automationDefault/
// trackerPresent) — shadow-fidelity's `declaredInputKeys`/`optionalInputs` structurally
// introspects this exact function, so adding a 4th parameter here would grow the kernel's
// declared input set and break its "optionalInputs empty for every in-scope kernel"
// invariant (FAFF-826/956). Prefix support lives one layer up instead: see
// `normalizeEligibilityLabels` below, which translates a configured-prefix label onto the
// literal strings this function still compares against, threaded in by cmdEligible.
function automationEligible(labels, automationDefault, trackerPresent) {
  // FAFF-1097: eligibility is one signal — faff-automate present ⇒ eligible, absent ⇒ not.
  // automationDefault/trackerPresent are unused (retained only for the fixed signature).
  return new Set(labels).has("faff-automate");
}

// FAFF-1044: the role-lookup translation layer. Maps a raw label list resolved against
// the CONFIGURED prefix onto the default "faff-automate" spelling automationEligible
// compares — so the pipeline's actual eligibility decision is genuinely prefix-aware
// without automationEligible's own signature ever changing. Pure, no config read (prefix
// is threaded in by the caller); a "faff" prefix is a byte-identical no-op. Under a
// NON-default prefix, a literal "faff-automate" label is stripped first (never passed
// through unmapped) — otherwise it would leak past the translation and still match
// automationEligible's own unchanged literal check, silently reintroducing the "faff-"
// prefix as a fallback the spec explicitly rules out (no cross-prefix fallback; §5
// SCENARIOS "the role lookup resolves against the configured prefix, not faff-").
// FAFF-1091: keyed off the RESOLVED automate name, not the prefix alone — so a per-role
// override (`tracking.control_labels.automate`) renamed even under the default prefix is
// recognised. `automateName` is the resolved rendered name (`names.automate ?? \`${prefix}-automate\``),
// threaded by cmdEligible. A resolved name of "faff-automate" (default prefix, no override) is a
// byte-identical no-op. Otherwise the stale default literal "faff-automate" is stripped (never a
// cross-prefix / override fallback — it must not leak past the translation and fail OPEN as
// still-eligible against automationEligible's unchanged literal check).
function normalizeEligibilityLabels(labels, prefix = "faff", automateName) {
  const resolved = automateName || `${prefix}-automate`;
  if (resolved === "faff-automate") return labels;
  return labels
    .filter((l) => l !== "faff-automate")
    .map((l) => (l === resolved ? "faff-automate" : l));
}

const { parseArgs, usageError } = require("./argv");
const { captureDecision } = require("./decision-capture");
const { findRoot } = require("./shared-infra");

const ELIGIBLE_SPEC = {
  flags: {
    "--label": { arity: 1, repeatable: true },
    "--default": { arity: 1 }, // retained for signature/decision-capture faithfulness; no longer affects the verdict (FAFF-1097)
    "--tracker": { arity: 1 }, // retained for signature/decision-capture faithfulness; no longer affects the verdict (FAFF-1097)
    "--root": { arity: 1 },
    "--issue": { arity: 1 },
    "--run-dir": { arity: 1 },
  },
};
const ELIGIBLE_USAGE = "usage: faff eligible [--label L]... [--default VALUE] [--tracker present|absent] [--root DIR] [--issue ID] [--run-dir DIR]";

function cmdEligible(args) {
  const { values, errors } = parseArgs(args, ELIGIBLE_SPEC);
  if (errors.length) return usageError(errors, ELIGIBLE_USAGE);
  const labels = values["--label"] || [];
  const def = (values["--default"] || "opt-in").toLowerCase();
  // absent ⇒ git-only (false); present, omitted, or any other value ⇒ tracker-present (true, tighter).
  const trackerPresent = (values["--tracker"] || "present").toLowerCase() !== "absent";
  // FAFF-1044: cmdEligible is the command layer — resolve the configured prefix once
  // (fail loud on a malformed value, same as `config get`) and normalise the raw labels
  // onto automationEligible's unchanged literal comparison via normalizeEligibilityLabels
  // (kept OUT of automationEligible's own signature — see that function's comment on why:
  // decision-capture's KERNEL_REGISTRY "eligible" contract / shadow-fidelity's structural
  // signature introspection, FAFF-826/956). Unset config ⇒ "faff", byte-identical zero-config.
  const { resolveLabelPrefix, resolveControlLabels } = require("./config");
  const root = values["--root"] || findRoot();
  const resolvedPrefix = resolveLabelPrefix(root);
  if (resolvedPrefix.error) { process.stderr.write(resolvedPrefix.error + "\n"); return 2; }
  // FAFF-1091: also resolve the per-role override map — a renamed `automate` (even under the
  // default prefix) must resolve eligible, and the stale default literal must NOT fail open.
  const resolvedNames = resolveControlLabels(root);
  if (resolvedNames.error) { process.stderr.write(resolvedNames.error + "\n"); return 2; }
  const normLabels = normalizeEligibilityLabels(labels, resolvedPrefix.prefix, resolvedNames.names.automate);
  const verdict = automationEligible(normLabels, def, trackerPresent);
  const issue = values["--issue"];
  const dir = values["--run-dir"] || process.env.FAFF_RUN_DIR;
  console.log(String(verdict || Boolean(issue && require("./run-wave-mode").discoveredInWave(root, dir).has(issue))));
  // FAFF-956: deterministic in-kernel decision-capture — best-effort, flag-guarded,
  // authority-inert. normalised_inputs uses the registry's canonical keys
  // (labels/automationDefault/trackerPresent) — `labels` here is the POST-normalisation
  // list (what automationEligible actually saw), so a replay of this exact record is
  // faithful; verdict is wrapped so it projects like-for-like against the replay (a bare
  // boolean is not an object|string base-record verdict).
  captureDecision({
    kernel: "eligible",
    normalised_inputs: { labels: normLabels, automationDefault: def, trackerPresent },
    verdict: { eligible: verdict },
    issue: process.env.FAFF_DECISION_ISSUE || "",
  });
  return 0;
}


module.exports = { automationEligible, cmdEligible, normalizeEligibilityLabels };
