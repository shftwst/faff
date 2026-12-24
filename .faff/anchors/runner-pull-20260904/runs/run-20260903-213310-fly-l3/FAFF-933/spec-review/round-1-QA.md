## Adversarial findings — openai/deepseek/deepseek-v4-flash-0731 (chain[1], host: config)

## Refutation — QA

### [major]: “byte-for-byte identical” for an all-open single span is not decidable because the fixture’s baseline is unspecified
- claim: The DONE item “A ledger with no `budget.sessions[]` (or an all-open single span) produces byte-for-byte-identical economics output to pre-change” cannot be verified for the all-open single-span case. The new rebaseline (WHAT §3 step 2) sets `tokensAtStart = byModelClassTotal(open.baseline_by_model_class)` whenever that baseline is a plain object. If the fixture’s open span has a non-empty `baseline_by_model_class` while `ledger.tokens_at_start` is 0 (or vice versa), the output changes. The scenario “single-session run ledger with NO `budget.sessions` array (or an all-open single span)” does not constrain the baseline, so a build can pass the scenario (using `{}`) while failing the DONE item on a different all-open fixture.
- evidence: DONE “From HOW (edge cases)” first bullet; scenario “Given a single-session run ledger with NO `budget.sessions` array (or an all-open single span)”.
- predicted_consequence: A test written from the scenario with `baseline_by_model_class: {}` passes, but a reviewer cannot decide whether the parity claim holds for all-open spans with non-empty baselines; the AC is unverifiable as written.
- spec_anchor: from-how-edge-cases

### [major]: Session precedence has no scenario; a build can ignore it and pass every named scenario
- claim: DONE “`cmdEconomics` resolves `effectiveEnv` by FAFF-560 precedence: `--session-id` > open-span `session_id` > `ledger.budget.measure_session_id` > ambient” has no scenario that distinguishes precedence. The main resumed-run scenario sets ambient `CLAUDE_CODE_SESSION_ID=epoch-1`, which equals the open-span session, so ambient and precedence agree. The `--session-id` edge case is described in HOW but never turned into a Given/When/Then. A build that always uses ambient (or always uses the open span) would pass every scenario while violating the DONE item.
- evidence: DONE “From WHAT (types / interfaces)” second bullet; scenario list contains no precedence-distinguishing case.
- predicted_consequence: The precedence AC cannot be decided; a regression to ambient-only metering would go undetected.
- spec_anchor: from-what-types-interfaces

### [major]: Open-span rebaseline has no scenario; a build can skip it and pass
- claim: DONE “When `budget.sessions[]` is present, the open span’s `baseline_by_model_class` rebaselines `tokensAtStart`/`tokensAtStartByModel`” has no scenario where the open-span baseline differs from `ledger.tokens_at_start`. The main fixture uses `baseline_by_model_class: {}` and `tokens_at_start: 0`, so the rebaseline is a no-op. A build that never rebaselines would produce identical output on every named scenario.
- evidence: DONE “From WHAT (types / interfaces)” third bullet; scenario fixture in §5.
- predicted_consequence: The rebaseline AC is untestable; a build that omits it passes all scenarios.
- spec_anchor: from-what-types-interfaces

### [major]: `cost_total` spanning epochs has no scenario; a build can leave it epoch-scoped and pass
- claim: DONE “Map-pricing per-model delta folds `closedSpend.byModel` … so `cost_total` spans epochs” is never asserted. The `--by model` and `--by class` scenarios assert token sums reconcile to `tokens_total`, not `cost_total`. The main scenario asserts `tokens_total`, not `cost_total`. A build that folds tokens but not cost (or folds cost incorrectly) would pass every scenario.
- evidence: DONE “From HOW (behaviour)” second bullet; scenarios for `--by model`/`--by class` only mention token sums.
- predicted_consequence: The `cost_total` AC cannot be decided; a cost regression on resumed runs would go undetected.
- spec_anchor: from-how-behaviour

### [major]: Estimate branch “does NOT add `closedSpend.total`” has no scenario asserting the resulting `tokens_total`
- claim: DONE “Estimate branch does NOT add `closedSpend.total` to the per-attempt estimate, AND emits a coverage warning (`estimate_epoch_scoped`) whenever a closed span is present” — the estimate-path scenario only asserts the warning, not the numeric value. A build that adds `closedSpend.total` to the estimate’s `tokensTotal` would still emit the warning and pass the scenario.
- evidence: DONE “From HOW (behaviour)” third bullet; holdout scenario “Given a resumed ledger with a closed prior-epoch span but the RESUMING epoch’s transcript missing”.
- predicted_consequence: The “does NOT add” half of the AC is unverifiable; an implementation that mixes units would pass.
- spec_anchor: from-how-behaviour

### [minor]: `--by day|mcp|effort|phase` coverage warning is only scenario-tested for `day`
- claim: DONE “`--by day|mcp|effort|phase` do NOT fold and emit a coverage warning naming them as resuming-epoch-only on a resumed run” — only `--by day` has a scenario. The other three axes share the same code path but are not exercised; a build that special-cases `day` but forgets `mcp`/`effort`/`phase` would pass.
- evidence: DONE “From HOW (behaviour)” fifth bullet; holdout scenario only for `--by day`.
- predicted_consequence: A regression on the untested axes would go undetected.
- spec_anchor: from-how-behaviour

### [minor]: Degraded-provenance scenario is ambiguous about the run shape
- claim: The holdout “On a resumed run whose only span is closed via `close_source: 'degraded'`” is ambiguous: if the run has only one span and it is closed, there is no open span, so the “resuming epoch” is undefined and the session-precedence/rebaseline steps cannot apply. If “only span” means “only closed span”, the scenario should say so and specify the open span. As written, the expected output (which warnings, what `tokens_total`) cannot be derived.
- evidence: holdout scenario in §5.
- predicted_consequence: The test cannot be written unambiguously; the provenance-warning AC may be decided on a malformed fixture.
- spec_anchor: 5-scenarios-born-verifiable-main-objectives

### [minor]: `tokens_at_start=0` suppression has no explicit scenario
- claim: DONE “The `tokens_at_start=0` inflation warning is suppressed when `has_closed_spans` is true; the single-session case still emits it.” The spec’s bullet “The refined `tokens_at_start=0` inflation warning is NOT emitted on any resumed fixture” is a statement, not a Given/When/Then. There is no scenario that starts from a resumed fixture with `tokens_at_start=0` and asserts the warning is absent. A build that keeps the old warning on resumed runs would pass all named scenarios (none assert warning absence).
- evidence: DONE “From HOW (behaviour)” last bullet; scenario list.
- predicted_consequence: The suppression AC is untestable; a spurious warning on resumed runs would go undetected.
- spec_anchor: from-how-behaviour

### [minor]: Open-span null/missing baseline edge case has no scenario
- claim: HOW edge case “Open span with a null/missing `baseline_by_model_class`” is described but no scenario exercises it. DONE does not list it, but the edge case is part of the behaviour contract. A build that crashes on missing baseline would pass all scenarios.
- evidence: HOW “Edge cases and error handling” bullet; scenario list.
- predicted_consequence: The guarded-rebaseline behaviour is unverified.
- spec_anchor: 4-how-behavior

### [minor]: `--session-id` override edge case has no scenario
- claim: HOW edge case “`--session-id` flag supplied. Highest precedence — overrides the open-span session (proves the FAFF-488 contract still holds, parity with `budget.js` acceptance #2).” No scenario asserts this. DONE “From HOW (edge cases)” third bullet has no scenario. A build that ignores the flag would pass.
- evidence: DONE “From HOW (edge cases)” third bullet; scenario list.
- predicted_consequence: The flag-override AC is undecidable.
- spec_anchor: from-how-edge-cases
