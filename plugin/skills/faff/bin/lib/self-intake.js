// ===========================================================================
// === region:factory — self-intake — FAFF-539: the mechanical same-repo/team gate on the FAFF-536 ===
// `outward → outward-self-intake` reclassification (ADR-0079). The filing
// chokepoint may only honour that reclassification when THIS primitive confirms
// the discovered item's home is the mandate's own tracking team/repo — replacing
// the prose-only check the adversarial reviewer's ratified `critical` flagged (a
// confabulating agent could assert `outward → self-intake` and bypass the
// containment hard floor).
//
// THE SELF SIDE IS NEVER CALLER-SUPPLIABLE. There is no `--self` flag (rejected
// with usage exit 2 by name): the primitive re-derives the self side from the
// merged committed config via the CLI's own loader — `containment.
// self_hosting_intake` (the lane dial), the resolved team dimension (FAFF-1080's
// `resolveTeams`: `tracking.teams` or the legacy `tracking.team_key`), `tracking.repo`.
// Config is committed and PR-reviewed, which is what makes the re-derivation
// independent of the agent being gated. This is the ONE deliberate divergence
// from `contain`/`run-outward` purity (args-only): reading config IS the
// hardening. The TARGET side stays caller-supplied (--target; the CLI has no
// tracker), on the FAFF-354 trust boundary: `--record` binds the exact
// target_raw into a run event so `faff audit` recomputes-and-compares post-hoc
// — detective, never preventive.
//
// FAIL-CLOSED EVERYWHERE: lane off, either side unresolvable, or no match →
// not-self (exit 3) and the mechanical `outward-new-root` verdict stands. The
// cost of a false not-self is a surfaced item a human files by hand; a false
// self would silently expand autonomous filing. Exit shape mirrors `contain`:
// 0 = self (reclassification honoured) · 3 = not-self (outward stands) ·
// 2 = usage / malformed --target / config parse failure / --record run dir
// missing or unsafe run-id. `contain.js` stays byte-untouched and repo-blind —
// this is a sibling primitive consulted AFTER an outward verdict, never a floor
// edit. The pure comparator core (decideSelfIntake) lives in shared-infra.js so
// audit (governance) can recompute it (ADR 0042).
// ===========================================================================

const fs = require("node:fs");
const path = require("node:path");
const {
  CANONICAL_CONFIG, decideSelfIntake, dig, findRoot,
} = require("./shared-infra");
const { loadConfig, resolveTeams } = require("./config");
const { isSafeRunId } = require("./contain");
const { EVENT_PHASES, appendEventRecord, eventViolations } = require("./events");

const SELF_INTAKE_VALUE_FLAGS = new Set(["--target", "--record", "--phase"]);

// Derive the SelfIntakeSelf record from the merged config — the independence
// property. Reads containment.self_hosting_intake (registry default "false"),
// tracking.repo, and the resolved team dimension via resolveTeams (FAFF-1080) —
// tracking.teams / default_team / team_routing when a team-set is configured,
// else the legacy tracking.team_key shimmed to a one-element set, else empty.
// Empty-string / absent / non-string → null (an empty scalar must never
// strict-equal anything). The lane dial accepts the YAML boolean true OR the
// string "true" (parseYamlSubset yields a boolean for an unquoted scalar;
// `faff config get` prints both as "true" — the same value the chokepoint's
// cheap early-exit compares against); anything else is off. Throws whatever
// loadConfig throws (base/overlay parse failure, legacy name) — the CLI
// wrapper converts that to a LOUD exit 2, never a silent not-self with a
// wrong reason.
function deriveSelfFromConfig(root) {
  const [data] = loadConfig(root);
  const lane = dig(data, "containment.self_hosting_intake");
  const repo = dig(data, "tracking.repo");
  // Return the TRIMMED value, not just trim-for-the-emptiness-check: a quoted,
  // whitespace-padded config scalar (`repo: " acme/app"`) survives the YAML parser
  // with its inner padding, and an untrimmed return would strict-=== mismatch a
  // clean target — a silent lane-off-in-effect a human would read as "repo looks
  // right" (the adversarial-review trim-asymmetry finding).
  const clean = (v) => {
    if (typeof v !== "string") return null;
    const t = v.trim();
    return t === "" ? null : t;
  };
  // FAFF-1080: `teams` replaces the singular `team` — derived via the single resolveTeams shim
  // (team-set / legacy team_key / zero-config), cleaned with the SAME trim-then-empty-to-null
  // rule as repo above so a legacy one-team config produces exactly today's one-element set.
  const resolved = resolveTeams(data);
  const teams = resolved.teams.map(clean).filter((t) => t !== null);
  return {
    teams,
    repo: clean(repo),
    lane_on: lane === true || lane === "true",
  };
}

// `faff self-intake <mandate> --target <json> [--record <run-id>] [--phase p] [--json]`
// exit 0 self · 3 not-self (fail-closed) · 2 usage/malformed/config-failure.
const { parseArgs, usageError } = require("./argv");
const SELF_INTAKE_SPEC = {
  flags: { "--json": { arity: 0 }, "--target": { arity: 1 }, "--record": { arity: 1 }, "--phase": { arity: 1 } },
  positionals: { min: 0, max: 1, name: "mandate" },
};

function cmdSelfIntake(args, printJson = console.log) {
  const usage = "faff self-intake: usage: faff self-intake <mandate> --target <json> [--record <run-id>] [--phase run|tidy|prep|build|plot] [--json]";

  if (args.includes("--self")) {
    // The anti-pattern this ticket closes: a caller-supplied self would re-open
    // the forgeable seam. Rejected BY NAME, never silently absorbed (FAFF-539) —
    // kept ahead of parseArgs so the specific message wins over a generic unknown-flag.
    process.stderr.write("faff self-intake: there is no --self flag — the self side is derived from committed config, never caller input (FAFF-539).\n");
    return 2;
  }
  const parsed = parseArgs(args, SELF_INTAKE_SPEC);
  if (parsed.errors.length) return usageError(parsed.errors, usage);
  const mandate = parsed.positionals[0] || null;
  const flags = {};
  for (const k of Object.keys(parsed.values)) flags[k] = parsed.values[k];
  const asJson = flags["--json"] === true;

  if (!mandate) { process.stderr.write(`${usage}\n`); return 2; }

  const targetRaw = flags["--target"];
  if (typeof targetRaw !== "string") { process.stderr.write(`${usage}\n`); return 2; }
  let target;
  try {
    target = JSON.parse(targetRaw);
    if (!target || typeof target !== "object" || Array.isArray(target)) throw new Error("not an object");
  } catch (e) {
    process.stderr.write(`faff self-intake: --target is not a valid JSON object: ${e.message}\n`);
    return 2;
  }

  // --record / --phase validation (usage-class, before any verdict is computed) —
  // contain's exact rules: --phase requires --record; run-id passes the traversal
  // guard; the run dir must exist BEFORE any verdict (never a silently-unrecorded
  // verdict; exit 2, not 3 — 3 already means "not-self").
  const recordRunId = flags["--record"];
  const wantRecord = typeof recordRunId === "string";
  const phaseArg = flags["--phase"];
  if (phaseArg !== undefined && !wantRecord) {
    process.stderr.write("faff self-intake: --phase only makes sense alongside --record.\n"); return 2;
  }
  const phase = phaseArg !== undefined ? phaseArg : "run";
  if (wantRecord && !EVENT_PHASES.has(phase)) {
    process.stderr.write(`faff self-intake: --phase must be one of ${[...EVENT_PHASES].join(", ")} (got ${JSON.stringify(phaseArg)}).\n`); return 2;
  }
  if (wantRecord && !isSafeRunId(recordRunId)) {
    process.stderr.write("faff self-intake: --record <run-id> must not contain a path separator, a '..' segment, or a control character.\n"); return 2;
  }

  const root = findRoot();
  let self;
  try {
    self = deriveSelfFromConfig(root);
  } catch (e) {
    // A config parse failure is LOUD exit 2 — never a silent not-self with a
    // wrong reason, and never a fall-through to defaults that could misreport
    // lane-off as the cause. (readBaseConfigStrict already wrote its remedy line.)
    const detail = e && e.legacy ? `legacy config name (${e.legacy.join(", ")}) — rename to ${CANONICAL_CONFIG}` : (e && (e.detail || e.message)) || "unreadable";
    process.stderr.write(`faff self-intake: cannot derive the self side — config resolution failed (${detail}).\n`);
    return 2;
  }

  let recordDir = null;
  if (wantRecord) {
    recordDir = path.join(root, ".faff", "runs", recordRunId);
    if (!fs.existsSync(recordDir) || !fs.statSync(recordDir).isDirectory()) {
      process.stderr.write("faff self-intake: run dir missing — initialise the run first\n");
      return 2;
    }
  }

  const decision = decideSelfIntake(target, self);
  const exit = decision.verdict === "self" ? 0 : 3;

  if (wantRecord) {
    const payload = {
      phase, type: "self-intake-check", issue: mandate,
      data: {
        mandate,
        target_raw: targetRaw, // the EXACT --target string — the audit recompute input
        self: { team: self.teams.length === 1 ? self.teams[0] : null, teams: self.teams, repo: self.repo, lane_on: self.lane_on }, // the config snapshot used (`team` is a back-compat alias, FAFF-1080 review finding)
        verdict: decision.verdict, reason: decision.reason, exit,
      },
    };
    // Defense-in-depth (contain's): assert the internally-constructed payload is a
    // valid RunEvent payload before writing it as durable evidence — a malformed
    // record would undermine the whole point of --record. Fails loud, never writes
    // silently-bad evidence.
    const violations = eventViolations(payload, false);
    if (violations.length) {
      throw new Error(`faff self-intake --record: internal error — constructed an invalid self-intake-check payload: ${violations.join("; ")}`);
    }
    // Recording is load-bearing (FAFF-354/574): lock-budget exhaustion exits 2 with
    // a named message rather than dropping the evidence silently.
    try {
      appendEventRecord(recordDir, recordRunId, payload);
    } catch (e) {
      if (e && (e.code === "EVENTS_LOCKED" || e.code === "EVENT_SCHEMA")) {
        process.stderr.write(`faff self-intake --record: could not record self-intake-check — ${e.message}\n`);
        return 2;
      }
      throw e;
    }
  }

  if (asJson) {
    printJson(JSON.stringify({
      mandate,
      target: decision.target,
      self: { team: self.teams.length === 1 ? self.teams[0] : null, teams: self.teams, repo: self.repo, lane_on: self.lane_on },
      verdict: decision.verdict,
      reason: decision.reason,
    }, null, 2));
  } else if (decision.verdict === "self") {
    console.log(`self: ${decision.reason} — reclassification honoured`);
  } else {
    console.log(`not-self: ${decision.reason} — outward stands`);
  }
  return exit;
}

module.exports = { cmdSelfIntake, deriveSelfFromConfig };
