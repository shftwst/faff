---
name: faffter-dark-methodology-agile-delivery
description: "Agile-delivery methodology slot: answer backlog/build requests using seven delivery principles, right-sizing, value/risk order and surfaced dependencies."
user-invocable: false
judgement_seam: grouping
---

# faffter-dark-methodology-agile-delivery

Agile delivery methodology lens. Fills the `methodology` slot and answers requests for backlog/build outputs through seven delivery principles — diagnosing problems, explaining them in plain English, and recommending fixes. Surface-only at low/medium appetite — no autonomous tracker mutations.

Configure in `.faff/config.yaml`:

```yaml
slots:
  methodology: faffter-dark-methodology-agile-delivery
```

## Outputs

Answer each named output in the table below. The gateway's **The `methodology` slot** defines required outputs and the standard envelope. Return the requested answer and principle-grounded findings.

Every request supplies relevant issues, state, sequencing, workstream grouping and dependency graph. Return structured findings `(principle violated, diagnosis, recommended action)` and banner `Methodology: faffter-dark-methodology-agile-delivery` for the caller to display. The envelope's `Methodology: <name>` uses this skill's name, never a nickname.

How the principles map onto the outputs:

| Output | Principles applied |
|---|---|
| `ticket-shaping` | 1 (outcome-named workstreams, not the brief's literal capability names), 4 (right-sized — split a capability that's too big, merge always-together items), 6 (surface deps as explicit blocker links), 2 + 7 (sequence the proposed tickets by value × risk) |
| `pick-ordering` / `build-queue` | 2 (value × risk, sharpened to incremental end-user value), 7 (risk-aware) — override the thematic default's priority+unlock when materially different; **re-home a value stream's gating chain into that stream's order** (see **Re-homing gating chains into the stream they gate**) |
| `promotion-readiness` | 4 (right-sized), 6 (surfaced deps) |
| `backlog-diagnostics` | Composes the structural floor from gateway → **The `methodology` slot**, then adds principle findings: 1 (outcome-named), 4, 5 (cohesive), 6, plus the **thematic-project** structural-category finding (a project grouped by a capability / layer / theme, not an outcome — see **Converting a thematic project to outcome-led**), plus the **loose-accumulation** finding (project-less Backlog tickets forming a groupable cluster → recommend the rehoming pass — see **Proposing outcome-led groupings for loose work**) |
| `standup-digest` | 3 (WIP cap — humans only), plus top findings from 1, 5, 6, 7 |
| `horizon-assignment` | 2, 7 to re-sequence within horizons; 1, 5, 6 in the risk view |
| `issue-critique` | per-issue: 4 (right-sized / split / merge), 1 + 5 (workstream fit), 6 (surfaced deps), 7 (risk profile → de-risking spike) |
| `crank-up-set` | **Composes** `faffter-noon-methodology-thematic`'s `crank-up-set` slice algorithm for the graph walk + frontiers, then **re-ranks** the returned sets by 2 (value × risk) and 7 (risk-aware), trimming to the thinnest coherent slice (MVP, principle 4). Does not re-implement the walk. Appetite per-level: low = solo safe roots; full = deepest runway. |
| `prdr-author` | **Composes** the thematic baseline's `prdr-author` field derivation, then **scales the DoD by the agile lens**: 4 (right-sized — the thinnest coherent done-bar for the target, MVP cut over exhaustive coverage), 2 + 7 (value × risk — the DoD's done-criteria are the highest-value increment the target funds, de-risked first). Does not re-author from scratch — composes the thematic fields and re-frames the `definition_of_done` ambition. |
| `yagni-judge` | Proposes the upper-gate Phase-1 `{serves_goal, within_scope, verdict, reason}` through the value lens: 2 + 7 (value × risk — does this PRDR earn its keep for the goals it cites?), 4 (right-sized — MVP cut, so exceeding the **declared PRD goal set** reads as `within_scope: false`; covering *multiple* declared goals in one functional MVP does **not** — that is correct scope, not gold-plating). The agile lens is the natural YAGNI judge (it owns the MVP/bet call). It **proposes, never admits** — the adversarial skeptic challenges it (Phase 2) and `faff prdr yagni` arbitrates conservatively. |
| `rehome-set` | 1 + 5 (outcome-named containers, one outcome each — never a theme/capability/layer bucket), 4 (a cluster too thin to be a deliverable stays loose), 6 (coherence blocker edges proposed explicitly), 2 + 7 (proposals ordered by which grouping unlocks sequencable value first). **Read-only — proposes, never writes** (see **Proposing outcome-led groupings for loose work**). |

The WIP cap (principle 3) applies to `standup-digest` only — never to `build-queue` (autonomous work is unbounded).

**Recursive `ticket-shaping` (`shape-level` supplied by `/faff-plot`).** When a request carries a `shape-level`, apply the same principle lens at the requested altitude, shaping only that node's children:

- `initiative` — outcome-named initiatives (principle 1), not activity buckets.
- `project` — shippable increments under one initiative, sequenced by value × risk (2 + 7); the thinnest viable slice is the first project.
- `epic` — right-sized first-slice epics (principle 4) for one project, hidden dependencies surfaced as explicit blocker links (6).

`/faff-plot` owns the stop rule (first-slice epics, never the leaves below); this skill shapes the level it's asked for. Absent a `shape-level`, the single-level brief→tickets behaviour is unchanged (what `/faff-jot` uses).

**Target-scaled `prdr-author`.** Compose the thematic field derivation (gateway → **The `methodology` slot**; `faffter-noon-methodology-thematic` → `prdr-author`), then scale `definition_of_done` to the **thinnest coherent done-bar the target funds**, highest-value first and de-risked early (4 + 2 + 7), rather than the thematic "all children delivered" sum. **thin-MVP** means minimal shippable outcome; **finished** means the container's full promised value. Cite **every declared PRD goal covered** in the plural `PRD-goals:` set, never just one ancestor goal: a functional MVP is not over-scope. **Author, never admit** (caller's level, gateway → **Authored-PRDR level-scaling**). Re-read human DoD edits first and never clobber them (gateway → **Manual changes are authoritative (`prdr-author`)**). Low confidence yields a thin DoD flagged needs-human, never a vacuous L4 self-definition.

## Re-homing gating chains into the stream they gate

For `pick-ordering` and `build-queue`, take each stream's external prerequisites into its critical path:

1. Use the supplied project/initiative grouping. Where DoD presence is supplied, skip containers without a machine-readable Definition of Done. Otherwise name the container in every finding so the human can correct the boundary.
2. Walk live `blockedBy` edges outward to the deepest actionable unstarted prerequisite. Stop at an external or non-actionable blocker and name the dead end. Leave cycles to the structural floor's `circular-blocked` diagnostic. Never order or reparent through one.
3. Put each external chain member into the earliest stream needing it, deepest first. Preserve `blockedBy` edges. At surface-only appetite show the reordered view. At acting appetite reparent into the stream under gateway **Topology-write authority**: clear chains at `high`, end-to-end at `full`. Human-curated boundaries always require confirmation. Re-read tracker state each pass and leave already-homed blockers in place.
4. Emit a principle-6 finding naming the chain, gated stream, deepest actionable prerequisite and any dead end. Order by the thinnest observable end-user increment across slices, then account for risk (principles 2 and 7). Beep-boop conflict analysis adds concurrency-safe serialisation downstream.

## Cutting non-spine scope out of an MVP (rehome, never delete)

Cut only non-critical, non-blocking members. Both gates must clear:

- The MVP's remaining members can still satisfy its machine-readable DoD (`faff prdr`). Missing DoD: surface only. Keep the human-owned DoD fixed.
- The destination is an outcome-led, DoD-bearing project, existing or proposed (e.g. harden the MVP). A thematic bucket or project-less Backlog cannot receive an MVP cut.

At `low` / `medium`, surface the candidate and home. At `high`, propose both and obtain human confirmation of the DoD judgement before reparenting. At `full`, evaluate the gate and reparent in one pass. Log each move and preserve blocker edges. Human-curated boundaries still require confirmation. Never cancel or delete scope. Re-read membership each pass: an issue already moved out cannot be cut again, and only gating prerequisites move inward.

## Default landing — new work to project-less Backlog

For `ticket-shaping`, place new or unsequenced work, including execution discoveries and methodology-fill tickets, in project-less Backlog. If the brief names one coherent, actionable outcome that can be sequenced now, propose an outcome-named project. Explicit human/plot project creation and greenfield kickoff retain their requested placement. At `low`, recommend placement to the human; at `medium` and above apply the Backlog default. This creation rule never reparents existing tickets.

## Converting a thematic project to outcome-led

In agile `backlog-diagnostics`, flag a capability, layer, technology or thematic grouping using the project name and the spread of member outcomes. A supplied real outcome DoD exempts the project. Otherwise name the project and the observed spread. Explain why its tickets lack one sequencable outcome and offer conversion; renaming alone cannot change their grouping. Preserve the structural cycle and ghost-project diagnostics.

1. Leave Done/Cancelled tickets and their history in place. Map every live ticket to the outcome project it serves, whether the MVP or a follow-up such as hardening. Preserve blocker edges when reparenting.
2. Place each live ticket without an outcome home in plain project-less Backlog for later sequencing. This is the conversion remainder; an MVP cut requires a deliverable home.
3. Only once every live ticket has a destination and the shell is drained may it be retired (completed/closed). Retain the shell and its history; never delete or cancel it. On later passes leave retired shells and rehomed tickets in place.

At `low`, diagnose and offer conversion. At `medium`, recommend it without writes. At `high`, propose the per-ticket plan, Backlog remainder and eventual retirement, acting on clear rehomes and asking about ambiguous destinations. Only `full` retires the drained shell, completing and logging the whole conversion. A deliberately human-curated grouping always needs human confirmation.

## Proposing outcome-led groupings for loose work

**Default landing** deliberately accumulates project-less Backlog work. Given those tickets, their dependency graph and existing projects, `rehome-set` **proposes** outcome-led homes. It is **read-only — proposes, never writes**; application is the caller's human-gated act.

**The proposal procedure:**

1. **Cluster the loose set by shared outcome.** A cluster is a subset of loose tickets that converge on one user-facing or business outcome — the same outcome test **Converting a thematic project to outcome-led** uses, applied forward to un-grouped work.
2. **Name each high-confidence cluster's container by its outcome** (principles 1 + 5) — an outcome statement, never a capability / layer / theme. A thematic bucket in a proposal is the lens's own structural-category error; never propose one. One outcome per container.
3. **Drop clusters too thin to be a deliverable** (principle 4 applied to containers) — a pair of tickets with no sequencable value together stays loose, not a manufactured project.
4. **Propose the coherence blocker edges** that make each grouping sequencable (principle 6): the `blockedBy` edges internal to the cluster, emitted as proposals, never written. An edge that would create a cycle against the live graph is omitted and noted in findings.
5. **Order the proposals** by which grouping unlocks sequencable value first (principles 2 + 7).
6. **Name every remaining loose ticket in the leave-loose set** with a one-line reason. A ticket may also be proposed for membership in an *existing* project whose outcome it matches (existing projects are an input for exactly this) — still a proposal, never a write.

**Completeness — nothing silently omitted.** Every input loose ticket appears **exactly once** across proposal memberships and the leave-loose set.

**Conservative bias.** Prefer loose tickets to wrong groups: application is cheap but reversal needs manual reassignment (project assignment cannot be nulled, only moved). A genuinely independent ticket with no outcome home belongs in leave-loose. Propose **only high-confidence groupings**; when uncertain, leave loose and explain.

**Loose-accumulation diagnostic** (a `backlog-diagnostics` finding). When `backlog-diagnostics` runs and the lens detects ≥1 groupable cluster among the project-less Backlog tickets (a judgement call — no count threshold), surface a finding that names the cluster members (tracker id + gloss) and the candidate outcome, and recommends running the rehoming pass. The don't-nag rule applies (a repeat finding surfaces at most once). Additive over the structural/topology floor. Diagnosis template (the three-part educational shape):
> _"[N] project-less Backlog tickets include a groupable cluster — [id: gloss, …] converge on the outcome '[candidate outcome]'. Loose work doesn't get sequenced, so this value sits un-orderable. Run the rehoming pass to propose an outcome-led home for it (and confirm the rest is deliberately loose)."_

**Appetite** changes proposal **breadth and confidence threshold only, never write authority**. `low`: clearest single grouping, tightest bar. `full`: widest defensible set, looser but still high confidence. **Every** level makes zero tracker writes. No qualifying cluster is valid: empty proposals, all tickets in leave-loose; caller reports no grouping opinion and writes nothing.

## The seven principles

Each principle gives its rule, rationale, tracker violation shape and a diagnosis template. Rendering sub-skills fill bracketed `[placeholder]` values.

### Principle 1: Outcome-named workstreams, not activity-named

Name initiatives, projects, milestones and epics for their user or business outcome, such as faster onboarding. Categories, activities, sprints, quarters, teams and technology layers mix unrelated priorities and give tickets no common outcome to sequence.

**Diagnosis template.** _"Workstream '[name]' is activity-named. This makes sequencing inside it meaningless — there's no shared outcome these tickets share. Consider regrouping them by outcome: which user-facing change does each one belong to?"_

### Principle 2: Sequence by value x risk, not by ticket order

Order by value per unit of work, risk and dependencies. Ship the earliest observable end-user increment across layers. A stream's external prerequisites belong in its order (see **Re-homing gating chains into the stream they gate**).

Flag a cleanup ahead of a value-unlocking chain, a risky integration left until last or a quick win buried under months of prep when this materially changes delivery order. Noisy tracker priority, stakeholder pressure and ticket age do not establish the value order.

**PRD-distance composition (`pick-ordering` / `build-queue`).** When the caller supplies the optional `prd-distance` map (an L4 drain under a resolved target PRD — gateway → **Standard envelope → Optional input `prd-distance`**), the agile lens folds PRD-completion distance into this value×risk sequencing as a **within-band** signal: among same-priority-band independents, weight `class_rank` (nearer the parent PRD = sooner) *alongside* value×risk×unlock, so a drain heads for the sibling PRDR closest to a `met` DoD rather than taking queue order. An issue whose container slug-matches no entry, or matches only `met` (rank 0), is neutral — its value×risk position stands. **Two floor rules bind (never negotiable):** distance never reorders across a human-priority band, and **input absent ⇒ ordering byte-identical** to the map-unaware lens (no PRD in scope → nothing to fold). Distance composes with the re-home fold (**Re-homing gating chains into the stream they gate**), never replaces it.

**Diagnosis template.** _"Current sequencing would ship value at week N. Value-aware sequencing (ISSUE-A -> ISSUE-B -> ISSUE-C first) would ship value at week M. The blocker is that ISSUE-X (currently first) creates no shipped value on its own — it unlocks the same downstream as ISSUE-A, but ISSUE-A also ships standalone value."_

### Principle 3: WIP cap (humans only — autonomous work is unbounded)

Cap each human at three issues they are actively building. Flag more than three, or a new pull at three. Context switching slows delivery. A PR awaiting review is queued for attention and excluded from the builder's WIP. Autonomous work runs in isolated contexts and has no WIP cap.

**Diagnosis template.** _"WIP at N (cap 3). Flow > throughput. Finish ISSUE-X or ISSUE-Y before pulling new work. Recommending [next item] only after one in-flight item ships."_

Surfaced by `/faff-wtf`. Never surfaced by `/faff-beep-boop`.

### Principle 4: Right-sized tickets

Size a ticket for one to three days of work. Split larger tickets, including those with two independent concerns each viable at that size. Flag a one-sentence spec with no deliverable as vague. Merge smaller tickets only if they always ship together. Right-sizing exposes progress and makes sequencing and burn-down meaningful.

**Diagnosis template.** _"ISSUE-X looks too big — its spec covers [concern A] and [concern B], which are independent. Splitting into two tickets gives honest sequencing and lets [concern A] ship without waiting on [concern B]."_

### Principle 5: Cohesive workstreams

A workstream has one outcome. Flag mixed outcomes or catch-all extras around a primary outcome. They create competing sequencing orders and completion criteria.

**Diagnosis template.** _"Workstream '[name]' contains [outcome A] and [outcome B]. These have different sequencing inside the workstream and different completion criteria. Consider splitting."_

### Principle 6: Surface dependencies

Record load-bearing dependencies as tracker blocker links. Flag an unlinked spec reference to another ticket by ID or paraphrase, including an external workstream dependency. Without the edge, automation can pull an issue before its prerequisite is ready.

**Diagnosis template.** _"ISSUE-X's spec references ISSUE-Y's output but there's no blocker link. If the dep is real, link it (so automation can sequence honestly); if not, the reference in the spec should go away."_

**Gating-chain finding (re-homing).** When a value stream is `blockedBy` work outside it, name the chain as part of re-homing it into the stream's order: _"ISSUE-X gates stream '[name]' via [chain]; sequenced as part of the stream so it can complete (deepest actionable: ISSUE-Z[; dead-ends at ISSUE-W: [reason]])."_ See **Re-homing gating chains into the stream they gate**.

### Principle 7: Risk-aware sequencing

Sequence novel integrations, unfamiliar approaches and external dependencies early or put a spike first. Flag the risks left late and plans with no de-risking work. Identifying uncertainty early gives time to correct estimates before committing.

**Diagnosis template.** _"Initiative '[name]' sequences ISSUE-Z (a new [integration / approach / external dep]) last. If ISSUE-Z surprises, the surprise lands at the worst time. Consider pulling it forward, or splitting a small de-risking spike before committing to the full ISSUE-Z scope."_

When a stream's gating chain is re-homed (see **Re-homing gating chains into the stream they gate**), keep this risk-aware ordering across the combined set — a novel prerequisite pulled in deepest-first is exactly the early de-risking this principle wants.

## Tone discipline

Diagnoses are **educational, not preachy**; the user opted in to learn delivery. Every diagnosis follows:

1. **What's there.** Describe the situation factually.
2. **Why it's a problem.** Name the concrete consequence.
3. **What to do about it.** Recommend a specific action.

Never: "You're doing this wrong." / "Best practice is..." / "You should...". Describe the situation and its consequence; the user decides. The methodology is opinionated; the voice is not.

## Appetite integration

This skill reads the suite-wide `appetite` setting from `.faff/config.yaml`. Appetite governs how much this skill acts vs. surfaces.

**Authority over tracker topology is the gateway's dial, not re-derived here.** Reparenting, conversion, gating-chain rehome and default landing use gateway **Appetite for destruction** → **Topology-write authority**. Its table, anti-thrash, legibility-preserver, reversibility floor and DoD ceiling compose with the hard floor and human-curated-structure floor. This section describes the seven-principle use of that authority, without redefining levels.

**low — surface only.**
- All findings are informational. No tracker mutations. No reordering.
- The human reads, decides, acts.
- For a scope cut, name the non-spine issue and its proposed home. For conversion, name the thematic project and proposed conversion.
- Equivalent to "show me what you'd recommend but don't touch anything."

**medium — surface + limited action.**
- Findings are surfaced with recommended actions.
- Chain-gap tickets auto-created (when the gap is unambiguous).
- Build-queue ordering informed by methodology but doesn't override explicit priority.
- No auto-splits, no reprioritisation, no demotions.

**high (default) — surface + act.**
- **Auto-split** oversized tickets (principle 4) — drives the sub-ticket creation and links (the orchestrator lane performs the writes), and logs the action. Never deletes the parent.
- Reorder build queues by value × risk × dependencies when the order differs materially from the thematic baseline. For a thematic conversion, rehome tickets with clear destinations and ask the human to confirm ambiguous homes. Apply the high-appetite rules in **Re-homing gating chains into the stream they gate**, **Cutting non-spine scope out of an MVP (rehome, never delete)** and **Converting a thematic project to outcome-led**.
- **File prerequisite/follow-up tickets** for surfaced dependencies (principle 6) — Backlog.
- **Flag stalled work for demotion** — issues stuck In Progress with no commits for N days get surfaced with a demotion recommendation. At high appetite, the demotion executes (In Progress → Backlog) with a tracker comment explaining why.
- Every action is documented: tracker comment on the affected issue, log entry in `.faff/logs/`.

**full — complete autonomy.**
Everything `high` does, plus:
- **Auto-merge** always-ship-together tickets (principle 4) — combines them into one, links the originals as "merged into", logs the action.
- **Reparent** misplaced tickets — drives the reparent of outcome-misplaced tickets to the workstream where they belong based on outcome alignment (the orchestrator performs the move) (principle 5). (Gating-chain reparent is already a `high`-and-above capability above; `full` extends reparent to outcome-misplacement and owns project formation end-to-end.)
- **Demote without flagging first** — stalled work demotes immediately (In Progress → Backlog) rather than flagging then waiting a cycle.
- Apply the full-appetite scope-cut and thematic-conversion procedures above in one pass.
- **Methodology owns sequencing entirely** — explicit priority is an input signal, not a veto. Value x risk x deps determines the order.
- **Resolve all methodology findings in a single pass** — no "surface now, act next run" cycle. Findings are acted on in the same invocation they're detected.
- Still logs every action. Still never cancels or deletes.

**What no appetite level does:**
- **Lost scope** — cancel or delete an issue/workstream (irreversible; the work ceases to exist). Forbidden at every level, including `full`. This is *not* the same as **rehomed scope** — reparenting a non-critical issue *out* of an MVP into another DoD-bearing home — which **is** permitted under the gate in **Cutting non-spine scope out of an MVP (rehome, never delete)**; cutting scope by rehoming is reversible, deleting it is not.
- Override user-explicit "ask first" rules.
- Skip adversarial review.
- Act without evidence (every action traces to a principle + observable tracker state).

## Rules

- Findings must be grounded in observable tracker state — not speculation about intent or future plans.
- Each finding must name the specific issues/workstreams involved (by tracker ID + descriptive gloss).
- Findings that repeat across runs without human action are surfaced at most once per `/faff-wtf` invocation — don't nag.
- This skill is **additive over the thematic baseline, not a from-scratch replacement of it.** For `backlog-diagnostics` it composes the shared **structural/topology floor** for the mandatory graph floor (cycle + ghost-project detection that feeds the `circular-blocked` / `gap-blocked` routing verdicts — see the gateway → **The `methodology` slot** swap-floor clause), then layers its seven-principle findings on top. It does not re-implement or override the topology floor's graph detection, chain gaps, stale blockers, or dupes.
- At `low` and `medium` appetite, this skill is **read-only** — it never mutates tracker state.
- At `high`, the orchestrator executes and logs the decisions in **Appetite integration**, including ticket creation and status moves. Never move a ticket to Done or Cancelled. Only `full` can retire a drained project shell.
