---
name: faffter-noon-spec-review
description: "Default L1-L3 spec_review slot: one architectural, infosec, methodology and QA checklist pass over a freshly rated spec; emit a founded spec-review verdict."
judgement_seam: spec-verdict
user-invocable: false
---

# faffter-noon-spec-review

Default L1-L3 `spec_review`: challenge approach, safety, scope and verifiability before code. Prep invokes it after rating and before Todo, validates and routes the verdict.

Walk selected lenses and emit a founded verdict. Apply kernel **Acceptance assessment** in QA; return the facts alongside the verdict. Scope conflicts and workflow-only DONE items need `revise`.

> When standalone, Read the sibling `faff/references/kernel.md` (the shared kernel) first, then `faff/references/autonomous.md` and `faff/references/methodology.md` (the lanes it consumes) — together they hold the shared rules and the fixed contracts. This recap is non-normative; the gateway kernel wins.

## Inputs

Use the rated spec, repository architecture, configured ADR directory and attached methodology critique. Prep selects the lenses. At L1-L3, infosec and QA always fire. An absent selection or uncertain surface runs all four. The consumer can skip only confidently safe, low-risk lenses. L4 adversarial mode uses its own occupant.

## The four lenses (single-pass checklist)

| Lens | Asks | Source it draws on |
|---|---|---|
| `architectural` | Is the design sound? Does it fit the system? Is there a simpler/cheaper design? Are cross-slice decisions ADR-worthy and consistent with existing ADRs? | The spec body + repo architecture + configured ADR directory. |
| `infosec` | What is the threat surface? authz/authn, secrets handling, blast radius. | A **generic** security checklist — no learned per-repo threat prior. |
| `methodology` | Right-sized? Right increment? Worth doing now? | **Consumes** the attached `## Methodology critique`. It never re-derives value/scope/risk. |
| `QA` | Is it *verifiable*? Can we tell when it is done and right? A `## Scenarios` unit whose check is a repository test file passing is unverifiable by the code-blind holdout (it cannot read or run one) — raise it, routing the verdict to `revise` so the author restates it observably and moves the test-file check to its own DONE item. A `## Scenarios` unit with no observable `Then` (and no `MUST` or comparator) cannot be judged code-blind, and a holdout-marked one is also hidden from the builder, so it checks nothing — raise it, naming the unit, so the verdict routes to `revise`. | The spec's scenarios / DONE criteria. |

Severities are `blocker` / `major` / `minor`. Emit at most one objection per lens (the lens's worst finding); a lens with no finding contributes none.

**Object only to what must change before build.** Any objection turns `approve` into `revise`, so these are not objections: a choice the builder settles during the build without a new decision, a test any decent suite adds anyway, a threat that needs a careless implementation the spec never asks for, and another lens's point restated in yours. A spec with nothing else gets `approve`.

For each objection give `lens`, `severity`, `claim` (what is wrong), `evidence` (the clause or file) and `predicted_consequence` (the checkable outcome if shipped). If you cannot name a concrete consequence, use `"not separately stated"`. Include a section anchor when possible.

- spec_anchor: the heading slug of the spec section this objection attacks. Derive it from the heading's raw markdown line (drop the leading hash marks and surrounding whitespace, strip nothing else): lowercase; replace every run of characters outside a-z0-9 with a single hyphen; trim leading and trailing hyphens. Omit the field entirely if you cannot name one section. Worked examples: `### Aggregation — carry the anchor` → `aggregation-carry-the-anchor`; `### Phase 2 — (revised)` → `phase-2-revised`; ``### The `spec_anchor` field`` → `the-spec-anchor-field`.

Enrichment leaves the roll-up unchanged. Legacy `{lens, severity}` objections still validate.

**Methodology.** Without an attached critique, note the gap and emit no methodology objection. For missing dependency links or ordering metadata in a sound slice use `remediation: revise-spec`. For an unsound increment use `reslice`. Keep the severity. Methodology blockers go to plot.

## The verdict roll-up (severity → verdict)

Use this producer's severity map. Keep every emitted objection, including the blocker that drives the verdict.

| Findings | Verdict |
|---|---|
| None | `approve` |
| Architectural or methodology blocker | `reject-approach` |
| Infosec blocker | `needs-human` |
| QA blocker, or only major/minor findings | `revise` |

Only `approve` has zero objections. Prep uses `faff spec-review route` to select prep or plot from lens, severity and remediation.

## Output (the contract artifact)

Emit exactly one `faff-contract:spec-review-verdict` block. See `faff contract spec-review-verdict --describe` for canonical semantics.

```faff-contract:spec-review-verdict
{ "verdict": "approve", "objections": [] }
```

A founded non-approve example, including the enrichment fields:

```faff-contract:spec-review-verdict
{ "verdict": "reject-approach", "objections": [ { "lens": "architectural", "severity": "blocker", "claim": "the loop cannot terminate", "evidence": "How, step 3", "predicted_consequence": "hangs on empty --dir", "spec_anchor": "the-gate-verdict-seam" } ] }
```
