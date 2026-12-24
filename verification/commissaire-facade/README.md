# Commissaire record reference

Use this reference to read `schema:3` entries in `declared-effects.jsonl`.
For a working example, [try a denial and a grant](../../docs/guide/commissaire-tutorial.md).
For an existing script, [connect a protected action](../../docs/guide/commissaire-reuse.md).

## What can be verified

Commissaire is the governance subsystem of faff. A producer authenticates
its claims with an HMAC. A governor signs decisions with Ed25519. The log
links records with hashes.

| Question | Reference |
|---|---|
| What does each entry contain? | [Record kinds and examples](v0.3/records.md) |
| Which files are secret? | [Producer and governor keys](v0.3/keypair.md) |
| What can a reader verify offline? | [Verification rules](v0.3/conformance.md) |
| How do I check who signed? | [Verify run evidence](../../docs/guide/verify-run-evidence.md) |
| Where are the JSON schemas? | [Current schemas](v0.3/schema/) |

`commissaire audit verify` can check public signatures without the
governor's secret. Producer authentication needs the corresponding secret.
A signature by itself cannot establish who controlled the key, whether
an action bypassed the caller or whether the change worked.

The [factory evidence reference](../evidence/README.md) describes the
other files a run can leave, including the ledger and checklist. Their
shape alone establishes no authorship.

## Versions

| Version | Status | How to recognize a record |
|---|---|---|
| [v0.3](v0.3/records.md) | Current | Uses `unit_id`. The conclusion is `conformed_to_contract`. |
| [v0.2](v0.2/records.md) | Frozen | A `unit_id` conclusion named `accepted_under_contract` uses this schema. |
| [v0.1](v0.1/records.md) | Frozen | Uses `issue` for the unit of work. |

For a mixed log, use the [reading rules](v0.3/records.md). Preserve the
original bytes when verifying an earlier record. The version of this
reference is independent of the faff release and the record's `schema` field.

## Schema authoring rules

- Use JSON Schema Draft 2020-12. Use `faff/commissaire-facade/<version>/<name>`
  for `$id`.
- Match the record kinds and decisions in [Commissaire](../../plugin/skills/faff/bin/lib/commissaire.js),
  the reasons in [decision policy](../../plugin/skills/faff/bin/lib/decision-policy.js)
  and the actions in [effects](../../plugin/skills/faff/bin/lib/effects.js).
- The [schema validator](../../plugin/skills/faff/contracts/validate-schema.mjs)
  checks the supported keywords. The [reference tests](../../test/commissaire-facade-spec.test.mjs)
  also check rules such as which authenticator the author must use. Update
  the reference if it disagrees with the enforcing code.

## Example sources

| Version | Source and limits |
|---|---|
| [v0.3](v0.3/records.md#example-sourcing) | Demonstration run at `ec676cfc`. The source ledger is included. The two reconciliation examples use separate runs with an escape or a record containing both keys. |
| [v0.2](v0.2/records.md#example-sourcing) | Demonstration run at `475c0362`. Includes the source ledger and separately generated reconciliation results. |
| [v0.1](v0.1/records.md) | Earlier factory run. Reconciliation output comes from a separate example with an undeclared action. |

Published key examples redact `sk`, `master_secret` and `key_hex`.
`effect reconcile` prints its result to standard output without appending
a log entry.

## Versioning policy

Before 1.0, a change to a documented shape requires a new minor version,
fresh examples and a dated changelog entry. Keep published version
directories immutable. The tests validate the saved examples at each
revision. They cannot detect every future change to a writer.

## Changelog

- **v0.3 — 2026-10-14 (FAFF-1224).** The conclusion record kind is `conformed_to_contract` (was
  `accepted_under_contract`, FAFF-1221): the envelope's `kind_of_entry` enum and the conclusion
  schema name it, and the conclusion schema and example files are renamed
  `conformed-to-contract.*`. `records.md` extends the reading rule: a `unit_id`-keyed record whose
  `kind_of_entry` is exactly `accepted_under_contract` routes to v0.2, every other `unit_id`-keyed
  record to v0.3. Every other shape is unchanged. The examples are re-carried from a run at
  `ec676cfc`, and the source ledger ships with them. v0.2 and v0.1 are frozen, unchanged.
- **v0.2 — 2026-10-05 (FAFF-1175).** The envelope's work-unit key is `unit_id` (was `issue`);
  `step` is unchanged. The verdict reason `invalid-unit-key` is added. The `reconcile` escape gains
  `unit_id` beside `issue` (a one-release alias), the `rejected-unit-key` signal and its `seq`
  field. `records.md` adds the rule for reading v0.1 and v0.2 records from one ledger. The examples
  are re-carried from a run at `475c0362`, and the source ledger ships with them. v0.1 is frozen,
  unchanged.
- **v0.1 — 2026-09-28 (FAFF-1142).** Initial spec: the `schema:3` facade records and the
  on-disk keypair model, with schemas, hand-carried examples, and a CI validation test.
