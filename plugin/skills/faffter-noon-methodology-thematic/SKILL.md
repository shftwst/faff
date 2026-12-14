---
name: faffter-noon-methodology-thematic
description: "Default `methodology` lens (`thematic`) — opinion-free analysis that reflects the tracker topology: ordering by unlock value, gating on decision closure, composing the shared structural/topology floor (cycle + ghost-project detection). The zero-config baseline every pass uses. Runs as a configured slot, not the user `/` menu."
user-invocable: false
judgement_seam: ordering
---

# faffter-noon-methodology-thematic

Default `slots.methodology`: `faffter-noon-methodology-thematic`. Derive answers from tracker topology and stated facts, without value, risk, right-sizing or outcome opinions.

Compose the structural floor from gateway → **The `methodology` slot** for cycle and ghost-project detection.

## Core ordering rule

Rank by issue or ancestor priority, then `unlock_counts`, then oldest creation. Pipe `{issues: [active IDs], live_edges: [[issue, blocker]], roots: [ranked IDs]}` to `faff planning-graph --unlock`. Add `--cycles` when checking the same graph.

## Outputs

Answer the caller's requested named capability from graph facts. The required/optional outputs, caller mapping and standard envelope are fixed in gateway → **The `methodology` slot**.

Leave optional `issue-critique` unanswered: per-issue right-sizing/workstream/risk critique requires an opinionated lens. This is contract-valid; `/faff-prep` omits `## Methodology critique`.

### `pick-ordering`

Apply the core ordering rule.

When the caller supplies `prd-distance` under a resolved target PRD in an L4 drain (gateway → **Standard envelope → Optional input `prd-distance`**):

1. Partition into contiguous human-priority bands. Never cross a band boundary.
2. Within each band, stable-sort matched issues by `rank = min class_rank` among entries whose `container` slug-matches the issue's container. Lower rank goes first.
3. No match or `rank == 0` (met) is neutral: leave those issues in their existing positions. For equal non-neutral ranks, retain core-rule order (unlock value, then creation).

Distance is primary across classes within a band. With no map, skip composition and return byte-identical core-rule output.

### `promotion-readiness`

**Promote** an issue (mark ready) when ALL hold:
1. Blockers clear (all declared blockers are Done)
2. Concrete deliverable (not vague, not "investigate")
3. Real spec exists (tracker comment or `docs/specs/` — never description alone)
4. No unresolved architectural questions (no open `**Punt:**` markers that would block build)
5. No false `**Assumes:**` entries (the assumption actually holds in current state)

**Demote** when:
- Repeat-parked: 3+ parks with same root-cause class in 21 days → demote to Backlog, apply `faff label add` with the resolved `parked` name
- Challenged spec: post-spec comment raises unresolved challenge → back to needs-prep
- Stale spec: codebase drift invalidates approach → back to needs-refresh

### `ticket-shaping`

Propose tickets from the `intake` discovery brief (`faffter-noon-intake`) and live tracker graph. The orchestrator creates them; this output never writes the tracker. Use stated capabilities and dependencies without value or right-sizing opinions.

| Brief | Proposal |
|---|---|
| Greenfield | One workstream/container per stated capability, named verbatim; within each, tickets needed for `First slice`. Apply the core ordering rule using stated `Dependencies` for unlock value and creation/sequence order where priorities are unset. If multiple capabilities and the tracker supports it, propose a top-level initiative/project. |
| Single item, `unitary` | One ticket from `Item`, in the workstream named by `area`. |
| Single item, `possibly-splittable` | Two tickets named for the two concerns, linked by the stated relationship. Never force an unflagged split. |

Each ticket has a plain-English source-derived title (no invented codes), brief-seeded description, container/workstream, declared blocker/blocked-by links from `Dependencies`, and `Backlog` status. Carry relevant `Open questions` into its description for `/faff-prep`.

With `shape-level`, shape only the requested level from the node-scoped sub-brief; `/faff-plot` owns descent and stopping:

| Level | Children to propose |
|---|---|
| `initiative` | One initiative per named top-level outcome/capability group, with verbatim names. |
| `project` | Projects/workstreams under the supplied initiative's brief slice. |
| `epic` | Only epics needed for the supplied project's first usable slice, with dependency-derived blocker links. Do not enumerate leaves. |

Keep the same Backlog status and brief-seeded descriptions. For a branch the sub-brief cannot concretely support, emit no children and report "needs more discovery". For thin briefs, propose fewer, larger tickets and surface missing facts instead of inventing work. Without `shape-level`, use the single-level behaviour above for `/faff-jot`.

### `backlog-diagnostics`

Always run the gateway's structural floor. Return cycles and ghost-project pointers for routing. Apply only unambiguous mechanical fixes allowed by the caller's mode and appetite (below). Log each change and reason. When in doubt, skip the finding.

| Finding | Evidence and action |
|---|---|
| Dependency cycle | Show each witness and name all other members. Strip only a clearly defensive edge A → B where A's spec does not use B's output. Log the cycle, edge and rationale. |
| Ghost-project pointer | Compare names in specs and descriptions with the live tracker MCP list of projects, initiatives and milestones. Ignore exact matches. Flag absent names. Only repoint and log a move for one clear near match. |
| Repeat-park | For active IDs in `repeat_parked`, show cause and count. Demote only Todo to Backlog at `medium` or above, tag `faff-parked` via the sanctioned state transition and log the demotion. |
| Orphaned + repeat-parked | Intersect orphaned-by-cascade with `repeat_parked`. Ask whether still wanted. Only a human may cancel. |
| Splittable spec | Inspect only specs already flagged stale or challenged. Surface two independent ticket-sized concerns and recommend a manual split or re-prep. In automated mode log only. Never auto-split. |

For repeat-parks run `faff park-history --now <currentDate>` per gateway executable resolution, using the system `currentDate`. Use its sorted `repeat_parked` IDs directly and `counts` by issue and root-cause class. The command owns `window_days` and `threshold`. The `routing_adaptor` (default `faffidavit-routing`) assigns the gateway's shared classes. Surface exit 2 (missing or invalid date, malformed parks block). Never recount or guess.

#### Chain gaps

Inspect implementation advice in discoverable specs of active tickets (Todo, In Progress, In Review). For each required work unit, search the active graph. Skip unitary specs, work covered by the current PR or an actionable next ticket, illustrations and explicitly unticketed future work.

| Sub-type | Cue | Match to rule out | If missing |
|---|---|---|---|
| Sub-ticket | Umbrella lists deliverables by PR, phase, step or action | Child coverage below | One child per missing deliverable under the umbrella |
| Upstream | “Blocked by”, “needs X first”, “assumes Y has shipped” | Tracked blocker or upstream title/description matching the prerequisite | New prerequisite blocks the active ticket |
| Downstream | “Subsequent PR”, “after this”, “leaves X for later” | Linked follow-up or matching title | Active ticket blocks the new follow-up |
| Peer | Parallel consumer, integration or refactor needed for usefulness | Matching sibling or peer in the workstream | Sibling under the same parent or workstream |

For sub-ticket gaps count enumerated deliverables `E` and coverage `C` (children in **any** state plus merged PRs directly referencing the parent ID). Flag only when `E > C` **and** no child is active.

Report the active ticket, sub-type, spec line, referenced work and remainder. Include child and PR coverage for sub-ticket gaps. Surface only for unclear actions, targets or deliverables. Offer to file the missing children or gap issue with the indicated relationship. When automated, log surface-only findings.

Tidy owns filing. This opinion-free lens surfaces at `low` and `medium`. At `high` or `full`, automated creation requires Tidy's `may-file` plan and dedup. Create one Backlog ticket per missing unit with a title from its spec line, the referenced prose and source back-link. Log each created ID, sub-type, spec line and relationship target.

#### Output

For findings, render `### Structural diagnostics` via `rendering_adaptor`. Group by kind with counts, ticket IDs and short titles, evidence and action taken or recommended. Diagram cycles (bracket for ≤3 edges, box for 4+ or branching), preserving edge direction and explaining each dependency.

### `standup-digest`

Surface, in order:
1. **Recently shipped** — completed in last 24-48h + what each just unblocked. Float newly-unblocked issues to the top of recommendations.
2. **Today's focus** — top N ready issues by `pick-ordering`. Recommend the one that unlocks the most downstream value (live edges only — gateway → **Satisfied blockers — edges to terminal work**).
3. **Heads up** — structural problems that would bite today: repeat-parks, chain gaps (with sub-type), orphaned+repeat-parked, approaching deadlines.
4. **Queues** — build queue + prep queue counts.

Render: every issue gets tracker ID + plain-English gloss + unlock-chain consequence when non-trivial. Tables for queue summaries, prose for focus. Concise — a brief, not a report.

### `horizon-assignment`

| Horizon | Tracker state |
|---|---|
| Now | In Progress or actively being built |
| Next | Todo, blockers clear or nearly clear, spec exists |
| Later | Backlog, or blocked by Now/Next work; satisfied edges do not count as blockers |

Use `pick-ordering` within each horizon. Surface ghost-project pointers, structural gaps (initiative with no Next project), unfireable trigger gates, stalled Now projects (In Progress with no commits for 14+ days), and parked issues with unmet unpark conditions. Render an ASCII initiative → project → issue chain with gaps marked inline.

### `build-queue`

**Admission:** the two build-ready verdicts enter; every other routing verdict routes out (canonical semantics: `faff contract automation-routing --describe`).

**Ordering:** use `pick-ordering`, including optional **`prd-distance`** under a resolved target PRD: head for the sibling PRDR nearest a `met` DoD within human-priority bands, byte-identical when absent. Order independents directly; serialise collision-group members, with the lead issue fixing group position. Admission and serialisation use live blocker edges only; satisfied edges never serialise (gateway → **Satisfied blockers — edges to terminal work**).

**Conflict analysis:** partition admitted work into parallel-safe independents and collision groups serialised within, parallel across groups. Use `faff-beep-boop` → **Conflict analysis** as the canonical heuristic home; do **not** recap it.

**Wave structure:** After each wave drains, re-check for newly unlocked work, narrow-prep unblocked candidates, re-assemble the queue. Continue until drained or budget hit.

### `run-termination-policy`

Optional (gateway → **The `methodology` slot**). Return the CLI's `structural-default` ordered ladder as `{test, verdict}` rungs:

| test | verdict |
|---|---|
| non-convergence | escalate |
| budget-narrow | continue |
| budget-stop | run-complete |
| value-inflection | run-complete |
| work-remaining | continue |
| clean-complete | run-complete |

The orchestrator passes it to `faff run-done --policy`. The CLI alone decides run-end; this output is read-only and never writes the tracker. Unanswered uses this same built-in default.

The CLI applies its fixed safety floor first: `budget-escalate`, `undispatched-ledger` at drain, and `product-incomplete`. A lens may reorder or soften non-floor rungs but can never override or weaken that floor. This lens uses graph/process facts and the exact ladder above.

### `crank-up-set`

**Optional** (gateway → **The `methodology` slot**). From **not-automation-eligible** issues, dependency graph, each `faff next --if-eligible` hypothetical transition and appetite, return ranked **crank-up-sets**: coherent batches for human approval. Unanswered ⇒ wtf/tidy use the flat On-hold list. Read-only; never mutate eligibility.

**Slice algorithm:**

1. **Roots.** Filter the not-eligible set to issues with ≥1 not-eligible dependent (downstream runway), ranked by the core ordering rule (priority → chainable unlock value). Apply a **min unlock-value threshold ≥2** (mirrors the value-chains render gate) — a lone not-eligible leaf (unlocks 0) is omitted in favour of a root with runway.
2. **Depth.** Walk transitive dependents in dependency order; admit a dependent `D` into the slice **iff** `D` is not-eligible **and** all `D`'s blockers are already in the slice (no outside blocker; a satisfied blocker — gateway → **Satisfied blockers — edges to terminal work** — is neither in the slice nor an outside blocker, so it never excludes `D`).
3. **Stop per branch at the first frontier:** (a) **branch point** — `D` has an outside (non-slice) blocker → exclude, mark `"fans out — separate proposal"`; (b) **risk spike** — `D`'s reversibility tier flips to higher-risk; (c) **value plateau** — `D` unlocks 0 **and** is not spec-ready.
4. **Annotate.** Each member carries its `faff next --if-eligible` badge (would-build / would-need-prep / would-still-need-decision); each set carries a one-line **hypothetical-verdict distribution** (e.g. "2 would-build, 1 would-need-prep") + any deferred-with-reason members.
5. **Shared member.** When a member sits in two roots' slices, the **highest-priority root claims it**; the other marks it `"shared with <root>"` (deterministic; avoids double-cranking in render).

**Output:** a ranked list of `{root, ordered slice-members, stop-reason, hypothetical-verdict distribution, prep-needed members, deferred notes}`.

**Appetite** tunes depth (low = solo safe roots; medium/high = multi-member slices; full = deepest runway) — it never cranks up (that is `/faff-tidy`'s human-gated batch crank-up).

### `prdr-author`

**Optional** (gateway → **The `methodology` slot**). From an initiative/project container and `{outcome, child_specs, target}`, author one **`AuthoredPrdr`**, provenance `loop`, status `Proposed`. Use **graph + container facts**, never value/risk opinions: the target-scaled DoD requires every child epic delivered and the container's stated outcome criteria met.

**Derivation (graph + container facts only):**

1. **Resolve the target** — `explicit > inherited > methodology-default`; the methodology-default is **finished** when unset. The target sets the DoD's ambition band.
2. **Re-read first (manual-authoritative).** Read the container's current DoD and any human edits **before** authoring; **never clobber** a human-set DoD — fill/default only the unset parts (gateway → **Manual changes are authoritative (`prdr-author`)**).
3. **Author the fields** from `{outcome, child_specs}`, scaled to the target:
   - `definition_of_done` — **thin-MVP** target ⇒ the first-slice children + the outcome's minimal criterion; **finished** target ⇒ all children delivered + the outcome's full stated criteria. Structural, child-derived — no value judgement about *which* children matter.
   - `decision` + `scope` — the delegated end this container commits to, named from the outcome prose; scope = the container's child set.
   - For `prd_goals`, cite each declared PRD goal the DoD covers, preserving complete goal names from the container's PRD or ancestor.
4. **Confidence + fail-safe.** Thin outcome prose / no child specs ⇒ low confidence ⇒ emit a **thin DoD flagged needs-human**, never a vacuous one (the L4 caller must never self-define a vacuous DoD).
5. Write one `Proposed` record with `faff prdr new "<decision>" --container <c> --prd-goals '<cited goals JSON array>' --provenance loop --status Proposed`. Return `AuthoredPrdr {decision, definition_of_done, container, prd_goal, provenance: "loop", status: "Proposed"}` and confidence. The saved record carries the full `prd_goals` array. The caller handles admission and tracker writes. Without a container or with `--no-prdr`, the human authors the DoD.

**Appetite** changes ambition framing only: lower favours the thin end of the target band, higher the full end. Admission belongs to the caller's level; never self-Accept (L4 runner's gated act or human L3 ratification).

### `yagni-judge`

**Optional** (gateway → **The `methodology` slot**; **Phase 1** of **Upper-gate (YAGNI) two-phase arbitration** in the gateway). From `AuthoredPrdr`, PRD and optional grounding, propose whether the PRDR serves a real PRD goal **without exceeding it**. Use **graph + PRD facts**, never value/risk opinions:

- `serves_goal` — does the PRDR's `prd_goal` name a real PRD goal *and* does its `decision`/`definition_of_done` materially advance that goal (not merely cite it)? Graph/text trace, not taste.
- `within_scope` — does the DoD cover **only declared PRD goals** (`V ⊆ D`), or does it add capability the PRD never asked for (structural over-reach)? Covering *several* declared goals in one functional MVP is in-scope, not gold-plating; only capability outside the declared goal set is over-reach. Grounding, when present, sharpens this (domain norms) but is never required.
- `verdict` — `admit` when both hold; `reject` otherwise, with a one-line `reason`.

**Output:** `{serves_goal, within_scope, verdict: admit|reject, reason}` for `faff prdr yagni --proposal …`. **Propose, never admit** (`faff prdr admit` owns admission); the adversarial-review slot challenges in Phase 2. Never write the tracker. Unanswered leaves no proposal, so the caller uses `faff prdr admit`'s fail-safe upper default: conservative reject.

**Appetite** changes `within_scope` strictness only (lower permissive, higher tighter), never admission; conservative-reject-on-doubt arbitration belongs to the CLI.

### `rehome-set`

Optional. Return an empty rehome-set: no proposed containers, membership map, coherence edges or leave-loose reasoning. Outcome-led grouping requires an opinion this graph-derived lens does not supply. Empty/unanswered means the caller reports no grouping opinion and writes nothing (gateway → **The `methodology` slot**).

## Appetite integration

The thematic lens respects appetite but has limited agency by design:

| | low | medium | high (default) | full |
|---|---|---|---|---|
| Diagnostics | Surface only | Surface + auto-demote repeat-parks | Surface + auto-demote + chain-gap auto-create | Surface + act on all (auto-create, auto-demote, report splittables) |
| Ordering | Core rule, no overrides | Core rule, no overrides | Core rule, no overrides | Core rule, no overrides |
| Spec format | Enforce markers | Enforce markers | Enforce markers | Enforce markers |

Gateway → **Appetite for destruction** → **Topology-write authority** governs tracker **topology** (reparent / convert / rehome). This opinion-free lens stays surface-only: reflect existing graph topology, never restructure it. The dial's reversibility and human-curated-structure floors bind here too.
