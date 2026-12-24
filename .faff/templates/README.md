# Project template reference

`faff config templates-path` prints the directory faff checks for shared
templates. Set `tracking.templates_path` to use a different directory.

| Optional file | Consumer | Purpose |
|---|---|---|
| `adr.md` | `faff adr format` | Define the sections of an architecture decision. |
| `native-templates.yaml` | `faff native-map set` | Map ticket types to templates in the tracker. |
| `bug.md`, `feature.md`, `spike.md`, `chore.md`, `epic.md` or `default.md` | `/faff:faff-jot` and `/faff:faff-plot` | List fields for a ticket of that type. |

This repository uses the built-in templates. See
[project settings](../../docs/guide/configuration.md#record-locations)
for the other document paths.
