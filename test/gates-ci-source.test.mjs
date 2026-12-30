// FAFF-533 — the 4th `discoverRungs` detector: a CI-workflow gate source.
// Encodes the acceptance directly. The `--selftest` table (run via runCli below) covers the
// classifier / extractor / dedup / false-positive units against tmp fixtures; THIS file adds the
// real-repo-root acceptance for the contributor runner and its workflow-derived fallback.
import { test } from "node:test";
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { runCli } from "./helpers/run-cli.mjs";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const { discoverRungs, discoverCiWorkflows, discoverCiWorkflowsRunnable, selectRunnableRungs, readGatesConfig, ciRunnerKind, extractRunCommands, normaliseLocalRungCommand, GATE_COST, CI_COST_PENALTY, discoverRungsReporting } =
  require("../plugin/skills/faff/bin/lib/gates.js");

test("gates --selftest passes (the CI-source unit table)", () => {
  const r = runCli(["gates", "--selftest"]);
  assert.equal(r.code, 0, r.stderr);
});

const runner = "./scripts/unit-dagger.mjs";
const portable = "node --import ./test/hermetic-env.mjs --test";

function workflowGates() {
  const cfg = readGatesConfig(repoRoot);
  return { ...cfg, exclude: [...cfg.exclude, runner] };
}

test("faff's reporting, pre-PR and post-merge discovery select one contributor UNIT runner", { skip: process.platform === "win32" }, () => {
  const { discovery, rungs } = discoverRungs(repoRoot);
  assert.equal(discovery, "confident");
  const report = runCli(["gates", "discover", "--json"]);
  assert.equal(report.code, 0, report.stderr);
  const cfg = readGatesConfig(repoRoot);
  // Exercise the runner even in a checkout using the local file-by-file resume option.
  const enabled = { ...cfg, exclude: cfg.exclude.filter(pattern => pattern !== runner) };
  const sets = [rungs, JSON.parse(report.stdout).rungs];
  for (const os of ["linux", "macos"]) {
    const selected = selectRunnableRungs(repoRoot, enabled, os);
    sets.push(selected.rungs);
    const fallback = selectRunnableRungs(repoRoot, workflowGates(), os);
    assert.deepEqual(selected.rungs.filter(r => r.kind !== "UNIT"), fallback.rungs.filter(r => r.kind !== "UNIT"));
    assert.deepEqual(selected.exclusions.filter(e => e.reason === "runner-covered").map(e => e.command),
      [portable, portable + " test/env.test.mjs test/holdout-evaluate-integration.test.mjs"]);
  }
  for (const set of sets) {
    assert.deepEqual(set.filter(r => r.kind === "UNIT").map(r => [r.command, r.source, r.required]),
      [[runner, "runner_file", true]]);
  }
});

test("the detector reads validate.yml directly — >=1 UNIT (node --test) and >=1 LINT rung", () => {
  const ci = discoverCiWorkflows(repoRoot);
  assert.ok(ci.some((r) => r.kind === "UNIT" && r.command === "node --import ./test/hermetic-env.mjs --test"), "hermetic node --test UNIT rung, --test-shard stripped (FAFF-785/FAFF-987)");
  assert.ok(ci.some((r) => r.kind === "LINT"), "at least one LINT rung (validate-adapters/lint-refs/lint-cli-doc)");
  assert.ok(ci.every((r) => r.source === "ci_workflow" && r.required === true), "shape: ci_workflow + required");
  assert.ok(ci.every((r) => r.cost_rank === GATE_COST[r.kind] + CI_COST_PENALTY), "cost_rank = base + penalty");
});

test("ciRunnerKind classifies faff's gates and rejects shell noise", () => {
  assert.equal(ciRunnerKind("node --test"), "UNIT");
  assert.equal(ciRunnerKind("node plugin/skills/faff/bin/faff validate-adapters"), "LINT");
  assert.equal(ciRunnerKind("git checkout main"), null);
  assert.equal(ciRunnerKind("actions/checkout@v4"), null);
});

test("extractRunCommands handles block-scalar bodies and does not swallow the next step", () => {
  const cmds = extractRunCommands("      - name: t\n        run: |\n          echo setup\n\n          node --test\n      - name: n\n        run: echo done\n");
  assert.ok(cmds.includes("node --test"));
  assert.ok(cmds.includes("echo done"));
});

// FAFF-848 (639a) — real-repo acceptance for the REPORTING path. `faff gates discover` must see
// what `.github/workflows/validate.yml` actually enforces (the FAFF-604 class of surprise: `faff
// regions check` runs in CI but was invisible to discovery). NOTE (FAFF-849/639b): `faff gates run`
// (runLadder) now CONSUMES the wider reporting set through selectRunnableRungs — so this test asserts
// the retained narrow resolver `discoverRungs` DIRECTLY (left in place per the 639b spec §2), not
// runLadder, which is where execution's today-identical isolation still holds.
test("discovery reports a STATIC_ANALYSIS `regions check` rung and discovery:partial on faff's own repo, while discoverRungs (the retained narrow resolver) stays today-identical", () => {
  const reporting = discoverRungsReporting(repoRoot);
  assert.ok(
    reporting.rungs.some((r) => r.kind === "STATIC_ANALYSIS" && r.command === "node plugin/skills/faff/bin/faff regions check"),
    "the reporting resolver recognises faff's own `regions check` invariant lint",
  );
  assert.ok(
    reporting.rungs.some((r) => r.kind === "STATIC_ANALYSIS" && r.command.includes("regions selftest")),
    "regions selftest is recognised report-only (human-ratified 2026-08-19)",
  );
  // Three distinct faff LINT lints stay distinct (not collapsed to one, per the FAFF-604 harm).
  const lintCommands = new Set(reporting.rungs.filter((r) => r.kind === "LINT").map((r) => r.command));
  assert.ok(lintCommands.size >= 3, `expected >=3 distinct LINT commands, got ${lintCommands.size}`);
  assert.equal(reporting.discovery, "partial", "faff's own workflow covers well under half its eligible steps");
  assert.ok(reporting.coverage.ratio < 0.5, "coverage ratio must back the partial classification");
  assert.ok(reporting.coverage.eligible_steps > reporting.coverage.recognised_steps, "the report is honest about what it does not see");

  // discoverRungs (the retained narrow resolver, no longer feeding runLadder — 639b spec §2) sees
  // NEITHER `regions check` nor the wider LINT set — today's exact 2-rung (LINT + UNIT) kind-deduped
  // selection, unchanged by this ticket. (runLadder's own widened execution is covered by gates.js
  // --selftest cases 25-32.)
  const execution = discoverRungs(repoRoot);
  assert.equal(execution.discovery, "confident");
  assert.ok(execution.rungs.every((r) => r.kind !== "STATIC_ANALYSIS"), "execution never gains a STATIC_ANALYSIS rung from this reporting change");
  assert.equal(execution.rungs.filter((r) => r.kind === "LINT").length, 1, "execution still collapses LINT to exactly one rung (today's behaviour)");
});

// ---------------------------------------------------------------------------
// FAFF-987: the CI node:test suite is sharded (`--test-shard=<i>/<N>`). The derived LOCAL gates
// UNIT rung must strip --test-shard so `faff gates run` (Step 7.5) and post-merge-check re-run the
// whole suite unsharded — an unexpanded `${{ matrix.shard }}` or an unset `$SHARD` would otherwise
// error the rung (re-opening the FAFF-984 neighbourhood).
// ---------------------------------------------------------------------------

test("normaliseLocalRungCommand strips a trailing --test-shard (unexpanded matrix form) to the pathless whole suite", () => {
  assert.equal(
    normaliseLocalRungCommand("node --import ./test/hermetic-env.mjs --test --test-shard=${{ matrix.shard }}/4"),
    "node --import ./test/hermetic-env.mjs --test",
    "the unexpanded ${{ matrix.shard }} value (with internal spaces) is removed whole",
  );
});

test("normaliseLocalRungCommand strips --test-shard mid-command (expanded i/N form), keeping a trailing positional", () => {
  assert.equal(
    normaliseLocalRungCommand("node --import ./test/hermetic-env.mjs --test --test-shard=1/4 test/env.test.mjs"),
    "node --import ./test/hermetic-env.mjs --test test/env.test.mjs",
  );
});

test("normaliseLocalRungCommand is a byte-identical no-op for a command without --test-shard", () => {
  const cmd = "node --import ./test/hermetic-env.mjs --test test/env.test.mjs test/holdout-evaluate-integration.test.mjs";
  assert.equal(normaliseLocalRungCommand(cmd), cmd);
  assert.equal(normaliseLocalRungCommand("node plugin/skills/faff/bin/faff validate-adapters"), "node plugin/skills/faff/bin/faff validate-adapters");
});

// ---------------------------------------------------------------------------
// FAFF-1149: the local gate ladder must not fabricate a non-green UNIT verdict from `validate-macos`
// shell-loop fragments on a macOS dev host, and must let the genuine cross-platform `node --test`
// suite (pinned to ubuntu in CI) run on any host. `test/gates-ci-source.test.mjs`'s real-repo
// acceptance runs on the ubuntu unit lane, so the macOS selection path had no coverage — these two
// cases close it by spoofing process.platform (macOS) and asserting the Linux path is unchanged.
// ---------------------------------------------------------------------------

test("FAFF-1149: on a macOS host the validate-macos fragments are excluded not-runnable and the portable node --test suite survives os-mismatch", () => {
  const platformDesc = Object.getOwnPropertyDescriptor(process, "platform");
  Object.defineProperty(process, "platform", { value: "darwin" });
  try {
    const { rungs, exclusions } = selectRunnableRungs(repoRoot, workflowGates());
    // No selected rung is a scraped shell fragment: never a comment line, never an undefined var.
    assert.ok(rungs.every((r) => !r.command.trim().startsWith("#")), "no selected rung is a comment line");
    assert.ok(rungs.every((r) => !/\$\{?[A-Za-z_]/.test(r.command)), `no selected rung references a shell var; got ${rungs.map((r) => r.command).join(" | ")}`);
    // The three validate-macos per-file-loop fragments are excluded as not-runnable (two comment
    // lines + the per-file `node --test-reporter=tap … ${test_timeout_ms}/$f/$filelog` invocation).
    const notRunnable = exclusions.filter((e) => e.reason === "not-runnable");
    assert.ok(notRunnable.some((e) => e.command.trim().startsWith("#")), "a comment fragment is excluded not-runnable");
    assert.ok(notRunnable.some((e) => /--test-reporter=tap/.test(e.command)), "the per-file node --test fragment (undefined ${test_timeout_ms}/$f/$filelog) is excluded not-runnable");
    // The genuine cross-platform suite survives os-mismatch as a portable UNIT runner and is selected.
    const unit = rungs.filter((r) => r.kind === "UNIT");
    assert.ok(unit.some((r) => r.command === "node --import ./test/hermetic-env.mjs --test"), `expected the portable whole-suite UNIT rung on macOS; got ${unit.map((r) => r.command).join(" | ")}`);
  } finally {
    Object.defineProperty(process, "platform", platformDesc);
  }
});

test("FAFF-1149: on a Linux host the selected-rung set and discovery are unchanged (behaviour-relevant regression guard, not a per-reason exclusion count)", { skip: process.platform !== "linux" ? "linux-only regression guard" : false }, () => {
  // The internal exclusion-reason accounting churns broadly and non-behaviourally (many comment /
  // $var / fragment lines across all jobs move to not-runnable), so the guard asserts the SELECTED-
  // RUNG SET + discovery classification — which together determine the ladder signal under the
  // default gates.partial=warn policy — never a per-reason exclusion count (brittle by design).
  const { rungs, discovery } = selectRunnableRungs(repoRoot, workflowGates());
  const expected = [
    "node plugin/skills/faff/bin/faff validate-adapters",
    "node plugin/skills/faff/bin/faff lint-refs",
    "node plugin/skills/faff/bin/faff lint-cli-doc",
    "node plugin/skills/faff/bin/faff adr validate",
    "node plugin/skills/faff/bin/faff prdr validate",
    "node plugin/skills/faff/bin/faff regions check",
    // FAFF-1428: the rule-inventory step's literal no-base line is a local rung, beside regions check.
    "node plugin/skills/faff/bin/faff rule-inventory check",
    "node --import ./test/hermetic-env.mjs --test",
    "node --import ./test/hermetic-env.mjs --test test/env.test.mjs test/holdout-evaluate-integration.test.mjs",
    // FAFF-1171: the Node 24 typecheck job's source-lane checks are discovered as runnable rungs too.
    // FAFF-1200: its suite step now matches the unit lane's command, so the two dedupe to one rung.
    "npx tsc --noEmit -p tsconfig.json",
  ].sort();
  assert.deepEqual(rungs.map((r) => r.command).sort(), expected, "the Linux selected-rung set is unchanged by FAFF-1149");
  assert.equal(discovery, "partial", "Linux runnable-coverage discovery stays partial (the ladder-signal determinant); the fix selects the same rungs");
});

test("the sharded validate.yml line becomes a RUNNABLE unsharded UNIT rung (not github-context-excluded)", () => {
  // discoverCiWorkflowsRunnable applies the exclusion filter: a raw `${{ matrix.shard }}` would be
  // dropped as github-context. After stripping --test-shard the command carries no `${{`, so it
  // survives as a runnable UNIT rung — this is the leg that keeps the local ladder able to run tests.
  const { rungs } = selectRunnableRungs(repoRoot, workflowGates());
  const unit = rungs.filter((r) => r.kind === "UNIT");
  assert.ok(unit.length >= 1, "at least one runnable UNIT rung survives after sharding");
  const wholeSuite = unit.filter((r) => /\s--test$/.test(r.command));
  assert.deepEqual(wholeSuite.map((r) => r.command), ["node --import ./test/hermetic-env.mjs --test"],
    `expected exactly one pathless whole-suite UNIT rung (FAFF-1200: the Node 20 and Node 24 lanes dedupe); got ${unit.map((r) => r.command).join(" | ")}`);
  assert.ok(unit.every((r) => !/--test-shard|\$\{\{/.test(r.command)), "no runnable UNIT rung carries --test-shard or an unexpanded ${{ … }}");
});
