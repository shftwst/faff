# Evidence documents

An evidence document is an anchor file whose manifest entry has `versioned_by: "field"`. Each
requires `schema_version` with the value `1`. The three run-state documents are stamped from
FAFF-1258, and graft's three review documents from FAFF-1267 and FAFF-1277; `holdout.json` from
FAFF-1259; `human-only-acs.json` from FAFF-1476.

| File | Schema | Writer today | Starts stamping |
|---|---|---|---|
| `run-ledger.json` | `run-ledger` | `run-ledger.js` and several other CLI writers, plus agents following SKILL prose | FAFF-1258 |
| `build-progress.json` | `build-progress` | `buildProgressApplyComplete` (`effects.js`) | FAFF-1258 |
| `landing-progress.json` | `landing-progress` | `landingProgressApplyFixCycle` (`effects.js`) | FAFF-1258 |
| `ac-checklist.json` | `ac-checklist` | `faff evidence write ac-checklist`, called by graft Step 8 | FAFF-1277 |
| `review-verdict.json` | `review-verdict-anchored` | `faff evidence write review-verdict`, collating the rounds `faff evidence record-review-round` records, called by graft Step 9 | FAFF-1277 |
| `spec-review-verdict.json` | `spec-review-verdict-anchored` | `faff evidence write spec-review-verdict`, called by graft Step 9b | FAFF-1267 |
| `holdout.json` | `holdout-anchored` | `holdout_step` | FAFF-1259 |
| `human-only-acs.json` | `human-only-acs` | `faff evidence write human-only-acs`, called by `faff pr open` | FAFF-1476 |
| `review-acceptance.json` | `review-acceptance` | `faff review-acceptance record` | FAFF-1500 |
| `ac-exception-ratification.json` | `ac-exception-ratification` | none yet; the writer comes with FAFF-1624 | FAFF-1620 |
| `build-decisions.json` | `build-decisions` | none yet; FAFF-1621 | FAFF-1621 |

## The `faff_version` field

Every document in the table above, and each `owner` and `owner_history` entry of the run ledger,
accepts an optional string `faff_version` (FAFF-1395): the faff plugin release that wrote it, such
as `0.42.0`, or `unknown` when the release could not be resolved. The writers stamp it directly
after `schema_version`. A document written before FAFF-1395 has no such field, and is still valid.
`build-progress.json` and `landing-progress.json` carry the release of whichever writer wrote them
last; the other documents carry the release that wrote them. In the ledger it sits in `owner`, so a
resume records the resuming release in the new owner and keeps the earlier owner's in
`owner_history`. The addition is optional and does not change `schema_version`.

## The `utc_offset_min` field

Each `owner` and `owner_history` entry of the run ledger accepts an optional integer
`utc_offset_min` from -840 to 840 (FAFF-1444): the UTC offset, in minutes, of the writing
process's timezone when it wrote `started_at`. Every mint and resume writes it. `faff budget
check` resolves the `until` ceiling in the offset of the run origin, the earliest `started_at`
across `owner_history` and `owner`, so every machine that checks a run gets the same deadline. A
ledger written before FAFF-1444 has no such field, and is still valid. The addition does not
change `schema_version`.

## Run ledger

Only `schema_version` and `run_id` are required, because the ledger is written by CLI code and
by agents following SKILL prose, and resume logic branches on key presence. Every other key is
optional and typed, and every object level is closed except `outcome_details` entries. Issue-keyed
maps (`outcomes`, `outcome_details`, `routing_verdicts`, `verdicts`, `capabilities`, `declined`, the
budget token maps) use `additionalProperties` as a schema. `declined` entries are written by
`faff run-ledger record-declined` (`reason` and `at` required, `recorded_at` optional) and read by
`faff drain-filter`. `outcomes` values are the nine
`ledger_outcomes` from `governance-profile.js`. `outcome_details` entries are open: each is an
object with any keys and any JSON values, because no gate reads them. The map itself must still be
an object keyed by issue, and each entry must still be an object.

The key set is the union of the keys the CLI writers set, the keys SKILL prose tells an agent to
write and the keys in committed ledgers. Seven committed ledgers fail the schema because of
writer bugs in old data:

| Committed ledger | Reason |
|---|---|
| `run-20260803-232227-beepboop-full/FAFF-647` | outcome `promoted` is not a ledger outcome |
| `run-20260810-185342-beepboop-list/FAFF-581`, `FAFF-699`, `FAFF-723` | `budget.envelope.window` values are strings; `envelopeFrom` now writes numbers |
| `run-20260818-195900-beepboop-list-dac127/FAFF-865`, `run-20260915-094719-fly-l3/FAFF-1017` | string items in `post_merge_verification_failures` |
| `run-20260903-203823-fly-l3/FAFF-959` | string values in `outcome_details` |

The list does not grow without a reviewer agreeing the writer documents a different type.

## Run-state documents

`build-progress` and `landing-progress` require every key their writers emit, and the writers
(`effects.js`) stamp `schema_version: 1` and validate against these schemas before writing. They are
resume checkpoints, so a later slice may narrow them further.

Every `run-ledger.json` write goes through `mutateLedgerUnderLock` (`heartbeat.js`), which stamps
`schema_version`, validates, and refuses only the violations the current mutation introduces.
`bundle-recover` upgrades a restored legacy snapshot through the same path.

## Review and test documents

`ac-checklist`, `review-verdict-anchored`, `spec-review-verdict-anchored` and `holdout-anchored`
carry a fixed key set: a field with no value is `null`, never absent. The one exception is
`ac-checklist.criteria`, which is omitted for a zero-AC issue because `readAcComplete` rejects
`[]` and `null`.

Each `ac-checklist` criterion also carries `ac_id` and `verifications` (FAFF-1287), both optional
in the schema. The writer always writes both; `verifications` is `null` when unknown. Anchors
written before then lack them, and anchors whose criteria carry `ac_id: null` (FAFF-1300 to
FAFF-1302) exist too; all still validate.

- `ac_id` is the qualified id `<lowercase ticket>#<local id>`, for example `faff-1287#ac-3`. The
  local id is the `[ac-N]` authored on the spec's DONE line, or `done:N` when the line has none.
  The writer requires an id on every criterion (FAFF-1261), ids are unique, and the ticket part
  matches the issue. The schema still allows `null`, so older anchors keep validating.
- `verifications` lists how the criterion was verified, one `{kind, locator?}` entry per method.
  `kind` is `test` (locator `<file>::<test title>`), `command` (locator is the exact command) or
  `human` (no locator). The writer enforces these per-kind rules, because the schema subset
  cannot. A `command` locator names a secret by environment variable, never by value.
- `ac` and `verified` are single lines, so the rendered PR-body block cannot gain lines the anchor
  does not hold. `faff evidence render ac-checklist` prints that block from the written anchor.

### Unmet criteria and their text digest

A criterion row may carry two more optional keys (FAFF-1620), written by `faff graft record-criteria`
(FAFF-1622 and FAFF-1623). Anchors without them validate as before.

- `text_sha256` is the text digest of the row's `ac`: the lowercase hex SHA-256 of the UTF-8 bytes
  of `ac` after removing leading and trailing whitespace and replacing every run of whitespace
  (the characters JavaScript `\s` matches) with one space. There is no Unicode normalisation and no
  case folding, so any visible change to the words changes the digest. It is a string, never `null`;
  absent means not recorded. `faff graft record-criteria` writes it on every row, computed from
  the verified spec text that becomes `ac`, including a scenario row added when a holdout is declined.
- `exception` says the criterion is unmet by exception. It holds `justification` (why), `built_instead`
  (what was built in place of the criterion) and `recorded_at` (an ISO 8601 date-time ending in `Z`
  or a numeric offset). All three are required, and the object takes no other key. The two text
  fields need a visible character and may span lines.

An exception never turns a row into a pass. The row keeps `passed: false` and `all_verified` stays
false. A later merge check (FAFF-1624) may accept a ratified exception beside the failed row.

The writer, not the schema, enforces that a row with an exception has `passed: false`, a non-null
`ac_id`, and a `text_sha256` equal to the text digest of its `ac`. A row with an exception and
`passed: true` validates against the schema, and the writer refuses it.

The merge floor compares the digests with the spec committed at the head being merged, found under the spec folder named by the committed `.faff/config.yaml` (default `docs/specs`). When any row
carries `text_sha256`, every row must, each digest must match its `ac`, each `ac_id` must be a DONE
criterion of that spec with the same text digest (or a scenario row whose text occurs in the spec), and
a checklist that is not a split delivery needs a row for every DONE criterion. A checklist with no
`text_sha256` on any row is read as before and is not compared with the spec.

Two forms stay unchecked. A checklist with `text_sha256` removed from every row reads as an older
record. A scenario row added on a declined holdout is checked only to quote the committed spec, so
a row built from other prose in that spec passes. Both need a deliberate edit of an anchored file.

New AC checklists carry three derived completion flags:

| Field | Meaning |
|---|---|
| `all_verified` | Every criterion passed. Remains false while human QA is pending. |
| `all_machine_ac_verified` | Every criterion not explicitly human-only passed. |
| `all_human_ac_verified` | Every explicitly human-only criterion passed. |

Graft takes each row's `human_only` boolean from the verified spec. The writer derives the
split flags from that classification and `passed`, ignoring caller-supplied split totals.
A group with no criteria returns true: it has no outstanding checks, rather than evidence
that a test ran. Legacy rows without classification count conservatively as machine criteria.
Older anchors may omit these additive fields. The split flags grant no merge permission;
the existing anchored human-only list and merge-floor checks still govern exemptions.

For machine checks passed and human QA pending, the headline is:

```json
{
  "all_verified": false,
  "all_machine_ac_verified": true,
  "all_human_ac_verified": false
}
```

Every merged finding and objection keeps an `occurrences` list with one entry per round it was
raised in, so nothing a reviewer raised in any round is overwritten by a later round.
`review-round` is the shape of one round record, published so the collator's input is pinned;
round records are never anchored. Each finding keeps the reviewer's `carried_id`, the `P<k>` handle
of the previous round's finding it re-raises (`null` when none); `resolveRoundChain` honours it only
for a finding in the same file, so a carried id is never trusted on the reviewer's word alone.

Graft records every code-review pass as `review-rounds/round-<n>.json` (`faff evidence
record-review-round`), and `faff evidence write review-verdict` collates them into
`review-verdict.json` with `round_history: "recorded"` and `rounds_total` set to the number of
round records. Findings merge on the id `resolveRoundChain` decides, re-resolved from the stored
`carried_id`, title and location on every collation and restarted at a gap in round numbers. A
merged finding is settled `fixed` only when the review loop ended in `pass`; a finding the
reviewer refuted or accepted keeps that disposition, and on a park every other finding is `open`.
The park writes (`--park needs-human` and `--park unavailable`) collate the rounds that did run
and add no round of their own, so `signal: "unavailable"` appears only on the outage park. A
judge admit (`--judge-admitted`) writes `signal: "pass"` with `admitted_by: "build-judge"`, after
checking the judge's own `admit-result.json`. The optional `adversarial_outcome`
(`chain-outage-skipped`) is copied from the terminal round, present only when the adversarial
review chain was skipped for an outage.

`--terminal-only` stays for manual recovery of a run dir with no recorded rounds: it writes
`round_history: "terminal-only"` and `rounds_total: 1`, and appends one `evidence-terminal-only`
event to `events.jsonl` first, so the missing history is visible in the hash chain as well as the
file.

Constraints the validator subset cannot express are enforced by the writer, not the schema:
for a holdout criterion, `met` and `unmet` need `exercised`, `expected` and `observed`,
`needs-human` needs `reason`, and each string is at most 2000 characters.

`holdout.json` may also carry `delegated[]` (FAFF-1342), the criteria the code-blind judge did not
judge, each with the verifier that covers it, so no criterion disappears without a trace. The writer
fills it from `faff dod classify` (FAFF-1291). The key is optional: an anchor without it still
validates. Each row is a closed object and all six keys are required:

| Key | Meaning |
|---|---|
| `id` | `<source>:<index>` from `faff dod classify`; the source is `scenarios` or `done` and the index starts at 1 |
| `text` | the criterion text |
| `holdout` | whether the criterion is a holdout criterion |
| `verification_tier` | `delegated` or `integration` |
| `verifier` | `ac-checklist` or `review-merge-floor` |
| `ac_id` | the qualified ac_id for a `done` row when the record's `issue` is an issue id; otherwise `null` |

The schema lists both tiers and both verifiers but does not pair them. The pairing rule
(`delegated` with `ac-checklist`, `integration` with `review-merge-floor`) is a writer and validator
rule that FAFF-1291 adds, because the validator subset cannot express it.

With `delegated[]` in the record, the holdout `aggregate` is derived over `criteria` alone, the judged
set. `meets-spec` therefore means every judged criterion was met, not that the whole DoD was met. A
prose DONE item is delegated to the AC checklist, so it rests on the builder-written `ac-checklist.json`
and the review leg. FAFF-1339 adds the check that each delegated `ac_id` has a `passed: true` row in the
same anchor. That check adds completeness, not independence, because both files are builder-written.
Only moving the checklist write out of the build lane narrows the trust shift.

A `holdout.json` record's `issue` is the id of the call that wrote it: the issue id for the per-issue
graft gate, and the run id for the per-run phase that is keyed by the run. The `--issue` of
`faff holdout record` (or the `--key` of the caged spawner) is that id.

## `human-only-acs.json`

`human-only-acs.json` freezes two facts for one issue: the qualified ids of the done-items the spec
author tagged `needs-human:` (`human_only`, which may be empty), and whether the run was unattended
(`unattended`), alongside the run-ledger `level` read at the same moment. The writer appends one
`human-only-acs-stamp` event to `events.jsonl` after the file lands, carrying the SHA-256 of the
exact bytes written. The latest stamp for an issue is the one that counts. If the append fails, or
the run dir has no `events.jsonl`, the writer deletes the file and exits 2.

Constraints the validator subset cannot express are enforced by the writer, not the schema:
`issue` equals `--issue` (case-insensitive), an L1 or L2 document is never `unattended`, an L4
document always is, ids are unique, and every id parses as a qualified id naming the same issue.

Trust note. The content is meant to be derived by faff code from the captured spec, but it is
written inside the build lane, and `faff evidence write human-only-acs` can be called directly by
the lane with any well-formed document. That is the same authorship as `ac-checklist.json`, and
weaker on the tamper-after-write axis. Since FAFF-1478 the file is on both rosters (the
`EvidenceReturn` digests and `correctiveIntegrityDirs`), so a change to the run-dir copy after the
lane returned, including a rewrite paired with a newer stamp, parks the unit or fails the custody
snapshot. The residuals are content authorship (FAFF-748), the committed anchored copy, which the
roster does not digest and the merge floor reads (FAFF-1483), and lane isolation (FAFF-517). The
stamp catches a careless or injected edit of the file alone; it is not a lane-proof seal.

## `review-acceptance.json`

`review-acceptance.json` records one person's acceptance of named accepted-risk findings in one
exact `review-verdict.json`. `faff review-acceptance record` (FAFF-1500, which stops a code review
from passing with an open finding or a serious risk that only the builder accepted) writes it with a
terminal on standard input, then appends one `review-acceptance-stamp` event to `events.jsonl`. The
stamp carries the SHA-256 of the exact bytes written, and the latest stamp for an issue is the one
that counts. An anchor without the file validates as before.

| Field | Meaning |
|---|---|
| `issue` | The issue id: a bare token with no `..` |
| `decision` | Always `accept-risk` |
| `subject.kind`, `subject.sha256` | Always `review-verdict`, and the digest of the exact `review-verdict.json` bytes |
| `accepted` | One or more entries, each with a non-empty `finding_id`, a `severity` and a `title`; `severity` and `title` are each a string or `null`, and `severity` has no enum |
| `threshold` | One or more of `critical`, `major`, `minor` and `observation`: the threshold in force when the record was written. A reader applies its own threshold, not this list |
| `decided_by` | `Name <email>`, from git `user.name` and `user.email` |
| `role`, `authentication` | Always `operator` and `self-declared` |
| `reason` | One line with a visible character |
| `decision_ref` | One line with a visible character saying where the decision is recorded, or `null` |
| `recorded_at` | An ISO 8601 date-time ending in `Z` or a numeric offset |

`faff_version` is optional, as in every other evidence document. All other keys are required.

Constraints the validator subset cannot express are enforced by the writer, not the schema:

- `issue` names the run directory's issue.
- Each `finding_id` appears once and names a finding of the subject verdict settled `accepted-risk`
  at or above the threshold.
- `threshold` lists each severity once.
- `subject.sha256` is the digest of the verdict the writer read.
- `reason` and `decision_ref` hold no known secret value, and a URL `decision_ref` has no query
  string.

Trust note. The record is self-declared: `decided_by` comes from git `user.name` and `user.email`,
and nothing verifies it, so the record authenticates nobody. FAFF-1499 (Commissaire records a
decision by a producer other than the runner) replaces it later.

## `ac-exception-ratification.json`

`ac-exception-ratification.json` records one person's decision on each acceptance criterion left
unmet by exception in `ac-checklist.json`. No command writes it yet. The writer (FAFF-1624), a command run at a terminal, will write it and
then append one
`ac-exception-ratification-stamp` event to `events.jsonl`. The stamp carries the SHA-256 of the exact
bytes written, and the latest stamp for an issue is the one that counts. An anchor without the file
validates as before.

| Field | Meaning |
|---|---|
| `issue` | The issue id: a bare token with no `..` |
| `ratifications` | One or more entries, in the order recorded |
| `ratifications[].ac_id` | The qualified id of the excepted criterion, as in `ac-checklist.json` |
| `ratifications[].text_sha256` | The text digest of the excepted criterion |
| `ratifications[].outcome` | `ratified` or `rejected` |
| `ratifications[].subject.kind`, `.sha256` | Always `ac-checklist`, and the digest of the exact `ac-checklist.json` bytes the decider read |
| `ratifications[].decided_by` | `Name <email>`, free text that nothing verifies |
| `ratifications[].role`, `.authentication` | Always `operator` and `self-declared` |
| `ratifications[].reason` | One line with a visible character |
| `ratifications[].decision_ref` | One line with a visible character saying where the decision is recorded, or `null` |
| `ratifications[].recorded_at` | An ISO 8601 date-time ending in `Z` or a numeric offset |

`faff_version` is optional, as in every other evidence document. All other keys are required.

Constraints the validator subset cannot express are enforced by the writer, not the schema:

- `issue` names the run directory's issue.
- Each entry names a row of the checklist that carries an exception.
- `text_sha256` and `subject.sha256` are the digests the writer read.
- Entries are appended, never edited or removed.
- `reason` and `decision_ref` hold no known secret value, and a URL `decision_ref` has no query
  string.

### What an entry binds to

An entry binds to two digests, never to the branch head, because recording a ratification adds a
commit and the head would always differ.

| Digest | Field | Stops matching when |
|---|---|---|
| Checklist digest | `subject.sha256` | The checklist is rewritten for any reason, such as a regrade (the old one moves to `grade-history/`) |
| Text digest | `text_sha256` | The criterion's text changes |

An entry applies to a row when its `ac_id` equals the row's `ac_id`, its `text_sha256` equals the
row's `text_sha256`, and its `subject.sha256` equals the digest of the `ac-checklist.json` in the same
anchor. For each `ac_id`, the last entry in `ratifications` is the one that counts. A rejected or
non-matching entry accepts nothing. FAFF-1624 implements this rule.

A new value for `outcome`, `subject.kind`, `role` or `authentication` widens an enum, which
`classifySchemaChange` does not call additive, so it needs a new minor version of the evidence format.
A new optional property, such as `expires_at`, stays additive.

### Mapping onto the Commissaire `waive` decision

An entry with `outcome: ratified` maps onto one `waive` decision payload
(`schema/commissaire/decision.schema.json`), and `rejected` maps onto `reject`.

| `waive` field | From the ratification | Present now? |
|---|---|---|
| `meaning` | `outcome`: `ratified` gives `waive`, `rejected` gives `reject` | yes |
| `subject.kind`, `subject.sha256` | `subject.kind`, `subject.sha256` | yes |
| `decider.principal` | The email inside `decided_by`, because the `waive` pattern allows no spaces | yes |
| `decider.principal_kind` | Always `person` | implied by `role: operator` |
| `decider.role` | `role` | yes |
| `decider.authority` | None; maps to `null` | absent until a decider independent of the runner exists (FAFF-1499) |
| `authentication.method` | `self-declared` gives `declared` | yes |
| `authentication.proof` | None | absent until signatures exist (FAFF-1499) |
| `independence` | None; maps to `null` | absent until an independent decider exists (FAFF-1499, FAFF-1625) |
| `context.unit_id` | `issue` | yes |
| `context.decided_at` | `recorded_at` | yes |
| `context.reference` | `decision_ref` | yes |
| `context.contract_revision`, `context.rule_version` | None | absent until a decision writer exists (FAFF-1499) |
| `reason` | `reason` | yes |
| `waiver.scope` | `[ac_id]`, one criterion | yes |
| `waiver.expires_at` | None; maps to `null` | absent; expiry is an open question of FAFF-1624 |

A declared decision never satisfies a requirement in Commissaire (FAFF-1546). The ratification file is
a faff evidence document, not a Commissaire record, and makes no claim to be one.

### Known limit

The record is self-declared: `decided_by` is free text, `authentication` can only be `self-declared`,
and the schema cannot tell who wrote the file. Nothing stops a builder writing both an exception and
its ratification. No merge path reads the file until FAFF-1624, which adds the only writer (it
refuses without a terminal on standard input, though a pseudo-terminal still defeats that) and the
merge check. FAFF-1499 (Commissaire records a decision by a producer other than the runner) adds
authenticated decisions.

## AI tool verification

Human-verifiable criteria may pass after browser, vision or interaction checks covering the
criterion. The source `human_only` classification remains true. Method `tool` identifies AI
verification, never a human signature. Graft accepts a contained issue-relative capture file
and packages its exact bytes into `ac-tool-evidence.json`, referenced by an immutable digest
from the checklist. The envelope binds AC, builder digest, observation, timestamp, outcome,
media type and captured bytes. Failed checks remain merge blockers; missing or inconclusive
checks remain pending human QA. Tools never invent or replace required human approval.

The envelope is optional for legacy checklists and required for every tool reference. It is
copied into the anchor, hashed in worker returns, included in custody paths and restored with
the checklist. Validation checks references, artifact bytes/digests and outcome bindings before
the all-passed merge-floor fast path. All verification rollups reflect criterion results, not
which person or AI performed them.

### AC assessment facts

Conflict-reference strings retain the nonempty constraint of `minLength: 1` through
the equivalent `[\s\S]` pattern, which the shipped validator and schema-change
classifier support. Whitespace-only strings remain schema-conformant as before;
runtime semantic checks may still refuse them.

A criterion may carry `assessment` with closed `purpose` (delivery/workflow), `kind` (machine/human-qa/approval), `alignment` (consistent/conflict) and `evidence` (satisfied/violated/unavailable). A conflict carries `conflict.requirement_ref` and `conflict.scope_ref`. These are assessment facts, not a human waiver or a claim that a model independently proved a predicate. The runtime folds them into pass, fail, unverified, spec conflict, pending approval, pending QA or a workflow obligation. Only a passing delivery assessment may set `passed:true`. Old documents may omit the field.

## Optional delivery scope

`delivery-scope.json` is an optional, closed `schema_version: 1` document for one
approved delivery from a larger source specification. Its manifest entry does not
make the file mandatory for historical or whole-issue deliveries. The schema
lands before runtime writers and readers begin using it.

| Field | Meaning |
|---|---|
| `issue`, `run_id`, `delivery_id` | Canonical uppercase ticket, nonempty run identifier and lowercase delivery slug |
| `spec.path`, `spec.sha256` | Relative committed builder-spec path and digest of its exact bytes |
| `spec.source_sha256` | Digest of the full confirmed source specification |
| `plan_sha256` | Digest of the confirmed delivery plan |
| `approval.reference`, `approval.source_comment_id`, `approval.source_sha256` | Nonempty approval reference, source comment identifier and digest of the approval source bytes |
| `included_ac_ids` | Nonempty, unique qualified AC IDs included in this delivery |
| `deferred` | Remaining ACs, each with `ac_id`, destination `delivery_id`, `title` and `reason`; empty when none remain |

Each deferred field is nonempty. Digests are lowercase SHA-256 hex. Paths cannot
be absolute, contain backslashes or dot/traversal segments. Included/deferred AC
IDs use the existing lowercase qualified-ID vocabulary. The shipped validator subset has no array-uniqueness constraint. Runtime must
enforce uniqueness by AC ID, including projected deferred IDs, and refuse duplicate membership, missing source criteria, foreign-issue IDs
and overlap between included and deferred sets. Schema validity alone cannot
establish that those cross-field conditions hold.

The runtime derives the delivery from the full confirmed source fence and grades
only the included criteria. It must check the full source/plan/approval bindings
and exact partition before treating the subset as complete. Deferred criteria
remain visible with their destination and reason; excluding them is not evidence
that they passed or were waived. No runtime subset behaviour ships in this
schema-only extension.

`ac-checklist.json` and `spec-commit.json` accept optional `delivery_id` and
`delivery_scope_sha256` fields. The digest binds the exact delivery-scope file
bytes. Run-ledger `evidence_persisted` entries accept optional
`delivery_scope_sha256` and `spec_commit_sha256` for dispatcher return custody.
Legacy documents omit these fields and retain their previous schema result.
Pairing the optional fields, matching their delivery identity and verifying file
bytes are runtime checks, not new schema requirements on historical records.

These artifacts remain emitter-authored. Approval references and hashes permit
consistency checks against retained source bytes; conformance does not prove who
authored, approved or signed those bytes. Human authenticity and independent
attestation are not granted by the presence of this file.

## `build-decisions.json`

`build-decisions.json` records what one build decided that its spec and acceptance criteria did not
settle: the answer to each open question (`**Punt:**`) of the committed spec that the build settled,
and each decision the build made outside the acceptance criteria. No command writes it yet;
FAFF-1621 (a build records its answers and decisions, and the pull request lists them) adds the
writer. An anchor without the file validates as before.

The record is never a verdict. Nothing reads it to grade a criterion, pass a review or allow a
merge, and an answer that breaks a criterion leaves that criterion failed in `ac-checklist.json`.
Nothing from it is written to `docs/decisions.md`: a build's own choice recorded there would become
a precedent that later resolve-attempts apply without asking.

| Field | Meaning |
|---|---|
| `schema_version` | Always `1` |
| `issue` | The issue id: a bare token with no `..` |
| `spec_sha256` | The digest of the exact committed spec bytes, equal to `committed_sha256` in `spec-commit.json` |
| `punts` | Punt entries, in the order recorded; may be empty |
| `decisions` | Decision entries, in the order recorded; may be empty |
| `faff_version` | Optional, as in every other evidence document |

Each punt entry has these keys, all required:

| Field | Meaning |
|---|---|
| `topic` | One line with a visible character: the topic `faff punt-scan` reports for a `**Punt:**` line of the committed spec |
| `answer`, `reason` | Text with a visible character; may span lines |
| `evidence` | Lines saying what the answer rests on, such as a file or a register entry id; may be empty |
| `answered_by` | `build`, `operator` or `decisions-register` |
| `mode` | `interactive` or `automated`: how the build that recorded the entry was run |
| `recorded_at` | An ISO 8601 date-time ending in `Z` or a numeric offset |

Each decision entry has these keys, all required:

| Field | Meaning |
|---|---|
| `decision` | One line with a visible character: what was decided |
| `reason` | Text with a visible character; may span lines |
| `within_bounds` | Text with a visible character: why the decision stays within the ticket; may span lines |
| `made_by` | `build` or `operator` |
| `mode`, `recorded_at` | As in a punt entry |

`answered_by` and `made_by` say who gave the answer. `mode` says how the build was run when the
entry was recorded, and a lights-out run is an automated preview, so it records `automated`.

| Route to an answer | `answered_by` | `mode` |
|---|---|---|
| Automated resolve-attempt that infers one clear choice from the code, spec and shipped issues | `build` | `automated` |
| Interactive build the operator chose to build anyway, where the build then picks the answer | `build` | `interactive` |
| A person answers the question during an interactive build | `operator` | `interactive` |
| Automated resolve-attempt whose `faff decisions match` lookup hits a register entry | `decisions-register`; `evidence` names the entry id | `automated` |

A punt a person resolves during prep becomes a `**Chosen:**` decision before the spec is committed,
so it is not a punt of the committed spec and has no entry. A decision with `made_by: operator` is
one the operator gave during the build that no spec decision covers. A register precedent answers a
punt, so `made_by` has no `decisions-register` value.

Constraints the validator subset cannot express are enforced by the writer, not the schema:

- `issue` names the run directory's issue.
- `spec_sha256` equals `committed_sha256` in the same anchor's `spec-commit.json`.
- `mode` matches the build that recorded the entry, and the pairs in the table above are the ones a
  writer produces.
- Each `topic` is one `faff punt-scan` reports for the committed spec, and appears at most once. Two
  punts with the same topic are one question with one answer.
- A punt `faff punt-scan` reports as eligible (tagged non-blocking and named under out of scope) may
  be left out: it is deferred, not answered.
- An entry with `answered_by: decisions-register` names the register entry id in `evidence`.
- Text fields hold no known secret value.

Trust note. The record is self-declared: the builder writes it, `answered_by: operator` is the
builder's statement that a person answered, and nothing verifies it or names the person. A reviewer
can see and challenge what the build decided, but the record does not prove who decided. FAFF-1499
(Commissaire records a decision by a producer other than the runner) is where an authenticated
decider arrives.
