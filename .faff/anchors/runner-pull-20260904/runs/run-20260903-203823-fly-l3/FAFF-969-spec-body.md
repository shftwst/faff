# Spec — FAFF-969: Split `adr.mode` — make ADR recording unconditional, dial only supersession

> Spec: faffter-dark-nlspec · 2026-09-03 · autonomous · claude-code/unknown · confidence: high · build-tier: complex. Attached by faff-prep (autonomous, L3 refresh). Provenance + confidence retained below.

This is a lite/nlspec design spec for **FAFF-969**, addressed to the build agent that will edit faff's own skill prose (`plugin/skills/faff-prep/SKILL.md`, `plugin/skills/faff-graft/SKILL.md`) and the ADR CLI (`plugin/skills/faff/bin/lib/adr.js`, `plugin/skills/faff/bin/lib/config.js`). It is a config-semantics redesign, not a mechanical edit: the load-bearing decisions are architectural. The four architectural/product calls this spec previously left open have now been **settled by a human resolution on the tracker** (see the refresh annotation below); this refresh folds them in as `Chosen:` and re-rates to `high`.

## Refresh annotation (2026-09-03, autonomous L3)

Refreshed from the prior `confidence: medium` spec after a human **`## Human resolution`** comment (2026-09-03T04:57) closed all four open Punts. The design approach is unchanged — the resolution *closes* the open calls, it does not challenge any settled decision — so this is a safe in-place refresh, not a re-architecture. Changes folded in:

1. **Config surface (was Punt → Chosen):** rename to a new key **`adr.supersession ∈ {surface, offer}`** (default `offer`, preserving today's supersession behaviour) and **deprecate `adr.mode`**. The name now describes exactly what it controls (supersession aggressiveness only).
2. **Out-of-tree opt-out (was Punt → Chosen):** an explicit boolean **`adr.record: false`** (default `true`) in the writable `adr` namespace. `config check` must not trip the ADR-docs-path-writable assertion when `adr.record: false`.
3. **Legacy `adr.mode` migration (was Punt → Chosen):** **ignore the key entirely** — no deprecation warning, no auto-map. A leftover `adr.mode` (any value, incl. `off`) is a no-op: recording defaults on, supersession defaults to `offer`. Clean break.
4. **Uniform gate-split + reconcile-when-opted-out (was Punt → Chosen):** **uniform split** across all three prose gates (Gate 1 prep intent-emit, Gate 2 graft materialise, Gate 3 reconcile), each keying off the **`adr.record`** predicate rather than `adr.mode != off`. When `adr.record: false`, **skip contradiction-detection** (Gate 3) — there are no in-tree ADRs to reconcile against.

**FAFF-968 coupling — updated fact.** FAFF-968 has since **merged (PR #830)**, so FAFF-969 now lands **second** in the (formerly concurrent) collision group. The serialisation mandate is discharged by a plain rebase: rebase FAFF-969 on the merged FAFF-968 and reconcile the Step 4b gate to the single merged predicate `record_enabled AND (intent-from-comment OR spec-body-fallback)`, then re-run `adr --selftest`. No concurrent-build coordination remains.

## Already shipped against this surface

Related Done work that built the machinery this spec refactors (context, not superseding — none of it records unconditionally, which is the gap FAFF-969 closes):

- **FAFF-16** — ADRs (the durable cross-slice decision record). The base feature.
- **FAFF-196** — the `adr` body-producer slot (`faffter-noon-adr`). Out of scope here.
- **FAFF-197 / FAFF-198 / FAFF-199** — ADR status lifecycle + supersession, the L3 offer-on-contradiction path, and the L4 loop-authored two-tier authority + admit gate. These built the supersession behaviour FAFF-969 keeps a dial for; the autonomous auto-supersede hard floor originates here and is unchanged.
- **FAFF-546** — the Proposed→Accepted path.
- **FAFF-768** — config-resolve the ADR doc root (`resolveAdrDocsPath` / `tracking.adr_docs_path`).
- **FAFF-968** — ADR promotion git-only intent channel (**merged, PR #830**): adds the spec-body intent fallback FAFF-969's merged Step 4b gate composes with. Its edits to faff-graft Step 4b and the `adr.js` 419–462 cluster are now on `main`; FAFF-969 rebases on them.

The motivating failure (`run-20260902-011341-lights-out`: two decisions identified, zero recorded) is live and unaddressed by any Done ticket, so the premise holds and prep proceeds.

## 1. WHY — Problem and Principles

**The load-bearing model.** `adr.mode` today is one switch wired to two unrelated decisions: (1) *should this build record an identified decision at all* (`off` vs everything else), and (2) *how aggressively should a new ADR reconcile against existing ones* (`surface` vs `offer`). Recording an ADR is append-only, ships inside the PR, and is reviewable and revertible like any other diff — it is not destructive. Auto-supersession (autonomously flipping a live ADR to superseded) is the one nearly-destructive move, and it already carries its own hard floor (loop-provenance + `faff adr admit` two-gate). Binding *recording* to the same off-switch as *supersession* is a category error: it lets a build silently drop decision history.

**Problem statement.** Because `off` gates recording and reconcile together, a repo that only wanted to soften supersession — or that never consciously chose anything — can silently record nothing: run `run-20260902-011341-lights-out` identified two significant decisions and materialised zero ADRs. This spec splits the two concerns so recording becomes an unconditional part of the build whenever a significant decision is identified, while the supersession dial (and only that) survives.

**Design principles** (each would cause rejection of an otherwise-valid implementation):

**Recording is non-destructive, so it is never gated behind a destructiveness dial.** An identified significant decision is materialised on the default path; the only way to not record in-tree is the separate, explicit, visible `adr.record: false` control — never a side effect of the supersession setting.

**The autonomous auto-supersede hard floor is unchanged.** Whatever the config surface becomes, autonomous runs still never auto-supersede except the one carved-out case (loop-provenance old ADR + `faff adr admit` returns `admit`). `adrOfferRoute` must keep returning `auto_supersede: false` unconditionally.

**`adrOfferRoute` stays PURE.** It decides, it never writes; it never returns `"supersede"`. The split must not smuggle side effects or I/O into the decision table.

**Opting out of in-tree recording is a deliberate, visible choice, not a side effect.** The only legitimate reason to suppress recording is a team that keeps ADRs elsewhere (docs repo, wiki, out of tree). That opt-out is the explicit `adr.record: false` boolean — visible in config, never reachable by accident.

**FAFF-968 shared-region coupling is now a rebase, not a concurrency constraint.** FAFF-968 merged (PR #830); FAFF-969 lands second and rebases on it, reconciling the merged Step 4b gate. No serialised collision-group build remains.

**Reference context** (the exact loci this spec governs):

| Locus | File | Language | Relevance |
|---|---|---|---|
| Gate 1 — prep tail step | `plugin/skills/faff-prep/SKILL.md` ~line 410 | skill prose | Currently "Resolve `mode := faff config get adr.mode` (default `offer`). If `off` → skip." Decides whether prep emits the `## ADR promotion intent` tracker comment. Rekeyed to the `adr.record` predicate. |
| Gate 2 — graft Step 4b materialisation | `plugin/skills/faff-graft/SKILL.md` line 247 | skill prose | "If `faff config get adr.mode` ≠ `off` **and** the issue carries an `## ADR promotion intent` comment … materialise." Rekeyed to `adr.record`; merged with FAFF-968's spec-body fallback. |
| Gate 3 — graft Step 4b/3b supersession + contradiction-detection | `plugin/skills/faff-graft/SKILL.md` lines 252 & 262 | skill prose | 3b header "runs unless `adr.mode: off`"; line 262 "No intent comment, or `adr.mode: off` → skip." Rekeyed: `adr.supersession` now selects only surface vs offer; `adr.record: false` skips contradiction-detection. |
| Gate 4 — CLI pure decision-table | `plugin/skills/faff/bin/lib/adr.js` `adrOfferRoute` lines 449–462 | JavaScript | `if (mode === "off") return { route: "skip-detection", … }`; otherwise routes no-conflict / surface / offer / autonomous-record. Pure; unit-tested via `adr --selftest` (adr.js:766–777). Input narrowed to the `adr.supersession` domain; `skip-detection` re-homed onto the `adr.record` predicate. |
| Config default + namespace | `plugin/skills/faff/bin/lib/config.js` lines 103, 137–141, 945 | JavaScript | `"adr.mode": "offer"` default (103) becomes `"adr.supersession": "offer"` + `"adr.record": true`; `adr` is a writable namespace (945), so `faff config set adr.<k>` already works. |
| Config-check writable assertion | `plugin/skills/faff/bin/lib/config.js` `config check` (~1391) | JavaScript | Asserts the ADR docs path is writable. Must be carved out when `adr.record: false` (no in-tree recording → no writable-path requirement). |
| ADR location resolver | `plugin/skills/faff/bin/lib/config.js` `resolveAdrDocsPath` (653) | JavaScript | Honours `tracking.adr_docs_path`; default `docs/adr`. Unchanged by the opt-out (the opt-out is the explicit boolean, not a location sentinel). |

**Scope statement.** This is a config-API + gate-semantics change confined to the ADR promotion path across faff-prep (intent capture) and faff-graft (materialisation); it does not touch the ADR body author (`faffter-noon-adr`) or the decisions-register channel.

## 2. OUT OF SCOPE

- **Auto-classifying decision significance.** Prep still surfaces only decisions the spec already frames as significant (`**Chosen:**` architecturally-significant); v1 does not learn to classify. *Extension point:* the candidate-selection step in `faff-prep/SKILL.md` ADR-promotion step 2.
- **The ADR body author / Nygard content.** Stays with the `adr` slot (`faffter-noon-adr`). *Extension point:* `slots.adr`.
- **The admit-gate / hard-floor internals.** `faff adr admit`, the drift challenge, the thrash ratchet (`adr.thrash_max`/`adr.thrash_window`), and `faff contract adr-admission` semantics are unchanged. *Extension point:* graft Step 4b sub-step 3b and `adr.js` admit path.
- **The decisions-register channel (Step 4c).** Out of scope. *Extension point:* `faff-graft/SKILL.md` Step 4c.
- **FAFF-968's own change (git-only intent channel).** Merged already; this spec only reconciles the merged gate shape where the two overlap. *Extension point:* FAFF-968 (PR #830).

## 3. WHAT — Vocabulary, Types, and Interfaces

**Vocabulary.**

| Term | Definition |
|---|---|
| Recording | Materialising an identified significant decision as an ADR file on the feature branch (append-only, ships in the PR). |
| Supersession | Linking a new ADR as superseding a live one via `faff adr supersede` (state-changing on the old ADR). |
| Reconcile / contradiction-detection | The `detect_contradictions` seam that finds live ADRs the new one contradicts, feeding the supersession route. |
| Supersession dial | The retained knob `adr.supersession ∈ {surface, offer}` — `surface` (flag only) vs `offer` (prompt / admit-gated auto-supersede). |
| Recording opt-out | The explicit boolean `adr.record: false` (default `true`) that suppresses in-tree recording for teams keeping ADRs elsewhere. |
| Recording-enabled | Derived predicate: `adr.record != false`. Replaces the `≠ off` recording test at gates 1 & 2. |

**Design decision — config surface shape. Chosen:** introduce **`adr.supersession ∈ {surface, offer}`** (default `offer`) and **deprecate `adr.mode`**. Rationale: the legacy name `mode` bundled two concerns; `supersession` describes exactly what the retained dial controls. `adr` is already a writable namespace (config.js:945), so `faff config get/set adr.supersession` works with no namespace change; the config.js:103 default flips from `"adr.mode": "offer"` to `"adr.supersession": "offer"`.

**Design decision — opt-out spelling for out-of-tree ADRs. Chosen:** an explicit named boolean **`adr.record: false`** (default `true`) in the writable `adr` namespace. Rationale: unmistakably a deliberate opt-out; cannot be reached by accident (unlike a location sentinel, which the WHY argues reproduces the silent-drop bug). `config check` must **not** trip the ADR-docs-path-writable assertion when `adr.record: false` — there is no in-tree recording to require a writable path (config.js:~1391 carve-out).

**Design decision — migration / back-compat for existing `adr.mode`. Chosen:** **ignore the `adr.mode` key entirely** — no deprecation warning, no auto-map. A leftover `adr.mode` (any value, including `off`) is a **no-op**: recording defaults on (`adr.record: true`), supersession defaults to `offer` (`adr.supersession: offer`). Rationale: the WHY argues a historical `off` is usually not a deliberate out-of-tree decision, so auto-mapping it would preserve the exact silent-drop failure. A team that genuinely wants gentle supersession or out-of-tree recording re-sets the new keys. Clean break.

**Design decision — recording becomes unconditional on the default path. Chosen:** gates 1 and 2 stop gating recording on `off`; on the default config (`adr.record: true`) a significant identified decision is always recorded — the `off`-based suppression is replaced by the recording-enabled predicate.

**Design decision — uniform gate split + reconcile-when-opted-out. Chosen:** apply a **uniform split** across all three prose gates (Gate 1 prep intent-emit, Gate 2 graft materialise, Gate 3 reconcile). Each rekeys off the `adr.record` predicate rather than `adr.mode != off`. When `adr.record: false`, **skip contradiction-detection** (Gate 3) — there are no in-tree ADRs to reconcile against. When `adr.record: true`, the `adr.supersession` value selects only *how* reconcile behaves (`surface` vs `offer`), never *whether* recording happens.

**Design decision — `adrOfferRoute` shape post-split. Chosen:** `adrOfferRoute` stays pure and keeps the `no-conflict` / `surface` / `offer` / autonomous-`record` routing with `auto_supersede: false` always (hard floor). Its input that currently reads `mode: "off"|"surface"|"offer"` is narrowed to the `adr.supersession` domain (`surface`|`offer`); the `skip-detection` route is re-homed onto the `adr.record` predicate (detection-disabled when `adr.record: false`).

**Design decision — merged Step 4b gate with FAFF-968. Chosen:** FAFF-968 (merged, PR #830) added a spec-body fallback for intent (read `## ADR promotion intent` from the shipping spec body when no tracker comment exists). The post-both-fixes gate at `faff-graft/SKILL.md` line 247 is one merged predicate:

```
record_enabled AND (intent_from_comment OR intent_from_spec_body_fallback)
```

and line 262's skip clause becomes:

```
No intent (neither comment nor spec-body), OR recording opted out (adr.record: false) → skip
```

FAFF-969 lands second, rebases on merged FAFF-968, reconciles this single predicate, and re-runs `adr --selftest`.

**Design decision — keep and extend `adr --selftest`. Chosen:** the existing `adrOfferRoute` selftest coverage (adr.js:766–777) is retained and extended to assert the post-split routing (no legacy `off` skip on the default path, hard floor still holds, `adr.record: false` opt-out path routed as detection-disabled).

**Assumes:** FAFF-968 is **merged (PR #830)** and its Step 4b spec-body-fallback + `adr.js` 419–462 edits are on `main`. *Validation:* before starting, confirm FAFF-968 is merged and rebase FAFF-969 on it; reconcile the merged Step 4b predicate above and re-run `adr --selftest`. (This replaces the prior "FAFF-968 is Todo → serialise as a collision group" assumption, which the human resolution superseded with the merge fact.)

## 4. HOW — Behavior

**Approach (design-level, not line edits).** The change is a de-multiplexing: one switch that today answers two questions becomes (a) a recording-enabled predicate derived from `adr.record`, and (b) the `adr.supersession` dial. The recording predicate governs gates 1 and 2; the dial governs gate 3's reconcile behaviour and feeds gate 4's pure route. On the default config, `adr.record` is `true`, so a significant decision is always materialised — the history-drop failure mode is closed by construction.

```
PROCEDURE adr_recording_and_supersession(config, decision_identified):
  1. recording_enabled := (config.adr.record != false)            # default true
  2. supersession := config.adr.supersession OR "offer"           # surface | offer, default offer
     # a leftover config.adr.mode is IGNORED entirely (no read, no map)
  3. IF decision_identified AND recording_enabled:
     a. prep: emit `## ADR promotion intent` (Gate 1), appetite grading unchanged
     b. graft: materialise the ADR on the feature branch (Gate 2)
     c. graft: run reconcile/contradiction-detection driven by `supersession` (Gate 3)
        - route via adrOfferRoute (Gate 4) — pure; auto_supersede always false
  4. IF NOT recording_enabled:                                    # adr.record: false
     a. do not write in-tree (ADRs live elsewhere)
     b. skip contradiction-detection (Gate 3) — nothing in-tree to reconcile against
```

**FAFF-968 rebase (must appear in the build steps).** FAFF-968 is merged (PR #830). Rebase FAFF-969 on `main`, reconcile the merged Step 4b gate to `record_enabled AND (intent-from-comment OR spec-body-fallback)`, then re-run `adr --selftest` and the marker/gate checks before merge.

**Anti-pattern:** re-introducing an `off`-style value on the `adr.supersession` dial that also suppresses recording. Why: that re-couples the two concerns this spec exists to separate.

**Anti-pattern:** reading or auto-mapping a legacy `adr.mode` value. Why: the migration decision is a clean break — `adr.mode` is a no-op; mapping a historical `off` would reproduce the silent-history-drop bug.

**Anti-pattern:** defaulting `adr.record` to anything but `true`, or making it inferable from location. Why: the opt-out must be deliberate and visible; an accidental opt-out reproduces the silent-drop bug.

**Failure modes.**

- **The failure:** `adr.record` defaults to `false` or is reachable by accident (e.g. inferred from an empty docs-path). **How you'd know:** a default-config build that identifies a significant decision produces no ADR; the new selftest assertion for "records on default path" fails. **What it means:** the opt-out predicate must be explicit-only (`adr.record != false`).
- **The failure:** a legacy `adr.mode: off` still suppresses recording (migration not a clean break). **How you'd know:** a repo carrying `adr.mode: off` records nothing on the default path. **What it means:** `adr.mode` must be fully ignored — no read path.
- **The failure:** the merged Step 4b gate is applied without rebasing on FAFF-968, dropping the spec-body fallback. **How you'd know:** intent-from-spec-body no longer materialises. **What it means:** rebase on merged FAFF-968 first, then reconcile the single predicate; re-run both selftests.
- **The failure:** `config check` trips the ADR-docs-path-writable assertion under `adr.record: false`. **How you'd know:** a valid opt-out config fails `config check`. **What it means:** the writable assertion needs the `adr.record: false` carve-out.

## 5. Scenarios

```
Given a repo on the default config (adr.record: true, adr.supersession: offer) and a spec with a
      significant `**Chosen:**` decision
When faff-prep runs the ADR promotion tail step and faff-graft materialises
Then an `## ADR promotion intent` is emitted and an ADR file ships in the PR
     (recording is NOT suppressed by any supersession setting)
```

```
Given a repo with adr.record: false and a significant decision identified
When faff-graft reaches Step 4b
Then no ADR is written in-tree AND contradiction-detection (Gate 3) is skipped
```

```
Given a leftover adr.mode: off in the config (and no adr.record / adr.supersession set)
When the ADR path runs
Then adr.mode is ignored: recording happens (adr.record defaults true) and supersession is offer
```

```
Given a new ADR whose `## Decision` contradicts a live ADR, in an autonomous run at full appetite
When adrOfferRoute is consulted
Then it returns route "record" with record_for_wtf true and auto_supersede false
     (the hard floor holds regardless of the supersession dial)
```

```
Given adr.supersession: surface and an interactive run with a contradicting live ADR
When adrOfferRoute is consulted
Then it returns route "surface" with offer_supersede false (flag only, no supersede prompt)
```

- The `adr --selftest` suite MUST still pass and MUST include at least one assertion that the default path records (no legacy `off`/`skip` on the default path), one that `adr.record: false` routes as detection-disabled, and one that the autonomous hard floor (`auto_supersede === false`) holds post-split.

## 6. Design Decision Rationale

**Should recording stay coupled to the supersession switch?** Coupling silently drops append-only, PR-reviewable history (observed in `run-20260902-011341-lights-out`). **Chosen:** split — recording unconditional on the default path; only supersession keeps a dial.

**How should the config surface express the split?** **Chosen:** new key `adr.supersession ∈ {surface, offer}` (default `offer`), deprecate `adr.mode`. Naming clarity over churn; `adr` is already a writable namespace.

**How should out-of-tree teams opt out?** **Chosen:** explicit boolean `adr.record: false` (default `true`); `config check` carve-out so it does not trip the writable assertion.

**What happens to existing `adr.mode` configs?** **Chosen:** ignore entirely — no warning, no auto-map. Clean break; a leftover `adr.mode` is a no-op.

**Do all three gates split identically, and does reconcile run under opt-out?** **Chosen:** uniform split keyed off `adr.record`; contradiction-detection (Gate 3) skipped when `adr.record: false`.

**Does `adrOfferRoute` change contract?** **Chosen:** stays pure; keeps routing + `auto_supersede: false` hard floor; `mode` input narrowed to the `adr.supersession` domain; `skip-detection` re-homed onto the `adr.record` predicate.

**What is the merged Step 4b gate with FAFF-968?** **Chosen:** `record_enabled AND (intent-from-comment OR spec-body-fallback)`, reconciled by rebasing FAFF-969 on merged FAFF-968 (PR #830).

## 7. Open Questions and Assumptions

**Open Questions (Punts).** None — all four prior Punts were closed by the human resolution (2026-09-03T04:57) and are recorded as `Chosen:` in §3 / §6 above.

**Assumptions.**

- **FAFF-968 merged (PR #830).** Its Step 4b spec-body-fallback + `adr.js` 419–462 edits are on `main`. *Validate:* confirm FAFF-968 merged, rebase FAFF-969 on it, reconcile the merged Step 4b predicate, re-run `adr --selftest`.

## 8. DONE — Definition of Done

### From WHY
- [ ] On the default config (`adr.record: true`), a build that identifies a significant decision records an ADR in the PR — recording is no longer suppressed by any supersession setting.

### From WHAT (config surface)
- [ ] `adr.supersession ∈ {surface, offer}` (default `offer`) is implemented; `faff config get/set adr.supersession` works; the default preserves today's supersession behaviour.
- [ ] `adr.mode` is deprecated and **ignored** — no read path, no warning, no auto-map; a leftover value (incl. `off`) is a no-op.
- [ ] `adr.record` boolean (default `true`) exists in the writable `adr` namespace; `adr.record: false` is the explicit, deliberate opt-out and cannot be reached by accident.
- [ ] `config check` passes under `adr.record: false` (the ADR-docs-path-writable assertion is carved out for the opt-out).

### From HOW (gate behaviour)
- [ ] Gate 1 (`faff-prep/SKILL.md` ADR tail step): intent-comment emission keys off `adr.record` (records-enabled), not `adr.mode == off`; autonomous appetite grading unchanged.
- [ ] Gate 2 (`faff-graft/SKILL.md` line 247): materialisation precondition uses the recording-enabled predicate.
- [ ] Gate 3 (`faff-graft/SKILL.md` lines 252 & 262): `adr.supersession` selects only reconcile behaviour (`surface` vs `offer`); contradiction-detection is skipped when `adr.record: false`; the skip clause reads "no intent (neither comment nor spec-body) OR `adr.record: false`".
- [ ] Merged Step 4b gate is exactly `record_enabled AND (intent-from-comment OR spec-body-fallback)`, applied after rebasing FAFF-969 on merged FAFF-968 (PR #830).

### From WHAT/HOW (CLI decision table)
- [ ] Gate 4 (`adr.js` `adrOfferRoute`): remains pure (no writes, never returns `"supersede"`), keeps `no-conflict`/`surface`/`offer`/autonomous-`record` routing, returns `auto_supersede: false` in every branch, input narrowed to the `adr.supersession` domain, `skip-detection` re-homed onto `adr.record`.
- [ ] `adr --selftest` retains the existing routing assertions and adds: default-path records (no legacy `off` skip), `adr.record: false` routes detection-disabled, autonomous hard floor holds.

### From coordination
- [ ] The PR names the FAFF-968 rebase (PR #830 merged) and the reconciled merged Step 4b predicate.

**Integration smoke test.**

```
PROCEDURE smoke():
  1. On default config (adr.record: true), run prep on an issue whose spec has a significant
     `**Chosen:**` decision → assert an `## ADR promotion intent` comment is written
  2. Run graft → assert an ADR file is materialised on the feature branch (recording happened)
  3. Set adr.record: false → assert no ADR written and contradiction-detection skipped, and
     `faff config check` still passes
  4. Run `faff adr --selftest` → assert all routing assertions pass, including the new
     default-path-records, opt-out-detection-disabled, and hard-floor assertions
```

confidence: high

```faff-contract:spec-readiness
{ "confidence": "high",
  "decisions": [ { "marker": "chosen" }, { "marker": "chosen" }, { "marker": "chosen" }, { "marker": "chosen" }, { "marker": "chosen" }, { "marker": "chosen" }, { "marker": "chosen" }, { "marker": "chosen" }, { "marker": "assumes" } ] }
```

---
*Refreshed by faff-prep (autonomous L3, run `run-20260903-074200-fly-l3`). Supersedes the prior `confidence: medium` spec above by folding the human resolution and re-rating to `high`. The spec-review gate did not complete within the orchestrator turn budget this drain — see the hold notice below; the spec is attached and held (not yet build-admitted).*