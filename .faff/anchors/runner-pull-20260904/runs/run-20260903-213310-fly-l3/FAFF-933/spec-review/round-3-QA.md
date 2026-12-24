## Adversarial findings — openai/deepseek/deepseek-v4-flash-0731 (chain[0], host: config)

## Refutation — QA

### [major]: `--session-id` override scenario's expected value is self-contradictory (300 vs 800)
- claim: The scenario asserts `output.tokens_total` is "pinned to epoch-0's own 300" while simultaneously requiring "PLUS any closed spans per the same accumulation". With the fixture's closed span epoch-0 = 500 tokens, the spec's own accumulation rule (`tokensTotal = max(0, measuredTotal − tokensAtStart) + closedSpend.total`, §4 step 7) yields 300 + 500 = **800**, not 300. A test author cannot decide whether to assert 300 or 800; a build that correctly implements the accumulation (800) fails an assertion of 300, and a build that drops the closed-span fold (300) passes it while violating the headline fix.
- evidence: §5 holdout scenario "Given a resumed 2-epoch ledger whose fixture ALSO includes an epoch-0 transcript file drawing a measured total of 300 … Then output.tokens_total measures the epoch-0 session's transcript (300 …) PLUS any closed spans per the same accumulation — the number is pinned to epoch-0's own 300"; the scenario's own oracle line "the oracle is the exact epoch-0 figure, not mere inequality".
- predicted_consequence: The scenario cannot be written as a deterministic assertion — the build agent and the reviewer will disagree on the expected value, and the AC is undecidable as written; whichever number the test pins, one of the two clauses in the scenario is violated.
- spec_anchor: 5-scenarios-born-verifiable-main-objectives

### [minor]: `--by class` / `--by model` axis cost pricing is described but never asserted
- claim: §3/§4 say the model axis folds "pricing per-model×per-class" and the class axis folds "priced per model×class before summing, so map-priced runs stay correct", but both reconcile scenarios assert only token sums ("sum (in tokens) to the top-line tokens_total"). A build that folds tokens correctly but prices the axis rows at a single blended rate (ignoring per-model rates) passes every scenario. The class-axis projection is also only exercised with a single model (m1) in the closed span, so a build that mis-sums across multiple models is indistinguishable.
- evidence: §5 holdout `--by model` and `--by class` scenarios (token-sum assertions only); §3 "`--by class` / `--by model` reconciliation" ("pricing per-model×per-class", "priced per model×class before summing"); DONE "both reconcile (in tokens) to the new `tokens_total`".
- predicted_consequence: The per-model×per-class pricing of the folded axis rows — the spec's own stated behavior — is unverifiable; a wrong-priced axis build ships green, and the "map-priced runs stay correct" claim is untestable.
- spec_anchor: 3-what-vocabulary-types-and-interfaces

### [minor]: per_issue coverage warning has no scenario
- claim: §3's `epoch_scoped_axes` includes "perIssue emitted", and the warning block names "per-issue breakdowns cover the resuming epoch only", but no §5 scenario runs economics with `per_issue` on a resumed run. The `--by day|mcp|effort|phase` scenario covers only the four axes as siblings.
- evidence: §3 warnings block (`epoch_scoped_axes = … OR perIssue emitted`); §5 `--by day` scenario ("and, as three sibling cases, `--by mcp`, `--by effort`, `--by phase`" — no per_issue sibling); DONE item for the four axes only.
- predicted_consequence: A build that warns on the four axes but silently omits the per_issue warning on a resumed run passes every scenario, leaving the per_issue half of the `epoch_scoped_axes` gate unverified.
- spec_anchor: 3-what-vocabulary-types-and-interfaces

### [minor]: per-model rebaseline (`tokensAtStartByModel`) is unasserted
- claim: DONE requires the open-span baseline to rebaseline "tokensAtStart/tokensAtStartByModel", but the rebaseline scenario asserts only the scalar `tokens_total` (580). A build that rebaselines the scalar but leaves the per-model baseline at the mint value produces the correct `tokens_total` yet wrong per-model rows, and no scenario catches it — the `--by model` scenario uses the baseline-`{}` fixture, where the rebaseline is a no-op.
- evidence: §5 rebaseline scenario (asserts `tokens_total` == 580 only); DONE "the open span's `baseline_by_model_class` rebaselines `tokensAtStart`/`tokensAtStartByModel`".
- predicted_consequence: The `tokensAtStartByModel` half of the DONE item is undecidable; a half-implemented rebaseline ships green.
- spec_anchor: 5-scenarios-born-verifiable-main-objectives

### [minor]: engineSpend × closedSpend fold interaction is unasserted
- claim: Procedure step 9 says the engineSpend fold is "applied after closedSpend", but the fixture has no engine spend, so the `cost_total` scenario cannot distinguish fold order or a double-counted interaction. A build that folds engineSpend before closedSpend (or double-counts the boundary) passes every scenario.
- evidence: §4 procedure step 9 ("engineSpend fold … applied after closedSpend"); §5 `cost_total` scenario (fixture carries no engine spend).
- predicted_consequence: The stated ordering is unverifiable; a regression in the engineSpend interaction ships green.
- spec_anchor: 4-how-behavior

### [observation]: fixture does not pin per-model rates or the open-span transcript's model
- claim: The `cost_total` and `--by model` scenarios require per-model rates and the open-span transcript's model, but the §5 fixture skeleton specifies neither (only m1 in the closed span; the open-span transcript is "e.g. input 80 / output 20" with no model). The test author must invent them, and the `--by model` assertion "not only epoch-1's models" loses distinguishing power if the open-span model is pinned to m1.
- evidence: §5 fixture skeleton; `cost_total` scenario ("under map pricing with per-model rates"); `--by model` scenario ("not only epoch-1's models").
- predicted_consequence: The scenarios are decidable only after the test author invents unpinned fixture values; two authors could pin different values and get different pass/fail outcomes on the same build. Not gating — the scenarios are decidable once the values are chosen.
- spec_anchor: 5-scenarios-born-verifiable-main-objectives
