## Adversarial findings — openai/z-ai/glm-5.3-flash (chain[0], host: config)

## Refutation — methodology

### major: the build waits on a chain the spec records as prose, not as blocking dependencies
- claim: The slice cannot start until FAFF-1568 merges (it blocks this ticket), and FAFF-1568 itself is unspecced, while FAFF-1500 is stuck behind FAFF-1553's draft PR. The spec carries these as "Assumptions" bullets and a critique note rather than as drawn dependency edges, so the pipeline can schedule this build against blockers that are not actually satisfied.
- evidence: "Assumes: FAFF-1568 has merged before this build starts…"; "Assumes: FAFF-1500 … has merged before this build starts"; methodology critique: "FAFF-1568 has no spec of its own yet… Suggested action: confirm that shape when FAFF-1568 is prepped, not at build start" and "check that FAFF-1553 is linked as blocking FAFF-1500".
- predicted_consequence: the build starts against a base where the attribution file shape or the collated finding shape differs from what `record` step 4 and the `ReviewRecord` verdict block assume, forcing a mid-build spec revision of the record schema and its examples.
- spec_anchor: assumptions
- remediation: revise-spec — convert the two assumptions into explicit blocked-by links (FAFF-1568, FAFF-1500, transitively FAFF-1553) so the sequencing is machine-visible, and move the FAFF-1568 shape confirmation to prep as the critique recommends.

### minor: the follow-up "Build-side reviewer attribution" exists only as spec text, not as a ticket
- claim: The critique flags that the follow-up has no ticket; the spec repeats it under Follow-up tickets but nothing files it, so the build-side half of reviewer attribution (reading FAFF-1568's attribution file in build run directories) has no owner and can be silently dropped.
- evidence: Methodology critique, "Workstream fit": "The spec's follow-up 'Build-side reviewer attribution' has no ticket… Suggested action: file it in the same project, related to FAFF-1568"; spec "Follow-up tickets" lists it without a ticket id.
- predicted_consequence: not separately stated (the build's own review verdict keeps no reviewer attribution, and no ticket exists to ever add it).
- spec_anchor: follow-up-tickets
- remediation: revise-spec — file the ticket (or name its id) before build.

### minor: the unprobed `.faff/runs/` modules are a known integration risk carried only as a failure mode
- claim: The critique recommended extending the probe to the ~ten unlisted modules before committing to the build; prep extended it by three (`budget check`, `park-history`, `drain-filter`) and stopped. The remaining modules (audit, run-summary, events, bundle, commissaire, evidence, spec-review-*) are covered only by a failure-mode paragraph, and the regression test asserts only the probed commands — so a mishap in an unprobed module surfaces during the build, not before it.
- evidence: "The review run directory" probe table and its "Not probed" note; "Failure modes" first bullet; critique "Integration risk": "extend the probe to those modules now, a short check before committing to the build".
- predicted_consequence: the build discovers a ledger-less-directory regression in one of the unprobed modules mid-slice, turning a sized one-to-three-day ticket into an unplanned fix in someone else's module.
- spec_anchor: the-review-run-directory
- remediation: revise-spec — either complete the probe at prep and fold the results into the table, or widen the regression-test DONE item to sweep all modules that list `.faff/runs/`.

No other methodology objection: the critique's sizing judgement (keep capture and record whole; settle the test-results punt before build) is already honoured by the spec, and the two splits to FAFF-1567/1568 leave one coherent shippable increment.
