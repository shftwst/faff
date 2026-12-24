## Adversarial findings — openai/deepseek/deepseek-v4-flash-0731 (chain[1], host: config)

## Refutation — architectural

### major: `adr.record: false` skips contradiction-detection on a false premise — opting out of future writes does not erase an existing in-tree log

- claim: Gate 3's skip-if-opted-out rule is keyed to a predicate (`adr.record != false`) that says nothing about the thing it conditions on (the existence of in-tree ADRs). A repo can carry a live, populated `docs/adr` log and *then* opt out of future recording; the spec's justification — "there are no in-tree ADRs to reconcile against" — is only valid for a repo that *never* had ADRs, which is exactly the wrong population to assume given the motivating bug (a repo that silently stopped recording).
- evidence: §6, "reconcile-when-opted-out — Chosen: uniform split keyed off `adr.record`; contradiction-detection (Gate 3) skipped when `adr.record: false`" with the assert "there are no ADRs in the tree to pass against"; the opt-out is explicitly framed in the spec as a team *future* decision ("a team that keeps ADRs elsewhere"), not a guarantee of empty history.
- predicted_consequence: first migration case (existing repo moves ADRs out-of-tree via `adr.record: false`) — the new decision is written out-of-tree, the old in-tree ADR log continues to exist in the PR's archive. A new decision contradicts a live, old in-tree ADR: the reconcile path does not run, no super-session/flag/prompt is emitted, and the repo ships in-tree one ADR and an off-tree contradictory record — both logically `live. No fail-mode check can catch it (all failures/modes focused on *not-recording* paths).
- spec_anchor: design-decision-uniform-gate-split-reconcile-when-opted-out

### major: the "non-destructive" rationale covers the branch file but not the intent-comment — recording made unconditional also means unconditionally writing to a side-surface

- claim: The core argument — "an identified significant decision is materialised on the default path because recording is append-only, ships in the PR, reviewable and revertible" — only characterises the ADR **file**. The recording predicate defaults gate 1 (**prep intent-emission**) through **also** — `record=true` guarantees an `## ADR promotion intent` comment *on the tracker*, an external mutable surface that is not redeemed with the PR. The spec's two-record surface (intent comment + file) has a one-sided non-destructive-ness story; the intent write is merge-unrelated and irreversible — has no natural rollback-braces. Today the legacy `mode == off` suppressed that write as well; the split makes both unconditional-commented write of the intent side a constant byproduct, even before any build verifies the file or PR.
- claim: the rationale is a close call between two surfaces.
- spec_anchor: `1-why-problem-and-principles` ("Selling an ADR is append-only, ships inside the PR ... " while the lineage for Gate 1 runs in §3 — "Gate 1 prep tail — intent-comment emission keyed to the `adr.record` predicate").
- predicted_protence: any fleet that runs prep often on spec-heavy issues will fill tracker histories with intent comments at a rate regulated by no presence gate and no reversibility — a predicted noise/side-effect debt that a later onboarding (who only wants resist the *soil-reverting* file) has to clean from an outlet the ADR workflow cannot share.
- severity: major

### minor: ignored legacy `adr.mode: surface` silently changes supersystem behaviour to `offer` — a clean break for `off` but an behavioural regression for the gentler value

- claim: The clean-break says a leftover `adr.mode` "cannot be read, no warning, no auto-map; a leftover value (incl. `off`) is a no-op" and defaults `adr.supersession` to `offer`. That implicitly reads the **historical defaults** totally — but a repo that explicitly had set `adr.mode: surface` had no design to `offer`, and the post-migration behaviour is *different* and *followed by admite assistant strong requests* — a silent processing change for a previous deliberately gentler setting.
- evidence: spec §3 table "adr.supersession ∈ {surface, offer} (default `offer`, preserving today's supersession behaviour)" + §5 scenario `adr.supersession: surface → route "surface" — flag only, no supersede preface hm*' — but with the deprecated setting ignored, the only road to surface-claden state is deliberately setting the *new* key.
- predicted_consequence: the self-describing "preserving today's supersession behaviour" is saved for the default path — not for actual legacy configs holding `surface` — those layer whisper new prompts from the admit-gate after a quiet config migration. Not a destructive-superseding bug, but a silent loop-behavior upgrade with no deprecation warning to capture.
- spec_anchor: `design-decision-migration-back-compat-for-existing-adapter`
