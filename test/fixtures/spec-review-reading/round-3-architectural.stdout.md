## Adversarial findings — openai/z-ai/glm-5.3-flash (chain[0], host: config)

## Refutation — architectural

### minor: the second-opinion expectation is keyed to a hardcoded skill-name literal, not to the skill's actual shape
- claim: `record` decides whether a pass requires a completed second opinion by string-matching the reviewer skill against `faffter-dark-adversarial-review` ("with or without the faff: prefix"). This bakes one install's slot configuration into command logic. Any other configured review skill that *does* run a second opinion (a forked or renamed slot skill, a differently-composed `slots.review`) is classified `not-configured`, and its passes are recorded with no second opinion and no refusal — the record then understates what ran, silently, with no error anywhere.
- evidence: Record step 4 ("IF reviewer skill is faffter-dark-adversarial-review … ELSE status = not-configured") and the design decision "Should the record command refuse a pass with no completed second opinion?", whose chosen predicate is the skill name.
- predicted_consequence: the first adopter or refactor that changes `slots.review` to an equivalent skill with a second-opinion part gets records saying `not-configured` for reviews that did run one; fixing it requires editing a name literal inside `review.ts`, i.e. a spec-level change, not a build-time choice.
- spec_anchor: record

### observation: the review run directory's name embeds the first capture's head sha and goes stale on every re-capture
- claim: the directory is named `review-<timestamp>-<first 12 hex of head_sha>` at creation, but re-captures into the same directory happen precisely because HEAD moved (fix commits). The name permanently names a commit the directory no longer describes, and `record_id` (derived from that name) is what the committed record and the PR block cite.
- evidence: Vocabulary, "Review run directory"; Record step 8 prints `record_id` from the run directory name.
- predicted_consequence: not separately stated — cosmetic/misleading identifier only; the record's own `change.head_sha` is authoritative.
- spec_anchor: vocabulary

### observation: `requirements_note` tells the reviewer to judge against "the pull request text", which does not exist at review time
- claim: the fixed note directs passes 1 and 4 to judge against "the pull request text, the linked ticket if any, and the commit messages", but the standalone review runs before the PR is opened — the `next` steps put PR creation after `record`. The reviewer is pointed at a document that is written later, from the record this procedure produces.
- evidence: "Standard review inputs" table and the `requirements_note` fixed text; the Overview sequence (review → record → "push, put pr_block in the pull request text").
- predicted_consequence: not separately stated — the reviewer falls back to ticket and commit messages in practice; the note's first-listed source is vacuous on every run.
- spec_anchor: standard-review-inputs

### observation: capture depends on a bash script in a sibling skill directory, a cross-skill path coupling
- claim: `review.ts` resolves the base by locating `<faff skill dir>/../faff-graft/remote-diff-base.sh` — a filesystem-layout assumption between two skills that the spec itself notes varies by install shape (it discusses marketplace copies elsewhere). The spec does handle the failure (refuse if missing), so this is a fragility note, not a defect.
- evidence: Capture step 2; Out-of-scope row on the adopter marketplace copy.
- predicted_consequence: not separately stated — a refused capture with a clear message on unusual installs.
- spec_anchor: capture

### observation: placing the review-record schema inside the evidence-v0.4 schema tree couples a non-evidence record to the evidence versioning cycle
- claim: the record is explicitly "not a Commissaire record" and not an anchor document, yet it lives in `contracts/evidence-v0.4/schema/` with a `V04_PAIRS` row and a byte-for-byte mirror, so any future evidence schema version bump must decide what happens to a record schema that is not evidence.
- evidence: the decision "Where the record schema lives", tagged `(ratified: human)` — the placement is settled; this notes only the coupling it carries forward.
- predicted_consequence: per the tagged decision, settled; the first evidence version bump forces a placement decision for this file.
- spec_anchor: where-the-record-schema-lives
