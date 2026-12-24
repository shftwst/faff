## Summary

Adds a `--restamp` mode to `faff spec-judge-evidence` — the deterministic CLI seam that re-stamps one proposition's `pre_ruling_spec_sha`/`pre_ruling_spec_content` in the spec-review judge's `ledger.json` to the current on-disk spec state, so the dispatch loop's per-proposition pre-correction snapshot is a CLI call rather than a prose-only ledger hand-edit.

FAFF‑930 (PR #797) shipped the correction-applied check that reads these fields but left the per-proposition re-stamp as a prose obligation with no CLI backing. This is the bounded follow-up that supplies the seam.

**Changes (5 files, spec-named scope):**
- `plugin/skills/faff/bin/lib/spec-judge-evidence.js` — `--restamp`/`--pid` flags, three-way mutual-exclusion guard, dispatch routing, and `cmdRestamp` (mutate-in-place of the two `pre_ruling_*` fields, fail-loud exit 2 discipline, `0600` write matching `--assemble`).
- `plugin/skills/faff-prep/SKILL.md` — dispatch step 2 replaces the `ledger.json` hand-edit with the `--restamp` CLI call.
- `docs/guide/cli.md` — names the third `--restamp` mode (lint-cli-doc green).
- `test/spec-judge-assemble-admit.test.mjs` — 6 new CLI-level tests incl. the criterion-11 ordering property.
- spec design doc committed to the branch.

## Acceptance Criteria
- [x] AC 1 — `--restamp` rewrites the two `pre_ruling_*` fields, exits 0 printing `{restamped,sha,out}`
      Verified: `test/spec-judge-assemble-admit.test.mjs::--restamp rewrites only the target entry…` — passing
- [x] AC 2 — every sibling entry and every non-`pre_ruling_*` field byte-for-byte unchanged
      Verified: same round-trip test asserts full-ledger equality minus the two mutated fields — passing
- [x] AC 3 — `--out`/`--dir` resolve the ledger location identically to `--admit`
      Verified: `…--out/--dir resolve identically to --admit…` — passing
- [x] AC 4 — fail-loud exit 2 (nothing written) on missing/malformed ledger, no order[]/entries{}, absent `--pid`, unreadable `--spec`
      Verified: `…fail-loud exit 2, nothing written…` — passing
- [x] AC 5 — usageError exit 2 on missing `--pid`, badBareId `--pid`, missing `--spec`
      Verified: `…usageError exit 2 on a missing --pid, a badBareId --pid, or a missing --spec` — passing
- [x] AC 6 — any two of `--assemble`/`--admit`/`--restamp` together is a usageError
      Verified: `…any two of --assemble/--admit/--restamp together is a usageError` — passing
- [x] AC 7 — ledger written with plain `writeFileSync({mode:0o600})` + best-effort chmod; file stays mode 0600
      Verified: mode assertion in the round-trip test — passing
- [x] AC 8 — faff-prep SKILL.md step 2 calls `--restamp` before applying each correction; argument_B obligation retained
      Verified: diff of `plugin/skills/faff-prep/SKILL.md`
- [x] AC 9 — cli.md names the third `--restamp` mode; validate-adapters/lint-cli-doc/lint-cli-coverage pass
      Verified: LINT rungs green (validate-adapters, lint-cli-doc)
- [x] AC 10 — tests live under existing spec-judge-evidence coverage, run green
      Verified: `node --import ./test/hermetic-env.mjs --test test/spec-judge-assemble-admit.test.mjs` → 17/17
- [x] AC 11 — restamp-ordering property asserted by a test (before→applied:true, after→applied:false)
      Verified: `--restamp ordering (criterion 11)…` — passing

## Review
Two-phase adversarial review passed. Phase 1 clean; Phase 2 second opinion obtained via the deepseek fallback — no critical finding. One major (ledger-write atomicity) dispositioned as spec-reviewed accepted-risk with a discovered-scope follow-up. Details on the tracker issue.

Closes FAFF‑959.

Closes FAFF-959
