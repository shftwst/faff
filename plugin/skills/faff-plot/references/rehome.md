## Rehoming pass (`/faff-plot rehome`)

The **write half** of backlog convergence: drain agile's project-less Backlog work (Default-landing rule) into outcome-led projects. `methodology` supplies `rehome-set` grouping *judgement*; plot owns loop, human gate and writes, as for `ticket-shaping`. **Rehoming, never deleting.**

**Entry.** Only explicit `rehome` selects this mode; bare `/faff-plot` stays unchanged, with no loose-count/cadence trigger. If bare plot has no brief and clear rehoming intent ("sort out the loose backlog"), plot may offer the mode conversationally. It requires tracker projects; git-only is a no-op.

**The flow:**

```
/faff-plot rehome
  → pull the loose backlog fresh (project-less + Backlog + non-terminal + not cancelled/archived)
  → dispatch rehome-set (producer dispatch; one batched request/response)
  → render the proposal (per project: name, outcome, members, proposed edges; + leave-loose set + findings)
  → per proposed project: approve / edit (strike-out) / decline   [unconditional gate, every appetite]
  → per approved project: create container → reparent members → draw edges → prdr-author (Step 5b)
  → log everything; offer the /faff-map audit hand-off
```

### R1. Pull the loose backlog

Fetch fresh (gateway → **Always-pull-fresh**): every issue that is **project-less AND in Backlog AND non-terminal AND not cancelled/archived** (gateway → **Ignore cancelled and archived**). Terminal and already-homed tickets are structurally outside the input set. Assemble the dependency graph and the existing projects alongside — `rehome-set`'s full input.

### R2. Dispatch `rehome-set`

Use **Methodology transport** for one `rehome-set` request with the full loose set. Apply each proposed grouping only after its own confirmation.

The proposal shape is the gateway `rehome-set` row (**The `methodology` slot**): proposed outcome-led containers (each `{container_name, outcome}`), a membership map, proposed coherence blocker edges (`{blocker, blocked}` — explicit, never written by the methodology), an explicit leave-loose set (each loose ticket with a one-line reason), and principle-keyed findings, ordered by which grouping unlocks sequencable value first. Every input loose ticket must appear exactly once across membership ∪ leave-loose; surface violations, never drop tickets. (If the shipped contract differs from this, the shipped row wins.)

### R3. Render the proposal — zero writes pre-confirm

Render through the configured `rendering_adaptor` (**Rendering** above — enumerable sets as lists): per proposed project its name, outcome, members, and proposed edges; then the leave-loose set with reasons and the principle-keyed findings. **Nothing is written to the tracker before the gate.**

### R4. Confirm gate (unconditional — every appetite level)

Gate **per proposed project** — plot's yes/edit/no shape (Step 4) extended with strike-outs:

- **approve** — apply the group as proposed.
- **edit** = **strike-out only** — the human names members to remove; struck members become leave-loose; proposed edges touching a struck member are dropped; the trimmed group is re-presented for approve/decline. **Never re-dispatch `rehome-set` on an edit** — the strike is authoritative and subtractive, which avoids re-proposing the struck member (anti-thrash). Adding a member is a tracker action the human takes directly, not an edit path.
- **decline** — the whole group's members become leave-loose; nothing is written for it.

The prompt states the manual-undo path explicitly: *un-homing is manual — Linear UI/API only; the MCP's `save_issue.project` is reassign-only and cannot null a project* — so approval is high-consequence.

**Composition with the topology-write dial.** Every approved rehome creates a container. No appetite level auto-creates one outside the L4 accepted-root envelope; plot's **Containers always confirm** floor gates the whole apply at every appetite. The gateway dial (gateway → **Appetite for destruction → Topology-write authority**) still governs other, narrower methodology calls: gating-chain rehome, MVP scope-cut and thematic conversion. Its topology axis never relaxes the hard floor.

### R5. Apply approved projects

Per approved project, **finish-forward — never roll back** (rollback would delete a container or un-home members; the first breaks the never-delete floor, the second is impossible via the MCP):

1. **Create the container** — plot's container machinery, with a `planned by /faff-plot (rehome pass)` provenance line (gateway provenance rule). No `faff intake-record` — that is an issue-creation convention and this pass creates no issues. On failure: report, skip this project's remaining writes, continue to the next approved project.
2. **Reparent each approved member** via `save_issue` project assignment. **Re-check fresh first** (gateway gate-freshness): a member homed or progressed mid-conversation is skipped with a logged note, never force-moved — human curation wins. On a member failure: log, continue with the rest.
3. **Draw the approved blocker edges** among the approved tickets (blocker / blocked-by links, tracker-agnostic). Append-only — an edge that already exists is skipped. On an edge failure: log, continue.
4. **Step 5b — `prdr-author`** for the new project, inputs adapted for reparented members: `outcome` = the proposal's outcome statement; `child_specs` = the approved members' titles + descriptions (+ attached specs where present); `target` resolves `explicit > inherited > methodology-default`. Same approve/edit/skip gate and manual-authoritative rule as **Step 5b** — a `skip` leaves the PRDR `Proposed`. A DoD-less outcome project is the "bare bucket" the agile lens itself refuses.

Report landed state exactly: container id, members moved / skipped / failed, edges drawn / missing, and manual completion steps for gaps. No per-member tracker comments duplicating legible membership; the apply log records writes.

**Idempotence.** Re-running converges: already-homed members drop out of the input set, and existing projects are part of `rehome-set`'s input, so re-runs propose existing containers for remaining tickets without duplication.

### Zero-write endings

All three write nothing to the tracker and are logged:

- **Unanswered** (e.g. the thematic default declines with an empty set) — report "the configured methodology (`<name>`) offers no grouping opinion for a backlog rehoming pass" and how to switch lenses (`slots.methodology` in `.faff/config.yaml`). Exit cleanly.
- **Answered but empty** — render the leave-loose set with the lens's findings; "nothing to rehome yet" is information, not an error.
- **All declined** — acknowledge, log the declines, exit cleanly.

### Autonomous invocation

When rehome is invoked autonomously, dispatch `rehome-set`, write the rendered proposal to `.faff/intake/<date>-rehome-proposal.md`, surface it for human review, and write **nothing** to the tracker. `/faff-beep-boop` never invokes the pass — the gate stays human-shaped even when no human is present.
