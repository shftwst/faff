## Adversarial findings — openai/deepseek/deepseek-v4-flash-0731 (chain[0], host: config)

## Refutation — QA

### [major]: `--session-id` scenario's oracle cannot distinguish correct precedence from a wrong-but-flag-honoring build
- claim: The scenario asserts economics "meters epoch-0" under `--session-id epoch-0`, but the only observable it pins is that `tokens_total` is *different* from the open-span case. The fixture names only `epoch-1.jsonl` as a transcript; no epoch-0 transcript is specified, so the expected `tokens_total` for `--session-id epoch-0` is never pinned. A build that honors the flag but meters the *ambient* session (the unrelated prior-session id the scenario itself says is wrong) also produces a different `tokens_total` and passes.
- evidence: §5 scenario "Given a resumed 2-epoch ledger / When `faff economics --run-dir <fixture> --session-id <epoch-0> --json` is run / Then the --session-id flag overrides the open-span session and economics meters epoch-0 … a build that ignores the flag and meters the open span produces a different tokens_total and fails". The assertion is only inequality; the DONE item "`--session-id <flag>` overrides the open-span session (FAFF-488 contract preserved)" inherits the same weak oracle.
- predicted_consequence: The FAFF-488 precedence AC is decided by "any value ≠ 600", so a build that selects the wrong session (ambient, or any third id) while honoring the flag ships green. The test cannot tell "meters epoch-0" from "meters something else".
- spec_anchor: 5-scenarios-born-verifiable-main-objectives

### [major]: warnings output channel is never specified — seven scenarios assert warnings against an unnamed oracle
- claim: Every warning-asserting scenario (the four `--by day|mcp|effort|phase` coverage warnings, the estimate-path warning, the inflation-warning suppression, the inflation-warning still-fires null-baseline case, the shape-drift warning, the zero-delta presence-gated warning, and the degraded-provenance bullet) asserts a warning exists or is absent, but the spec never names where warnings appear — a JSON field, stderr, or something else. §3 shows a `warnings:` list being pushed to but never says where it lands in the output. The scenarios all run `--json`, so the test must know whether to read a JSON field or capture stderr.
- evidence: §3 `computeUnitEconomics` warning block (seven `push` statements, no output field named); §5 scenarios asserting "emits the coverage warning", "a warning names the estimate", "the inflation warning STILL fires", "the shape-drift warning fires", "the coverage warning still fires" — none names the observation point.
- predicted_consequence: A build that emits warnings to a different channel than the test author assumed (or that the existing `tokens_at_start=0` warning uses) fails the warning assertions for reasons unrelated to the spec's behaviour, or passes while hiding warnings where a reader cannot see them. The oracle for ~7 scenarios is "wherever warnings happen to be", which the spec never pins.
- spec_anchor: 3-what-vocabulary-types-and-interfaces

### [minor]: `rebaseline_applied` is asserted directly but is an internal flag, not an output
- claim: The rebaseline scenario asserts "rebaseline_applied == true", but §3 lists `rebaseline_applied` as an *input* to `computeUnitEconomics`, never as an output field. The observable consequence (the rebaselined `tokensTotal` via `transcriptPortion`) does carry the AC, but the scenario's direct assertion of the flag has no observation point.
- evidence: §5 rebaseline scenario "Then tokensAtStart is rebaselined to 50 … and rebaseline_applied == true"; §3 INPUT list includes `rebaseline_applied: bool` with no output counterpart.
- predicted_consequence: The test can only decide the AC via `tokensTotal`; the "rebaseline_applied == true" half of the scenario is unassertable as written, so a build that rebaselines the numbers but never sets the flag (or sets it wrongly) is indistinguishable from a correct one on this scenario.
- spec_anchor: 5-scenarios-born-verifiable-main-objectives

### [minor]: the inflation-warning text is quoted two different ways
- claim: §3 specifies the warning as `"tokens_at_start=0 — run total may be inflated by prior-session history"`, while the suppression scenario quotes it as `"tokens_at_start=0 — may be inflated by prior-session history"`. If a test asserts presence or absence by matching the quoted string, the two texts disagree.
- evidence: §3 warning block vs §5 "the 'tokens_at_start=0 — may be inflated by prior-session history' warning is ABSENT".
- predicted_consequence: A test written against one quoted text fails against a build that emits the other; the spec gives no single canonical string to assert.
- spec_anchor: 3-what-vocabulary-types-and-interfaces

### [minor]: estimate-fallback trigger mechanism is unspecified
- claim: The estimate-path scenario says "the RESUMING epoch's transcript missing (tokens_source falls back to 'estimate')" but never specifies how the fixture makes the transcript missing — absent file, empty file, or some other signal. The build agent must infer the trigger from existing `economics.js` code, and the scenario's numeric (200) depends on that inference being right.
- evidence: §5 estimate-path scenario "the RESUMING epoch's transcript missing (tokens_source falls back to 'estimate', e.g. attempts × est_per == 200)"; no fixture mechanism named.
- predicted_consequence: If the actual fallback trigger differs from what the test author assumes (e.g. the code requires a flag, or an empty file does not trigger it), the fixture never reaches the estimate branch and the scenario's 200 assertion is vacuous or fails spuriously.
- spec_anchor: 5-scenarios-born-verifiable-main-objectives

### [minor]: "byte-for-byte identical to pre-change" has no named reference mechanism
- claim: The parity DONE item and scenario assert byte-for-byte identity with pre-change output, but the spec never says how that reference is obtained — a golden fixture, a captured run of the current code, or reuse of existing single-session assertions in `test/economics.test.mjs`. The parenthetical in the scenario ("closedSpend.total == 0, hasClosedSpans == false, rebaseline_applied == false") names internal flags, not observable output.
- evidence: §8 DONE "produces byte-for-byte-identical economics output to pre-change"; §5 parity scenario "the output is byte-for-byte identical to the pre-change output".
- predicted_consequence: The test author must invent the reference mechanism; two authors could pick different references and disagree on whether the AC passed. The parity gate is not decided by the spec as written.
- spec_anchor: 8-done-definition-of-done

### [minor]: degraded-provenance warning has no formal scenario
- claim: The DONE item "A folded span with `close_source != "transcript"` surfaces a provenance warning, threaded via `degraded_close_sources`" is backed only by a trailing bullet in §5 ("On a resumed 2-epoch ledger whose closed span … carries `close_source: "degraded"` … a warning names epoch-0's measurement basis as degraded"), not a formal Given/When/Then with a pass/fail assertion. The bullet also inherits the unspecified warnings channel.
- evidence: §8 DONE provenance item; §5 trailing bullet after the holdout list.
- predicted_consequence: The provenance AC has no born-verifiable scenario; a build that drops the provenance warning entirely would pass every formal scenario and only fail an informal bullet.
- spec_anchor: 5-scenarios-born-verifiable-main-objectives

### [observation]: all-open-spans edge case and shape-drift are never explicitly reconciled
- claim: §4's edge case "`budget.sessions` present, all spans open (no closed) … no warning, nothing dropped" describes a "fresh single-epoch run", while the shape-drift scenario fires the warning for `owner.epoch == 2` with no closed span. The distinction (owner.epoch) is clear, but the spec never states that the all-open-spans "no warning" case is conditional on `owner.epoch <= 1`, so a reader could read the two as contradictory.
- evidence: §4 edge case "budget.sessions present, all spans open" vs §5 shape-drift scenario "owner.epoch == 2 … NO closed span".
- predicted_consequence: not separately stated — the build agent can resolve this from the `shape_drift` definition, but the spec leaves the reconciliation implicit.
- spec_anchor: 4-how-behavior
