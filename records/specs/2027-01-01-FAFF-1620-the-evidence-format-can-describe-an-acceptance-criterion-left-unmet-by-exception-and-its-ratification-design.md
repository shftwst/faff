# `FAFF-1620`: the evidence format can describe an acceptance criterion left unmet by exception, and its ratification

> Spec: faffter-dark-nlspec · 2027-01-01 · interactive · claude-code/unknown · faff 0.49.0 · confidence: high. Full spec on Linear FAFF-1620.

Spec for tracker issue `FAFF-1620`, the first of six sub-issues of `FAFF-1618` (acceptance criteria have no tamper-evident identity, and a build has no bounded way to handle one that is wrong). Audience: the builder, and the reviewers of the one pull request this ticket produces. The operator's decisions of 31 December 2026, recorded on `FAFF-1618`, are settled and not reopened here.

## 1. WHY

This ticket adds three pieces of vocabulary to the v0.4 evidence format, with no command that writes them:

- an optional `exception` object on a criterion row of `ac-checklist.json`, saying the criterion is unmet, why, and what was built instead;
- an optional `text_sha256` field on a criterion row, the SHA-256 of the criterion's whitespace-normalised text;
- a new anchored file, `ac-exception-ratification.json`, in which a person ratifies or rejects one exception per entry, bound to evidence digests, plus its `ac-exception-ratification-stamp` event.

**Problem.** The stored checklist knows only `passed: true` or `false`, so a build that finds a criterion wrong or impossible has nowhere to record it and must change the approved spec after code exists. The next tickets (a build records an exception, `FAFF-1622`; a person ratifies it, `FAFF-1624`; stable ids and digests, `FAFF-1623`) all need these shapes first. The repository rule puts schema and writer in separate pull requests (`verification/evidence/README.md`, "Vocabulary sequencing"), so this ticket is the schema pull request.

**Design principles.**

- **The criterion stays unmet.** An exception never turns a row into a pass. A row with an exception keeps `passed: false`, and `all_verified` stays false. Only a later merge check (`FAFF-1624`) may accept a ratified exception, and it does so beside the failed row, not by rewriting it.
- **Copy the review acceptance record.** `review-acceptance.json` and `review-acceptance-stamp` (`FAFF-1510`, pull request 1690) are the pattern: a self-declared, stamped, anchored file in v0.4, schema first, the writer later. Field names, patterns and documentation follow it wherever the meaning is the same.
- **Additive, in place.** Nothing here needs a new evidence bundle version. Every committed anchor that validates today validates after the change. The JSON document changes are additive under `classifySchemaChange` and land in place; the new run event type lands in place under the JSONL rule in `verification/evidence/README.md` (schema first, writer second, line validator updated with the schema).

**Reference context.**

| System | Language | Relevance |
|---|---|---|
| `verification/evidence/v0.4/schema/ac-checklist.schema.json` and its bundled copy `plugin/skills/faff/contracts/evidence-v0.4/schema/ac-checklist.schema.json` | JSON Schema | The two checklist schema copies that gain `exception` and `text_sha256` |
| `verification/evidence/v0.4/schema/review-acceptance.schema.json`, `events/review-acceptance-stamp.schema.json` | JSON Schema | The pattern this ticket copies |
| `verification/evidence/v0.4/schema/commissaire/decision.schema.json`, `waive` meaning | JSON Schema | The shape the ratification entry maps onto later (`FAFF-1546`) |
| `verification/evidence/v0.4/anchor-manifest.json` and its bundled copy | JSON | Gains an 18th entry |
| `plugin/skills/faff/bin/lib/evidence.js`, `classifySchemaChange` and `closedSubschema` | JavaScript | Decides that a new optional closed property is additive |
| `plugin/skills/faff/bin/lib/evidence.js`, `anchoredAcChecklist` | JavaScript | The checklist writer; it picks named keys, so it drops the new fields |
| `plugin/skills/faff/bin/lib/governance-profile.js`, `DELIVERY_PROFILE` | JavaScript | Event type lists that gain the stamp |
| `scripts/evidence-v0.3-compose.mjs` | JavaScript | Composes `run-event.schema.json` for v0.3 and v0.4 and checks the bundled copies |

**Scope.** Schema files, examples, documentation pages, the event type registry and tests in the v0.4 evidence format. v0.3 is unchanged.

## 2. OUT OF SCOPE

| Item | Reason | Where it would go |
|---|---|---|
| Any writer of `exception`, `text_sha256` or the ratification file | Schema first, writer second | `FAFF-1622` (exception), `FAFF-1624` (ratification), `FAFF-1623` (digest) |
| Copying `ac-exception-ratification.json` into an anchor at mint | That is part of the writer | `FAFF-1624`, the anchor mint in `events.js` |
| Any change to grading, `readAcFloor`, the merge gate or the `governance-check` CI leg | Behaviour, not vocabulary | `FAFF-1624`, `merge-gate-floor.js` |
| Minting `ac-N` ids, showing 8 hex characters, refusing duplicate text | Identifier work | `FAFF-1623` |
| Who may raise an exception (builder, or also the operator) | An open question of `FAFF-1622`; a raiser field can be added later as an optional property, which is additive | `FAFF-1622` |
| Marking a criterion as not open to exception | It belongs to how the spec states the criterion, not to the exception record; `FAFF-1622` already lists it | `FAFF-1622` |
| A restart outcome (pull request closed, worktree discarded, fresh prep) | See the decision in section 6 | `FAFF-1624` |
| Expiry of a ratification | An open question of `FAFF-1624`; an optional `expires_at` can be added later | `FAFF-1624` |
| A judge as decider on lights-out runs | Needs a decider independent of the runner | `FAFF-1625`, `FAFF-1499` |
| The link from a criterion to a product requirement | Owned elsewhere | `FAFF-1535` |
| v0.3 schemas | The current format is v0.4 (`SPEC_VERSION` in `evidence.js`); `FAFF-1510` and `FAFF-1546` also left v0.3 alone | none |

## 3. WHAT

### Vocabulary

| Term | Meaning |
|---|---|
| Criterion row | One entry of `criteria` in `ac-checklist.json` |
| Exception | The `exception` object on a criterion row: the criterion is unmet, with a justification and what was built instead |
| Ratification entry | One entry of `ratifications` in `ac-exception-ratification.json`: a person's decision on one exception |
| Normalised criterion text | The row's `ac` string with leading and trailing whitespace removed and every run of whitespace (characters JavaScript `\s` matches) replaced by one space |
| Text digest | Lowercase hex SHA-256 of the UTF-8 bytes of the normalised criterion text |
| Checklist digest | Lowercase hex SHA-256 of the exact bytes of the `ac-checklist.json` the decider read |

### Criterion row additions (`ac-checklist.schema.json`, both copies)

```
RECORD CriterionRow:                 # existing keys unchanged
  ...
  text_sha256: String?               # optional; ^[a-f0-9]{64}$; the text digest of this row's `ac`
  exception: CriterionException?     # optional; closed object

RECORD CriterionException:           # additionalProperties: false; all keys required
  justification: String              # contains a visible character (pattern \S); may span lines
  built_instead: String              # contains a visible character (pattern \S); may span lines
  recorded_at: String                # ISO 8601 date-time ending in Z or a numeric offset,
                                     # same pattern as review-acceptance recorded_at

  # Writer-enforced (FAFF-1622), stated in the schema description, not checkable by this schema:
  CONSTRAINT row.passed = false
  CONSTRAINT row.ac_id is a non-null string
  CONSTRAINT row.text_sha256 is present and equals the text digest of row.ac
```

`text_sha256` is `type: "string"` only, never `null`: absent means not recorded. Both properties are closed under `closedSubschema`, so `classifySchemaChange(main schema, new schema)` reports `additive: true` with no reasons.

### `ac-exception-ratification.json` (new, v0.4)

```
RECORD AcExceptionRatification:      # $id faff/evidence/v0.4/ac-exception-ratification; closed
  schema_version: 1                  # enum [1]
  faff_version: String?              # optional, as in every evidence document
  issue: String                      # pattern ^(?!.*\.\.)[A-Za-z0-9][A-Za-z0-9._-]*$ (as review-acceptance)
  ratifications: List<RatificationEntry>   # minItems 1; in the order recorded

RECORD RatificationEntry:            # closed; all keys required
  ac_id: String                      # the qualified id pattern of ac-checklist ac_id
                                     # ^[a-z][a-z0-9]{1,15}-[1-9][0-9]*#(ac-[1-9][0-9]*|done:[1-9][0-9]*)$
  text_sha256: String                # ^[a-f0-9]{64}$; the text digest of the excepted criterion
  outcome: Enum                      # ratified | rejected
  subject: RECORD                    # closed; both keys required
    kind: Enum                       # ac-checklist
    sha256: String                   # ^[a-f0-9]{64}$; the checklist digest
  decided_by: String                 # "Name <email>", same pattern as review-acceptance
  role: Enum                         # operator
  authentication: Enum               # self-declared
  reason: String                     # one line with a visible character, same pattern as review-acceptance
  decision_ref: String | null        # one line with a visible character, or null
  recorded_at: String                # same pattern as review-acceptance recorded_at
```

The schema description states, as the review acceptance schema does, the writer (`FAFF-1624`, a command run at a terminal), that the writer appends one `ac-exception-ratification-stamp` event after each write, that the latest stamp for an issue is the one that counts, that the record is self-declared, and the rules only the writer enforces: `issue` names the run directory's issue; each entry names a row that carries an exception; `text_sha256` and `subject.sha256` are the digests the writer read; entries are appended, never edited or removed; `reason` and `decision_ref` hold no known secret value and a URL `decision_ref` has no query string.

### `ac-exception-ratification-stamp` event (new, v0.4 only)

A copy of `review-acceptance-stamp` with the type name changed: schema-2 envelope (`schema`, `run_id`, `seq`, `ts`, `phase`, `type`, `prev`, `issue`, `data`), closed `data` with required `issue` (pattern `.`) and `sha256` (`^[0-9a-f]{64}$`, the digest of the exact file bytes). It is issue-scoped: `DELIVERY_PROFILE.event_types` and `issue_scoped_types` list it directly after `review-acceptance-stamp`. It is a schema-2-only type in the composer.

### What a ratification binds to

A ratification entry binds to two digests, never to the branch head (recording a ratification adds a commit, so the head would always differ):

| Digest | Field | Stops matching when |
|---|---|---|
| Checklist digest | `subject.sha256` | The checklist is rewritten for any reason, such as a regrade (the old one moves to `grade-history/`) |
| Text digest | `text_sha256` | The criterion's text changes |

The meaning, stated in `evidence-documents.md` for `FAFF-1624` to implement: an entry applies to a row when its `ac_id` equals the row's `ac_id`, its `text_sha256` equals the row's `text_sha256`, and its `subject.sha256` equals the digest of the `ac-checklist.json` in the same anchor. For each `ac_id`, the last entry in `ratifications` is the one that counts. A rejected or non-matching entry accepts nothing.

### Mapping onto the Commissaire `waive` decision

Each ratification entry with `outcome: ratified` maps onto one `waive` decision payload (`decision.schema.json`); `rejected` maps onto `reject`. The table goes into `evidence-documents.md`.

| `waive` field | From the ratification | Present now? |
|---|---|---|
| `meaning` | `outcome`: `ratified` gives `waive`, `rejected` gives `reject` | yes |
| `subject.kind`, `subject.sha256` | `subject.kind`, `subject.sha256` | yes |
| `decider.principal` | the email inside `decided_by` (the `waive` pattern allows no spaces) | yes |
| `decider.principal_kind` | always `person` | implied by `role: operator` |
| `decider.role` | `role` | yes |
| `decider.authority` | none; maps to `null` | absent until a decider independent of the runner exists (`FAFF-1499`) |
| `authentication.method` | `self-declared` gives `declared` | yes |
| `authentication.proof` | none | absent until signatures (`FAFF-1499`) |
| `independence` | none; maps to `null` | absent until an independent decider exists (`FAFF-1499`, `FAFF-1625`) |
| `context.unit_id` | `issue` | yes |
| `context.decided_at` | `recorded_at` | yes |
| `context.reference` | `decision_ref` | yes |
| `context.contract_revision`, `context.rule_version` | none | absent until a decision writer exists (`FAFF-1499`) |
| `reason` | `reason` | yes |
| `waiver.scope` | `[ac_id]`, one criterion | yes |
| `waiver.expires_at` | none; maps to `null` | absent; expiry is an open question of `FAFF-1624` |

A declared decision never satisfies a requirement in Commissaire (`FAFF-1546`). The ratification file is a faff evidence document, not a Commissaire record, and makes no claim to be one.

### Known limit: the ratification is self-declared

Nothing in this ticket stops a builder writing both an exception and a ratification of it: `decided_by` is a free string, `authentication` can only be `self-declared`, and the schema cannot tell who wrote the file. This is the operator's recorded decision of 31 December 2026 on `FAFF-1618` ("An anchored file now, marked self-declared, shaped to map onto the Commissaire `waive` decision later"). No merge path trusts the file until `FAFF-1624`: `readAcFloor`, the merge gate and the `governance-check` leg do not read it here. `FAFF-1624` adds the only writer, which refuses without a terminal on standard input (a pseudo-terminal still defeats that, so the record stays self-declared), and the merge check. `FAFF-1499` adds authenticated decisions by a producer other than the runner. The ratification schema description and `evidence-documents.md` state this limit.

### Enum growth is not additive

`classifySchemaChange` compares an enum as a whole and reports a widened enum as `enum changed`, which is not additive (checked on main `8fc8430c`: widening `["a"]` to `["a","b"]` returns `additive: false`). A later value for `outcome` (such as `restart`), `subject.kind`, `role` or `authentication` therefore needs a new minor version of the evidence format. A new optional closed property, such as a raiser field or `expires_at`, stays additive.

## 4. HOW

**Files the build changes.** Each schema change is made in `verification/evidence/v0.4/` and its bundled copy `plugin/skills/faff/contracts/evidence-v0.4/`, and `node scripts/evidence-v0.3-compose.mjs --check` passes.

| File | Change |
|---|---|
| `schema/ac-checklist.schema.json` | Add `text_sha256` and `exception` to the criterion row; extend the description with the writer-enforced constraints |
| `schema/ac-exception-ratification.schema.json` | New |
| `schema/events/ac-exception-ratification-stamp.schema.json` | New |
| `schema/run-event.schema.json` | Recomposed by the script with the new type |
| `schema/examples/` | Valid and invalid examples for the ratification file and the stamp; a checklist example row with `text_sha256` and `exception` |
| `anchor-manifest.json` | `ac-exception-ratification.json`, `schema/ac-exception-ratification.schema.json`, `json`, `versioned_by: field`, after `review-acceptance.json` |
| `schema/examples/anchor-manifest.example.json` and its invalid twin | Follow the manifest |
| `anchor-manifest.md` | New row; "18 files, 16 copied by the mint"; the mint does not copy the new file until `FAFF-1624` |
| `evidence-documents.md` | Table row; sections on the criterion row additions (with the normalisation rule) and the ratification file, the binding rule and the `waive` mapping table |
| `logs.md` | Stamp row: required issue, `issue`* and `sha256`* |
| `plugin/skills/faff/bin/lib/governance-profile.js` | The stamp in `event_types` and `issue_scoped_types` |
| `scripts/evidence-v0.3-compose.mjs` | The stamp in the schema-2-only list and in the v0.4 per-type set, kept out of v0.3 |
| `verification/evidence/README.md` | Dated changelog entry for v0.4 (`FAFF-1620`) |
| `test/` | A new test file for this ticket, and the existing count and v0.3-filter tests updated (`evidence-payload-coverage`, `evidence-v0.3`, `review-acceptance-schema`, `evidence-spec`, `validator-extension-baseline` fixture) |

`governance-profile.js` is an existing JavaScript module; this is a small edit and stays JavaScript (repository rule). No new library module is added.

**Validator keywords.** Use only keywords both validator copies enforce (`validate-schema.mjs` and `contract-engine.js`): `type`, `required`, `properties`, `enum`, `additionalProperties`, `items`, `minItems`, `maxItems`, `pattern`, `discriminator`, `propertyNames`, `uniqueItems`. Inside `ac-checklist.schema.json` use only the classifier's subset (the list above without `propertyNames` and `uniqueItems`), or the change stops being additive.

**Anti-pattern:** encoding "one entry per `ac_id`" or "`passed` is false when `exception` is present" in the schema with `uniqueItems`, `if`/`then` or `not`. Why: `uniqueItems` compares whole entries, and the conditional keywords are not enforced by either validator, so the schema would claim a rule it cannot check. These rules belong to the writers and are stated in the descriptions.

**Anti-pattern:** a pattern with nested or overlapping quantifiers for the multi-line text fields. Why: `FAFF-1540` rewrote review-acceptance patterns because matching time grew with the square of the length. `\S` (unanchored) is linear.

### Edge cases

- A row with `exception` but `passed: true` validates against the schema. The writer refuses it (`FAFF-1622`); the merge floor never reads the exception as a pass (`FAFF-1624`).
- `ratifications: []` is refused (`minItems: 1`); a file is written only when there is a decision.
- `text_sha256: null` is refused on the row and in a ratification entry.
- An anchor without the ratification file validates as before.
- A directory holding a single evidence document validates on that document alone: `faff evidence validate` checks each file present against its manifest entry in the bundled copy and requires no other file. This is existing behaviour on main (`test/review-acceptance-schema.test.mjs` runs it on a directory holding only `review-acceptance.json`, valid and invalid), and the scenarios below rely on it.

## 5. SCENARIOS

```
Given an anchor directory holding only a valid ac-exception-ratification.json
When `faff evidence validate` runs on the directory
Then it exits 0
```

```
Given an anchor directory holding only an ac-exception-ratification.json whose ratification entry has outcome "waived"
When `faff evidence validate` runs on the directory
Then it exits non-zero and names the outcome field
```

```
Given an anchor directory holding an ac-checklist.json with one criterion row carrying passed false, an ac_id, a text_sha256 and an exception
When `faff evidence validate` runs on the directory
Then it exits 0
```

```
Given an anchor directory holding an ac-checklist.json whose exception object has an extra key "approved"
When `faff evidence validate` runs on the directory
Then it exits non-zero
```

## 6. DESIGN DECISION RATIONALE

**Where does the exception live: on the criterion row, or in its own file?**
- On the row: the unmet criterion and its exception are one record, so "one criterion per exception record" holds by construction; the pull request renderer and `readAcFloor` already read the row; additive in place; no new manifest entry.
- Own file (`ac-exceptions.json`): could require `ac_id` and `text_sha256` in the schema, but adds a manifest entry and a join between two files that must agree, and lets the exception drift from the row it describes.

**Chosen:** on the criterion row, as an optional `exception` object. The schema cannot require `ac_id` and `text_sha256` when `exception` is present, so the writer does, as review-acceptance already leaves rules to its writer.

**Does the exception repeat `ac_id` and `text_sha256`?**
- Repeat: self-contained, but two copies on one row that must agree.
- Use the row's own fields: one copy.

**Chosen:** use the row's own `ac_id` and `text_sha256`; the writer requires both when it writes an exception.

**One ratification file per issue with a list, or one file per exception?**
- List: one manifest entry, one stamp type, the same shape as review-acceptance's `accepted` list.
- One file per exception: the manifest names fixed files, so it cannot hold a variable set.

**Chosen:** one file per issue with a `ratifications` list, one criterion per entry, appended in order; for each `ac_id` the last entry counts. Append-only keeps the earlier decision in the file, which a strict quality system expects.

**Where does the binding digest sit: on the file, or on each entry?**
- File: one digest for every entry, so a ratification made before a regrade and one made after cannot sit in one file.
- Entry: each decision names exactly what it read.

**Chosen:** on each entry (`subject`, `text_sha256`).

**Which digests does a ratification bind to?** The operator decided evidence digests, not the branch head.
- Checklist digest only: misses a reworded criterion when the checklist is rewritten with new text and an old entry is copied forward.
- Text digest only: survives a regrade, so a ratification would carry over to new evidence nobody looked at.
- Both.

**Chosen:** both, the checklist digest as `subject` and the text digest. The review verdict digest is not bound; whether the exception goes to the code review is an open question of `FAFF-1622`, and adding a subject kind later widens the `subject.kind` enum, which is not additive (see Enum growth is not additive, section 3).

**Does the shape carry a third outcome for a restart?** The operator's view: going back to prep closes the pull request, discards the worktree and starts prep afresh, so nothing of the old build is kept.
- Third outcome `restart`: records the choice in an anchor that is thrown away with the branch.
- Two outcomes: the restart is recorded by closing the pull request and by the new prep.

**Chosen:** two outcomes, `ratified` and `rejected`. Whether the ratify command offers a restart, and where it is recorded, is left to `FAFF-1624`. Adding a `restart` value later widens the `outcome` enum, which is not additive (see Enum growth is not additive, section 3).

**What text does the text digest cover, and how is it normalised?** The operator decided whitespace normalisation.

**Chosen:** the row's `ac` string, trimmed, each run of `\s` characters replaced by one space, UTF-8, SHA-256, lowercase hex. No Unicode normalisation and no case folding, so any visible change to the words changes the digest. `FAFF-1623` keeps `ac` equal to the spec text it hashes.

**Which `waive` fields does the ratification carry now?**

**Chosen:** those a self-declared person's decision can state honestly (see the mapping table). `independence`, `decider.authority`, `authentication.proof`, `context.contract_revision`, `context.rule_version` and `waiver.expires_at` are absent until a decider independent of the runner and a decision writer exist (`FAFF-1499`); adding any of them later as an optional property is additive.

**Can a spec mark a criterion as not open to exception, in this shape?**

**Chosen:** not in this shape. It describes the criterion, not the exception, and `FAFF-1622` owns the question.

## 7. OPEN QUESTIONS AND ASSUMPTIONS

No open questions.

**Assumes:** pull request 1699 (`FAFF-1500`, draft) still edits `anchor-manifest.md` and `evidence-documents.md` in both v0.4 trees. Before starting, the builder runs `gh pr view 1699 --json state,files` and, if it has merged, rebases onto main first; the two changes touch different rows and sections.

## 8. DONE

### From WHY

- [ ] Every anchored `ac-checklist.json` committed under `.faff/anchors/` gives the same `faff evidence validate` result before and after the change.
- [ ] `classifySchemaChange`, given the v0.4 `ac-checklist.schema.json` from main as base and the new one as head, returns `additive: true` with an empty reasons list, for both copies.
- [ ] v0.3 schemas, manifest and examples are byte-identical to main.

### From WHAT (criterion row)

- [ ] Both `ac-checklist.schema.json` copies accept a row with `text_sha256` of 64 lowercase hex characters and refuse 63 characters, uppercase hex and `null`, through both validator copies.
- [ ] Both copies accept a row with an `exception` holding `justification`, `built_instead` and `recorded_at`, and refuse it when any of the three is missing, when `justification` or `built_instead` is only whitespace, when `recorded_at` is not a date-time, and when it has an extra key.
- [ ] A `justification` spanning several lines is accepted.
- [ ] The checklist schema description names `FAFF-1622` as the writer and states that the writer requires `passed: false`, a non-null `ac_id` and a matching `text_sha256` on a row with an exception.
- [ ] `faff evidence write ac-checklist` given a row with `text_sha256` and `exception` on stdin writes a checklist without either key.

### From WHAT (ratification file and stamp)

- [ ] `ac-exception-ratification.schema.json` exists in both v0.4 trees with `$id` `faff/evidence/v0.4/ac-exception-ratification`, the fields and patterns of section 3, every object closed, every key required except `faff_version`.
- [ ] Through both validator copies the valid example passes; each required key removed fails; an unknown key at the root, in an entry and in `subject` fails; `outcome` other than `ratified` or `rejected` fails; `subject.kind` other than `ac-checklist` fails; `ratifications: []` fails; an `ac_id` outside the qualified id pattern fails.
- [ ] `faff evidence validate` on a directory holding only a ratification file whose entry has `outcome: "waived"` exits non-zero and its output names the `outcome` field (scenario 2).
- [ ] The ratification schema description names `FAFF-1624` as the writer, says the record is self-declared and that the latest stamp counts, and lists the writer-enforced rules of section 3, including append-only.
- [ ] `ac-exception-ratification-stamp.schema.json` exists in both v0.4 trees, equal to the `review-acceptance-stamp` schema apart from its `$id`, title, description and type name.
- [ ] `DELIVERY_PROFILE.event_types` and `issue_scoped_types` list `ac-exception-ratification-stamp` directly after `review-acceptance-stamp`.
- [ ] The composed v0.4 `run-event.schema.json` maps 30 schema-2 types, including the stamp, and the composed v0.3 schema does not contain it; `node scripts/evidence-v0.3-compose.mjs --check` exits 0.
- [ ] `faff events validate` accepts the stamp example line and refuses it without its top-level `issue`.
- [ ] Both v0.4 manifests list `ac-exception-ratification.json` after `review-acceptance.json`, 18 entries; the manifest examples follow.
- [ ] The text digest in the checklist example row and in the ratification example equals the SHA-256 of that row's normalised `ac` text, recomputed in the test.
- [ ] Every new example is synthetic (no real names, emails or run ids) in both trees.
- [ ] The ratification schema description and `evidence-documents.md` in both trees state the known limit: the record is self-declared, nothing stops a builder writing both files, no merge path reads it until `FAFF-1624`, and `FAFF-1624` and `FAFF-1499` narrow the gap.

### From WHAT (documentation)

- [ ] `evidence-documents.md` in both trees describes the criterion row additions with the normalisation rule, the ratification file field by field, the binding rule (match on `ac_id`, `text_sha256` and checklist digest; last entry per `ac_id` counts) and the `waive` mapping table with the absent fields.
- [ ] `anchor-manifest.md` in both trees lists the new file and states 18 entries, 16 copied by the mint.
- [ ] `logs.md` in both trees has the stamp row.
- [ ] `verification/evidence/README.md` has a dated v0.4 changelog entry for `FAFF-1620` that says schema first, no writer, the JSON document changes additive under `classifySchemaChange` and in place, the new run event type in place under the JSONL rule (schema first, writer second, line validator updated with the schema), v0.3 unchanged.

### From HOW

- [ ] No file under `plugin/skills/faff/bin/lib/` changes apart from `governance-profile.js`.
- [ ] The new tests live in `test/` and add no `--selftest` block.
- [ ] `test/ac-exception-schema.test.mjs` passes, and the updated `test/evidence-payload-coverage.test.mjs`, `test/evidence-v0.3.test.mjs`, `test/review-acceptance-schema.test.mjs`, `test/evidence-spec.test.mjs` and `test/validator-extension-sweep.test.mjs` pass.
- [ ] The full gate passes (`faff graft verify-build`).

### Integration smoke test

```
1. In a scratch run that admits FAFF-1, pipe this payload to faff events append --run <run>:
   {"phase":"build","type":"ac-exception-ratification-stamp","issue":"FAFF-1","data":{"issue":"FAFF-1","sha256":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"}}
   It exits 0, and the last line of events.jsonl has schema 2, that type, issue FAFF-1 and that data.
   The same payload without the top-level issue exits 1 and appends nothing.
   Neither command reads any ratification file: append checks the line's shape only, as it does for review-acceptance-stamp today.
2. In a scratch directory, place the valid ratification example as ac-exception-ratification.json and a checklist with one excepted row as ac-checklist.json.
3. faff evidence validate <directory> exits 0; faff events validate on the run's events.jsonl exits 0.
```

## Follow-up tickets

None new. `FAFF-1622`, `FAFF-1623` and `FAFF-1624` consume these shapes.

## Methodology critique

Methodology: faffter-dark-methodology-agile-delivery

| Check | Finding | Suggested action |
|---|---|---|
| Size | One pull request of schema files, examples, pages and tests, in two mirrored trees; about one day, as the ticket says. The copy of the review acceptance pattern keeps it mechanical. | No issues |
| Workstream fit | Sits in the project "Agentic delivery is defensible under a strict quality system" with its five siblings; the shapes serve that outcome directly. | No issues |
| Dependencies | Blocks `FAFF-1622` and `FAFF-1623` (links present). `FAFF-1624` reads the ratification shape and reaches this ticket only through `FAFF-1622`, which is enough for ordering. Draft pull request 1699 edits two of the same documentation pages; the edits are in different rows and sections. | Merge whichever is ready first; the other rebases |
| Risk | No unvalidated assumption: the additive rule is checked by `classifySchemaChange`, and the precedent shipped the same way in pull request 1690. | No spike needed |

```faff-contract:spec-readiness
{"confidence":"high","decisions":[{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"assumes"}],"self_review":[{"severity":"minor","disposition":"fixed","disposition_rationale":"The integration smoke test appended a stamp whose digest could not match the copied file; rewritten to validate the stamp line and the documents separately, rechecked."},{"severity":"minor","disposition":"refuted","disposition_rationale":"Checked that faff evidence validate names the failing field (it printed authentication: value not in enum for the review-acceptance invalid example), so the second scenario is observable."},{"severity":"minor","disposition":"refuted","disposition_rationale":"Checked that anchoredAcChecklist in evidence.js picks named keys, so the checklist writer drops exception and text_sha256 and no writer emits them in this pull request."},{"severity":"major","disposition":"refuted","disposition_rationale":"A builder can write both an exception and its ratification. Operator decision 3 of 31 December 2026 on the parent ticket chose an anchored self-declared file now; the spec now states the known limit, that no merge path reads the file until the ratify ticket, and which tickets narrow it."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Enum growth was called additive. Checked classifySchemaChange: a widened enum reports enum changed, not additive. Section 3 and section 6 now say a new enum value needs a new minor version."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Scenario 2 required the validator to name the outcome field but no DONE item did; added a DONE item matching the scenario."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Fixed after round 5: the spec called the whole change additive in place without covering the new run event type; section 1 and the changelog DONE item now say the JSON document changes are additive under classifySchemaChange and the event type lands in place under the README JSONL rule."}]}
```

confidence: high
build-tier: complex
admissibility: admissible
