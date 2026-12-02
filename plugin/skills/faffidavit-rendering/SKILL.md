---
name: faffidavit-rendering
description: "Default rendering_adaptor: human-facing form, issue glosses, house voice and draft normalisation. No internal contract. Configured slot, not a user command."
user-invocable: false
judgement_seam: gloss, explanatory-order
---

# faffidavit-rendering

Defines and normalises human-facing presentation for all sub-skills. Replace through `slots.rendering_adaptor`. Applies to terminal output, tracker descriptions and comments; skill source and internal `.faff/` logs are exempt. Each emitter applies the rules before printing or writing.

## No internal contract

Presentation has no fixed pipeline contract. Preserve supplied facts, recommendations, decisions and machine-readable content. Keep approved or digest-bound artifacts byte-exact; format surrounding commentary separately. Flag a conflict for the producer before changing verified content.

## Voice

Follow repository-root `AGENTS.md`, section `# Writing style`. Gateway **Producer dispatch → Voice clause** supplies that pointer to durable-prose producers, including engine lanes. Read the source fresh each dispatch. Replacing this adaptor changes form rules; the voice-source path stays fixed.

## Concise, self-contained output

Remove ceremony, request echoes, hedging, repeated tickets and narration of what a visual already shows. Retain the context, reason and next action the reader needs to understand the result without opening the tracker or asking for background. Explain unfamiliar terms where used. Keep paragraphs within roughly three sentences or four lines. Render three or more enumerable items as a list; use bold leads when they help scanning.

## Canonical visual forms

Prefer diagrams, tables and charts to prose for structure, relationships, comparisons and measurements. Show cycles and dependencies visually with accurate edge direction and a legend where needed. Keep prose for diagnosis, decisions and next actions. Start a long report with a ten-second prose summary.

Use these forms. Add new forms here before callers use them.

- **(a) Cycle bracket.** Compact cycles, collision groups and chains of three or more items. Explain a simple two-item dependency in prose when that is clearer.

  ```text
  ISSUE-AA → ISSUE-BB → ISSUE-CC → ISSUE-AA
  ```

- **(b) Cycle box.** Four or more edges, or branching that makes a bracket unreadable. Show every edge and its meaning.

  ```text
  ISSUE-AA ──► ISSUE-BB ──► ISSUE-CC
     ▲                          │
     └──────────────────────────┘
  ```

- **(c) Queue partition grid.** Independents and serialised collision groups, each with a nearby issue gloss. Identify the shared surface for a collision group.
- **(d) Workstream lane.** Initiative, Now/Next/Later projects, status, IDs and structural gaps.
- **(e) Gate fire-status table.** Gate, whether it can fire, and the reason.
- **(f) Measurement chart.** Label metric, units, comparison baseline and scale. Use supplied values, with unknowns and estimates marked. Keep exact values readable beside bars or points. Preserve uncertainty and distinguish populations.

Use real IDs in live output. The examples above use schematic IDs only. Ground diagram nodes nearby and key consequence footnotes by ID. A visual carries the relationships; avoid repeating every edge in prose.

## Lead with the load-bearing model

Lead with the result or decision. For explanations, lead with the source's governing idea, then the mechanism, measurement and consequence. Hoist supplied meaning; flag a missing governing explanation for the producer.

## Synthesis — the issue-gloss contract

Every rendered issue needs its real tracker ID and a plain-English description of the work at first mention. A reader must understand what it does, its current relevance and any necessary background without opening the tracker. Later references may use the bare ID within that output; re-ground it when a new section needs context.

### Canonical rendering

`ISSUE-XX  Attach user ID, trace ID and route to API logs so failures can be traced across requests.`

Use one sentence per gloss. In tight queues, use a clause; dense diagrams may use a nearby subject and an ID-keyed consequence footnote. Avoid repeating a gloss as both title and body.

### Generation source order

Use the spec's one-line summary first; otherwise use the title plus the spec's opening sentences, or the description when no spec exists. Paraphrase the work instead of truncating a title. Replace shorthand such as "as discussed" with its actual meaning.

### Humanisation rule

- Explain a principle, criterion, gate or decision where it matters. A number or archive reference alone supplies insufficient context.
- State what each PR or step delivers. Use existing IDs; describe planned work until its IDs exist.
- Preserve source terms and concrete fields, files and subsystems. Explain unfamiliar terms, for example memoising reuses a computed result. Never invent a precise name or number.
- Describe the human consequence of an internal state. Short categories such as "sub-ticket gap" and "repeat-park" are allowed when understandable.

### Unlock-chain language

Add a consequence for at least two direct dependents, or one dependent that itself gates at least two others. Explain what becomes possible, such as "Alerting can now use the log schema". A bare unlock count is insufficient; one isolated dependent needs no consequence line.

### Honesty and reuse

State source ambiguity, for example "The spec leaves logger extension versus replacement unresolved; this gloss follows the title." Flag missing context for the producer. Reuse a gloss within one invocation; use current tracker state on the next invocation. Every sub-skill naming issues follows this section rather than copying it.

## Tabular data: markdown tables vs definition lists

Use tables for compact comparisons, labels and counts. When any cell exceeds roughly 30 characters, spans multiple sentences, or makes a row exceed roughly 80–120 characters, replace the table with one block per row. Lead with its primary identifier and carry every column as `Key: value`. Separate blocks with 40 `─` characters. Preserve relationships and comparison context when reflowing. Skill documentation and internal logs are exempt.

## Density caps

- Show at most three cycle diagrams, then ID-only cycle lines with `(see structural diagnostics log)`. Ground their IDs elsewhere in the output.
- Show at most ten queue rows and seven initiatives per live view. Mark the exact remainder count and keep the complete list in the log.
- Retain the decision-relevant diagnosis and context in the live output when the full enumeration overflows.

## Validation / normalise

Given a draft, return the requested corrected block or `where → rule → fix` violations. Check voice, scope, economy, visual forms, table width, caps, first-mention glosses, explanatory order and source-grounded details. Rewrite presentation violations, preserve meaning and recommendations, and flag missing facts for the producer. Apply this pass before emission.
