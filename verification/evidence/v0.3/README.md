# Agent Delivery Evidence spec, v0.3 (current)

**Status: current.** A pull request anchor is a snapshot of the run evidence
for one change. Its manifest lists the files the anchor can contain. A
closed schema defines the accepted fields in each file.

`faff evidence validate DIR` reads the snapshot and reports `pass`, `fail`
or `legacy`. `faff events anchor` checks the files before writing the
snapshot. A schema violation blocks creation. In CI, the default
`evidence-schema: require` policy fails the check for a schema violation.
With `report`, the violation produces a warning. Both policies fail on
integrity errors, such as editing a committed anchor. The merge gate
makes the merge decision.

## Contents

| File | Contents |
|---|---|
| [Anchor manifest](anchor-manifest.md) | Required and optional files, the legacy rule and validator behaviour |
| [Evidence documents](evidence-documents.md) | Writers, fields and version stamps for individual JSON files |
| [Logs](logs.md) | Line formats for `events.jsonl` and `declared-effects.jsonl` |
| [Machine-readable manifest](anchor-manifest.json) | Schema path for each permitted file |
| [Schemas](schema/) | Closed schemas with valid and invalid examples |

## Bundled copy

Manifest paths resolve from this directory. The CLI uses a byte-identical
copy under `plugin/skills/faff/contracts/evidence-v0.3/`. Tests check that
copy and three definitions that need to work without external files.

| Schema | What it repeats |
|---|---|
| `chain-head` | The six fields of the v0.2 witness, with nullable types |
| `producer-pk` | The public producer key from the v0.2 Commissaire format |
| `holdout-anchored` | The `attestation` object in `holdout-verdict.schema.json` |

FAFF-1287 extended `ac-checklist` in place with optional `ac_id` and
`verifications` fields. Earlier checklists can omit both.
Changes follow the versioning rule in
[`verification/evidence/README.md`](https://github.com/shftwst/faff/blob/main/verification/evidence/README.md#versioning-policy).

## Validator keywords

The validator supports `type` (a name or array of names including `null`),
`required`, `properties`, `enum`, `additionalProperties` (`false` or a
schema), `items`, `minItems`, `pattern` and `discriminator`. Violation
messages omit input values.

## Examples

The ledger, build progress, chain head, producer key and log line examples
come from stored snapshots. Identifiers, hostnames, logins and free text
were replaced. Anchored review verdicts, review rounds, spec review and
holdout examples use design scenarios. They demonstrate file shapes.
