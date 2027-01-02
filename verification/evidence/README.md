# Agent Delivery Evidence reference

A factory run leaves a ledger, event logs and records for individual
tickets. A pull request can carry a snapshot of some of those files,
called an anchor. This reference describes what readers of those files
can rely on.

For a specific pull request, [verify the evidence](../../docs/guide/verify-run-evidence.md).
For a job report, [review the run](../../docs/guide/inspect-a-run.md).

## Versions

| Version | Status | What it covers |
|---|---|---|
| [`v0.4/`](v0.4/) | tool-verification extension | Adds browser, vision and interaction verification methods with digest-bound artifact envelopes. Existing v0.3 anchors remain readable. |
| [`v0.3/`](v0.3/) | current | The anchor manifest, schemas for each permitted file and `faff evidence validate`. The plugin bundles a copy. |
| [`v0.2/`](v0.2/) | current integrity checks | The saved chain head, event verification, anchoring and the [six-part conformance statement](v0.2/conformance.md). |
| [`v0.1/`](v0.1/) | baseline | The ledger, events, acceptance checklist, review and holdout verdicts, merge and supersession records, build progress and lane boundary. |

The documents build on one another. Use v0.2 for integrity checks and v0.1
for the original files. The v0.2 conformance statement supersedes the
original. The specification version, the faff release and the `schema`
number in a log record have separate meanings.

## What validation establishes

| Check | What it covers |
|---|---|
| `faff evidence validate DIR` | File names, shapes and required values in a pull request snapshot. |
| `faff runcheck DIR` | Whether admitted tickets have valid recorded outcomes. |
| `faff events verify` | Agreement between the recorded history and its witness. |
| [Governance check](../../docs/guide/governance-check.md) | The recorded evidence for the checks required by the job. |
| [Commissaire records](../commissaire-facade/README.md) | Signatures, producer authentication and the limits of replay with public material. |

The producer supplies these files. Conforming data can still describe a
mistaken or incomplete account of the work. Compare claims with Git and
the tracker. Check who controlled the signing key.

## Versioning policy

Before 1.0, v0.1 and v0.2 are **immutable**. A typo or prose fix that
leaves the schema and every requirement unchanged can land in place.
From v0.3, record each change in the dated changelog and apply these rules.

- An **additive change to a JSON evidence document** can land in place.
  The implementation of `classifySchemaChange` determines what qualifies,
  including the rules for arrays.
- A change to a JSONL record lands in place in **schema-first, writer-second**
  order. Update the line validator with the schema.
- **Any other change** to a v0.3 schema needs a new minor version.

**Vocabulary sequencing:** Land the schema in one pull request before a
writer emits the new field, event type, effect kind or enum value in a
second pull request. The installed CLI validates each anchor with its
bundled schemas. Apply this order to both JSON and JSONL.

v1.0 is reserved for the first version an external consumer pins. The move
from `issue` to `unit` in this evidence format is reserved for v2.

## Schema authoring rules

1. Use JSON Schema Draft 2020-12 and `$id: faff/evidence/<version>/<name>`.
   Reference an existing contract for a body already defined in
   [the plugin](../../plugin/skills/faff/contracts/README.md).
2. Match the closed value lists in `DELIVERY_PROFILE` in
   [governance-profile.js](../../plugin/skills/faff/bin/lib/governance-profile.js).
3. Use scrubbed examples from runs where possible. Verify them in
   [the specification tests](../../test/evidence-spec.test.mjs).
4. For v0.3 and v0.4, run `node scripts/evidence-v0.3-compose.mjs --check` from the
   repository root to check the generated schemas and bundled copies.

A discrepancy with the validator calls for a correction to this reference.
Keep the enforcing check intact.

## Changelog

- **v0.4, 2027-01-02 (FAFF-1649).** Adds the optional `carried_from` string to a finding of
  `review-verdict.json`: the `finding_id` of the entry holding the previous round's finding that this
  entry's first occurrence carried, written only when `resolveRoundChain` accepted the carry. The key
  is omitted, not null-filled, when there is no link, which departs from the anchored writer's
  habit of filling every documented key; that keeps the change additive, so every committed anchor
  that validated still validates. The collation now groups findings on their own id (same file and
  normalised title) and no longer joins them on a reviewer's carry, so each entry is settled only by
  its own occurrences. A run in flight whose `review-verdict.json` was written by the old rule, for
  rounds holding an accepted carry, is refused by `faff pr open` after the upgrade: such a build
  starts a new graft run. Anchored verdicts on main are not recollated. v0.3 is unchanged.
- **v0.4, 2027-01-01 (FAFF-1556).** Adds the optional `chain` key to the `data` of a `build-start`
  event: an array of strings naming the issues one worker builds, in order. Schema-first: the field
  is optional and additive, no writer emits it yet, and FAFF-1544 adds the writer. Sentry reads it
  to age only the member a worker is on. v0.3 is unchanged.
- **v0.4, 2027-01-01 (FAFF-1627).** Adds the optional `build-decisions.json`, in which a build records
  its answers to the open questions of its committed spec and the decisions it made outside the
  acceptance criteria, as the 19th manifest entry (`versioned_by: "field"`) with its closed
  `build-decisions` schema. Schema-first: no writer emits the file yet, and FAFF-1621 adds it. The
  change is additive in place in v0.4 and adds no event type, so every committed anchor that
  validated still gives the same result. Nothing grades from the file. v0.3 is unchanged.
- **v0.4, 2027-01-01 (FAFF-1620).** Adds the optional `text_sha256` and `exception` keys to a
  criterion row of `ac-checklist.json`, the optional `ac-exception-ratification.json`, in which a
  person ratifies or rejects each criterion left unmet by exception, as the 18th manifest entry
  (`versioned_by: "field"`) with its closed `ac-exception-ratification` schema, and the
  `ac-exception-ratification-stamp` event type (30 event types), whose `data.sha256` is the digest
  of the exact bytes of the file. Schema first: no writer emits the keys, the file or the event yet.
  FAFF-1622 (a build records an exception), FAFF-1623 (stable criterion ids and digests) and
  FAFF-1624 (a person ratifies it) follow. The JSON document changes are additive under
  `classifySchemaChange` and land in place; the new run event type lands in place under the JSONL
  rule (schema first, writer second, line validator updated with the schema). Every committed anchor
  that validated still gives the same result. v0.3 is unchanged.
- **v0.4, 2026-12-30 (FAFF-1546).** Adds the `decision` and `required-decision` record kinds for
  `declared-effects.jsonl`, the optional `required_decisions` list on the `admission` payload and
  the optional `decision_check` record on the `effect-decision-verdict` and `conformed_to_contract`
  payloads. A decision's proof is an OpenSSH signature under the namespace
  `commissaire-decision-v1@shftwst.dev`. Schema-first: no command writes the new records yet. The
  change lands in place in v0.4 under the rule for a JSONL record, and the line validator needs no
  change. v0.3 is unchanged and keeps its seven kinds.
- **v0.4, 2026-12-28 (FAFF-1540).** The `decided_by`, `reason` and `decision_ref` patterns of
  `review-acceptance.schema.json` are rewritten so that matching time grows in proportion to the
  length of the value, not with its square. The accepted strings are unchanged, and
  `test/review-acceptance-schema.test.mjs` compares the old and new patterns on generated strings.
  `classifySchemaChange` calls a changed `pattern` non-additive. The change lands in place in v0.4,
  not in a new minor version, because no writer emits the record yet, no committed anchor holds one,
  no release carries the schema, and an older copy of v0.4 and a newer one accept and refuse the same
  strings. v0.3 is unchanged.
- **v0.4, 2026-12-28 (FAFF-1510).** Adds the optional `review-acceptance.json`, in which a person
  accepts named accepted-risk findings of one review verdict, as the 17th manifest entry
  (`versioned_by: "field"`) with its closed `review-acceptance` schema, and the
  `review-acceptance-stamp` event type (29 event types), whose `data.sha256` is the digest of the
  exact bytes of the file. Schema-first: no writer emits the file or the event yet. FAFF-1500 (a code
  review cannot pass with an open finding or a serious risk that only the builder accepted) adds the
  writer. Additive under the versioning rule: every committed anchor that validated still gives the
  same result. v0.3 is unchanged. `scripts/evidence-v0.3-compose.mjs` now composes the v0.4 log
  schemas as well, so v0.4 is checked against its per-type sources.
- **v0.3 and v0.4, 2026-12-23.** The `sentry-checkpoint` and `sentry-trip` events accept
  the optional effect source references that the sentry already reports. Earlier records
  remain valid. Both formats reject raw effect targets in these references.
- **v0.4, 2026-12-09.** Adds optional `delivery-scope.json` with source, plan,
  approval and included/deferred AC bindings. `ac-checklist.json` and
  `spec-commit.json` accept optional delivery identity/scope digests;
  `evidence_persisted` accepts optional scope/spec-commit custody digests.
  Schema-first only: no runtime subset writer or grading behaviour is introduced.
  Existing documents remain valid. Approval references remain emitter-authored
  consistency evidence, not human-authenticity proof.
  Existing assessment conflict references replace unsupported `minLength: 1` with
  the equivalent `[\s\S]` pattern so candidate-schema classification can run.

- **v0.3, 2026-11-15 (FAFF-1478, current).** `evidence_persisted` items in `run-ledger.json` gain the
  optional `human_only_acs_sha256`, the leaf sha256 of the run-dir `human-only-acs.json` that the
  dispatcher verified. Additive: every committed anchor that validated still gives the same result.
- **v0.3 — 2026-11-15 (FAFF-1476, current).** Adds `human-only-acs.json` as a thirteenth
  manifest entry (`versioned_by: "field"`) with its closed `human-only-acs` schema, and the
  `human-only-acs-stamp` event type (28 event types), whose `data.sha256` is the digest of the
  exact bytes of the file. `faff evidence write human-only-acs` writes both. Additive under the
  draft rule: every committed anchor that validated still gives the same result, and nothing
  reads the file to decide a merge yet.
- **v0.3 — 2026-10-17 (FAFF-1261, current, slice 6).** v0.3 freezes and becomes current: the
  per-PR mint (`faff events anchor`) validates a staged anchor and refuses one that fails its
  schema, and the governance-check Action's `evidence-schema` input defaults to `require`. The
  freeze covers v0.3 as it stands, including two in-place additions that had no entry before:
  FAFF-1287's optional `ac_id` and `verifications` on `ac-checklist` criteria, and FAFF-1268's
  published `review-round` schema. A `holdout.json` must carry the issue named by
  `chain-head.json`. The `faff evidence write ac-checklist` writer now requires an `ac_id` on every
  criterion; that is a writer rule, not a schema change, so anchors with absent or `null` ids still
  validate. The draft rule is replaced by the versioning rule above.
- **v0.3 — 2026-10-18 (FAFF-1342, draft, schema slice of FAFF-1291).** Adds the optional, closed
  top-level `delegated` array to `holdout-anchored.schema.json`, so `holdout.json` can list every
  criterion the code-blind judge did not judge with the verifier that covers it. `required` and
  `schema_version` are unchanged. Additive under the draft rule: every committed anchor that
  validated still gives the same result. The writer that fills it is FAFF-1291.
- **v0.3 — 2026-10-14 (FAFF-1260, draft, slice 5).** Closes the log payloads: one schema per
  event type (27, including `evidence-terminal-only`), per effect kind (16) and per schema-3 record
  kind (8), under `v0.3/schema/events/`, `effects/` and `commissaire/`, composed into
  `run-event.schema.json` and `declared-effect.schema.json` by `scripts/evidence-v0.3-compose.mjs`.
  Every writer of either log now checks each record inside its append lock. Additive under the
  draft rule: every committed line the line validators accept still passes.
- **v0.3 — 2026-10-14 (FAFF-1256, draft).** Adds `v0.3/`: closed schemas for every file the
  per-PR mint can place in an anchor, `anchor-manifest.json`, four prose pages and the
  read-only `faff evidence validate` command. The subset validator gains `type` unions
  including `null`, `additionalProperties` as a schema, `minItems`, `pattern` and
  `discriminator`; its `enum` message no longer prints the offending value. v0.1 and v0.2 are
  not edited.
- **v0.2 — 2026-07-24 (FAFF-601, documenting FAFF-568).** Adds the `chain-head.json`
  witness artifact, `faff events verify`/`faff events anchor`, and governance-check's
  sixth `integrity` leg. v0.1's OUT OF SCOPE bullet excluding this surface (written before
  FAFF-568 shipped) is retired — see `v0.2/anchor-integrity.md` and
  `v0.2/conformance.md`.
- **v0.1 — 2026-07-24 (FAFF-601).** Initial spec: nine pages describing the run-ledger,
  events log, and five per-issue floor artifacts plus two supporting artifacts, as they
  shipped at landing time. Chain construction documented as normative; chain
  anchoring/verification explicitly out of scope (see v0.2 above — that exclusion no
  longer holds).

2026-12-07: v0.4 optionally records closed AC assessment facts. Schema lands before runtime writers. Historical documents remain valid; no existing enum or event vocabulary changes.
