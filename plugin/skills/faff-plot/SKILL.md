---
name: faff-plot
description: "Plan an application-scale idea as initiatives, projects and first-slice epics. Use rehome to group loose Backlog work into human-confirmed outcome projects."
judgement_seam: decomposition
---

# faff-plot

Plan an application-scale brief top-down: outcome → initiatives → projects → first-slice epics + dependencies. Plot writes the skeleton; `/faff-map` audits its join-up and can request this planning session.

## Configuration

**Select the mode before loading references.** Include the matching file in the opening reference Reads and finish it before acting:
- Explicit `rehome`: Read `faff-plot/references/rehome.md`. Autonomous rehome can save a local proposal only.
- Brief recursion with explicit `--autonomous`: Read `faff-plot/references/autonomous.md` before ignition or any write.
- Interactive brief recursion uses this entry. Unattended brief recursion without `--autonomous` saves the skeleton under `.faff/intake/` and surfaces it without tracker writes.

**Load the kernel first.** From the installed skills directory, batch these Reads where supported: `faff/references/kernel.md` first if absent this turn, then `faff/references/tracker.md`, `faff/references/autonomous.md`, `faff/references/methodology.md`, `faff/references/create.md` and `faff/references/park.md`. Skip `faff/SKILL.md`. Finish clipped or failed reads before acting. Direct entry and entry from `/faff-jot` use **Agent Lanes**, the `methodology` `ticket-shaping` contract with its `shape-level` input, and `appetite`. The `intake` and `methodology` slots inherit the gateway ambiently.

**Methodology transport.** Request `ticket-shaping` per altitude and `prdr-author` per project. A later edit gets its own node-scoped dispatch. Follow **Transport (per-output dispatch grain)** in `faff/references/methodology.md`.

## Rendering

Pass all human-facing roadmap container/epic **descriptions** and terminal summaries through configured `rendering_adaptor` normalise **before it is printed or written** (gateway → **Rendering**, Universal-routing rule). Render enumerable sets as lists, never `·`/comma run-on paragraphs, including descriptions/comments. Skill source files and `.faff/` logs are exempt.

## Planning flow

Plot runs in the orchestrator lane: talk to the human, read the tracker, drive methodology and write containers and tickets. Prep writes specs later. Map stays read-only. Bare `/faff-plot` recurses from a brief; only the explicit `rehome` argument starts whole-backlog rehoming.

### 1. Entry — get a discovery brief

- **Chained from `/faff-jot`**: use its application-scale brief directly; do not re-run discovery.
- **Standalone:** run `faff prd select --json` (gateway → **Resolving the `faff` executable**).
  - `use`: read `path` as the brief.
  - `choose`: show slug and status for each candidate. Ask the human to pick, then read `faff prd path <container>` as the brief.
  - `intake`, decline or unreadable brief: invoke configured `intake` with the human's description (gateway → **Sibling-skill invocation**). If unavailable, run the default inline.

If the brief is too thin to plan a coherent roadmap (one vague capability, no stated dependencies), say so and offer to deepen discovery rather than inventing structure.

### 2. Recurse top-down

Descend **outcome → initiatives → projects → first-slice epics**, **one level at a time**. Batch every confirmed node at the current altitude into **one** configured `methodology` **`ticket-shaping`** dispatch (default `faffter-noon-methodology-thematic`; **Methodology transport** above). Shape nodes independently; confirmed children supply the next sequential level's sub-briefs. Pass:

- `shape-level` = the current altitude (`initiative` / `project` / `epic`), and
- each confirmed node's **node-scoped sub-brief** — the slice of the parent brief relevant to that node (the capability or project being decomposed), plus the live tracker graph.

`ticket-shaping` owns each node's children at the requested altitude. Plot owns descent, stop rule, node-by-node gates (Step 4) and writes. An `edit` uses a **follow-up node-scoped dispatch** before continuing.

**Between altitude batches (inside a live run only — `$FAFF_RUN_DIR` set, the `faff-beep-boop`-nested / lights-out `plan` case).** Before dispatching the **next** level, run `faff run checkpoint --run-dir "$FAFF_RUN_DIR" --phase prep` (`faff-beep-boop` → **The interrupt**, referenced rather than restated). Halt and surface on non-zero exit (3 or 2) or `faults` entry `sentry-consult-failed` / `budget-check-failed`; If run liveness is unconfirmed, the producer must not dispatch more; never fail-open "log and continue". With no live `$FAFF_RUN_DIR`, standalone/interactive plot skips this check. **Each dispatched `ticket-shaping` batch itself follows the bounded milestone-tick contract** (gateway → **Sibling-skill invocation → Producer dispatch**). This between-level checkpoint observes detached Sentry aborts between dispatches; it never replaces per-dispatch ticks.

### 3. The stop rule (critical — this is what stops a fantasy tree)

plot owns only the skeleton **down to first-slice epics + their dependency links**, never every leaf ticket. Leaves grow later from specs (`/faff-prep`) and bottom-up chain-gap fill + execution-reporting. Apply chain-gap conservatism:

- Emit a node only when it has a **nameable deliverable**.
- **Stop a branch** when the next level down is not concretely derivable from the brief — surface "this branch needs more discovery" rather than manufacturing speculative children.

### 4. Per-level gating

Confirm **level by level** as the recursion descends, not as one giant dump at the end:

- **Containers (initiative / project) always confirm** — present the proposed children of the current node as a short tree and gate before writing ("Create these N initiatives? / these N projects under <initiative>? (yes / edit / no)"). Containers are expensive to undo. *One carve-out: within the L4 accepted-root envelope, a loop-authored container contained under the run's admitted root PRD is admitted — interactive plot is unchanged.*
- **First-slice epics** under confirmed projects follow `appetite`: `low` confirms each level and surfaces epics only; `medium` confirms each level and may create its epics; `high` (default) may auto-create epics and resolve minor shaping ambiguities, recording them in the brief's open questions; `full` may create a confirmed branch's epics together. Never cancel or delete.
- On `edit`, take the human's adjustments and re-shape that level before descending. On `no` for a branch, skip it (leave it un-planned) and continue with the rest.

### 5. Write the skeleton

**Create-target team.** Each epic's team resolves via the SAME `route_create_target` procedure single-sourced in `faff-jot` → **Confirm and create** — `tracking.team_routing[type]`, else `tracking.default_team` — no duplicated routing prose here.

Create confirmed levels top-down: initiative containers, project containers under them, then first-slice epic issues under each project, with the methodology's **blocker / blocked-by links**. Each item has status `Backlog`, a **type-templated description** from the gateway **Ticket templates** fill step, and a `planned by /faff-plot` provenance line. Containers (initiatives/projects) use the `epic` template; buildable first-slice epics infer type per node. Fill from relevant brief prose, use `_To be determined during prep._` for unknowns, and carry brief questions into `Open questions`. Before `rendering_adaptor`, the fill step may read tracker `get_template` for a native-template mapping (gateway → **Ticket templates**, tier 1). A miss falls through. For each created epic run `faff intake-record <issue> --via jot --initiated interactive`, stamping `initiated: interactive` with **no containment check** because human confirmation sanctions this path (unlike autonomous chokepoints). Use configured MCP initiative/project types for containers and issues nested under projects for epics.

**Idempotent create + link authoring** — apply the create/relink discipline single-sourced in `faff-jot` → **Idempotent create + link authoring (the MCP-write seam)**: every create above re-queries by title + team before retrying an ambiguous `save_issue` result (never retry blind); a **node-scoped re-slice** (re-running this step against a node already sliced earlier) lists the node's existing children first and creates only the ones missing — never blind-recreates a full child set — and never issues a `removeBlocks` without re-confirming the live edge was drawn by this same pass; and any sibling reference authored into a description is a `[FAFF-N](url)` markdown link, never a hand-typed `<issue id="UUID">` embed.

### 5b. Propose a project DoD (`prdr-author`, L3 propose-for-approval)

For each newly written **project** (not initiative or epic), request a target-scaled DoD from configured `methodology` **`prdr-author`** and **surface it for human approval**: L3 proposes; the human ratifies.

- Request `prdr-author` with the project's `{outcome, child_specs, target}` — `target` resolves `explicit > inherited > methodology-default` (gateway → **The `methodology` slot**, `prdr-author` row). The methodology writes the `AuthoredPrdr` via `faff prdr new --provenance loop --status Proposed`.
- **Surface, never auto-accept:** present the project's proposed `## Definition of done` + decision and gate: "Proposed project DoD for <project> (target: <t>). Approve as-is / edit / skip? (approve / edit / skip)". On **approve**, the human runs **`faff prdr accept <n>`**, sole writer of `Status: Accepted`, committing to a `prdr/…` landing branch for a small PR (or a feature branch via `--no-branch`). `/faff-plot` never self-Accepts or hand-edits acceptance. On **edit**, record the human's DoD edit before approval (human-set > methodology-default). On **skip**, leave the PRDR `Proposed` for later.
- **Manual-authoritative:** if the project already carries a human-set DoD, `prdr-author` re-reads it and **never clobbers** it — it fills only the unset parts (gateway → **Manual changes are authoritative (`prdr-author`)**).
- **Appetite / unanswered:** a methodology that doesn't answer `prdr-author` (or `--no-prdr`) ⇒ no proposal; the human authors the DoD directly. Low-confidence ⇒ a thin DoD flagged needs-human, surfaced as such.

Admission stays human at L3; `/faff-plot` only **authors + surfaces**. L4 lights-out instead routes the same `Proposed` PRDR through `faff prdr admit` (gateway → **Authored-PRDR level-scaling**).

### 6. Hand-off

After the skeleton is written, offer two gates in order:

- **Audit:** "Roadmap created — audit whether it joins up via `/faff-map`? (y/n)". On confirm, invoke the `faff-map` skill via the Skill tool. Check chain join-up, gate fireability and ghost projects.
- **Start:** "Prep the first slice for build via `/faff-prep <first-epic>`? (y/n)". On confirm, invoke the `faff-prep` skill via the Skill tool on the highest-sequenced first-slice epic. On deny, stop cleanly.

## Methodology influence

The configured `ticket-shaping` determines naming, sizing and sequencing. The default structural lens reflects stated structure without value judgements. Agile-delivery names initiatives by outcome, sequences shippable projects by value × risk, sizes first-slice epics and links hidden dependencies. No shipped methodology plans every leaf.

## Tracker-less (git-only) mode

When no tracker MCP is available (gateway → Configuration), there are no containers to create. plot still recurses and writes the full skeleton to `.faff/intake/<date>-<slug>-roadmap.md` as a nested checklist (initiatives → projects → first-slice epics + deps), notes that creation was skipped, and offers the same prep/map hand-off against the written file. Nothing is lost.

**Stable item-keys.** For N new first-slice epics (buildable leaves only, never initiatives or projects), run `faff queue-state new-key --count N` once. Append one returned key per checklist line as `<!-- gitkey:K -->`. Preserve existing keys on edits.

## Logging

Write a log per the gateway `.faff/logging` rule: the brief, each level's `ticket-shaping` request (`shape-level` + sub-brief) and the methodology's proposed children, every stop-rule decision (which branches were stopped and why), what was created (ids + relationships per level), and any chain to `/faff-map` or `/faff-prep`. Enough that a follow-up agent can see how the roadmap came to exist and where it was deliberately left shallow.

For a **rehoming pass** (`/faff-plot rehome`), log instead: the pulled loose-backlog set, the `rehome-set` dispatch (slot / model / effort resolved), the full proposal, every gate decision (approve / edit / decline with the strike-outs), every write with its outcome, and every skip with its reason — enough to resume or audit the rehome in a fresh conversation.
