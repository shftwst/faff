# `FAFF-1623`: every acceptance criterion has a stable id from prep and a digest of its text in every record

> Spec: faffter-dark-nlspec · 2027-01-01 · interactive · claude-code/unknown · faff 0.49.0 · confidence: high. Full spec on Linear FAFF-1623.

Spec for tracker issue `FAFF-1623`, the fourth of six sub-issues of `FAFF-1618` (acceptance criteria have no tamper-evident identity). Audience: the builder, and the reviewers of the one pull request this ticket produces. The operator's decisions of 31 December 2026, recorded on `FAFF-1618`, are settled and not reopened here. The `text_sha256` field and its text normalisation come from `FAFF-1620` (admitted spec, comment `6a7e7129-4c0f-45fe-9835-d2d6d922ac4a`) and are used as defined there.

## 1. WHY

Three mechanisms, one per stage of a criterion's life:

- **At prep**, `faff prep attach` writes an `[ac-N]` id on every DONE item that lacks one while it stages the spec, so every criterion has an authored id before review sees it. Existing ids are kept, and an item whose text is unchanged from the last confirmed spec gets its old id back.
- **At grading**, `faff graft record-criteria` stores `text_sha256` (the `FAFF-1620` field) on every criterion row, computed from the verified spec text it already writes into `ac`.
- **At merge**, the merge floor compares each row's `text_sha256` with the same criterion in the spec committed at the head being merged, and refuses a row whose text was changed.

**Problem.** Most specs carry no authored id, so criteria get positional `#done:N` ids that shift when a criterion is inserted, removed or moved (on main `f151d6f7`, 99 anchored checklists use `#done:` ids and 6 use `#ac-` ids). The id says nothing about the text, so a criterion can be reworded and keep its id. This ticket makes the id stable and lets the text digest travel with it in every record.

**Design principles.**

- **The id stays `<ticket>#ac-N`; the digest sits beside it.** Operator decision 2 of 31 December 2026 on `FAFF-1618`. The id grammar in `ac-id.js` and both checklist schemas does not change, so no new evidence bundle version is needed.
- **Old records read as before.** A checklist row without `text_sha256` is not checked against anything new, and `#done:N` ids keep reading everywhere. No anchor is migrated.
- **One parser for DONE items in the factory.** The id writer finds DONE item lines through the parser that `faff dod classify` already uses; it adds no third copy.
- **Commands, not producer prose.** Producers need not author ids. No spec producer or reviewer prompt changes.

**Reference context.**

| System | Language | Relevance |
|---|---|---|
| `plugin/skills/faff/bin/lib/ac-id.js` | JavaScript | Id grammar: `parseLocalAcId`, `qualifyAcId`, `QUALIFIED_AC_ID_PATTERN`. Unchanged |
| `plugin/skills/faff/bin/lib/admissibility.js`, `parseDoneChecklist`, `assignLocalAcIds`, `dodClassify` | JavaScript (legacy) | The factory DONE parser and the criterion text `record-criteria` records |
| `plugin/skills/faff/bin/lib/delivery-scope.ts`, `extractDoneCriteria` | TypeScript | The governance DONE parser, pinned to `dodClassify` by `test/delivery-scope.test.mjs` |
| `plugin/skills/faff/bin/lib/prep-attach.ts`, `stage` | TypeScript | Stages the spec; gains the id writer |
| `plugin/skills/faff/bin/lib/graft-verify-build.ts`, `record-criteria` | TypeScript | Builds each criterion row from the verified spec |
| `plugin/skills/faff/bin/lib/evidence.js`, `renderCriterion` | JavaScript (legacy) | Renders the pull request checklist line |
| `plugin/skills/faff/bin/lib/merge-gate-floor.js`, `readAcComplete`, `readAcFloor` | JavaScript (legacy) | The acceptance leg of every merge path and of the `governance-check` CI leg |
| `plugin/skills/faff/bin/lib/delivery-scope-reader.ts` | TypeScript | Precedent: a governance reader that finds the committed spec at the observed head and checks a checklist against it |
| `ac-exception.ts`, `criterionTextSha256` | TypeScript | The text digest helper, added by `FAFF-1622` (see section 7) |

**Scope.** Prep staging, criterion grading, the pull request checklist line and the merge floor's acceptance leg. No schema or evidence format change.

## 2. OUT OF SCOPE

| Item | Reason | Where it would go |
|---|---|---|
| The link from a criterion to a product requirement | The operator placed it in `FAFF-1535`. A later optional `requirement_ref` on a criterion row would be a new optional closed property, which `classifySchemaChange` accepts as additive | `FAFF-1535`; `ac-checklist.schema.json` |
| The digest as the id (`<ticket>#<digest>`) or a combined id (`#ac-3.3fa9c2d1`) | Rejected by operator decision 2; see section 6 | none |
| Migrating old anchors, or checking rows without `text_sha256` | "No migration of old anchors" (ticket) | none |
| Stable ids for scenario rows added to the checklist when the holdout is declined | See section 6 | `spec-commit.ts`, `runSpecVerify` |
| Merging the two DONE parsers | See section 6 | `admissibility.js`, `delivery-scope.ts` |
| Tests declaring the criterion they cover, and a cross-check of citations | Owned elsewhere | `FAFF-1288` |
| The exception field, its writer and the full digest in the `## Exceptions` section | Owned elsewhere | `FAFF-1622` |
| Ratification binding to `text_sha256` | Owned elsewhere (shape in `FAFF-1620`) | `FAFF-1624` |
| Spec review checks on ids (from the closed `FAFF-1289`) | Every spec staged after this change carries present, unique, lowercase ids before review, so a review check would find nothing | none |
| Changing the id grammar or any schema | Not needed; a pattern change is not additive | none |

## 3. WHAT

### Vocabulary

| Term | Meaning |
|---|---|
| DONE item | A `- [ ]` or `- [x]` line in the spec's first DONE section, as `parseDoneChecklist` reads it |
| Authored id | A leading lowercase `[ac-N] ` on a DONE item, as `parseLocalAcId` reads it |
| Near-miss id | A leading bracket token that `parseLocalAcId` reports as `nearMiss: true`, such as `[AC-3]` |
| Recorded criterion text | The `text` that `dodClassify(spec, { issue })` returns for a DONE criterion: the item with its authored id removed, and for a `needs-human:` item the reason only. `record-criteria` writes this string as `ac` |
| Text digest | `criterionTextSha256(text)`: the `FAFF-1620` normalisation (trim, each run of JavaScript `\s` characters to one space) then lowercase hex SHA-256 of the UTF-8 bytes |
| Short digest | The first 8 characters of a text digest |
| Previous confirmed spec | `.faff/prep/<ISSUE>.confirmed.md`, the body `faff prep attach --confirm` last retained for the issue, when present |
| Committed spec | The one file at the observed head whose basename matches `YYYY-MM-DD-<ISSUE>-*.md` (case-insensitive issue), the same match `delivery-scope-reader.ts` uses |

### The id writer

```
INTERFACE AcIdMint:                         # new TypeScript module, factory region
  mintAcIds(specText: String, previousText: String | null)
    -> { text: String, minted: List<{ line: Int, id: String }>, violations: List<String> }
```

Rules, applied to the DONE items of `specText` in order:

1. **Refusals.** `violations` is non-empty, and `text` equals `specText`, when any of these holds:
   - a DONE item carries a near-miss id: `DONE item <k>: id is not a lowercase [ac-N]`;
   - two DONE items carry the same authored id: `DONE items <j> and <k>: duplicate id ac-<N>`;
   - two DONE items have equal text digests of their recorded criterion text: `DONE items <j> and <k>: same criterion text`.

   `<k>` is the 1-based position among DONE items. No message quotes criterion text.
2. **Keep.** An item with an authored id keeps it.
3. **Carry over.** An item without an id whose recorded criterion text has the same text digest as a DONE item of `previousText` that carries an authored id takes that id, unless an item of `specText` already carries it.
4. **New.** Every other item without an id takes `ac-<H+1>`, `ac-<H+2>` and so on in order, where `H` is the highest `N` among authored ids in `specText` and `previousText` (0 when there are none). A number removed in a revision is not reused while the previous confirmed spec is present.
5. **Writing.** The id is inserted as `[ac-N] ` directly after the checkbox (`- [ ] `), so `- [ ] needs-human: reason` becomes `- [ ] [ac-4] needs-human: reason`. No other byte of the spec changes.
6. **Idempotent.** `mintAcIds(mintAcIds(s, p).text, p).text` equals `mintAcIds(s, p).text`, and a spec whose every DONE item carries a unique authored id is returned unchanged.

Because `parseLocalAcId` removes the id before `dodClassify` returns the text, minting never changes a recorded criterion text or its digest.

The recorded criterion text has one derivation. `admissibility.js` exports a pure `doneCriterionText(item: String) -> String` (remove a leading authored id with `parseLocalAcId`, then reduce a `needs-human:` item to its reason with `parseHumanMarker`), and both `dodClassify` and the id writer call it. The id writer does not call `dodClassify`, which writes advisories to standard error.

To locate DONE item lines, `admissibility.js` exports `doneChecklistLines(specText) -> List<{ index: Int, text: String }>` (0-based line index, trimmed item text), built from the loop `parseDoneChecklist` already runs; `parseDoneChecklist` becomes `doneChecklistLines(specText).map(l => l.text)` with unchanged output.

### Staging calls the id writer

In `stage` (`prep-attach.ts`), after the spec is read and before the human-marker preservation check, the readiness fold and the provenance stamp:

| Case | Behaviour |
|---|---|
| Ordinary stage (fresh, revision or refresh) | `mintAcIds(source, previous confirmed spec or null)`. On violations: return token `invalid`, `reason: "ac-ids"` and `violations`, leaving the spec file unchanged. Otherwise continue with the minted text, which the existing `writeBack` saves to the spec file |
| Reviewed stage (`--reviewed`, and `stageOnApproval`) | No minting, so reviewed bytes never change. A reviewed stage accepts only the bytes of the latest approved round: `checkReviewedStage` (`reviewed-attachment.js`, lines 159 to 161 and 179 to 193) refuses unless that round approved and the body's sha256 equals the approved spec's. Those bytes were staged by an ordinary stage before the round ran, so they already carry an id on every DONE item. A spec edited after review fails that check and goes back through an ordinary stage, which mints |

The stage result gains `ac_ids_minted: Int`, the count of ids written this stage (0 when none).

### Every criterion row carries its text digest

In `record-criteria` (`graft-verify-build.ts`), each criterion row pushed to the checklist carries `text_sha256: criterionTextSha256(text)`, where `text` is the verified spec criterion text the row's `ac` is written from. This includes scenario rows added on a declined holdout: `runSpecVerify` (`spec-commit.ts`, lines 420 to 425) only selects them into the criteria list it returns, and `record-criteria` calls it and pushes every selected row at one site (`graft-verify-build.ts`, line 165). No other module writes checklist rows, so `spec-commit.ts` does not change. `FAFF-1622`'s build writes it on every row, by operator decision of 1 January 2027 (section 6); this ticket adds the write only if that build did not, and its DONE item holds either way. The checklist writer keeps the field and refuses a row whose `text_sha256` differs from `criterionTextSha256(ac)` (both from `FAFF-1622`).

### The pull request line shows the short digest

`renderCriterion` (`evidence.js`) writes the short digest as a code span after the id when the row carries `text_sha256`:

```
- [x] `faff-1623#ac-3` `3fa9c2d1` The command exits 0
```

A row without `text_sha256` renders byte for byte as today. The lowercase hex passes `sanitizePrBody` unchanged (its token pattern matches uppercase tracker ids only, `pr-body.js`).

### The merge floor checks text against the committed spec

```
INTERFACE CriterionTextReader:              # new TypeScript module, governance region
  readCriterionTextAgainstSpec(issueDir: String, checklist: Object, issue: String,
                               context: { cwd?: String, headSha?: String }) -> List<String>
```

Same context handling as `readDeliveryScopeAgainstSpec`: repository root from `git rev-parse --show-toplevel` in `context.cwd` or `issueDir`; ref `context.headSha` or `HEAD`, refused as `invalid observed head` unless `HEAD` or 40 or 64 lowercase hex; issue `.` means the basename of `issueDir`.

When `checklist.criteria` is absent or no row carries `text_sha256`, the reader returns `[]` at once (a legacy or zero-criterion checklist) and checks nothing else: no spec lookup and no completeness rule. Every condition below applies only when at least one row carries `text_sha256`.

| Condition | Result |
|---|---|
| Some rows carry `text_sha256` and some do not, whether or not those rows carry an `exception` | `criteria: every criterion carries text_sha256, or none does` |
| A row's `text_sha256` is not `criterionTextSha256(row.ac)` | `criteria[i]: text_sha256 does not match the criterion text` |
| No committed spec, or more than one, at the ref | `committed spec not found` or `committed spec is ambiguous` |
| A row with `text_sha256` whose `ac_id` is a DONE criterion of the committed spec (`extractDoneCriteria`) with a different text digest | `criteria[i]: criterion text differs from the committed spec` |
| A row with `text_sha256` whose `ac_id` is not a DONE criterion of the committed spec, and is not `<ticket>#done:N` with `N` above the committed spec's DONE count | `criteria[i]: ac_id is not in the committed spec` |
| A `#done:N` row with `N` above the DONE count whose normalised `ac` does not occur in the normalised text of the committed spec | `criteria[i]: criterion text is not in the committed spec` |
| A checklist without `delivery_id` that has no row for a DONE criterion of the committed spec | `criteria: a DONE criterion of the committed spec has no row` |
| Any read or parse failure | `criterion text could not be verified` |

The floor does not refuse two rows with the same digest. Prep refuses two DONE items with the same text, and a forged duplicate row is caught by comparing its `ac_id` with the committed spec; a floor rule would only refuse an honest checklist from a spec staged before this change, which could never be fixed because the spec is frozen.

There is no exemption from the every-row rule. `FAFF-1622`'s writer puts a digest on every row, excepted or not (section 6), so no checklist written after it merges is partly digested, and an `exception` on a row never excuses a missing digest.

A row whose `ac_id` is `#done:N` above the DONE count is a declined-holdout scenario row (`spec-commit.ts`, line 425). The governance parser does not read scenarios, so the reader checks that the row's text occurs in the committed spec after whitespace normalisation of both; on main every one of the 13 holdout scenario units under `records/specs/` passes that test. A split delivery's checklist (`delivery_id` present) holds only its own criteria and is checked row by row; `readDeliveryScopeAgainstSpec` already checks which criteria it holds. Messages name the row index, never criterion text.

`readAcComplete` and `readAcFloor` (`merge-gate-floor.js`) call it beside `readDeliveryScopeAgainstSpec`, with the same arguments, and treat a non-empty result as not complete. That covers `faff merge-gate`, `faff merge-gate-local`, the already-merged reconcile and the `governance-check` `merge_floor` leg, which all read the acceptance leg through these two functions.

### Known limit: the digest is self-declared

Nothing here signs the checklist. The floor refuses an edited row, a row with its digest removed while others keep theirs, a fabricated or relabelled DONE row and a spec edited on the branch after grading. Two forms stay unchecked:

- A checklist with `text_sha256` removed from every row reads as a legacy record, which the floor does not compare with the spec. The operator accepted this as a known limit on 1 January 2027; closing it with a chained record that the checklist carries digests is `FAFF-1630`.
- A declined-holdout scenario row is only checked to quote the committed spec, so a row built from other prose in that spec passes. Checking it against the scenarios themselves needs a governance scenario parser, which this ticket does not add; this limit is recorded on `FAFF-1630`.

Both take a deliberate edit of an anchored file. `evidence-documents.md` states both beside `text_sha256`.

## 4. HOW

**Files the build changes.**

| File | Change |
|---|---|
| `plugin/skills/faff/bin/lib/ac-id-mint.ts` and its `.js` emit | New, factory region |
| `plugin/skills/faff/bin/lib/criterion-text-reader.ts` and its `.js` emit | New, governance region |
| `plugin/skills/faff/bin/lib/admissibility.js` | Export `doneChecklistLines` and `doneCriterionText`; `parseDoneChecklist` and `dodClassify` read through them |
| `plugin/skills/faff/bin/lib/prep-attach.ts` and its emit | Call the id writer in `stage`; `ac_ids_minted` |
| `plugin/skills/faff/bin/lib/graft-verify-build.ts` and its emit | `text_sha256` on every row, only if `FAFF-1622` did not already write it |
| `plugin/skills/faff/bin/lib/evidence.js` | Short digest in `renderCriterion` |
| `plugin/skills/faff/bin/lib/merge-gate-floor.js` | Call the reader in `readAcComplete` and `readAcFloor` |
| `plugin/skills/faff/build-manifest.json` | Rebuilt |
| `plugin/skills/faff-prep/SKILL.md` | One clause in **Stage and attach**: staging also writes `[ac-N]` ids, and `invalid` with `reason: "ac-ids"` is fixed and restaged like any other `invalid` |
| `docs/guide/cli.md` | `faff prep attach`: the id writer, its refusals and `ac_ids_minted` |
| `verification/evidence/v0.4/evidence-documents.md` and its bundled copy | On `text_sha256`: every row written by `record-criteria` carries it, the floor compares it with the committed spec, and both known limits |
| `test/` | New tests (DONE section); cases added to existing prep-attach, record-criteria, pull request render and floor tests |

Each new module declares its region in its banner, which is all `faff regions check` reads. The three JavaScript edits are small and stay JavaScript; the two new modules are TypeScript with a committed emit (repository rule). Neither new module adds a `--selftest` block, and each is a library module, not a command.

**Anti-pattern:** a third DONE parser inside `ac-id-mint.ts`. Why: `admissibility.js` and `delivery-scope.ts` already read DONE items and are pinned together by a parity test; a third copy could read a different section or miss a fenced line.

**Anti-pattern:** checking `text_sha256` against the grade row the builder supplies. Why: the builder's grade row carries no criterion text; the digest comes from the verified spec text.

### Edge cases

- A spec with no DONE section: nothing is minted, `ac_ids_minted: 0`.
- DONE items inside a code fence are not items and are never edited (the parser skips fences).
- A spec mixing authored and unmarked items: authored ids are kept, the rest are minted, so the "mixed authored and positional AC ids" advisory of `dodClassify` no longer fires on a staged spec.
- An `[ac-N] needs-human:` item captured from the tracker description keeps its id, so source preservation still passes.
- No previous confirmed spec (a fresh clone, or the first stage): carry-over does nothing and numbering starts above the highest authored id in the spec.
- A reworded item during prep loses carry-over and takes a new number; the old number stays unused while the previous confirmed spec is present.
- Two criteria whose short digests collide: both show the same 8 characters; the full digest in the checklist differs, and duplicate text is refused at prep.
- A spec first staged before this change and restaged with `--reviewed`: no minting, its positional ids keep reading. Only specs already in flight when this change ships can reach a build without an id on every DONE item.
- A split delivery: the checklist holds only the delivery's criteria; each is checked against the committed spec by `ac_id`.
- A checklist written after `FAFF-1622` merges and before this ticket does: it carries a digest on every row, because `FAFF-1622` writes one on every row, so the floor checks it like any other.
- A row that carries an `exception` and no `text_sha256` while other rows carry one: refused by the every-row rule, and by the `FAFF-1622` writer check before it is written.

## 5. SCENARIOS

```
Given a staged spec whose DONE items are "[ac-2] A", "B" and "C" and no previous confirmed spec
When `faff prep attach --issue EX-1 --spec <file> --mode interactive --json` stages it
Then the spec file's DONE items read "[ac-2] A", "[ac-3] B" and "[ac-4] C" and the result has ac_ids_minted 2
```

```
Given a previous confirmed spec whose DONE items are "[ac-1] A" and "[ac-2] B"
And a new spec whose DONE items are "B" and "D"
When the new spec is staged
Then its DONE items read "[ac-2] B" and "[ac-3] D"
```

```
Given a spec with two DONE items "Exits 0" and "Exits  0 " (the same text after whitespace normalisation)
When the spec is staged
Then the result token is invalid with reason ac-ids, a violation naming items 1 and 2, and the spec file is unchanged
```

```
Given a spec whose second DONE item begins "[AC-3] "
When the spec is staged
Then the result token is invalid with reason ac-ids, a violation naming item 2, and the spec file is unchanged
```

```
Given an anchored checklist graded from a committed spec with three criteria, and text_sha256 then removed from one row without an exception
When `faff governance-check --run-dir <run> --anchor-dir <anchor> --json` runs in that repository
Then its merge_floor leg fails with the acceptance checklist reported incomplete
```

```
Given an anchored checklist graded from a committed spec, and the row for ac-2 then edited to a new ac text with its text_sha256 recomputed
When `faff governance-check --run-dir <run> --anchor-dir <anchor> --json` runs in that repository
Then its merge_floor leg fails with the acceptance checklist reported incomplete
```

## 6. DESIGN DECISION RATIONALE

**A digest alone, or a stable part plus a digest?** The parent ticket asked this; operator decision 2 settled it, and the code agrees:
- Citations use authored ids: every `// verifies:` line in `test/` is `faff-1287#ac-N` (22 lines). A digest id would change on any typo fix or dated correction of fact, and every such citation and record would point at nothing.
- The `FAFF-1620` ratification entry cites `ac_id` under the closed qualified pattern. A digest id would change that pattern in both checklist schemas and in the ratification schema. `classifySchemaChange` reports a widened `ac_id` pattern as `pattern changed`, not additive (checked on `f151d6f7`), so a digest id needs a new bundle version.
- The stable part gives order tolerance once every item is minted; the digest beside it gives the tamper evidence.

**Chosen:** `<ticket>#ac-N` with `text_sha256` beside it, as operator decision 2 of 31 December 2026 on `FAFF-1618` records.

**Where are ids minted: inside `faff prep attach` staging, or a separate command the prep skill calls?**
- Staging: every prep path already stages the spec, and staging already rewrites it (provenance stamp, tier line, admissibility line). No new skill step.
- Separate command: one more step in skill prose that a run can skip.

**Chosen:** inside staging.

**How do ids survive a revision?** The producer may drop an id when it rewrites a criterion list.
- Authored ids only: a dropped id is renumbered.
- Carry over by unchanged text from the previous confirmed spec: a dropped id comes back when the text is the same.

**Chosen:** keep authored ids, then carry over by text digest, then number above the highest seen. Before a build starts nothing outside the spec cites an id; after it starts the spec cannot change (`faff spec commit` answers `committed-spec-differs`), and a restart is a fresh prep where the digest beside the id tells an old `ac-5` from a new one.

**Where is the mismatch checked (ticket open question 1)?**
- At spec commit: nothing to compare yet, and a spec changed after build start is already refused (`committed-spec-differs`, and `verify-build` returns `refuse-spec`).
- At grading: `record-criteria` writes the digest from the verified spec, so it matches by construction; the writer refuses a row whose digest does not match its `ac` (`FAFF-1622`).
- At the merge floor: the only place that sees the anchor as it will be merged beside the spec committed at that head.

**Chosen:** write at grading, check at the merge floor. Every merge path and the CI leg read the acceptance leg through `readAcComplete` and `readAcFloor`, so one call covers them all.

**Which rows does the floor check?** On main `f151d6f7`, 78 of 86 anchored checklists with ids on every row match their committed spec text; the 8 that do not are from 26 to 28 October 2026, written before `record-criteria`.

**Chosen:** only checklists carrying `text_sha256`, and then every row, so no historical anchor changes meaning and a single row cannot opt out.

**Are scenario rows in scope (ticket open question 2)?** Scenario rows enter the checklist only on a declined holdout, with `#done:N` ids numbered after the DONE items with gaps (`spec-commit.ts`, line 425). Within a build their ids cannot move, because the spec is frozen. Giving them authored ids would need an id syntax inside Given/When/Then blocks.

**Chosen:** out of scope. They carry `text_sha256` like every row, and the floor checks that their text occurs in the committed spec.

**Must the two DONE parsers become one (ticket open question 3)?** The governance parser in `delivery-scope.ts` exists so governance code does not import the factory parser, and `test/delivery-scope.test.mjs` pins the two to the same ids and text. The id writer writes `[ac-N]`, which both already read the same way.

**Chosen:** no merge. The id writer reads through the factory parser's line positions and adds no third copy.

**Where is the short digest shown?**
- Checklist line only.
- Checklist line and the `## Exceptions` section.

**Chosen:** checklist line only. The `FAFF-1622` `## Exceptions` section shows the full digest, which is what a ratification binds to.

**Who owns `criterionTextSha256`?** `FAFF-1622`, in prep at the same time, defines it in `ac-exception.ts` with a writer check for any row. Two copies would drift.

**Chosen:** `FAFF-1622` owns the helper and the writer check; this ticket imports them and defines no copy (see the assumption in section 7).

**Who writes the digest on every row before this ticket merges?** `FAFF-1622`'s admitted spec writes `text_sha256` on excepted rows only. Between the two merges that leaves checklists with digests on some rows, which the every-row rule would refuse. Exempting them by shape cannot tell them apart from a checklist stripped on purpose.
- `FAFF-1622` writes a digest on every row: no partly digested checklist is ever written.
- This ticket refuses such checklists and asks for a regrade: an in-flight build is refused at merge.

**Chosen:** `FAFF-1622` writes a digest on every row, by operator decision of 1 January 2027, recorded on `FAFF-1622` as an instruction to its build ("1622 just do a, no need fr a new spec") (ratified: human)

## 7. OPEN QUESTIONS AND ASSUMPTIONS

No open questions.

**Assumes:** `FAFF-1620` has merged, so both v0.4 `ac-checklist.schema.json` copies accept `text_sha256` on a criterion row. Before starting, the builder checks `verification/evidence/v0.4/schema/ac-checklist.schema.json` on `origin/main`.

**Assumes:** `FAFF-1622` has merged, so `criterionTextSha256` exists (planned in `plugin/skills/faff/bin/lib/ac-exception.ts`), `anchoredAcChecklist` keeps `text_sha256`, `record-criteria` writes `text_sha256` on every row, and the writer refuses a row whose `text_sha256` differs from the digest of its `ac`. Before starting, the builder confirms all four on `origin/main` and imports the helper from wherever it landed.

**Assumes:** open pull requests 1726 (draft, `prep-attach.ts` and `faff-prep/SKILL.md`), 1725 (`merge-gate-floor.js`) and 1699 (draft, `evidence.js`, `merge-gate-floor.js`, `evidence-documents.md`) edit other functions in the same files. Before starting, the builder runs `gh pr view <n> --json state` for each and rebases onto main if any has merged.

## 8. DONE

### From WHY

- [ ] `ac-id.js`, both `ac-checklist.schema.json` copies and every schema under `verification/evidence/` are byte-identical to main.
- [ ] Every anchored `ac-checklist.json` under `.faff/anchors/` on main gives the same `readAcComplete` result before and after the change, run in a test over the committed anchors.

### From WHAT (id writer)

- [ ] `mintAcIds` keeps authored ids, carries over ids by text digest from the previous text, and numbers the rest above the highest authored id in both texts, in DONE order.
- [ ] `mintAcIds` refuses a near-miss id, a duplicate authored id and two items with the same normalised recorded text, with messages naming item positions and no criterion text, and returns the input text unchanged.
- [ ] `mintAcIds` changes only the inserted `[ac-N] ` bytes, leaves items inside code fences and outside the first DONE section untouched, and is idempotent.
- [ ] For a minted spec, `dodClassify(...).criteria` DONE texts equal those of the unminted spec, and `extractDoneCriteria` returns the same ids and texts as `dodClassify`.
- [ ] `dodClassify` and `mintAcIds` both derive recorded criterion text through `doneCriterionText`, and `dodClassify` output is unchanged for every spec under `records/specs/` on main.
- [ ] `parseDoneChecklist` output is unchanged for every spec under `records/specs/` on main.
- [ ] `faff prep attach` stage writes minted ids into the spec file, reports `ac_ids_minted`, and returns `invalid` with `reason: "ac-ids"` and the violations on a refused spec without changing the file (scenarios 1 to 4).
- [ ] A `--reviewed` stage and `stageOnApproval` do not mint; a spec first staged by an ordinary stage reaches the reviewed stage with an authored id on every DONE item; and a spec edited after its approved round is refused by the reviewed stage, unchanged from main.
- [ ] A staged `[ac-N] needs-human:` item captured from the tracker source keeps its id and passes source preservation.

### From WHAT (records)

- [ ] `record-criteria` writes `text_sha256` on every criterion row, including a declined-holdout scenario row returned by `runSpecVerify`, equal to the SHA-256 of the row's `ac` after whitespace normalisation, recomputed in the test.
- [ ] A checklist row with `text_sha256` renders its first 8 characters as a code span after the id; a checklist without `text_sha256` renders byte-identically to main.

### From WHAT (merge floor)

- [ ] `readCriterionTextAgainstSpec` returns each result in its table, tested against a scratch git repository with a committed spec, and returns `[]` without reading git for a checklist with no `text_sha256`.
- [ ] A checklist in which some rows carry `text_sha256` and the rows without it carry an `exception` is refused by the every-row rule.
- [ ] `readAcComplete` and `readAcFloor` are not complete when the reader returns a problem, and unchanged for a checklist with no `text_sha256` (scenarios 5 and 6).
- [ ] `evidence-documents.md` in both v0.4 trees states that `record-criteria` writes `text_sha256` on every row, that the floor compares it with the committed spec, and both known limits.

### From HOW

- [ ] `ac-id-mint.ts` is in the factory region and `criterion-text-reader.ts` in the governance region, each with a committed `.js` emit, and `faff regions check` passes.
- [ ] The new tests live in `test/` and add no `--selftest` block.
- [ ] `faff-prep/SKILL.md` carries the one clause and `faff validate-adapters` passes.
- [ ] `docs/guide/cli.md` describes the id writer, its refusals and `ac_ids_minted`.
- [ ] The full gate passes (`faff graft verify-build`).

### Integration smoke test

```
1. In a scratch git repository, stage a spec for EX-1 whose DONE items carry no ids: ids ac-1.. are written.
2. Commit it as records/specs/2027-01-01-EX-1-smoke-design.md.
3. Grade with record-criteria on that commit: every row carries text_sha256; the pull request render shows the short digest.
4. readAcComplete on the run directory: complete.
5. Edit one row's ac and its text_sha256 to a new text: readAcComplete is not complete.
```

## Follow-up tickets

None new.

## Methodology critique

Methodology: faffter-dark-methodology-agile-delivery

| Check | Finding | Suggested action |
|---|---|---|
| Size | Two small new modules, three small edits, one staging hook and tests; about two to three days, as the ticket says. No schema work. | No issues |
| Workstream fit | Sits in the project "Agentic delivery is defensible under a strict quality system" with its siblings; stable ids and digests are what a ratified exception names. | No issues |
| Dependencies | Needs `FAFF-1620` and `FAFF-1622` (the digest helper, the writer check and a digest on every row), both linked as blocking. Open pull requests 1699, 1725 and 1726 touch the same files in other functions. | Build after `FAFF-1622` merges |
| Risk | The floor check is new behaviour on every merge path. It applies only to checklists carrying `text_sha256`; a probe over the committed anchors found 78 of 86 checklists matching their committed spec text, the other 8 written before `record-criteria` existed. | No spike needed |

```faff-contract:spec-readiness
{"confidence":"high","decisions":[{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"assumes"},{"marker":"assumes"},{"marker":"assumes"}],"self_review":[{"severity":"minor","disposition":"fixed","disposition_rationale":"The count of test citations was wrong; recounted in test/: 22 verifies lines, all faff-1287#ac-N."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Scenario 4 named merge-gate-local, which needs a pull request and CI; replaced with faff governance-check on an anchor directory, whose merge_floor leg calls readAcFloor (governance-check.js, evaluateMergeFloorLeg)."},{"severity":"minor","disposition":"fixed","disposition_rationale":"The id-form decision carried a ratified tag; only live assent in this session may add one, so the decision now cites the operator's recorded decision instead."},{"severity":"minor","disposition":"refuted","disposition_rationale":"Considered reading the spec path from spec-commit.json; checked that no committed anchor holds spec-commit.json, so the reader finds the committed spec by file name at the head, as delivery-scope-reader.ts does."},{"severity":"minor","disposition":"fixed","disposition_rationale":"A regions.js row was speculative; checked that regions check reads only each module banner, row removed."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Calling dodClassify inside the id writer would print its advisories on every stage (admissibility.js line 853 notes the same); the writer derives recorded text with parseLocalAcId and parseHumanMarker instead."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Round 1 architectural and infosec: a one-row digest strip, a relabel to done:N and a fabricated done:N row escaped the floor. The reader now requires every row or none to carry a digest, refuses duplicate digests, requires a done:N scenario row's text to occur in the committed spec (checked: all 13 holdout units on main do), and requires a row for every DONE criterion outside a split delivery; the known limit names the one form left."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Round 1 architectural: the id writer copied the recorded-text rule. admissibility.js now exports doneCriterionText, called by both dodClassify and the id writer, with a DONE item pinning it."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Round 1 architectural: the reviewed-stage exemption read as permanent. Reworded: reviewed bytes were minted by the ordinary stage before review; only specs staged before the change keep positional ids, and a DONE item pins it."},{"severity":"major","disposition":"refuted","disposition_rationale":"Round 2 infosec: stripping every digest makes a checklist read as legacy. The operator accepted this as a known limit on 1 January 2027 and filed FAFF-1630 to close it; the known-limit section records the decision."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Round 2 architectural: table rows lacked the digest qualifier; the no-digest early return is now stated before the table and checks nothing else, with a DONE item that it reads no git."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Round 2 architectural: the regrade remedy for the FAFF-1622 window was unproven; replaced by skipping the every-row rule when only excepted rows carry a digest, so no in-flight build is refused."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Round 2 infosec: the substring check on scenario rows was called a fabrication defence; the known limit now names it as a second unchecked form."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Round 2 QA: refusals had no scenarios; added scenarios for a near-miss id and a one-row digest strip."},{"severity":"major","disposition":"fixed","disposition_rationale":"Round 3 architectural and infosec: the exemption for checklists whose digest rows all carry an exception could be forged by stripping or excepting the edited rows. Removed; FAFF-1622 writes a digest on every row by operator decision of 1 January 2027, so the every-row rule has no exemption."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Round 3 architectural: the claim that an in-flight build is never refused overreached (duplicate excepted rows). The claim is removed with the exemption."},{"severity":"major","disposition":"refuted","disposition_rationale":"Round 4 architectural: scenario rows were said to be written outside record-criteria. Checked: runSpecVerify (spec-commit.ts lines 420 to 425) only selects them, and record-criteria pushes every selected row at graft-verify-build.ts line 165; the spec now cites both, and a DONE item names the source."},{"severity":"minor","disposition":"refuted","disposition_rationale":"Round 4 architectural: a spec edited between the ordinary and reviewed stages would skip minting. Checked: checkReviewedStage refuses unless the latest round approved and the body sha256 equals the approved spec's, so an edited spec cannot reach the reviewed stage; cited in the staging table and pinned by a DONE item."},{"severity":"major","disposition":"refuted","disposition_rationale":"Round 5 infosec: stripping every digest disables the check. Already decided by the operator on 1 January 2027 as an accepted known limit, follow-up FAFF-1630; settled after round 5 without re-review."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Round 5 architectural: the floor's duplicate-digest rule refused only honest checklists. Dropped; prep still refuses duplicate criterion text, and a forged duplicate is caught by the ac_id comparison with the committed spec. Settled after round 5 without re-review."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Round 5 infosec: the scenario-row substring limit had no follow-up. Recorded on FAFF-1630. Settled after round 5 without re-review."}]}
```

confidence: high
build-tier: complex
admissibility: admissible
