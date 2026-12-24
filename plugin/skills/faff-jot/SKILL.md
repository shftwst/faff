---
name: faff-jot
description: "Start something new. Kick off an empty project, or capture a new feature, bug, or idea — and turn it into a sensible set of tickets. Use for 'new project', 'I've got an idea', 'add a feature', 'file a bug', 'scope this', 'kick off'. Or point it at an existing ticket (`/faff-jot ISSUE-XX`) to load and inspect it — its shaping verbs are deferred, so it displays the ticket and mutates nothing."
judgement_seam: shaping
---

# faff-jot

Capture new work or inspect a named ticket. Use the same skill for every issue type.

## Configuration

**Load the kernel first.** Read `faff/references/kernel.md` unless already in context this turn. Skip the bare routing gateway `faff/SKILL.md`. Read `faff/references/tracker.md`, `faff/references/autonomous.md` and `faff/references/methodology.md`. Also Read `faff/references/create.md` for every path except interactive inspection of an existing ticket through a resolved tracker. Load it before any new-work or git-only fallback. Follow **Agent Lanes** and the `intake` / `methodology` slot contracts.

## Rendering

Pass every human-facing output through the configured `rendering_adaptor` normalise pass before printing/writing (gateway → **Rendering**, Universal-routing rule): new-work tracker descriptions, existing-ticket reason comments and terminal summaries. Render enumerable sets as lists, never `·`/comma run-on paragraphs. Skill source files and `.faff/` logs are exempt.

## Lane

`/faff-jot` runs in the **orchestrator lane** (gateway → Agent Lanes): human conversation, discovery, tracker reads and ticket creation. It writes neither code nor specs; `/faff-prep` produces each ticket's build contract later.

## Intake flow

An issue-id argument goes directly to the **Existing-ticket interactor** below. Otherwise choose the new-work mode.

### 1. Detect the mode (new work only)

- **greenfield** when: no tracker project/container exists for this work, or the user says "new project / starting from scratch / empty repo / kick off X".
- **single-item** when: a tracker project already exists and the user is describing one feature, bug, or change.

When it's genuinely ambiguous (existing project, but the user is describing something big and cross-cutting), ask once: "Is this a new workstream/project, or one ticket in [existing project]?" Don't guess on a fork this consequential.

### 2. Discover — delegate to the `intake` slot

Run `faff dispatch prepare-producer intake` (add `--in-context` if jot is itself a subagent). Follow gateway → **Producer dispatch** with the returned occupant, validation and transport. Pass the mode and human's description. For a single item include the live workstreams/containers, naming conventions and current priority.

The producer returns the `faffter-noon-intake` discovery brief to jot and makes no tracker writes. Fill missing sections from the conversation. A transport failure stops dispatch.

### 3. Shape into tickets — apply the `methodology` slot

Follow **Transport (per-output dispatch grain)** in `faff/references/methodology.md`. Request `ticket-shaping` once with the brief and live tracker graph. Use the methodology's workstreams, containers, ticket boundaries, sequence and dependencies. Request `prdr-author` separately for each new project.

### 4. Confirm and create

**Fork first — is this application-scale?** Before any create, check for multiple capabilities that themselves decompose into projects/sub-work, the same signal behind a methodology-proposed top-level container. If so, offer the top-down route:

> "This looks application-scale — decompose into a full roadmap (initiatives → projects → first-slice epics) via `/faff-plot` first? (y/n)"

On confirm, invoke `faff-plot` via the Skill tool with the **discovery brief**, then stop; never also create the flat set (plot creates the skeleton and first-slice epics). On deny, or for a single-item/small greenfield brief, use the flat create below. Offer this fork once at the shape boundary; it is not another mode.

**Default landing — act on the shaped container, never the methodology name.** Read `ticket-shaping`'s returned shape (gateway → **The `methodology` slot**, Default landing). Proposed container: confirm/create it below. None: create project-less Backlog tickets and skip `prdr-author` because no container DoD exists. Under agile, no-container is normal; a new project is opt-in by the human or `/faff-plot`. Greenfield kickoff already explicitly creates a project. Never branch on the configured methodology name.

Show the proposed structure (containers + tickets + relationships) and gate before writing:

- **Interactive (default):** present the shaped tickets as a short tree and ask "Create these N tickets [under new project '<name>']? (yes / edit / no)". On `edit`, take the human's adjustments and re-shape or tweak directly. On `yes`, create them in the tracker via the configured MCP. On `no`, stop — the brief is logged so nothing is lost.
- After shaping and before rendering, fill each description via gateway → **Ticket templates**.
- A created ticket's description is never a spec; `/faff-prep` writes the spec.
- **Resolve the create-target team.** After type determination, before `save_issue`, read `faff config get --json tracking.team_routing` keyed by the determined type. A match wins; otherwise use `faff config get tracking.default_team`. Unknown-taxonomy routing keys never match. With `tracking.teams` unset, use the one resolved legacy team unconditionally, with no routing branch. `/faff-plot` references this same procedure.
- Create containers first (initiative/project), then `Backlog` tickets — each into its resolved create-target team — then the blocker/blocked-by links the methodology proposed. (Each ticket's open questions land in its template's `Open questions` field.)
- Apply **Idempotent create + link authoring** below.
- **Record genuine intake provenance** for every created ticket: `faff intake-record <issue> --via jot --initiated interactive` (gateway → **Resolving the `faff` executable**). This writes CLI-owned `.faff/provenance/<issue>.json`, required by graft's `block`-mode intake precondition. Human-present jot always stamps `interactive` and performs no containment check; the human sanctions creation. Autonomous filing chokepoints instead stamp `autonomous` and gate on `faff contain`. The marker comes from running jot, not a claim of prior intake.
- **Propose a project DoD (`prdr-author`, L3 propose-for-approval)** only when creating a project container, never for a flat ticket set. Ask the configured methodology's `prdr-author` for a target-scaled project DoD with `{outcome, child_specs, target}`, resolving `target` as `explicit > inherited > methodology-default`. It writes `AuthoredPrdr` via `faff prdr new --provenance loop --status Proposed`. Surface the proposed `## Definition of done` + decision and gate: "Proposed project DoD for <project> (target: <t>). Approve / edit / skip?". **Approve:** the human runs **`faff prdr accept <n>`**, sole writer of `Status: Accepted`, committing a `prdr/…` landing branch; push that printed branch and open its small PR. Jot never self-Accepts or hand-edits status. **Edit:** human DoD wins over methodology defaults. **Skip:** leave `Proposed`. Never clobber a human-set DoD: re-read/fill only unset parts (gateway → **Manual changes are authoritative (`prdr-author`)**). Unanswered / `--no-prdr`: no proposal; human authors directly.

### 5. Chain to prep

After creating, offer the next step via the standard chaining gate: "Tickets created. Prep the first one for build now? (`/faff-prep <first-ticket>`) (y/n)". On confirm, invoke the `faff-prep` skill via the Skill tool on the highest-sequenced ticket. On deny, stop cleanly. (For greenfield, the "first one" is the first ticket of the first-slice workstream.)

## Idempotent create + link authoring (the MCP-write seam)

Jot and plot share these Linear MCP rules:

- **Ambiguous create.** On the first attempt, call `save_issue` directly. If it timed out or returned 5xx / `upstream_unavailable`, first `list_issues` for the intended title across every resolved `tracking.teams` team (or legacy `tracking.team_key`). Search is fuzzy: match title **and** team. Reuse a match; retry only if none. For a confirmed unwanted duplicate use `save_issue(id: <surplus>, duplicateOf: <kept>)` alone; adding `state: "Duplicate"` in that call is rejected.
- **Plot re-slice.** Before creating a node's children, list its existing children, match by title and create only the gaps. Before any `removeBlocks`, reconfirm the live edge was drawn by this pass.
- **Sibling links.** In descriptions use `[FAFF-N](url)`, never a hand-typed `<issue id="UUID">` embed. Structured `blockedBy`/`blocks`/`relatedTo`/`duplicateOf` fields still resolve by identifier.

## Existing-ticket interactor (`/faff-jot ISSUE-XX`)

Interactive only. Load title, description, labels, status and spec comments. On missing, error and stop; refuse cancelled/archived tickets. Display title, status and whether a spec is attached, then log. Do not prompt, re-interview, edit or mutate. Re-scope, re-home and split/merge are deferred. Route speccing to `/faff-prep`, grooming to `/faff-tidy` and building to `/faff-graft`.

## Tracker-less (git-only) mode

Resolve absence through gateway → Tracker availability resolution: honour `tracking.tracker`, discover before concluding absence, never infer from hidden tools. With no connector, run discovery/shaping and save the shaped checklist to `.faff/intake/<date>-<slug>.md` for the human. Note ticket creation was skipped; preserve the brief and structure.

**Stable item-keys.** For N new shaped tickets, run `faff queue-state new-key --count N` once. Append one returned key per checklist line as `<!-- gitkey:K -->`. Preserve existing keys on edits.

## Autonomous mode

Beep-boop drains existing work and never invokes jot. In autonomous new-work intake, save the brief and shaped proposal under `.faff/intake/…` and surface them for human review without tracker writes. Existing-ticket inspection requires a human.

## Appetite

Reads the suite-wide `appetite` dial but is lightly modulated, since creation is human-gated by default:

- `low` / `medium` — always show the full proposed structure and wait for explicit confirmation before creating anything.
- `high` (default) — same confirmation gate for creation, but resolve minor shaping ambiguities itself (recorded in the brief's open questions) rather than asking mid-discovery.
- `full` — may create the shaped tickets directly when the brief is unambiguous and a tracker is configured, posting the shaped structure as the audit trail. Still never creates a top-level **project/initiative container** without confirmation (containers are expensive to undo; the one carve-out is the L4 accepted-root envelope — a loop-authored container contained under the run's admitted root PRD), and the hard floor applies — no cancellation/deletion, ever.

## Logging

Per gateway `.faff/logging`, record detected mode, intake skill, discovery brief, methodology proposal, created ids/relationships and any `/faff-prep` chain, enough to reconstruct backlog origin. Existing-ticket inspection logs its id and that it was loaded. Skip this narrative `HHMMSS-jot.md` when `logging: essential`.
