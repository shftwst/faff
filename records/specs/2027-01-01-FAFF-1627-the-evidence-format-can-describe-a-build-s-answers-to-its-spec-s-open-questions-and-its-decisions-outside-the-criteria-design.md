# `FAFF-1627`: the evidence format can describe a build's answers to its spec's open questions and its decisions outside the criteria

> Spec: faffter-dark-nlspec · 2027-01-01 · interactive · claude-code/unknown · faff 0.49.0 · confidence: high. Full spec on Linear FAFF-1627.

Spec for tracker issue `FAFF-1627`, split on 1 January 2027 from `FAFF-1621` (a build records its answers and decisions, and the pull request lists them), under the parent `FAFF-1618`. Audience: the builder, and the reviewers of the one pull request this ticket produces. The operator decisions recorded on `FAFF-1621` (31 December 2026 and 1 January 2027) are settled and not reopened here.

## 1. WHY

This ticket adds one optional evidence document to the v0.4 evidence format, `build-decisions.json`, with no command that writes it. It holds, for one build:

- each open question the committed spec left (a `**Punt:**`) that the build settled, the answer, and who gave it: the build, a person during the build, or a precedent from the decisions register;
- each decision the build made outside the acceptance criteria, and why it stays within the ticket.

**Problem.** A spec can leave a question "up to the build to decide"; such questions "do not make it into AC but in the spec as unanswered questions" (operator, on `FAFF-1621`). And "the build is free to make decisions as long as it stays within bounds of the ticket". Today neither kind of answer reaches the evidence. An automated resolve-attempt leaves a tracker comment and a run-folder note (`resolve-attempt.md`), an interactive "build anyway" leaves nothing, and the "Build decisions" prose in pull requests 1725 and 1726 exists only because the agent chose to write it. `FAFF-1621` will add the writer and the pull request section; the evidence rules require the schema to land first (`verification/evidence/README.md`, "Vocabulary sequencing"). Prep of `FAFF-1621` showed the order is enforced: an unknown `build-decisions.json` in a passing anchor made `faff evidence validate` fail with "no manifest entry for this file".

**Design principles.**

- **A record, never a verdict.** Nothing reads the file to grade a criterion, pass a review or allow a merge. An answer that breaks a criterion leaves the criterion failed in `ac-checklist.json` (operator decision, 1 January 2027).
- **Kept apart from the decisions register.** These entries never go into `docs/decisions.md`. A build's own choice written there would become a precedent that later resolve-attempts apply without asking.
- **Copy the existing evidence documents.** Field patterns, the closed-object style, the `faff_version` field and the documentation follow `review-acceptance.json` (`FAFF-1510`, pull request 1690) and `delivery-scope.json`.
- **Additive, in place.** The change adds a new JSON evidence document and a manifest entry. No existing schema changes, so every committed anchor gives the same `faff evidence validate` result before and after, and no new evidence format version is needed. There is no run event, so the JSONL rule does not apply.

**Reference context.**

| System | Language | Relevance |
|---|---|---|
| `verification/evidence/v0.4/` and its bundled copy `plugin/skills/faff/contracts/evidence-v0.4/` | JSON Schema, Markdown | Where the schema, examples, manifest entry and pages go |
| `verification/evidence/v0.4/schema/review-acceptance.schema.json` | JSON Schema | Source of the `issue`, one-line and `recorded_at` patterns |
| `verification/evidence/v0.4/schema/spec-commit.schema.json`, `committed_sha256` | JSON Schema | The digest of the committed builder spec that `spec_sha256` repeats |
| `plugin/skills/faff/bin/lib/punt-scan.js`, `puntScan` | JavaScript | Reads a spec's `**Punt:**` lines; its `topic` string is the key of a punt entry |
| `plugin/skills/faff/references/autonomous.md`, "Resolve-attempt before park" | Markdown | The automated route: register lookup first, then the build's own inference |
| `scripts/evidence-v0.3-compose.mjs` | JavaScript | Copies the v0.4 source tree into the bundled copy; `--check` reports differences |

**Scope.** One schema, its examples, one manifest entry, the two manifest pages, the evidence documents page, the README changelog and tests, in the v0.4 format. v0.3 is unchanged.

## 2. OUT OF SCOPE

| Item | Reason | Where it goes |
|---|---|---|
| Any writer of `build-decisions.json`, or a command that records an answer | Schema first, writer second | `FAFF-1621` |
| Copying the file into an anchor at mint (`events.js`) | Part of the writer | `FAFF-1621` |
| A "Build decisions" section in the pull request text | Reads the anchored file | `FAFF-1621` |
| The check that a build cannot finish with an unanswered open question | Behaviour, and where it runs is open (`faff pr open` does nothing in git-only mode) | `FAFF-1621` |
| A timestamped event for the file | Operator accepted prep's recommendation of none, as for `ac-checklist.json` | none |
| A new spec marker such as `(decides: build)`, or any change to confidence, the resolve-attempt or the appetite setting | Operator decision on `FAFF-1621`: "keep the current behaviour" | none |
| Any change to grading, the merge gate or `docs/decisions.md` | The record never changes grading and stays out of the register | none |
| Rewording the kernel table line on what a Punt means | Left to `FAFF-1621`'s prep by the split decision | `FAFF-1621` |
| The topic string the register lookup passes | Tracked separately | `FAFF-1350` |
| A named person on an answer, or an authenticated decider | Needs a decider independent of the runner | `FAFF-1499` |
| v0.3 schemas | v0.4 is the current format (`SPEC_VERSION` in `evidence.js`) | none |

## 3. WHAT

### Vocabulary

| Term | Meaning |
|---|---|
| Committed spec | The builder spec graft commits to the branch; its digest is `committed_sha256` in `spec-commit.json` |
| Punt entry | One entry of `punts`: an open question of the committed spec and the answer it got |
| Decision entry | One entry of `decisions`: a choice the build made that no acceptance criterion or spec decision covers |
| Topic | The `topic` string `faff punt-scan` reports for a `**Punt:**` line of the committed spec: the marker's logical line with the `(non-blocking)` and `(decides: ...)` tags removed, trimmed |

### `build-decisions.json` (new, v0.4)

```
RECORD BuildDecisions:               # $id faff/evidence/v0.4/build-decisions; additionalProperties false
  schema_version: 1                  # integer, enum [1]
  faff_version: String?              # optional, as in every evidence document
  issue: String                      # ^(?!.*\.\.)[A-Za-z0-9][A-Za-z0-9._-]*$ (as review-acceptance)
  spec_sha256: String                # ^[a-f0-9]{64}$; digest of the exact committed spec bytes
  punts: List<PuntEntry>             # may be empty; in the order recorded
  decisions: List<DecisionEntry>     # may be empty; in the order recorded

RECORD PuntEntry:                    # closed; all keys required
  topic: String                      # one line with a visible character
  answer: String                     # contains a visible character (pattern \S); may span lines
  reason: String                     # contains a visible character; may span lines
  evidence: List<String>             # may be empty; each item one line with a visible character
  answered_by: Enum                  # build | operator | decisions-register
  mode: Enum                         # interactive | automated: how the build that recorded the entry was run
  recorded_at: String                # ISO 8601 date-time, the review-acceptance recorded_at pattern

RECORD DecisionEntry:                # closed; all keys required
  decision: String                   # one line with a visible character: what was decided
  reason: String                     # contains a visible character; may span lines
  within_bounds: String              # contains a visible character; may span lines: why it stays within the ticket
  made_by: Enum                      # build | operator
  mode: Enum                         # interactive | automated
  recorded_at: String                # as above
```

Patterns, copied from `review-acceptance.schema.json` and `FAFF-1620`:

| Kind | Pattern |
|---|---|
| One line with a visible character | `^(?=[^\r\n]*\S)[^\r\n]*$` |
| Multi-line text with a visible character | `\S` (unanchored, linear time) |
| `recorded_at` | `^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]+)?(Z\|[+-][0-9]{2}:[0-9]{2})$` |

### Who answered

`answered_by` and `made_by` say who gave the answer; `mode` says how the build was run when the entry was recorded. A lights-out run is an automated preview, so it records `automated`.

| Route to an answer | `answered_by` | `mode` |
|---|---|---|
| Automated resolve-attempt that infers one clear choice from the code, spec and shipped issues | `build` | `automated` |
| Interactive build the operator chose to "build anyway", where the build then picks the answer | `build` | `interactive` |
| A person answers the question during an interactive build | `operator` | `interactive` |
| Automated resolve-attempt whose `faff decisions match` lookup hits a register entry | `decisions-register`; `evidence` names the entry id | `automated` |

A punt a person resolves during prep becomes a `**Chosen:**` decision before the spec is committed, so it is not a punt of the committed spec and has no entry here. A `made_by: operator` decision is one the operator gave during the build that no spec decision covers.

### Rules the writer enforces

The schema description and `evidence-documents.md` state these; the validator subset cannot check them, so `FAFF-1621`'s writer does:

- `issue` names the run directory's issue.
- `spec_sha256` equals `committed_sha256` in the same anchor's `spec-commit.json`.
- `mode` matches the build that recorded the entry; the pairs in the "who answered" table are the ones a writer produces.
- Each `topic` is a topic `faff punt-scan` reports for the committed spec, and appears at most once. Two punts with identical topics are one question with one answer.
- A punt `faff punt-scan` reports `eligible` (tagged non-blocking and named under OUT OF SCOPE) may be left out: it is deferred, not answered.
- An entry with `answered_by: decisions-register` names the register entry id in `evidence`.
- Text fields hold no known secret value.
- Nothing from the file is written to `docs/decisions.md`, and nothing reads it to grade.

### Known limit: the record is self-declared

The builder writes the file. `answered_by: operator` is the builder's statement that a person answered; nothing in this ticket verifies it, and no person is named. The record lets a reviewer see and challenge what the build decided; it does not prove who decided. `FAFF-1499` (decisions by a producer other than the runner) is where an authenticated decider arrives. The schema description and `evidence-documents.md` state this.

### Closed value lists, and what would force a new version

`classifySchemaChange` reports a widened enum as `enum changed`, which is not additive (checked in this prep on main `f151d6f7`: widening `["a"]` to `["a","b"]` returns `additive: false`, and a new optional array property returns `additive: true`). So a new value in either list below needs a new minor version of the evidence format. A new optional property is additive.

| List | Values | A later need that would add a value |
|---|---|---|
| `answered_by` | `build`, `operator`, `decisions-register` | A judge on lights-out runs answering a punt (`FAFF-1625`); an authenticated decider distinct from `operator` (`FAFF-1499`) |
| `made_by` | `build`, `operator` | The same two |
| `mode` | `interactive`, `automated` | A third way of running a build; none is planned |
| `schema_version` | `1` | Any non-additive change |

Needs that stay additive: a deferred-punt list, a named person on an entry, links from a decision to criteria ids, a pointer to the tracker comment.

## 4. HOW

**Files the build changes.** Author each file in `verification/evidence/v0.4/`, then run `node scripts/evidence-v0.3-compose.mjs` to copy it into `plugin/skills/faff/contracts/evidence-v0.4/`; `node scripts/evidence-v0.3-compose.mjs --check` then exits 0.

| File | Change |
|---|---|
| `schema/build-decisions.schema.json` | New. Title `<anchor-dir>/build-decisions.json`; the description names `FAFF-1621` as the writer, states the writer-enforced rules and the known limit, and says nothing grades from it |
| `schema/examples/build-decisions.example.json` | New, synthetic: issue `EX-1`, one punt entry per row of the "who answered" table, one decision entry, one multi-line `answer` |
| `schema/examples/build-decisions.invalid.example.json` | New: the valid example with one punt entry's `answered_by` set to `person` |
| `anchor-manifest.json` | New entry `build-decisions.json`: `schema/build-decisions.schema.json`, `json`, `versioned_by: field`, appended as the last entry |
| `schema/examples/anchor-manifest.example.json` and `anchor-manifest.invalid.example.json` | Follow the manifest (the valid example equals the manifest; the invalid twin differs only in the format of `events.jsonl`) |
| `anchor-manifest.md` | New table row; the count sentence updated; a sentence that the mint does not copy `build-decisions.json` until `FAFF-1621` adds its writer |
| `evidence-documents.md` | Table row (writer "none yet; `FAFF-1621`"); a new section `` ## `build-decisions.json` `` at the end of the page with the field table, the "who answered" table, the writer-enforced rules and the known limit |
| `verification/evidence/README.md` | Dated v0.4 changelog entry for `FAFF-1627` |
| `test/build-decisions-schema.test.mjs` | New |
| `test/review-acceptance-schema.test.mjs` | The hard-coded manifest count (17) and the last-two-entries assertion become checks that do not depend on later entries: the count is read from the manifest, and `review-acceptance.json` directly follows `delivery-scope.json` |
| `test/evidence-spec.test.mjs` | The schema and example pair in `V04_PAIRS` |
| `test/fixtures/validator-extension-baseline.json` | The new schema and example pair, `pass` |

No file under `plugin/skills/faff/bin/lib/` changes. `governance-profile.js` and the compose script need no change: there is no event type, and the script copies every file of the source tree.

**Validator keywords.** Use only `type`, `required`, `properties`, `enum`, `additionalProperties`, `items` and `pattern`, all enforced by both validator copies (`validate-schema.mjs` and `contract-engine.js`). Probed in prep on a draft of this schema: both copies agreed on the valid document, on empty lists and on eight invalid variants.

**Anti-pattern:** `uniqueItems` to keep one entry per topic. Why: it compares whole entries, so two entries with the same topic and different answers would pass; the rule belongs to the writer.

**Anti-pattern:** a reference to `docs/decisions.md` entry shapes or `Chosen:` syntax in this schema. Why: the record is kept apart from the register by decision.

### Manifest count and the order of merge with `FAFF-1620`

`FAFF-1620` (being built, not merged) appends `ac-exception-ratification.json` after `review-acceptance.json`, and draft pull request 1699 (`FAFF-1500`) changes how many files the mint copies. Nothing here depends on either.

| Main at build time | `build-decisions.json` position | Count sentence in `anchor-manifest.md` |
|---|---|---|
| Neither merged (main `f151d6f7`) | 18th | "The manifest names 18 files, and the per-PR mint can place 16 of them" |
| `FAFF-1620` merged | 19th | "19 files ... 16 of them" |
| Pull request 1699 also merged | last | the copied count 1699 states, unchanged by this ticket |

Whichever of `FAFF-1620` and this ticket merges second rebases and resolves the manifest table, the count sentence and `test/review-acceptance-schema.test.mjs` by hand; both add rows and do not share fields. The new test in this ticket asserts the entry and its page row, never the count or the entry's position, so it passes in either order.

### Edge cases

- `punts: []` and `decisions: []` validate: a build with no open questions and no outside decisions can say so.
- An anchor without `build-decisions.json` validates as before.
- A directory holding only `build-decisions.json` validates on that file alone (existing behaviour: `test/review-acceptance-schema.test.mjs` runs `faff evidence validate` on a directory holding only `review-acceptance.json`). It carries `schema_version`, so the result is `pass`, not `legacy`.
- `answered_by: "decisions-register"` on a decision entry is refused: `made_by` has no such value, because a register precedent answers a punt, not an unforeseen choice.
- A multi-line `topic` or `decision` is refused; `answer`, `reason` and `within_bounds` may span lines.

## 5. SCENARIOS

```
Given an anchor directory holding only the valid build-decisions.json example
When `faff evidence validate` runs on the directory
Then it exits 0 with status pass
```

```
Given an anchor directory holding only a build-decisions.json whose punt entry has answered_by "person"
When `faff evidence validate` runs on the directory
Then it exits 1 and its output names the answered_by field
```

```
Given an anchor directory holding a build-decisions.json with empty punts and decisions lists
When `faff evidence validate` runs on the directory
Then it exits 0
```

## 6. DESIGN DECISION RATIONALE

**One new file, or fields on an existing document?**
- Fields on `ac-checklist.json`: the checklist is about criteria, and these records are by definition outside them; `ac-checklist.json` is rewritten on every regrade, which would churn entries unrelated to grading.
- Fields on `spec-commit.json`: written at spec commit, before the build has answered anything.
- New file: one manifest entry; nothing existing changes; the writer can add entries during the build.

**Chosen:** a new file, `build-decisions.json`. It keeps the record visibly apart from grading.

**What ties the record to the spec?**
- Nothing: topics could be matched against a different spec.
- The committed spec's digest.

**Chosen:** `spec_sha256`, equal to `spec-commit.json` `committed_sha256`, as `delivery-scope.json` binds `spec.sha256`. Topics are read from those exact bytes.

**How is a punt entry keyed?**
- The `topic` string as `faff punt-scan` reports it: readable, and the same string the register lookup and the pull request can show.
- A position in the punt list: changes when a punt is added or removed, the fault `FAFF-1618` names in positional criterion ids.
- A digest of the topic: tamper-evident but unreadable in a reviewer's view.

**Chosen:** the topic string. `spec_sha256` already fixes the text it came from.

**Who answered, and how is the route told apart?**
- One enum per entry naming who answered, and rely on the run ledger for interactive or automated. Checked in prep: the ledger's `mode` holds the batch selection (`explicit-list`, `list`), not interactive or automated, and 24 of the 500 committed anchored ledgers carry no `level`.
- One enum combining who and how (`build-interactive`, `build-automated` and so on): more values, so more ways a later need widens the list.
- Two enums per entry: who answered, and how the build was run.

**Chosen:** two enums per entry, `answered_by` (or `made_by`) and `mode`. An entry is recorded in one session, so `mode` is exact per entry even when a run is resumed in another mode. The register counts apart from `operator` because the precedent was a person's, but applying it to this topic was the build's match. The writer, not the schema, refuses combinations no route produces.

**Are deferred punts listed?**
- List them with a status: adds an enum and a shape whose `answer` would be empty.
- Leave them out: `faff punt-scan` already says which punts are eligible to defer.

**Chosen:** leave them out. A deferred list can be added later as a new optional property, which is additive.

**Does the file carry a timestamped event?** The operator accepted prep's recommendation of none (1 January 2027). **Chosen:** no event type; `recorded_at` on each entry dates it.

**Does an entry name the person who answered?**
- Name <email>, as `review-acceptance.json` does: self-declared, so it names without proving.
- No name now.

**Chosen:** no name now. An optional property can be added with `FAFF-1499`'s authenticated decider, additively.

**Does each punt entry require evidence?**
- At least one item: fits the resolve-attempt, which always cites evidence, but an operator's spoken answer has nothing to point at.
- May be empty.

**Chosen:** may be empty in the schema; `FAFF-1621` decides what its writer requires.

## 7. OPEN QUESTIONS AND ASSUMPTIONS

No open questions.

**Assumes:** `FAFF-1620` and pull request 1699 have not changed the v0.4 manifest or its pages in a way that conflicts with the rows above. Before starting, the builder runs `gh pr view 1699 --json state` and checks main's `anchor-manifest.json`; if either has merged, the builder rebases first and uses the counts from the table in section 4.

## 8. DONE

### From WHY

- [ ] Every anchor committed under `.faff/anchors/` gives the same `faff evidence validate` result before and after the change.
- [ ] v0.3 schemas, manifest and examples are byte-identical to main.
- [ ] No file under `plugin/skills/faff/bin/lib/` and no file under `plugin/skills/*/SKILL.md` or `plugin/skills/faff/references/` changes, and `docs/decisions.md` is unchanged.

### From WHAT

- [ ] `build-decisions.schema.json` exists in both v0.4 trees with `$id` `faff/evidence/v0.4/build-decisions`, the fields and patterns of section 3, every object closed, every key required except `faff_version`.
- [ ] Through both validator copies the valid example passes, and each of these fails: each required key removed at the root, in a punt entry and in a decision entry; an unknown key at each of the three levels; `answered_by` other than `build`, `operator` or `decisions-register`; `made_by` other than `build` or `operator`; `mode` other than `interactive` or `automated` in either entry; a multi-line `topic`; a whitespace-only `answer`; a `spec_sha256` of 63 characters or uppercase hex; a `null` item in `evidence`; `schema_version: 2`.
- [ ] A multi-line `answer`, `reason` and `within_bounds`, and empty `punts`, `decisions` and `evidence` lists, pass.
- [ ] The schema description names `FAFF-1621` as the writer, lists the writer-enforced rules of section 3, states the known limit, and says nothing grades from the file and nothing from it is written to `docs/decisions.md`.
- [ ] The valid example holds one punt entry for each row of the "who answered" table and at least one decision entry; every example is synthetic (no real names, emails or run ids) in both trees.

### From HOW

- [ ] Both v0.4 manifests hold `build-decisions.json` as `{ schema: "schema/build-decisions.schema.json", format: "json", versioned_by: "field" }`, the manifest examples follow, and the manifest validates against `anchor-manifest.schema.json`.
- [ ] `anchor-manifest.md` in both trees has the new row, a count sentence that matches the number of manifest entries, and says the mint does not copy `build-decisions.json` until `FAFF-1621`.
- [ ] `evidence-documents.md` in both trees has the table row and a `build-decisions.json` section covering every field, the "who answered" table, the writer-enforced rules and the known limit.
- [ ] `verification/evidence/README.md` has a dated v0.4 changelog entry for `FAFF-1627`: a new optional evidence document, schema first with no writer, additive in place, no event type, v0.3 unchanged.
- [ ] `node scripts/evidence-v0.3-compose.mjs --check` exits 0.
- [ ] `faff evidence validate` on a directory holding only a `build-decisions.json` whose punt entry has `answered_by: "person"` exits 1 and its output names `answered_by` (scenario 2).
- [ ] `test/review-acceptance-schema.test.mjs` no longer states a manifest count or requires `review-acceptance.json` to be the last entry, and still checks that it directly follows `delivery-scope.json` and that the page's count sentence matches the manifest.
- [ ] `test/build-decisions-schema.test.mjs` asserts neither the manifest count nor the entry's position.

### From HOW (tests)

- [ ] The new tests live in `test/` and add no `--selftest` block.
- [ ] `test/build-decisions-schema.test.mjs`, `test/review-acceptance-schema.test.mjs`, `test/evidence-spec.test.mjs` and `test/validator-extension-sweep.test.mjs` pass.
- [ ] The full gate passes (`faff graft verify-build`).

### Integration smoke test

```
1. In a scratch directory, place the valid example as build-decisions.json.
2. faff evidence validate <directory> --json exits 0, status pass, one file ok.
3. Replace one punt entry's answered_by with "person"; the same command exits 1 and names answered_by.
4. Copy a committed anchor that passes today into a second scratch directory, add the valid example as build-decisions.json; faff evidence validate still exits 0.
```

## Follow-up tickets

None new. `FAFF-1621` consumes this shape.

## Methodology critique

Methodology: faffter-dark-methodology-agile-delivery

| Check | Finding | Suggested action |
|---|---|---|
| Size | One pull request: one schema, three examples, one manifest entry, three pages, a changelog entry and tests, in two mirrored trees. About one day, as the ticket says; smaller than `FAFF-1620`, with no event type. | No issues |
| Workstream fit | Sits in the project "Agentic delivery is defensible under a strict quality system" beside its siblings under `FAFF-1618`; it is the schema half of the split of `FAFF-1621`. | No issues |
| Dependencies | Blocks `FAFF-1621` (link present). Depends on nothing. `FAFF-1620` (being built) and draft pull request 1699 edit the same manifest table and count sentence; the tests here are written not to depend on the count. | Merge whichever is ready first; the other rebases |
| Risk | The closed value lists are the one choice that is costly to change later; section 3 names what would force a new version. No spike needed. | No issues |

```faff-contract:spec-readiness
{"confidence":"high","decisions":[{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"assumes"}],"self_review":[{"severity":"minor","disposition":"fixed","disposition_rationale":"The first draft said the run ledger's mode field records interactive or automated. Checked the 500 committed anchored ledgers: mode holds the batch selection (explicit-list, list) and 24 carry no level, so a per-entry mode enum was added."},{"severity":"minor","disposition":"refuted","disposition_rationale":"Checked that faff punt-scan joins a wrapped Punt into one logical line, so the one-line topic pattern accepts every topic it reports."},{"severity":"minor","disposition":"refuted","disposition_rationale":"Probed the draft schema through both validator copies: they agree on the valid document, empty lists and eight invalid variants, using only type, required, properties, enum, additionalProperties, items and pattern."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Existing review-acceptance tests hard-code 17 manifest entries and require review-acceptance.json to be last; the spec now rewrites them to read the count from the manifest, so the merge order with FAFF-1620 does not break either test file."}]}
```

confidence: high
build-tier: complex
admissibility: admissible
spec-review: approve
