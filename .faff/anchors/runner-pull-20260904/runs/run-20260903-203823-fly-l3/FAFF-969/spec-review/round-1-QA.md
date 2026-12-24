## Adversarial findings — openai/deepseek/deepseek-v4-flash-0731 (chain[1], host: config)

## Refutation — QA

### [major]: The merged Step 4b gate's spec-body fallback branch has no scenario or smoke step — a build that drops it passes every named test
- claim: DONE item 9 requires the merged gate to be exactly `record_enabled AND (intent-from-comment OR spec-body-fallback)`, and §4 names "dropping the spec-body fallback" as a failure mode — but no scenario or smoke-test step exercises the spec-body branch (no tracker comment, intent present only in the shipping spec body). Every scenario and smoke step drives intent through the prep-emitted comment path (scenario 1, smoke steps 1–2). A build that silently drops the FAFF-968 fallback — the exact failure §4 predicts — would satisfy scenario 1 (comment path still works), scenario 2 (`adr.record: false` skip), scenario 3 (leftover `adr.mode` no-op), and the smoke test, and the failure would go undetected. The "no intent at all → skip" branch of the same gate is likewise un-scenario'd.
- evidence: DONE item 9 ("Merged Step 4b gate is exactly `record_enabled AND (intent-from-comment OR spec-body-fallback)`"); §4 failure mode "the merged Step 4b gate is applied without rebasing on FAFF-968, dropping the spec-body fallback"; §5 scenarios 1–5 (all intent via comment or opt-out); §8 smoke test steps 1–4 (all via comment path).
- predicted_consequence: a build that regresses the spec-body fallback passes the full named acceptance suite; the failure is only discoverable by manual code inspection of the merged gate, which the spec never mandates as a check.
- spec_anchor: 8-done-definition-of-done

### [minor]: "No deprecation warning" for legacy `adr.mode` is asserted in DONE but never tested
- claim: DONE item 3 requires `adr.mode` to be ignored with "no warning", but scenario 3 only asserts the behavioral no-op (recording happens, supersession is offer). Nothing asserts the absence of a deprecation warning in CLI output when a leftover `adr.mode` is present. A build that emits a warning (violating the DONE item) while still recording passes scenario 3 and the smoke test.
- evidence: DONE item 3 ("`adr.mode` is deprecated and **ignored** — no read path, no warning, no auto-map"); scenario 3 (asserts recording + offer supersession only).
- predicted_consequence: the "no warning" half of the migration decision is unverifiable; a warning-emitting build ships as done.
- spec_anchor: 8-done-definition-of-done

### [minor]: The `offer` route's post-split return is never stated or scenario'd — only "retained selftest" covers it
- claim: DONE item 10 requires keeping `no-conflict`/`surface`/`offer`/autonomous-`record` routing, but no scenario asserts what the `offer` route returns (the spec never states its `offer_supersede` value or route name). Scenario 5 covers `surface`; scenario 4 covers autonomous `record`. The `offer` route is covered only by the vague "retains the existing routing assertions" — and since the input domain narrowed from `mode` to `supersession`, the retained assertions must be re-keyed, which the spec never specifies. The `no-conflict` route's return is likewise never stated.
- evidence: DONE item 10 ("keeps `no-conflict`/`surface`/`offer`/autonomous-`record` routing"); §5 scenarios 4–5 (cover only `record` and `surface`); §3 "keep and extend `adr --selftest`" (retention without stating the offer/no-conflict expected values).
- predicted_consequence: a build that changes the `offer` route's return (e.g. drops `offer_supersede: true` in interactive mode) passes all named scenarios; only the unspecified retained selftest could catch it, and its expected values are not in the spec.
- spec_anchor: 5-scenarios

### [minor]: "Cannot be reached by accident" (DONE item 4) is guarded only for the empty-docs-path vector
- claim: DONE item 4 requires `adr.record: false` to be unreachable by accident, and §4's failure mode names "inferred from an empty docs-path" as the accident vector. The default-path-records selftest assertion would catch that specific vector, but no test asserts the absence of any other accident vector (e.g. a typo'd key, a defaulted-from-environment value, a config-merge precedence bug). The claim is broader than the test.
- evidence: DONE item 4 ("`adr.record: false` is the explicit, deliberate opt-out and cannot be reached by accident"); §4 failure mode "inferred from an empty docs-path"; §3 selftest extension (asserts default-path records, not accident-vector absence).
- predicted_consequence: an accidental opt-out via an un-named vector ships undetected; the DONE item's "cannot be reached by accident" is not decidable by the named tests.
- spec_anchor: 8-done-definition-of-done

### [minor]: Invalid `adr.supersession` value behavior is unspecified and untested
- claim: §3 defines `adr.supersession ∈ {surface, offer}` but never states what happens on an invalid value (error? fall back to `offer`? treat as `surface`?). The old `adr.mode` presumably had a fallback, but the spec doesn't carry it over or redefine it. No scenario or selftest assertion covers an invalid value.
- evidence: §3 "Design decision — config surface shape" (domain `{surface, offer}`, default `offer`); §5 scenarios (all use valid values); §3 selftest extension (no invalid-value assertion named).
- predicted_consequence: a build that errors on `adr.supersession: bogus` and one that silently defaults to `offer` both satisfy the spec as written; the behavior is undecidable.
- spec_anchor: 3-what-vocabulary-types-and-interfaces

### [minor]: Non-boolean `adr.record` values are unaddressed — the stated predicate makes string `"false"` recording-enabled, with no test
- claim: §3 defines the recording predicate as `adr.record != false` and DONE item 4 calls `adr.record` a boolean. A YAML string `"false"` would satisfy `!= false` → recording enabled. The spec never addresses type coercion or validation, and no scenario/selftest asserts the string-`"false"` case. A build that validates and rejects non-boolean values, and one that accepts them per the literal predicate, both satisfy the spec.
- evidence: §3 "Recording-enabled" definition (`adr.record != false`); DONE item 4 ("`adr.record` boolean (default `true`)"); §5 scenarios (no non-boolean case).
- predicted_consequence: the behavior for a mis-typed config value is undecidable from the spec; the two plausible implementations are indistinguishable by the named tests.
- spec_anchor: 3-what-vocabulary-types-and-interfaces

### [observation]: Scenario list does not mirror the DONE list — the `config check` carve-out appears only in the smoke test
- claim: DONE item 5 (`config check` passes under `adr.record: false`) has no corresponding scenario in §5; it is covered only by smoke-test step 3. The scenario list is the primary acceptance surface and omits a named DONE item.
- evidence: DONE item 5; §5 scenarios 1–5 (none mention `config check`); §8 smoke step 3 (covers it).
- predicted_consequence: not separately stated — the carve-out is verifiable via the smoke test, so this is a structural inconsistency rather than a verifiability defect.
- spec_anchor: 5-scenarios

### [observation]: Scenario 4 asserts `record_for_wtf true`, which no DONE item requires
- claim: §5 scenario 4 asserts the autonomous route returns `record_for_wtf true`, but DONE item 10 requires only `auto_supersede: false` in every branch and retention of the routing. The `record_for_wtf` field is asserted in a scenario without a corresponding DONE requirement — a mild scope-into-tests inconsistency (the field is presumably pre-existing, but the spec never says so).
- evidence: §5 scenario 4 (`record_for_wtf true`); DONE item 10 (no mention of `record_for_wtf`).
- predicted_consequence: not separately stated — the field is likely retained from the current implementation, but the spec neither requires nor explains it.
- spec_anchor: 5-scenarios
