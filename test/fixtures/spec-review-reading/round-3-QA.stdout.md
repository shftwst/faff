## Adversarial findings — openai/z-ai/glm-5.3-flash (chain[0], host: config)

## Refutation — QA

### minor: the capture-side subject-mismatch refusal is a named edge case with no DONE item and no scenario
- claim: The Edge cases section states "Capture refuses a mismatched subject on re-capture", but neither "From what" nor "From how (edge cases)" lists it, and no Given/When/Then covers it. The record-side counterpart ("record needs `--subject` when more than one exists") has both a DONE item and edge-case listing; the capture side has neither. A builder reading only the DONE lists can ship a capture that accepts a mismatched `--subject` on re-capture, silently mixing two review subjects' rounds in one run directory — exactly the collision the edge-case section says the refusal prevents.
- evidence: `### Edge cases` bullet "Two subject directories in one run directory"; `### From how (edge cases)` (four items, none about subject mismatch); no scenario in `## Scenarios` exercises re-capture with a different `--subject`.
- spec_anchor: edge-cases

### minor: the `pr_block` findings-count buckets are not defined against the collated finding shape
- claim: `pr_block` prints "Findings: <count> (<n> fixed, <n> refuted, <n> open-risk, <n> open)", but the spec never states how a finding in "the finding shape of the collated review-verdict.json" maps to those four buckets, nor what `record` prints for a finding whose disposition field is none of the four. The single `pr_block` scenario uses a pass verdict and cannot distinguish two builders who implement different bucketing (e.g. counting by `disposition` vs. by round outcome), so the printed block — the artifact that travels to the pull request — has no unique expected output for a multi-round verdict.
- evidence: `### Record` step 8 and the `pr_block` template; the happy-path scenario asserts only that the pass case's values appear in backticks, not the count logic.
- predicted_consequence: two conforming builds produce different `pr_block` findings lines for the same verdict fixture, and both pass every named scenario and DONE item; the disagreement is only visible in FAFF-1567's CI report later.
- spec_anchor: record

### observation: several named edge-case behaviours have DONE items but no scenario
- claim: Per the ratified precedent that a decidable DONE item does not need a 1:1 scenario, these are taste-level, not defects: successful capture with `--base REF` (the non-default-base edge case is only a refusal-adjacent note), detached HEAD (`branch` null), the `.faff/anchors/` refusal, re-capture refusal after a settled terminal verdict ("the review is settled"), `record` refusal on a git-ignored record path, `record` refusal on a pre-existing record, `record` with status `not-configured`, `record` for a needs-human signal, and the git-diff-configuration invariance MUST. Each has a pass/fail line in the DONE lists, so each is decidable; a decent test suite would add them anyway.
- evidence: `### From how`, `### From how (edge cases)`, the MUST line after the holdout scenarios.
- predicted_consequence: not separately stated
- spec_anchor: done

### observation: the 200-character cut in `pr_block` sanitisation has no boundary check
- claim: The sanitisation DONE item says every record value is "cut to 200 characters, stripped of control characters, line breaks and backticks", but the only sanitisation scenario tests the backtick case; a value at exactly 200 and 201 characters is an untested boundary. A decent test suite would add it; the DONE line itself is decidable.
- evidence: `### From how` item "Every record value in `pr_block` is cut to 200 characters…"; holdout scenario covers only backtick removal.
- predicted_consequence: not separately stated
- spec_anchor: scenarios
