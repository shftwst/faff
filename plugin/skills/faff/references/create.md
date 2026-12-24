# Faff gateway reference — create lane

### Ticket templates (born-structured create boundary)

After shaping, jot and plot draft one description per ticket, even from a one-line brief.

1. **Type.** Plot uses `epic` for initiatives, projects and nodes with children; infer each buildable slice separately. Prefer a recognised methodology type. Otherwise infer from title and description: broken behaviour → `bug`, new behaviour → `feature`, time-boxed question/decision → `spike`, maintenance → `chore`, container → `epic`, uncertain → `default`. Type never sets a control label.
2. **Fields.** Run `faff native-map fields --type TYPE` (git-only: add `--local`). Use returned `fields` in order. On `{id,name}`, fetch by id with the discovered tracker's `get_template`. Pass `content.description` to the same command with `--native-body FILE` or `--native-body -` for stdin; it extracts level-2 headings.
   - Missing, stale or unreachable template: report type, id and name, then repeat with `--local`. Opaque body: report type and id. The CLI falls back to the committed override then built-ins. Surface skipped-override diagnostics; proceed on a template miss.
3. **Fill and render.** Keep every `## <Field>` in order. Use ticket and brief facts, including known open questions; for each unknown use exactly `_To be determined during prep._`. Normalise with `rendering_adaptor` before the tracker or git-only write. Preserve blockers, Backlog status and plot's `planned by /faff-plot` provenance.
