# FAFF-959 graft (resume) — run-20260903-203823-fly-l3

## Context
Resume of an already-built branch. Prior run parked pre-PR on adversarial code-review chain unavailable (backend outage). Backend now repaired.

## Actions this resume (2026-09-03)
- Pre-worktree gates: eligible=true (faff-automate, opt-in default); intakecheck exit 0 ([warn] grandfathered faff-jot-intake label); L3 (not lights-out) so admissibility gate skipped.
- build-claim acquire: acquired, sha 45bba17f28cff19a5342a0632ac7e068b83754df.
- Worktree recreated from existing remote branch faff-959-... (was head 6f76b4b0), rebased cleanly onto origin/main (0 conflicts), new head 2d51ed89. Force-pushed (force-with-lease) to origin.
- Step 7.5 gate ladder: `faff gates run` timed out at 2m (documented FAFF-981/984 wrapper ENOBUFS/timeout false-error). Applied direct-rung workaround.
  - LINT rungs (validate-adapters, lint-refs, lint-cli-doc): PASS.
  - STATIC rungs (adr/prdr validate, regions check, regions selftest factory): PASS. `regions selftest --region governance` FAILS on the budget member — reproduced identically on plain main (c9e92d25); diff touches no budget/governance/region files. Pre-existing, unrelated.
  - UNIT rung (full suite, run directly to file to avoid wrapper buffering): 4265 tests, 6 fail. All 6 (FAFF-708 x2, FAFF-532, FAFF-186, FAFF-595 parity, FAFF-670) fail identically on plain main; all in test/impure/setup-worktree-* and oracle-triage; none related to spec-judge-evidence, none introduced by this diff.
  - FAFF-959 test file test/spec-judge-assemble-admit.test.mjs: 17/17 green (covers all 11 ACs incl. criterion-11 ordering).
- Step 8 AC verification: all 11 ACs verified (see ac-checklist.json all_verified=true). AC8 (faff-prep SKILL.md) and AC9 (cli.md) confirmed in diff.
- Step 8b: pushed rebased branch, wrote build-progress checkpoint (diff_hash 61e5218e...).
- Step 9 review (faffter-dark-adversarial-review, autonomous L3):
  - Phase 1 pass.
  - Phase 2 obtained via deepseek fallback (chain[1], exit 0). Primary spark-qwen auth-failed (LOCAL_API_KEY unset → exit 7, advanced). Chain did NOT exhaust.
  - Findings: no critical (no escalation). 1 major (non-atomic ledger write) = valid/accepted-risk (spec-reviewed sibling-consistency decision, no new hazard; recorded as discovered scope). 2 auto-refuted→observation. Rest observations/caller-error-class.
  - Terminal verdict: pass. review-verdict.json written; contract review-verdict conformant.
  - Terminal review comment updated in place on tracker (marker-keyed, comment c33089e3).
- Discovered scope: 3 entries (2 pre-existing main failures [governance/budget selftest, impure worktree tests], 1 review follow-up [ledger write atomicity]).
