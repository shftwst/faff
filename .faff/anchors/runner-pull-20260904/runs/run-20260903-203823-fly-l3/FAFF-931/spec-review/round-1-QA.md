## Adversarial findings — openai/deepseek/deepseek-v4-flash-0731 (chain[1], host: config)

## Refutation — QA

### critical: The grade-branch behaviour — including the fail-open fix that justified this spec's revision — has no test that ever executes it; every DONE item and the smoke test pass on a build that is still fail-open

- claim: A build can satisfy every runnable acceptance criterion while the `spec-judge-discrimination` grade branch is missing its entire enum-membership gate (step 1 of §4), so the spec's own core purpose — "catches a hallucinating judge" — is unverifiable.
- evidence: The §5 scenarios assert branch outcomes ("Given the same oracle when env.ruling is … Then the branch returns …"), and DONE group **From HOW (grade behaviour)** requires the branch to FAIL out-of-enum rulings on both oracle halves. But §8's "Integration smoke test" is the only prescribed automation, and its three steps are (1) import `eval/grader.mjs` and check a count, (2) `faff validate-adapters | grep` the NEEDS-CASES line, (3) run `test/seam-registry.test.mjs` (which the spec itself describes only as asserting count 34→35). None of these invokes `grade()` with a `spec-judge-discrimination` case. The seam is `designed` with `casesPresent` = 0, so no live-driver path runs the branch either. A build that keeps the pre-fix fail-open code (`a`- omits step 1, `grade` passes any non-empty string) would satisfy: load-time registry consistency, count 35, the NEEDS-CASES advisory, and the count-based unit test — all green — while the ′exact defect this ticket exists to close (garbage `"AFFIRM_SPECX"` PASSes `outcome_not: "AFFIRM_SPEC"`) remains.
- predicted_consequence: The build is signed-off "Done" on an unverified, secretly fail-open branch; a later gating ticket (calibration) discovers the discrimination seam has been validating nothing, or — worse — the seam ships to be consumed by live evals and PASSes a constant-`AFFIRM_SPEC` judge on every `outcome_not` case.
- spec_anchor: integration-smoke-test

### major: `null`/bool `env.ruling` and the malformed-oracle edge, both named in DONE, have no scenario and therefore no decidable check

- claim: DONE insists "A null / non-string `env.ruling` yields a clean FAIL … never a throw" and "A malformed oracle (neither key) yields a clean FAIL", but §5's scenarios only cover null on the `outcome_set` oracle and out-of-enum strings on both oracle shapes. The non-string case (e.g. a number or object ruling) and the malformed-oracle case are asserted in DONE but no scenario, smoke step, or test-file asserts them, so they are undecidable against the committed artifacts.
- evidence: §5 named scopes are null; §5 scope 4 is out-of-enum; no scenario covers `o = {}` or `ruling = 42`.
- predicted_consequence: done is claimed for: "the entire scenario-test universe passes and the branch still throws on a malformed oracle, or returns FAIL correctly only by accident of an unexercised `ok := false` path".
- spec_anchor: from-how-grade-behaviour

### is the severity of the above honestly minor/critical bound — check-cases known about the spec_anchor and keep 4-6 items total.

### minor — the single-source-outcome requirement (import SPEC_JUDGE_OUTCOMES) has no verification guard

- claim: DONE — "imports `SPEC_JUDGE_OUTCOMES` from `contract-defs.js` … never a second hardcoded list" is not verifiable at all as a description of *code*; nothing greps for a local literal. The spec's own expectation is possibility of hard- reading.
- evidence: §4's PROCEDURE step 1 imports from `contract-defs.js`, and the refresh log records this as a correctness fix; yet the smoke steps only load the module (which would not distinguish an import from a stashed literal) and count the kinds.
- predicted_consequence: the build ships the branch with a locally-duplicated literal (still in a valid repo), passes the smoke & test, and the single-source guarantee — the anti-pattern this spec names — silently dies; no one will notice until a future outcome-set change drifts the grader.
- spec_anchor: from-how-grade-behaviour

### ⚠ The smoke pipeline swallows validate-adapters' exit status, so an unrelated FAIL is invisible

- claim: Scenario 2 asserts "validate-adapters … exits 0", but the smoke implementation pipes it into `grep -q`, so the actual validation tool's exit code is lost. The script only observes the grep's exit.
- evidence: §8 smoke step 2 (grep for the advisory); the advisory being *just* the `NEEDS-CASES` line and nothing else an unrelated FAIL (e.g. a front-matter mis-reconciliation triggered by a different surface) would print.
- consequence: the seam's opening outcome itself is shown (line printed) but the *non-failing* claim of scenario 2 is not actually verified — a CI script closing the gap won't notice a breakdown elsewhere.
- spec_anchor: 5-scenarios-born-verifiable-main-objectives

**Conditions**: With the three real checkpoints — import-time registry travel, the free registry count (bumped by hand), and the single advisory grep — the only unsupported claim the spec actually leaves unasserted is `grade()`'s own spec-branch, which is the new seam's entire point. The refutation-in-chief stands on that.

---

(Attach a final self-check note: no scenario belongs to §§ <5> that already has value; so — per the run-by rule — a unique "no item at all" final line, as called out in the prompt.)


<!-- exit=0 -->
