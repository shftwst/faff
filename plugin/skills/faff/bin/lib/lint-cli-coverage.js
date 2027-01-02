// === region:factory — lint-cli-coverage — FAFF-581: assert every subcommand is tested by something ===
// The registry-coverage gate. Every entry in the COMMANDS registry (the single
// source of truth — see main()) must be covered by EITHER a runnable standalone
// selftest (a non-null REGION_SELFTEST_ARGV entry, spawned by `regions selftest`)
// OR an explicit TEST_FILE_COVERAGE declaration (a `null`-selftest command that a
// `test/*.mjs` file exercises). Bidirectional and FAIL-CLOSED, in lint-cli-doc's
// shape (FAFF-237): a COMMANDS entry covered by neither is `uncovered`; a
// TEST_FILE_COVERAGE key that is not a COMMANDS entry is `orphaned`.
//
// DECLARED, NOT GREP-GUESSED (FAFF-581 §3): coverage is an explicit list, never a
// grep of `test/*.mjs` for the subcommand token — an incidental string mention
// would read as coverage and the gate would fail OPEN. A gate that can pass on an
// incidental mention is not a gate. The small maintenance cost (the ~5 null-selftest
// commands) buys a gate that fails CLOSED.
//
// This is distinct from the region sweep (`regions selftest`), which makes selftests
// RUN; this asserts every command is COVERED by something. And distinct from
// scripts/verify-split-parity.mjs's `coverageCheck`, which is a spent one-time
// `--help`↔MATRIX migration-parity check, not a test-coverage gate (FAFF-581 §3).
// ===========================================================================

const fs = require("node:fs");
const path = require("node:path");
const { parseArgs, usageError } = require("./argv");
const { findRoot } = require("./shared-infra");
const { REGION_SELFTEST_ARGV } = require("./regions");

const LINT_CLI_COVERAGE_SPEC = { flags: { "--root": { arity: 1 }, "--selftest": { arity: 0 }, "--json": { arity: 0 } } };

// Declared test-file coverage for the deliberate `null`-selftest commands
// (REGION_SELFTEST_ARGV[cmd] === null): each names the `test/*.mjs` file that
// exercises it through the real entrypoint. Explicit + auditable — a new
// `null`-selftest command with no entry here fails the gate loud (the intended
// catch). A belt-and-braces entry for a command that ALSO has a non-null selftest
// is allowed (never an error). Keyed by COMMANDS name; every key must be a
// COMMANDS entry (the orphaned side of the bidirectional diff). A value names one test
// file, or an array of them when a command's coverage is split (FAFF-1414); each named
// file must exist and exercise the command.
const TEST_FILE_COVERAGE = {
  "spec-review": ["test/spec-review-admission.test.mjs", "test/reviewed-attachment.test.mjs", "test/spec-review-evidence-write.test.mjs", "test/spec-review-route.test.mjs", "test/evidence-parts.test.mjs"],
  "shipped-closeout": "test/shipped-closeout.test.mjs",
  "resume-store": "test/review-hold.test.mjs",
  "build-review-round": "test/build-review-round.test.mjs",
  // review-acceptance (FAFF-1500): `faff review-acceptance record|status` has no `--selftest` (new code adds none); its
  // terminal fence, refusals, stamp and the standing reader's reading of the record are exercised through the CLI here.
  "review-acceptance": "test/faff-1500-review-acceptance.test.mjs",
  // ac-exception (FAFF-1624): `faff ac-exception ratify|reject|status` has no `--selftest`; its terminal fence, refusals, stamp and status are exercised through the CLI here.
  "ac-exception": "test/ac-exception-ratify.test.mjs",
  park: "test/park-finalize.test.mjs",
  "prep-context": "test/prep-context.test.mjs",
  "build-queue-partition": "test/build-queue-partition.test.mjs",
  "planning-graph": "test/planning-graph.test.mjs",
  "sync": "test/sync.test.mjs",
  "validate-adapters": "test/validate-adapters-prose-defaults.test.mjs",
  "labels": "test/claim-verdict.test.mjs",
  "state": "test/cli-coverage.test.mjs",
  "doctor": "test/doctor.test.mjs",
  // pr-body — FAFF-214: the subprocess stdin/stdout tests in test/pr-body.test.mjs
  // exercise the real CLI entrypoint.
  "pr-body": "test/pr-body.test.mjs",
  // spec-judge-evidence — a shelling assembler with no standalone `--selftest`; its bundle
  // shape + degrade/fail-loud directions are exercised through the real CLI entrypoint here.
  "spec-judge-evidence": ["test/spec-judge-evidence.test.mjs", "test/spec-judge-sequence.test.mjs"],
  // prep: source capture and attach stage/confirm/park have no selftest; all paths run through
  // the real CLI entrypoint here.
  "prep": "test/prep-attach.test.mjs",
  // graft (FAFF-1414): `faff graft admit` has no `--selftest`; its dispositions, exit-2 causes and
  // marker table are exercised through the real CLI entrypoint, and the In Review corpus replay
  // runs the 14 named decision-corpus records through it; FAFF-1434's full replay runs all 40.
  "graft": ["test/spec-commit.test.mjs", "test/graft-admit.test.mjs", "test/graft-admit-replay-in-review.test.mjs", "test/graft-admit-replay.test.mjs", "test/evidence-settle-review.test.mjs"],
  // pr (FAFF-1416): `faff pr open` has no `--selftest`; its token table, call order and refusals are
  // exercised in-process with injected dependencies and through the real CLI entrypoint.
  "pr": ["test/pr-preflight.test.mjs", "test/pr-open.test.mjs", "test/graft-in-review-bracket.test.mjs"],
  // run (FAFF-1435, FAFF-1436): `faff run summary` and `faff run checkpoint` have no `--selftest`;
  // summary's sections, facts handling, forge and doctor paths, and checkpoint's decision table,
  // read faults and exit codes, are exercised through the real CLI entrypoint and in-process.
  "run": ["test/run-timing.test.mjs", "test/run-summary.test.mjs", "test/run-return-map.test.mjs", "test/run-checkpoint.test.mjs", "test/run-prep-transition.test.mjs", "test/run-open.test.mjs", "test/run-close.test.mjs", "test/run-trigger.test.mjs", "test/run-reconcile-input.test.mjs", "test/run-entry-preflight.test.mjs", "test/run-wave-mode.test.mjs", "test/run-prepare-wave.test.mjs"],
  "discovered-scope-capture": "test/discovered-scope-capture.test.mjs",
  "discovered-scope-plan": "test/discovered-scope-plan.test.mjs",
  "worktree": "test/worktree-ensure.test.mjs",
  "land": "test/land-fix-attempt.test.mjs",
  // prose-size (FAFF-1442): `faff prose-size check` and `tally` have no `--selftest`; both, and the
  // validate-adapters comparison with a base ref, are exercised through the real CLI entrypoint and in-process.
  "prose-size": "test/prose-size.test.mjs",
  // rule-inventory (FAFF-1428): `faff rule-inventory check` has no `--selftest`; it is exercised through the
  // real CLI entrypoint over fixture git repos with a local bare origin, and in-process.
  "rule-inventory": "test/rule-inventory.test.mjs",
  // spec-judge-accept-bar — the deterministic accept-bar roll-up (FAFF-945): a pure coercion
  // over two JSON inputs, no standalone `--selftest`; its level-aware floor + fail-closed
  // directions are exercised through the real CLI entrypoint here.
  "spec-judge-accept-bar": "test/spec-judge-accept-bar.test.mjs",
  // judge-history — FAFF-994: the durable judge-trail reader core. No standalone
  // `--selftest`; the git-plumbing enumerate/read/witness-recompute/filter behaviour is
  // exercised through the real CLI entrypoint here.
  "judge-history": "test/judge-trail.test.mjs",
  // build-judge-evidence — FAFF-996: a shelling assembler + dispatch loop with no standalone
  // `--selftest` (--assemble/--admit only); its degrade/fail-loud directions and dispatch-loop
  // logic are exercised through the real CLI entrypoint here.
  "build-judge-evidence": "test/build-judge-evidence.test.mjs",
  // pr-create — FAFF-1118: the sole sanctioned `gh pr create` path. No standalone `--selftest`
  // (its shell is impure gh); the git-only no-op / grant-refusal / dispatch-registration seam is
  // exercised through the real CLI entrypoint here.
  "pr-create": "test/pr-create-chokepoint.test.mjs",
  // merge (FAFF-1426): `faff merge authorize|observe`, no `--selftest` by design (new code adds none);
  // its derivation, idempotence and refusal rules are exercised through the real CLI here.
  merge: "test/merge-authorize.test.mjs",
  // drain-filter (FAFF-1412): read-only filter over run ledgers, no `--selftest` by design (new
  // code adds none); its window, decline and fail-open rules are exercised through the real CLI here.
  "drain-filter": "test/drain-filter.test.mjs",
  // FAFF-1419: selftest cases moved into test/; each named file runs its command through the CLI.
  "adr": "test/adr.test.mjs",
  "andon": "test/andon.test.mjs",
  "backends": "test/backends.test.mjs",
  "background-fence": "test/background-fence.test.mjs",
  "build-review-churn": "test/build-review-churn.test.mjs",
  "build-review-convergence": "test/build-review-convergence.test.mjs",
  "bundle-recover": "test/bundle-recover.test.mjs",
  "ci-triage": "test/ci-triage.test.mjs",
  "claim-verdict": "test/claim-verdict.test.mjs",
  "cli-surface": "test/cli-surface.test.mjs",
  "contain": "test/contain.test.mjs",
  "container-check": "test/container-check.test.mjs",
  "contract": "test/contract-defs.test.mjs",
  "conventions": "test/conventions.test.mjs",
  "corrective": "test/corrective.test.mjs",
  "corrective-integrity": "test/corrective-integrity.test.mjs",
  "decision-capture": "test/decision-capture.test.mjs",
  "decisions": ["test/decisions.test.mjs", "test/impure/decisions-intent-status.test.mjs"],
  "discovered-scope-priority": "test/discovered-scope-priority.test.mjs",
  "disposition": "test/disposition.test.mjs",
  "economics": "test/economics.test.mjs",
  "eligible": "test/eligible.test.mjs",
  "engine": "test/engine-call.test.mjs",
  "env": "test/env.test.mjs",
  "eval": "test/eval-affected.test.mjs",
  "evaluator-preflight": "test/evaluator-preflight.test.mjs",
  "evidence-readiness": "test/evidence-readiness.test.mjs",
  "findings-reconcile": "test/findings-reconcile.test.mjs",
  "fixtures": "test/fixtures.test.mjs",
  "github-templates": "test/github-templates.test.mjs",
  "gitignore-ensure": "test/impure/gitignore-ensure-set.test.mjs",
  "governance-check": "test/governance-check.test.mjs",
  "harness": "test/harness.test.mjs",
  "hooks-ensure": "test/hooks-ensure.test.mjs",
  "intake-record": "test/intakecheck.test.mjs",
  "intakecheck": "test/intakecheck.test.mjs",
  "integrity-boundary": "test/integrity-boundary.test.mjs",
  "integrity-digest": "test/integrity-digest.test.mjs",
  "judge-trail": "test/judge-trail.test.mjs",
  "label": "test/label.test.mjs",
  "landing-comment": "test/landing-comment.test.mjs",
  "lane-boundary": "test/lane-boundary.test.mjs",
  "lint-cli-doc": "test/lint-cli-doc.test.mjs",
  "lint-refs": "test/lint-refs.test.mjs",
  "machine-id": "test/machine-id.test.mjs",
  "manifest": "test/manifest.test.mjs",
  "merge-fence": "test/merge-fence.test.mjs",
  "native-map": "test/native-map.test.mjs",
  "next": "test/next.test.mjs",
  "park-history": "test/faff-tidy-repeat-park.test.mjs",
  "park-verdict": "test/park-verdict.test.mjs",
  "prd": "test/prd.test.mjs",
  "prd-checklist": "test/prd-checklist.test.mjs",
  "prdr": "test/prdr.test.mjs",
  "prepcheck": "test/prepcheck.test.mjs",
  "profile": "test/profile.test.mjs",
  "project-next": "test/project-next.test.mjs",
  "punt-scan": "test/punt-scan.test.mjs",
  "quality": "test/quality.test.mjs",
  "queue-state": "test/queue-state.test.mjs",
  "ratified-scope": "test/ratified-scope.test.mjs",
  "reconcile-recover": "test/reconcile-recover.test.mjs",
  "review-fixture-paths": "test/review-fixture-paths.test.mjs",
  "review-iteration-cap": "test/review-iteration-cap.test.mjs",
  "review-prior": "test/review-prior.test.mjs",
  "review-target": "test/impure/review-target.test.mjs",
  "run-done": "test/run-done.test.mjs",
  "run-ledger": "test/run-ledger.test.mjs",
  "run-outward": "test/run-outward.test.mjs",
  "run-record-prd": "test/run-record-prd.test.mjs",
  "run-start": "test/run-start.test.mjs",
  "self-intake": "test/self-intake.test.mjs",
  "shadow-fidelity": "test/shadow-fidelity.test.mjs",
  "spec-review-churn": "test/spec-review-churn.test.mjs",
  "spec-review-convergence": "test/spec-review-convergence.test.mjs",
  "spec-review-dir": "test/spec-review-pin.test.mjs",
  "spec-review-iteration-cap": "test/spec-review-iteration-cap.test.mjs",
  "spec-review-pin": "test/spec-review-pin.test.mjs",
  "spec-review-window": "test/spec-review-window.test.mjs",
  "stage-guard": "test/stage.test.mjs",
  "tier": "test/tier.test.mjs",
  "tracker": "test/tracker-probe.test.mjs",
  "worktree-check": "test/impure/worktree-check.test.mjs",
  "worktree-heal": "test/worktree-heal.test.mjs",
  "worktree-prune": ["test/impure/worktree-prune.test.mjs", "test/worktree-prune.test.mjs"],
};

// A command is selftest-covered iff its allowlist entry is a runnable argv array
// (a non-null value). `null` (deliberately no standalone selftest) and `undefined`
// (missing entirely — fail-closed) are both NOT selftest-covered.
const hasSelftest = (cmd, argvMap) => Array.isArray(argvMap[cmd]);

// Pure bidirectional diff: uncovered = a COMMANDS entry with neither a non-null
// selftest nor a TEST_FILE_COVERAGE declaration; orphaned = a TEST_FILE_COVERAGE
// key that is not a COMMANDS entry. Filesystem-free (the real command adds an
// existence check on top). Mirrors lint-cli-doc's diffCliDoc.
function diffCoverage(commandKeys, argvMap, testFileCoverage) {
  const commands = new Set(commandKeys);
  const declared = Object.keys(testFileCoverage);
  const uncovered = [...commands]
    .filter((c) => !hasSelftest(c, argvMap) && !declared.includes(c))
    .sort();
  const orphaned = declared.filter((d) => !commands.has(d)).sort();
  return { uncovered, orphaned };
}

// Escape regex metacharacters. Command tokens are `[a-z-]` today, so this is
// defensive only — but the matcher below interpolates `cmd` into a RegExp, so it
// must never let a token metacharacter change the pattern's meaning.
const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// True iff `cmd` appears in `fileText` as a quoted token in an argv/call position:
// a quoted token exactly equal to `cmd` (same opening/closing quote, matched via a
// backreference), immediately preceded — ignoring whitespace — by `[`, `(`, or `,`
// (an element of a call/array argument list). STRUCTURAL, NOT a naive substring
// (FAFF-581 §3): an incidental mention in a comment or in unrelated prose is not in
// argv position, and a longer token merely CONTAINING `cmd` fails the closing-quote
// backref, so neither reads as coverage. Pure, filesystem-free, deterministic — the
// unit under selftest. Single `[a-z-]` token today; a future multi-word command
// would need the matcher extended to the token sequence (see OUT OF SCOPE).
function exercisesCommand(fileText, cmd) {
  return new RegExp("[\\[(,]\\s*(['\"])" + escapeRegex(cmd) + "\\1").test(fileText);
}

function cmdLintCliCoverage(args, COMMANDS) {
  if (args.includes("--selftest")) return lintCliCoverageSelftest();
  const { values, errors } = parseArgs(args, LINT_CLI_COVERAGE_SPEC);
  if (errors.length) return usageError(errors, "usage: faff lint-cli-coverage [--root DIR] [--json]");
  const json = !!values["--json"];
  const root = values["--root"] || findRoot();

  const commandKeys = Object.keys(COMMANDS);
  const { uncovered, orphaned } = diffCoverage(commandKeys, REGION_SELFTEST_ARGV, TEST_FILE_COVERAGE);

  // Belt-and-braces: a declared test file that no longer exists is a stale
  // declaration — fail closed so the list can't rot. Skipped (never a hard tooling
  // failure) if the root/file can't be resolved. And (FAFF-771) a file that exists
  // but no longer INVOKES its command is an equally-stale, silently-passing lie —
  // read it and assert argv-position exercise. A read error on an existing file is
  // a hard tooling failure (exit 2), NOT a silent pass — fail-closed, mirroring the
  // sibling lint-cli-doc (deliberately NOT the existence check's fail-open catch).
  const missingFiles = [];
  const notExercised = [];
  for (const [cmd, rel] of Object.entries(TEST_FILE_COVERAGE).flatMap(([c, r]) => [].concat(r).map((one) => [c, one]))) {
    const full = path.join(root, rel);
    let exists = true;
    try { exists = fs.existsSync(full); } catch { exists = true; }
    if (!exists) { missingFiles.push(`${cmd} → ${rel}`); continue; }
    let text;
    try {
      text = fs.readFileSync(full, "utf8");
    } catch (readError) {
      if (json) console.log(JSON.stringify({ ok: false, error: `cannot read ${rel}: ${readError.code || readError.message}` }));
      else process.stderr.write(`faff lint-cli-coverage: cannot read ${full}: ${readError.message}\n`);
      return 2;
    }
    if (!exercisesCommand(text, cmd)) notExercised.push(`${cmd} → ${rel}`);
  }

  const ok = uncovered.length === 0 && orphaned.length === 0 && missingFiles.length === 0 && notExercised.length === 0;

  if (json) {
    console.log(JSON.stringify({ ok, commands: commandKeys.length, uncovered, orphaned, missingFiles, notExercised }));
    return ok ? 0 : 1;
  }
  if (ok) {
    console.log(`PASS  lint-cli-coverage: ${commandKeys.length} subcommands, every one selftest- or exercised-test-file-covered`);
    return 0;
  }
  for (const u of uncovered) console.log(`FAIL  ✗ uncovered: ${u} (no non-null selftest and no TEST_FILE_COVERAGE declaration)`);
  for (const o of orphaned) console.log(`FAIL  ✗ orphaned: ${o} (in TEST_FILE_COVERAGE but not a COMMANDS entry)`);
  for (const m of missingFiles) console.log(`FAIL  ✗ stale test-file declaration: ${m} (file not found)`);
  for (const n of notExercised) {
    const cmd = n.split(" → ")[0];
    console.log(`FAIL  ✗ stale coverage: ${n} (file exists but does not invoke \`${cmd}\` as a subcommand)`);
  }
  process.stderr.write(`faff lint-cli-coverage: ${uncovered.length} uncovered, ${orphaned.length} orphaned, ${missingFiles.length} stale, ${notExercised.length} not-exercised — every COMMANDS entry needs a selftest or a declared, exercising test file\n`);
  return 1;
}

// In-memory selftest of the pure diff helper (mirrors lint-cli-doc --selftest).
// Filesystem-free — synthetic COMMANDS / argv / TEST_FILE_COVERAGE sets, so it is
// host-safe and deterministic (spawned by `regions selftest --region factory`).
function lintCliCoverageSelftest() {
  let failed = 0;
  const check = (label, got, want) => {
    if (got !== want) {
      process.stderr.write(`lint-cli-coverage --selftest FAIL: ${label} (want ${want}, got ${got})\n`);
      failed++;
    }
  };

  // In-sync: every command covered by a selftest or a declaration → empty diff.
  const argv = { "alpha": ["alpha", "--selftest"], "beta": null, "gamma": ["gamma", "--selftest"] };
  const tfc = { "beta": "test/beta.test.mjs" };
  const clean = diffCoverage(["alpha", "beta", "gamma"], argv, tfc);
  check("in-sync no uncovered", clean.uncovered.length, 0);
  check("in-sync no orphaned", clean.orphaned.length, 0);

  // A null-selftest command with no declaration → uncovered, named.
  const uncov = diffCoverage(["alpha", "beta", "delta"], { ...argv, "delta": null }, tfc);
  check("one uncovered", uncov.uncovered.length, 1);
  check("uncovered names delta", uncov.uncovered[0] === "delta" ? 1 : 0, 1);

  // A command MISSING from the argv map entirely (undefined) is fail-closed:
  // undefined is not an array → not selftest-covered → uncovered unless declared.
  const missing = diffCoverage(["alpha", "epsilon"], argv, tfc);
  check("missing-from-argv is uncovered (fail-closed)", missing.uncovered.includes("epsilon") ? 1 : 0, 1);

  // A TEST_FILE_COVERAGE key that is not a COMMANDS entry → orphaned, named.
  const orph = diffCoverage(["alpha", "beta", "gamma"], argv, { ...tfc, "ghost": "test/ghost.test.mjs" });
  check("one orphaned", orph.orphaned.length, 1);
  check("orphaned names ghost", orph.orphaned[0] === "ghost" ? 1 : 0, 1);

  // Belt-and-braces: a declaration for a command that ALSO has a non-null selftest
  // is allowed (not an error) — covered by the selftest, the declaration is redundant.
  const both = diffCoverage(["alpha", "beta"], argv, { "beta": "test/beta.test.mjs", "alpha": "test/alpha.test.mjs" });
  check("belt-and-braces declaration is not an error", both.uncovered.length + both.orphaned.length, 0);

  // exercisesCommand: the five verified real call shapes all match (a quoted token
  // in argv position — array-first, array-later, and bare call-arg forms).
  check("exercises sync (array-first)", exercisesCommand('run(["sync", "--dry-run"])', "sync") ? 1 : 0, 1);
  check("exercises validate-adapters (array-later)", exercisesCommand('spawnSync(p, [BIN, "validate-adapters", x])', "validate-adapters") ? 1 : 0, 1);
  check("exercises labels (runCli array)", exercisesCommand('runCli(["labels"])', "labels") ? 1 : 0, 1);
  check("exercises state (array element)", exercisesCommand('runCli(["state", "--json"])', "state") ? 1 : 0, 1);
  check("exercises doctor (bare call arg)", exercisesCommand('run("doctor", "--target", t)', "doctor") ? 1 : 0, 1);
  // FP guards (mirror lint-cli-doc's): a substring token, and prose/comment mentions,
  // do NOT read as coverage — the anchor + closing-quote backref reject them.
  check("substring token not exercised (closing-quote anchor)", exercisesCommand('run(["stateful"])', "state") ? 1 : 0, 0);
  check("substring token not exercised (sync-status)", exercisesCommand('run(["sync-status"])', "sync") ? 1 : 0, 0);
  check("comment mention not exercised", exercisesCommand("// exercises the sync command", "sync") ? 1 : 0, 0);
  check("prose-in-string mention not exercised", exercisesCommand('const notes = "we run doctor nightly";', "doctor") ? 1 : 0, 0);

  if (failed) return 1;
  console.log("lint-cli-coverage --selftest: ok");
  return 0;
}

module.exports = { TEST_FILE_COVERAGE, cmdLintCliCoverage, diffCoverage, hasSelftest, exercisesCommand, lintCliCoverageSelftest };
