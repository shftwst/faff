---
name: faff-map
description: "Explain the strategic roadmap: outcome initiatives, workstreams, dependency chains and trigger gates. Use for big-picture plans, strategy or roadmap coherence."
judgement_seam: roadmap
---

# Faff — Map (Roadmap)

Synthesise the live tracker roadmap from outcomes through workstreams, dependencies and trigger gates. Tell the human whether the plan joins up; map is read-only.

## Configuration

**Load the kernel first.** From the installed skills directory, batch these Reads where supported: `faff/references/kernel.md` first if absent this turn, then `faff/references/tracker.md` and `faff/references/methodology.md`. Skip `faff/SKILL.md`. Finish clipped or failed reads before acting. Map is interactive-only. Skip `faff/references/autonomous.md`. Its `methodology` slot inherits the gateway ambiently.

**Tracker and terminology.** Resolve availability once: honour `tracking.tracker` and discover the connector before declaring git-only. Infer structure from live nesting, outcomes from descriptions and success metrics, horizons from status, cycle and target date, chains from blocker links. Adopt the tracker's own container and horizon terms; Now/Next/Later is the fallback. Do not seek a methodology document.

**Initiative names.** Use the full name on first reference and in headings. Established tags can stand alone in tables/ASCII; in prose restate the subject (“Initiative B (Platform readiness)”). Never invent grouping codes.

**Synthesis rendering.** Every issue rendered in any phase below uses the synthesis contract (gateway → **Rendering → `rendering_adaptor`**) — tracker ID + plain-English gloss + unlock-chain consequence when non-trivial. The existing ASCII chain diagram (Phase 4), workstream lane (Phase 3), and gate fire-status table (Phase 5) are canonical visual forms per the `rendering_adaptor` slot (default `faffidavit-rendering`) — preserved as-is.

**Methodology lens.** Phase 1 (Now/Next/Later) sequences inside each horizon via the configured `methodology` slot's `pick-ordering` (gateway → **Ordering & judgement delegation**) — map states no ordering of its own; the thematic default supplies priority + chainable unlock value, and an opinionated lens (e.g. `faffter-dark-methodology-agile-delivery`) supplies value × risk × dep-aware order. When an opinionated lens is configured (gateway → **The `methodology` slot**, display convention), Phase 7 (Risks) also gains its findings alongside the structural risks.

**Methodology transport.** Batch `pick-ordering`, `horizon-assignment` and `backlog-diagnostics` once per map pass. Follow **Transport (per-output dispatch grain)** in `faff/references/methodology.md`.

## What it does

**Always pull the whole roadmap fresh** (gateway → **Always pull fresh**): re-fetch every initiative, child project, issue, blocker link and status field on every invocation. Mixed freshness invalidates the shared snapshot and its Phase 4 chain/Phase 5 gate findings. If fetch cost is too high, scope to one initiative, never partial freshness.

Run through these phases in order:

### 1. Pull the live structure

- Re-fetch the tracker's top-level outcome containers (Linear: initiatives; GitHub Projects: projects; Jira: epics or initiatives — autodetect from the available MCP, don't hardcode). For each: name, status, success metric / description.
- For each initiative, fetch its child projects with their status (started/planned/backlog or the tracker's equivalent), description, and target dates.
- For each project, fetch its issues with status, priority, and blocker links (both directions — what blocks me, what I block). Use the gateway's **Ignore cancelled and archived** and **Satisfied blockers — edges to terminal work** batch for visibility and live edges.
- Read `CLAUDE.md` for any consuming-project context that should weight initiatives (current workstream flag, paused initiatives, externally-imposed deadlines).
- Pull recent git activity (last 7-14 days of commits on `main` and active branches, recent merged PRs) to ground "Now" projects against actual movement — a project marked "started" with no recent commits is a finding.

Exclude cancelled, archived or deleted containers at every level. Never fetch their descendants, name them or reconstruct their history. If an initiative describes a Next project with no live counterpart, report the **gap** in Phase 3 and its structural risk in Phase 7.

### 2. Outcome initiatives table

Render one table summarising every active and planned initiative. Include cancelled-but-not-replaced gaps as a separate row only if Phase 4 finds the gap to be load-bearing.

| # | Initiative | Status | Success metric |
|---|---|---|---|
| A | [name] | Active / Planned | [the single sentence success criterion from the tracker] |

Use single-letter tags (A, B, C, …) for shorthand cross-reference in later phases. The full initiative name is always shown in the table and on first reference.

### 3. Workstreams (projects by initiative)

For each initiative, render a Now / Next / Later breakdown. A healthy initiative typically holds ≤3 projects (about one per horizon); treat a materially larger count as a bloat signal for Phase 7, not a hard cap. Include project status, and the issue ids that sit under it.

```
Initiative — [name]

Now    [project name]            [started]   ISSUE-XX, ISSUE-YY, ...
Next   [project name]            [planned]   ISSUE-AA, ISSUE-BB, ...
Later  [project name]            [backlog]   ISSUE-MM, ISSUE-NN, ...
```

Below each initiative's block, ground it in this week's movement with one line: "ISSUE-XX (just merged) belongs here — [one-sentence why]" or "SHF-YY (just parked) sits here".

If an initiative is missing a horizon (no Next, no Later) — call it out as **⚠ Structural gap**: `Next: (no project planned)`. Do not silently render an empty row; the gap is the finding. **Do not reference cancelled or deleted predecessor containers** — they don't exist for this skill (see Phase 1). The gap is "no project here", not "previous project was cancelled". (Phase 4 explores whether the gap is load-bearing.)

**Methodology re-sequencing (when a `methodology` skill is configured).** Within each horizon, invoke the methodology skill for sequencing guidance. Keep horizon assignments; change only their internal order. The synthesis gloss for each item carries the sequencing reasoning when the new order differs materially from the default structural order.

### 4. Dependency chain — does everything join up?

Draw an ASCII chain showing how initiatives feed each other. The chain answers: **if every Now project ships, do the Next gates fire? If every Next project ships, do the Later initiatives unblock?** Draw the chain over the live edges from step 1.

```
          ┌─────────────────────────────────────────┐
          │ Initiative A: [name]                    │
          │ (Now: [project])                        │
          └───────────────┬─────────────────────────┘
                          │ once [success metric] met
                          ▼
          ┌──────────────────────────────────────────┐
          │   Next:  [project]                       │
          │   Later: [project]                       │
          └──────────────────────────────────────────┘
```

Where two initiatives feed a third, draw both inputs converging. Where an initiative has a structural gap (Phase 3), mark the gap inline so the chain visibly breaks at that point. The visual goal: a reader should be able to trace any leaf initiative back to the active work that gates it.

After the diagram, use Phase 7's `dependency_cycles`. If any `members` overlap the chain, write **"No, a dependency cycle breaks the chain: <member IDs>"**. Otherwise choose **"Yes, the chain joins up"**, **"Yes, with N visible discontinuities"** or **"No, Initiative X has no path to its outcome"**.

### 5. Trigger gates and whether they can fire

For every "X → Y" transition implied by the chain, table whether the gate can actually fire. A gate is **fireable** if (a) all upstream work is in flight or shipped and (b) the downstream project actually exists in the tracker. Use only live edges.

| Gate | Who fires it | Currently fireable? | Notes |
|---|---|---|---|
| Now → Next within initiative | initiative-internal | Yes / ⚠ Blocked / Not yet | [one-line context] |
| Initiative X → Initiative Y | cross-initiative dependency | Yes / ⚠ Blocked structurally | [if blocked, name the missing project / spec / decision] |
| Specific parked-on-trigger issue | who unparks it | Yes / ⚠ Blocked on [thing] | [the upstream condition] |

A `⚠ Blocked structurally` gate means the downstream project doesn't exist — usually because a previous project got cancelled and never got replaced. These are the most important findings; surface them prominently.

### 6. Critical path

Render the work in the configured methodology's `pick-ordering` (gateway → **Ordering & judgement delegation**), bucketed by horizon. Lead with the next ~few weeks (concrete issue ids in flight), then the next 1-3 months (the next-horizon projects), then the longer arc. **Do not give time estimates** beyond named horizons — report named horizons (deduced from tracker status / cycles), not weeks-until-X.

```
Now (in flight):
1. Finish [Now project] (Initiative — [name]). Remaining: ISSUE-XX, ISSUE-YY, …
2. Land [Now project] cleanup (Initiative — [name]).
3. [Parallel-OK Now project] runs alongside (Initiative — [name]).

Next horizon:
4. [Initiative] flips to [Next project] when [trigger condition].
5. …

Later horizon:
6. [Initiative] unpacks the collapsed Later project once [precondition].
```

Order via the configured methodology's `pick-ordering` (gateway → **Ordering & judgement delegation**), the same as `/faff-tidy` and `/faff-wtf` — map states no ordering of its own. The thematic default ranks by priority (issue OR ancestor) → chainable unlock value, so issues gating the most downstream work float up.

### 7. Risks the structure surfaces

The output of Phases 1-6 surfaces risks that aren't visible from any single initiative or issue. Call them out explicitly.

**Structural-graph risks come from `backlog-diagnostics`, every pass — never from whether tidy ran.** Request it from the configured `methodology` slot (default `faffter-noon-methodology-thematic`), which always resolves with mandatory dependency-cycle + ghost-project detection (gateway → **The `methodology` slot**). Use Phase 1's active-issue graph, **no new fetch**. Never re-implement detection or require an existing tidy log; map gets both categories every pass. Surface:

- **Dependency cycle**: report each cycle's `witness` and any other `members` from `diag.dependency_cycles`, including off-chain cycles. Recommend the blocker edge to cut or re-sequence.
- **Cross-project blocker within a value stream**: a blocker edge (A blocks B) whose endpoints sit in **different projects under the same initiative** — **value stream := the initiative** map reads as its top-level container in Phase 1. Name A, B, their projects, and the gate it threatens. *(Temporal anchor: project-as-deliverable has not landed; when it does, revisit whether the value-stream container should be the deliverable rather than the initiative — a forward refinement, not a blocker.)* An edge whose two projects sit under *different* initiatives is a cross-initiative gate, already handled by Phase 5 — not double-reported here.
- **Ghost project**: an initiative description names a Next or Later project in prose, but no project actually exists in the tracker. The chain can't fire through a ghost. Combine map's own initiative-*description*-side scan with the *issue-side* `ghost_project_pointers` from `diag`, de-duplicated. State the gap as "the description names X, no project exists" — do not name or reconstruct any cancelled/deleted predecessor (per Phase 1).

**Optional tidy-log enrichment (never the source).** If tidy produced `### Structural diagnostics` this pass, read the most recent `.faff/logs/YYYY-MM-DD/HHMMSS-tidy.md`, import and de-duplicate its findings. Map already has full cycle + ghost coverage from `backlog-diagnostics`. Without tidy, never say "detection skipped"; at most note thinner issue-side ghost *enrichment*.

**Methodology findings (when a `methodology` skill is configured).** Request the `horizon-assignment` output from the methodology skill; alongside the horizon ordering it returns roadmap-level findings. Surface those here in addition to the structural risk categories. Each finding renders its full diagnosis (what's there / why it's a problem / what to do) as the methodology returns it. Findings interleave with the existing structural risks, ordered by severity (impact × scope).
- **Independence not verified**: a Now project has N issues that beep-boop is supposed to drain in parallel, but no one has confirmed they're actually independent. Recommend a `/faff-tidy` pass before queuing overnight runs.
- **Single-project Later (intentional vs accidental)**: Later horizons are often deliberately collapsed to one project — productised shape stays uncertain until Now ships. Use the tracker's own signals (the initiative/project description's stated rationale, status) to flag whether each single-project Later looks intentional or just under-planned.
- **Parked issue waiting on missing trigger**: a parked issue's unpark condition is "when [specific upstream] ships", but [specific upstream] doesn't exist as a planned project. The park is structurally permanent until the gap closes.
- **In-flight Now project with no recent commits**: a Now-horizon project has no commits in 14 days. Either the project is stalled or the status is stale.

For each risk: state the risk, name the load-bearing structural element, and recommend one concrete action (file an issue to close the gap, run `/faff-tidy`, surface for human re-prioritisation).

### 8. TL;DR

Three to five sentences max. Lead with the number of outcomes in flight, end-to-end chain coherence and the biggest concrete risk, so the TL;DR alone tells the reader whether to investigate or carry on.

## Output Format

Tabular output follows the `rendering_adaptor` slot's table-vs-definition-list rule (gateway → **Rendering → `rendering_adaptor`**; default `faffidavit-rendering`).

```
## Roadmap — [date]

[1-2 sentence framing: how many initiatives, how many active, how many parked.]

### Outcome initiatives

[Table per Phase 2]

### Workstreams

[One block per initiative per Phase 3, with the recent-grounding line under each]

### Dependency chain

[ASCII diagram per Phase 4, then the join-up summary line]

### Trigger gates

[Table per Phase 5]

### Critical path

[Bulleted list per Phase 6, bucketed by horizon]

### Risks the structure surfaces

[Bulleted list per Phase 7, with one concrete action each]

### TL;DR

[3-5 sentences per Phase 8]
```

Skip Phase 7 only if there are genuinely no findings — that itself is a noteworthy state and should be called out in the TL;DR ("no structural risks surfaced this pass").

## Chaining

Offer explicit yes/no or short-choice gates. On confirmation invoke the named skill via the Skill tool:

| Finding or choice | Hand-off |
|---|---|
| Human picks a critical-path issue | Offer `/faff-prep`; if already prepped, offer `/faff-graft`. |
| Ghost project, structural gap or disconnected chain | Offer `/faff-plot` with a one-paragraph brief naming the gap and downstream effect. On decline leave the brief with the human. Plot writes the missing skeleton; map re-audits it. |
| Independence unclear in a Now project | Offer `/faff-tidy` scoped to that project before overnight queuing. |
| Stalled Now project | Offer open/skip. On open, show the issues. Never change tracker status; tidy owns mechanical child-derived rollups (`faff project-next`). |
| Human wants today's focus | Offer `/faff-wtf`. |

## Autonomous Mode

When invoked autonomously (rare — this is primarily a human-facing strategic artifact), follow the shared autonomous contract (see the sibling `faff/references/autonomous.md`) and these specifics:

**Output:** the full roadmap as defined above, but with no chaining gates. Append a structured `findings:` block summarising structural gaps, ghost projects, and parked issues whose unpark conditions are unmet.

**Return to caller:** `{ initiatives: [...], workstreams: [...], chain_joins_up: bool, fireable_gates: [...], blocked_gates: [...], structural_risks: [...] }`.

**No tracker writes.** Even in autonomous mode, this skill never creates projects, never re-parents issues, never closes gaps. Findings go to the log; humans act on them.

Log the full pass to `.faff/logs/YYYY-MM-DD/HHMMSS-map.md`, including **every MCP call**: initiatives fetched, projects per initiative, issues per project and comments scanned for structural-gap context. The log alone must reconstruct the roadmap. This narrative `HHMMSS-map.md` obeys the gateway logging gate: skip it when `logging: essential`.
