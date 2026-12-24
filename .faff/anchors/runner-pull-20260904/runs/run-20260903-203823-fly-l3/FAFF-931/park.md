# FAFF-931 — parked (autonomous re-prep, run-20260903-203823-fly-l3)

Disposition: parked (spec-review needs-human). Status stays Backlog; refreshed high-confidence spec attached (Linear comment 3a2d1e59); faff-parked applied.

## What was done
- Backend repaired: all 3 lenses (architectural/infosec/QA) served via OpenRouter deepseek-v4-flash (chain[1]); spark-qwen primary advanced on unset LOCAL_API_KEY (exit 7) as designed.
- Fail-open fix FOLDED: §4 grade branch now gates env.ruling on SPEC_JUDGE_OUTCOMES membership (imported from contract-defs.js) before the oracle test; out-of-enum ruling -> null -> clean FAIL. Added §5 out-of-enum scenario, §6 design decision, and the stale README refresh to build scope (§1/§8). Spec-readiness contract passed (markers_valid, exit 0); build-tier complex.

## Spec-review gate (L3, appetite high)
- Lens selection: architectural, infosec, QA (methodology skipped; single-pass mode). Cap 5. Round 1.
- Deterministic aggregate verdict: needs-human (exit 0, contract-conformant).
- Drivers:
  - QA CRITICAL (genuine, born-verifiability): the grade branch + the just-folded enum fix is exercised by NO runnable check (§5 prose scenarios; §8 smoke only checks KIND count + NEEDS-CASES grep + seam-registry count; designed seam has 0 cases so no live-driver runs it). A build could keep the pre-fix fail-open code and pass every AC. The QA lens ALSO leaked prompt scaffolding as a stray heading -> parse-refutation.mjs recorded config-fault -> transport floor rolled the round to needs-human; the critical finding is legitimate independent of the parse glitch.
  - Architectural: 2 major (grade-branch-over-built [answerable vs verdict-build designed-seam precedent], covered-semantics-drift [arguable misread]) + 2 minor (cross-layer import coupling; designed+committed-corpus discoverability gap).
  - Infosec: clear (advisory observation: both-keys oracle graded by outcome arm alone; not attacker-reachable).

## Recovery
Re-run /faff-prep FAFF-931. Highest-value fix: add a runnable grade() unit test over the committed oracle pair (PASS on match; FAIL on AFFIRM_SPEC for outcome_not; FAIL on "AFFIRM_SPECX" and null) wired into §8 smoke, making the fold born-verifiable. Then weigh the grade-branch-scope question vs the verdict-build precedent and clarify §6 covered-rationale wording.
