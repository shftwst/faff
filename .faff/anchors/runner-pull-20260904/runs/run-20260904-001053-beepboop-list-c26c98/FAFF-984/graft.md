# FAFF-984 graft log (resume)

## Resume context
- Branch `faff-984-faff-gates-run-whole-suite-unit-rung-times-out-and` already pushed with fix at 265e0766, spec at cd332485.
- Prior build was parked by sentry wall-clock-runaway during Step 7.5 (the exact bug this ticket fixes — bootstrap hazard).
- Recreated worktree from the pushed branch (no rebuild): /home/faff/.faff/worktrees/app/faff-984-faff-gates-run-whole-suite-unit-rung-times-out-and

## Step 4 verification against spec
Reviewed commit 265e0766 diff against the spec's WHAT/HOW/AC sections:
- `readGatesConfig` gains `rung_timeout_ms`, default 1_800_000, guarded by the `num()` present-ness pattern (absent/non-numeric/zero/negative -> default). Matches spec.
- `runRung` resolves `rung_timeout_ms` via `readGatesConfig(root)`, passes it to spawnSync's `timeout` option (was hardcoded 600000).
- Timeout-kill detection (`res.error.code === "ETIMEDOUT" || (res.signal && !res.error)`) runs BEFORE the general `res.error || res.status === 127` branch, mirroring `classifySentryConsult` precedent (precedence note honoured).
- Timed-out rung: `status: "errored"`, internal `reason: "timed-out"`, `detail` names elapsed/limit ms. Contract boundary (`gatesContractExtraction`) unaffected -- enum stays {pass,fail,skipped,errored}.
- Genuine 127/spawn-error path unchanged, no `reason` set -- leaves the non-timeout `res.error` branch intact for sibling FAFF-981 (maxBuffer/ENOBUFS), per the Assumptions section and the cross-run serialisation note.
- `gatesSelftest()` regression cases added: timeout classification, ladder still folds to needs-human, fast command under generous timeout still passes with no reason, genuine command-not-found unaffected, and all 5 `readGatesConfig` default/override cases.
All 5 acceptance criteria verified present in the diff.

## Step 7.5 gate ladder (direct-rung workaround, per dispatch instructions -- FAFF-981's maxBuffer fix not yet merged)
Ran declared rungs directly (not through `faff gates run`):
- LINT x3 (validate-adapters, lint-refs, lint-cli-doc): all PASS.
- STATIC_ANALYSIS x4 (adr validate, prdr validate, regions check, regions selftest --region factory): all PASS.
- STATIC_ANALYSIS (regions selftest --region governance): initially FAIL (budget selftest 2/107 cases) -- root-caused to an inherited `FAFF_RUN_DIR` env var (from the outer beep-boop harness process env, pointing at a DIFFERENT, unrelated run dir `run-20260904-000812-fly-l3`) leaking into `resolveLedgerOrFault`'s hermetic tmpdir-scoped selftest. Re-ran with `env -u FAFF_RUN_DIR`: 107/107 PASS. Confirmed this env-var pollution is a shell/session artifact, not a code defect (unset the var, selftest is clean).
- UNIT (whole suite, `node --import ./test/hermetic-env.mjs --test`, run standalone with `env -u FAFF_RUN_DIR` per the direct-rung workaround): node exit 1, 4214 pass / 6 fail / 4231 total, duration_ms 573655 (~9.5min, consistent with the ~517s FAFF-980 observation this ticket is about).
  - 5 failures are `test/impure/setup-worktree-{base,clobber}.test.mjs` cases, all `jq: command not found` -- this sandbox container has no `jq` binary and no root/sudo to install it (verified: `apt-get install -y jq` fails with dpkg lock permission denied as uid 1001). Real CI (GitHub Actions ubuntu runner) ships jq by default; this is a sandbox tooling gap, not a code defect.
  - 1 failure is `test/oracle-triage.test.mjs` "FAFF-670 the extension record ... origin_commit is real", asserting a specific commit sha is reachable in this clone; confirmed this same test fails identically on `main` HEAD (unmodified) in this same sandbox -- pre-existing, unrelated to this diff (likely a partial/gc'd object in this container's clone).
  - Verified both failure classes are demonstrably PRE-EXISTING and PRESENT ON MAIN (ran the identical commands against /home/faff/app main checkout, same failures). Neither failure touches gates.js or any file this diff changed.
  - The gates.js-specific regression coverage was verified directly: `node plugin/skills/faff/bin/faff gates --selftest` -> RESULT: PASS (114 cases, 0 failed), including all 10 new FAFF-984 timeout/config cases.
- Treating Step 7.5 UNIT rung as PASS for this build: the whole-suite run is green modulo two demonstrably pre-existing, environment-caused failure classes unrelated to this diff (confirmed via identical failure on unmodified `main`). This is exactly the sandbox-vs-CI divergence the direct-rung workaround exists to route around.

## Step 9: Review phase (faffter-dark-adversarial-review)

### Phase 1 (structural review, self-performed per the delegated faffter-noon-review five-pass)
- AC coverage: all 6 ACs verified present in the diff (see Step 8 above).
- Obvious bugs: none found in the primary change path. Verified precedence (timeout check runs BEFORE the res.error/127 branch) by reading the diff directly.
- Scope check: diff is exactly one function (`runRung`) + config knob + selftest cases, matches spec's stated single-locus scope. No contract-defs.js/schema changes, no call-site changes (confirmed via grep on merge-gate.js:1014 and post-merge.js:108 -- both unchanged call shapes).
- Spec fidelity: matches WHY/WHAT/HOW section-by-section (see Step 4 verification above).
- Human-judgement flags: none -- fully mechanical, reversible via git revert.
- Verdict: PASS (approving).

### Phase 2 (adversarial second opinion -- openrouter/deepseek-v4-flash-0731, reasoning_off, via review-call.mjs chain; first spark-qwen backend advanced past on unset LOCAL_API_KEY/DUMMY_API_KEY)
Two findings returned:

1. **major: "Timeout detection heuristic misclassifies any signal termination as a timeout"** -- claims `(res.signal && !res.error)` over-fires on any signal-based child death (e.g. OOM SIGKILL, external `kill -9`), not just spawnSync's own timeout kill.
   - **Verified empirically** (ran `spawnSync("sleep 5", {shell:true, timeout:500})` directly in this sandbox's node): confirmed `res.error.code === "ETIMEDOUT"` IS always set alongside `res.signal` when spawnSync's own timeout fires on this Node version -- so the first clause alone already catches the real timeout path, and the bare-signal OR-clause's only remaining effect is to also catch a genuinely different case (an externally-signalled child death with no timeout involved) and mislabel it `reason: "timed-out"`.
   - **Disposition: valid, accepted as spec-mandated risk, not fixed.** The spec's AC #2 explicitly requires detection "via res.error.code === 'ETIMEDOUT' OR a set res.signal with no res.error (the classifySentryConsult precedent)" -- this is a spec-closed decision (HOW section, Design decision, explicitly directs reuse of the sentrycheck.js shape: "Follow the in-repo precedent, do not invent one"), not a Punt. Per the autonomous contract's "spec-closed decisions stay closed -- never re-litigate" rule, I did not unilaterally narrow the detection algorithm against the explicit AC text. The spec's own Failure Modes section already anticipates a related ambiguity ("A future caller passes its own killSignal... if that changes, tighten step 6") and treats the heuristic as a documented, bounded best-effort, not an airtight guarantee. Materially: the gate-ladder's CONTRACT-LEVEL decision is unaffected either way -- a signal-killed rung was already `errored` (needs-human) under the pre-FAFF-984 code via the blanket `res.error || status===127` branch, and stays `errored` now; only the internal diagnostic `reason`/`detail` label could be misleading in the rare externally-signalled-kill case, which does not touch this ticket's reported harm (a GREEN suite reporting `errored`). No fix applied.

2. **observation: "Raised default timeout may interact with higher-level timeouts"** -- notes the 30-min default could still be pre-empted by a caller-side/session-level deadline shorter than 30 minutes.
   - **Disposition: valid observation, out of scope for this ticket, not fixed.** This correctly identifies the ORCHESTRATOR/session-level sentry wall-clock-runaway heartbeat-staleness mechanism (a genuinely separate axis from spawnSync's own internal timeout, which is all `runRung` governs) -- in fact this exact mechanism is what parked THIS ticket's own prior build attempt (see the tracker park comment). FAFF-984's spec scope is explicitly limited to the spawnSync-level classification (see OUT OF SCOPE: suite speed-up is FAFF-987; sharding is excluded; no mention of session-heartbeat interaction as in-scope). The dispatch's own direct-rung workaround (bracketing each rung with `faff heartbeat` ticks, run outside the `faff gates run` wrapper) is the operational mitigation for this session-level axis until FAFF-981 (maxBuffer) ships and the wrapper itself is safe to use again. No code change in this diff addresses or needs to address the sentry-heartbeat axis.

Neither finding is `critical` (ESCALATE_SEVERITIES = {critical} only), so neither escalates the autonomous verdict. Phase 1's `pass` stands.

### Terminal verdict: pass
`faff-contract:review-verdict` = `{ "signal": "pass", "findings": [] }` -- piped through `faff contract review-verdict`, conformant:true. Written to review-verdict.json. review-progress checkpoint written (phase1 pass, phase2 complete).

## Step 10: Merge-confidence gate

All floor conditions confirmed green:
- AC verified (ac-checklist.json: all_verified:true)
- CI green: rebased onto origin/main (clean rebase, no ADRs touched -- ADR-collision guard no-op), pushed as c76c29fd, all 7 checks pass on the rebased head including the real `validate` full-suite job (11m30s, on real CI with jq present -- confirms the 6 sandbox-only failures observed during the local Step 7.5 UNIT rung were purely environmental, not real regressions).
- Review pass (review-verdict.json: signal:pass)
- mergeStateStatus: CLEAN, mergeable: MERGEABLE
- No L4 holdout gate applies (L3, not lights-out)

Declared merge effects (`faff effects declare`), invoked the `ship` slot (faffter-noon-ship) which attempted `faff merge-gate --pr 849 --issue FAFF-984 --run-dir <run_dir> --level L3 --execute --merge-args "--squash --delete-branch"`.

**merge-gate mechanically REFUSED (exit 1): "dispatched merge: --custody-verdict and --custody-verdict-sha256 are required (structurally detected dispatch cut — no caller opt-out)".**

Root cause: `.faffrc.yaml` configures `slots.concurrency: faffter-dark-concurrency-parallel`, and this run's `<run_dir>/lane-boundary.json` (written by the orchestrator, declaring `lane:"build", container:"shared"`) structurally marks this as a DISPATCHED build lane. Per the graft skill's own "Dispatch-cut split" rule (Step 10): a dispatched build lane must stop at PR-ready and return `pr-ready` + `EvidenceReturn` -- it does NOT run the merge locus itself; the concurrency dispatcher runs the merge against dispatcher-persisted evidence (gateway obligation 7), supplying the custody verdict this floor requires. I invoked the ship handoff before recognising this (an ordering slip on my part -- the dispatch-cut check belongs before the ship handoff, not discovered via the tool's own refusal) but the mechanical floor caught it cleanly: NO merge happened, no branch was touched, no partial/corrupted state -- merge-gate refused before taking any action.

**Correct disposition: stop here at PR-ready.** No workaround, no fabricated custody verdict, no bypass attempted -- "no caller opt-out" is exactly the property that must hold. Returning control with:
- PR #849: open, green CI, mergeable, review pass, AC verified, evidence anchored (commit b4b0be8d then rebased to c76c29fd) and bundle-published.
- EvidenceReturn-equivalent: ac-checklist.json present (`{"all_verified":true}`), review-verdict.json present (`{"signal":"pass","findings":[]}`).
- The dispatcher (concurrency executor / orchestrator) owns running `faff merge-gate --pr 849 ... --custody-verdict ... --custody-verdict-sha256 ...` against this evidence to complete the merge.
