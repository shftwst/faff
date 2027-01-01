## Adversarial findings — openai/z-ai/glm-5.3-flash (chain[0], host: config)

## Refutation — infosec

### major: the attribution file is treated as helper-derived truth, but nothing establishes who can write it
- claim: `faff review record` copies `provider` and `model` out of `<run_dir>/phase2-attribution/<diff_sha256>.json` into a committed record and presents them in `pr_block` as "(from the review helper)". The review run directory is an ordinary gitignored directory under `.faff/runs/` that the session itself creates and writes; the spec nowhere establishes that only the review helper can write files there, nor binds the file to the helper (no signature, no writer identity, no check that the helper — not the session — produced it). The spec grants authority on the strength of an input without establishing who can write that input. A session that wants a clean record (or an ad hoc reviewer the prose was meant to stop) can hand-write a `status: "completed"` attribution file naming any provider/model, and `record` step 4's refusal check — the one control that makes a pass require a completed second opinion — is satisfied by that same forgeable file. The record then attests a second opinion that may never have run, with the forgery invisible because `declared_fields` deliberately does not list `provider`/`model`.
- evidence: `RECORD Phase2Attribution` ("the shape this spec expects; FAFF-1568 owns it"), `review_record` step 4, `RECORD ReviewRecord` (`declared_fields` lists only the standard model, signal and findings), and the design principle "Say who declared each field", which this field set quietly contradicts.
- predicted_consequence: a committed, PR-visible record attests "Second opinion: `<provider>/<model>` (from the review helper)" for a review whose second opinion never ran; the pass-refusal control in step 4 is bypassed by the same actor the prose rule targets.
- spec_anchor: what-this-spec-needs-from-faff-1568

### major: the record's no-secret constraint rests on a scrub the declared findings path never passes through
- claim: `ReviewRecord` carries the constraint "no field holds a secret: findings text has already passed the evidence writer's secret scrub". But `findings` is explicitly `DECLARED content` — the session supplies it, and `record` step 7 validates it only against the JSON Schema, which cannot detect secrets. The evidence writer's scrub runs when `faff graft settle-review` writes the collated file; a session assembling the record's findings by hand (which "DECLARED" licenses it to do) can paste any string from the diff — a token, a key, an `.env` value — into a finding, and it is committed to the repository under `.faff/reviews/` with no scrub applied anywhere in the specified pipeline. The spec's stated control answers a path (writer-emitted findings) that the spec's own design does not take.
- evidence: `RECORD ReviewRecord` (`findings: List<ReviewFinding> # DECLARED content`, and the CONSTRAINT), `review_record` step 7 (schema validation only), `declared_fields` including `/verdict/findings`.
- predicted_consequence: a secret from the reviewed diff is committed in `review-record.json`, pushed to origin, and rendered into the pull request text via `pr_block`'s findings count context — persistent credential leakage into git history.
- spec_anchor: record-reviewrecord

### observation: the `.faff/reviews/` fingerprint exclusion makes post-review record tampering invisible to the spec's own consistency checks
- claim: the diff and `changeFingerprint` both exclude `.faff/reviews/`, so a commit that rewrites `review-record.json` after the review changes neither the fingerprint nor the diff the reviewer saw; a re-capture plus `record` on the tampered tree passes every refusal in `review_record` (HEAD matches, fingerprint matches, clean tree). The spec declares the general failure mode ("Anyone who can push to the branch can write a record by hand… Tamper evidence is FAFF-1546"), so this is the settled residual risk, but the exclusion specifically means even the spec's own capture/record consistency machinery cannot detect record tampering, not just that no external check does.
- evidence: capture step 5 and `FUNCTION changeFingerprint` ("excluding `.faff/reviews/`"); Failure modes, "The record looks stronger than it is."
- predicted_consequence: not separately stated (the spec already accepts unsigned-record tampering; this notes the exclusion extends the blindness to the spec's own checks).
- spec_anchor: failure-modes

### observation: `--run-dir` is accepted as a filesystem path with only an existence-and-shape check
- claim: `capture --run-dir` and `record --run-dir` take an arbitrary path and accept it if it holds `review-capture.json`; the spec specifies no containment under `.faff/runs/`. A mistyped or hostile path lets the command read/write capture and diff files outside the faff tree. A competent build would resolve and constrain the path, and the actor is the local session, so this is hardening, not a design flaw.
- evidence: Command surface (`[--run-dir DIR]`), capture step 6 ("run_dir must be an existing review run directory holding review-capture.json").
- predicted_consequence: not separately stated.
- spec_anchor: command-surface
