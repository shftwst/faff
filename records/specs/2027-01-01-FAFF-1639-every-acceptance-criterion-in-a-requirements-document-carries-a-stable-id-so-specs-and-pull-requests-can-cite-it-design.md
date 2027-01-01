# `FAFF-1639`: every acceptance criterion in a requirements document carries a stable id, so specs and pull requests can cite it

> Spec: faffter-dark-nlspec · 2027-01-01 · interactive · claude-code/unknown · faff 0.49.0 · confidence: high. Full spec on Linear FAFF-1639.

Spec for tracker issue `FAFF-1639`. Audience: the builder, and the reviewers of the one pull request this ticket produces. The requirement is the operator's, 1 January 2027: "PRDs should be forced to give criterion stable ids, so they can be referenced in specs and AC in PRs."

## 1. WHY

Every criterion under a requirements document's (PRD's) `## Acceptance criteria` starts with an authored id, `[ac-N]`, the same local grammar a spec's DONE items use. `faff prd validate` refuses an authored PRD with a criterion that has no id, a malformed id or a repeated id, in every mode. `faff prd mint-ids <container>` writes the missing ids, and `faff prd criteria <container> --json` lists each criterion with its citation form, `prd:<slug>#ac-N`, which a spec criterion or a pull request line can quote.

**Problem.** `prd.js` on main `ff65d107` checks the form of each acceptance criterion (a Given/When/Then scenario or a MUST/comparator assertion, `prdStrictCheck`, lines 115 to 127) and only under `--strict` or a Frozen status (line 155). Nothing reads or requires an id, and the scaffold's examples carry none (`prdTemplate`, lines 88 to 91). Reproduced on `ff65d107`: a Frozen PRD with two criteria and no ids gives `OK — 1 PRD(s) in docs/prd valid (strict: born-verifiable).` and exit 0. A spec or pull request can therefore cite a PRD criterion only by its text or its list position, and both change when the PRD is edited.

**Design principles.**

- **One local id grammar.** A PRD criterion id is read with the existing `parseLocalAcId` (`ac-id.js`), so `[ac-N]` and the near-miss rule mean the same in a PRD and in a spec. `ac-id.js` does not change.
- **The citation names its document.** `prd:<slug>#ac-N` cannot be read as a spec criterion id (`<ticket>#ac-N`, `QUALIFIED_AC_ID_PATTERN`), because of the `prd:` prefix and because a slug need not have the ticket shape.
- **A command writes ids; nothing renumbers them.** Minting keeps every existing id and only fills gaps, so a citation written once keeps pointing at the same criterion.
- **No new parser.** Criteria are the units `classifyAcceptanceCriteria` (`admissibility.js`) already forms from the section that `acceptanceSection` returns. `admissibility.js` does not change.

**Reference context.**

| System | Language | Relevance |
|---|---|---|
| `plugin/skills/faff/bin/lib/prd.js`, `prdValidate`, `prdStrictCheck`, `prdTemplate`, `cmdPrd`, `PRD_SURFACE` | JavaScript (legacy, listed in `legacy-js-modules.json`) | Validator, scaffold and verbs; gains small edits only |
| `plugin/skills/faff/bin/lib/admissibility.js`, `acceptanceSection`, `classifyAcceptanceCriteria`, `sectionBodyRange` | JavaScript (legacy) | Section and unit reader, used unchanged |
| `plugin/skills/faff/bin/lib/ac-id.js`, `parseLocalAcId` | JavaScript | Local id grammar, used unchanged |
| `plugin/skills/faff/bin/lib/prd-select.ts` | TypeScript | Precedent for a TypeScript module called from `prd.js`, with its emit and `build-manifest.json` entries |
| `plugin/skills/faff/bin/lib/pr-body.js`, `sanitizePrBody` | JavaScript | Leaves a lowercase `prd:task-api#ac-2` unchanged (checked on `ff65d107`) |
| `test/prd.test.mjs` | Test | Existing PRD tests; `lint-cli-coverage.js` maps the `prd` command to it |

**Scope.** The PRD validator, the PRD scaffold and two new `faff prd` verbs. No spec, checklist, pull request, schema or evidence format change.

## 2. OUT OF SCOPE

| Item | Reason | Where it would go |
|---|---|---|
| Versions and approval of a PRD; a spec criterion citing a PRD criterion in an approved version; attach refusing a citation not in that version; authority over an inherited criterion | `FAFF-1535` owns these. This ticket supplies only the id they cite | `FAFF-1535`; `prep-attach.ts`, `commissaire.ts` |
| A `requirement_ref` (or similar) field on a checklist row, and rendering it on the pull request line | `FAFF-1623`'s admitted spec places the link in `FAFF-1535` and notes such a field would be an additive optional property | `ac-checklist.schema.json`, `evidence.js` `renderCriterion` |
| A text digest stored in the PRD or beside the id | See section 6. A record that cites a PRD criterion computes its digest with the `FAFF-1620` normalisation when that record is built | `FAFF-1535` |
| Spec criteria ids and digests | `FAFF-1623` | `prep-attach.ts`, `graft-verify-build.ts` |
| Ids on a PRDR's definition of done, or on PRD goals | Not asked for; PRDR criteria and goals are cited by text today (`prdr.js`, `prd_goals`) | `prdr.js` |
| A spec producer or reviewer prompt that writes or checks PRD citations | A command does the work; prompt changes would be prose | `faffter-dark-nlspec`, `faffter-dark-spec-review` |
| The L4 run-start gate refusing a PRD without ids | The ticket names the validator. The `prd` slot is code-blind and reads ids as text | `run-trigger`, `faffter-noon-prd` |
| Editing PRDs in historical records | Records keep their original text (`AGENTS.md`) | none |

## 3. WHAT

### Vocabulary

| Term | Meaning |
|---|---|
| Authored PRD | A PRD file with at least one `## ` section and no `**PRD:**` header link, as `prdValidate` distinguishes today (line 150). Linked-mode PRDs have no body and are not checked |
| Criterion | One unit of `classifyAcceptanceCriteria(acceptanceSection(text))`, in order. `<k>` is its 1-based position |
| Criterion id | A leading `[ac-N] ` on the criterion text, read by `parseLocalAcId` after a leading task checkbox (`[ ] ` or `[x] `, case-insensitive) is set aside |
| Criterion text | The unit text as `classifyAcceptanceCriteria` returns it (a leading `holdout:` already stripped, with its `holdout` flag set), minus a leading task checkbox and a valid `[ac-N] `. A near-miss id such as `[AC-2] ` is not removed and stays in the text. A `holdout:` after an id is ordinary text and stays. `kind` is `classifyCriterion` over this text |
| Citation | `prd:<slug>#ac-N`, where `<slug>` is the PRD's file slug (`listPrds` `slug`) |

### The criteria reader

```
INTERFACE PrdCriteria:                         # new TypeScript module prd-criteria.ts, region factory
  readPrdCriteria(prdText: String, opts?: { status?: String })   # status: the PRD's Status field, as prdValidate reads it
    -> { criteria: List<PrdCriterion>, violations: List<String> }
  mintPrdCriterionIds(prdText: String)
    -> { text: String, minted: List<{ k: Int, id: String }>, violations: List<String> }

RECORD PrdCriterion:
  k: Int                 # 1-based position among criteria
  id: String | null      # "ac-N", or null when absent or malformed
  text: String           # criterion text, as the vocabulary defines it
  kind: "scenario" | "assertion" | "prose"   # classifyCriterion over text
```

`readPrdCriteria` violations, one per cause, with no criterion text quoted:

| Cause | Message |
|---|---|
| No id | `criterion <k>: no [ac-N] id` |
| Near miss (`parseLocalAcId` `nearMiss: true`, such as `[AC-3]` or `[ac-03]`) | `criterion <k>: id is not a lowercase [ac-N]` |
| Same id twice | `criteria <j> and <k>: duplicate id ac-<N>` |
| A second `[ac-N]` at the start of any later line of the same unit (two criteria merged, for example two Given blocks in one fence) | `criterion <k>: holds more than one criterion; give each Given/When/Then block its own fence or bullet, separated by a blank line` |
| Status given, not starting `Draft`: a line outside a fence that matches the classifier's italic test `^_.*_$` (`admissibility.js` line 233) | `line <n>: italic text is not read as a criterion`, `<n>` the file line |
| Status given, not starting `Draft`: no criteria and no italic line (section missing or empty) | `acceptance section has no criteria` |

`classifyAcceptanceCriteria` skips whole-line italics, so outside Draft an italic line would be a requirement with no id; the last two rows refuse that. A Draft, a PRD with no Status field, or a call with no `status` gets neither, so a fresh scaffold stays valid. `mintPrdCriterionIds` reads without `status`. `admissibility.js` is unchanged. The strict form check still reports an empty section as today.

### Minting

`mintPrdCriterionIds` rules, applied in criterion order:

1. **Refusals first.** When the text has a near miss, a duplicate or a merged unit, `violations` is non-empty and `text` equals the input.
2. **Keep.** A criterion with an id keeps it.
3. **New.** Each criterion without an id takes `ac-<H+1>`, `ac-<H+2>` and so on, where `H` is the highest `N` already in the section (0 when none). Gaps are never filled and no id is renumbered.
4. **Writing.** `[ac-N] ` is inserted on the criterion's first line, directly before its text: after any indentation, list marker, task checkbox and `holdout:` or `integration:` prefix. No other byte changes.
5. **Safety recheck.** The minted text is read again with `readPrdCriteria`. Minting succeeds only when the reread has no violation and the same number of criteria, and each criterion, in order, has the same criterion text and kind as before minting and now carries the id assigned to it. Otherwise minting returns the input unchanged with one violation, `<k>` being the first criterion that differs:
   - a different count or a merged-unit violation: `criterion <k>: minting would merge it with the criterion before it; give each Given/When/Then block its own fence or bullet, separated by a blank line`;
   - the same count but a changed text or kind: `criterion <k>: minting would change its text or kind; add the id by hand`.
6. **Idempotent.** Minting a text that already has an id on every criterion returns it unchanged with `minted` empty.

The first line of each unit is found by walking the section's lines from a cursor and taking the first line whose content, after the prefixes in rule 4, equals the unit's first line. A fence marker line is never that line: `classifyAcceptanceCriteria` drops fence markers and keeps only their content (`admissibility.js`, the fence branch at line 216), so a fenced scenario's first line is its `Given` line. This uses only `sectionBodyRange` and the units; no second criterion parser is written.

Unit boundaries with an id in place, checked against `classifyAcceptanceCriteria` on `ff65d107`:

| Layout | Units with `[ac-N] ` before each `Given` |
|---|---|
| Bullets, one criterion each | One unit per bullet |
| Bare blocks separated by a blank line | One unit per block |
| Separate fences (plain or `holdout`) with a blank line between | One unit per fence |
| Two fences with no blank line between | One merged unit |
| Two Given blocks inside one fence, with or without a blank line inside it | One merged unit |

Inside a fence and directly after an open unit, only a line that starts with `Given` begins a new unit, and `[ac-N] Given` does not. The last two layouts therefore cannot carry an id on each block. The validator and minting refuse them with the message above, and the author moves each block into its own fence or bullet. `classifyAcceptanceCriteria` is not changed to accept `[ac-N] Given` as a start, because spec scenarios share it (section 6).

A merged layout never ends up with one id covering two blocks. Run in node at `ff65d107`, `classifyAcceptanceCriteria(acceptanceSection(text))` splits both layouts into two units when no id is present, and when only the first block has one (`[ac-1] Given a / When b / Then c / Given d / …` in one fence). The reader therefore reports the second block's missing id, minting gives it one, and the reread finds one unit where there were two, so minting refuses with the merge message and writes nothing. An id before `Given` keeps kind `scenario`: the same call on a bare `[ac-1] Given a / When b / Then c` gives `scenario`, since `classifyCriterion` matches `Then` anywhere.

### The validator

`prdValidate` (`prd.js`) adds, for every authored PRD in every mode and status, one problem per `readPrdCriteria(text, { status })` violation, `status` being the Status field it already reads (absent field: no `status`), as `<file>: <violation>`. The strict form check iterates `readPrdCriteria(text).criteria` instead of calling `classifyAcceptanceCriteria` itself, so it sees the same units, numbered the same way, and uses each criterion's `kind` and id-free `text`. Units are formed once, over the text as written; ids are never stripped and the section never classified a second time.

### The scaffold

`prdTemplate`'s acceptance section examples carry ids, and the italic instruction says each criterion starts with `[ac-N]`, that `faff prd mint-ids` writes missing ones, and that a spec cites one as `prd:<slug>#ac-N`:

```
_- [ac-1] Given <a precondition>, When <the action runs>, Then <the observable outcome>_
_- [ac-2] The <metric> MUST be < <threshold>_
```

The examples stay whole-line italics, so `classifyAcceptanceCriteria` still skips them and a fresh Draft stays valid.

### The verbs

| Verb | Behaviour | Exit |
|---|---|---|
| `faff prd mint-ids <container> [--root DIR] [--json]` | Reads the PRD at `prdPath(dir, container)`, mints, writes the file only when at least one id was minted. Prints `minted <n> id(s) in <file>`, or with `--json` `{ file, minted: [{k, id}], violations }` | 0 written or nothing to do; 1 violations (file untouched); 2 usage, no such PRD, or a linked-mode PRD |
| `faff prd criteria <container> --json [--root DIR]` | Prints one object `{ file, criteria: [{ k, id, citation, kind, text }], violations: [String] }` on every exit 0 or 1, `citation` being `prd:<slug>#<id>` or null | 0 `violations` empty; 1 `violations` non-empty (`criteria` still lists every criterion); 2 usage (including no `--json`) or no such PRD, nothing on stdout |

Both verbs are added to `PRD_SURFACE.subcommands` (`criteria` with `--json` required, `mint-ids` with none) and to the usage strings in `cmdPrd`.

### Citing from a spec and a pull request

A spec criterion that comes from a PRD criterion quotes its citation in the criterion text, for example `- [ ] Given a code never issued, When GET /{code}, Then 404 (from prd:link-shortener#ac-3)`. The pull request checklist renders criterion text as written, and `sanitizePrBody` leaves the lowercase citation unchanged, so the citation reaches the pull request with no change to either. Checking that a citation exists in an approved version is `FAFF-1535`.

## 4. HOW

```
PROCEDURE prd validate (per authored PRD):
  1. existing metadata and body checks, unchanged
  2. for v in readPrdCriteria(text, { status }).violations: add "<file>: <v>"
  3. IF strict OR Frozen: existing form check over criterion texts

PROCEDURE prd mint-ids <container>:
  1. resolve the file with prdPath; missing -> exit 2; linked mode -> exit 2 "linked PRD has no criteria"
  2. r = mintPrdCriterionIds(text)
  3. IF r.violations non-empty: print them, exit 1, write nothing
  4. IF r.minted non-empty: write r.text
  5. exit 0
```

**Module placement.** `prd-criteria.ts` is new, so it is TypeScript with its committed `.js` emit and both `build-manifest.json` entries, built with `npm run build` in `plugin/skills/faff` (`AGENTS.md`). It carries a `region:factory` banner like `prd-select.ts`. The `prd.js` changes are small edits to an existing JavaScript module and stay JavaScript. `prd` is an existing command, so `regions.js` and `lint-cli-coverage.js` need no new entry.

### Edge cases

| Input | Result |
|---|---|
| `- [ ] [ac-2] The x MUST be y` (task list) | Id `ac-2`, text `The x MUST be y` |
| `- holdout: [ac-4] Given a, When b, Then c` | Id `ac-4`, text `Given a, When b, Then c`, kind `scenario`, holdout flag set (the classifier strips `holdout:` before the id is read) |
| `- [ac-4] holdout: Given a, When b, Then c` | Id `ac-4`, text `holdout: Given a, When b, Then c`, kind `scenario`, holdout flag not set; the prefix is not recognised after an id, as today after any leading text |
| `- [AC-2] The page MUST load in < 2 seconds` | Id null, near-miss violation, text `[AC-2] The page MUST load in < 2 seconds`, kind `assertion` |
| A non-Draft PRD with id-carrying criteria plus one whole-line italic line | Validate refuses with `line <n>: italic text is not read as a criterion`; the same section in a Draft, or with no Status field, is valid |
| A bare Given/When/Then block (no bullet) after a blank line or the section heading, or a fenced block whose fence follows a blank line or the heading | Minted on its `Given` line; the reread finds one unit with the same text and kind, so minting succeeds |
| Two Given blocks in one fence, two fences with no blank line between, or a bare Given line directly after another unit | Minting refuses with the merge message; the author gives each block its own fence or bullet |
| Highest id removed from the PRD, then minting | The number can be reused, because the PRD keeps no history. See the known limit below |
| Linked-mode PRD | Not checked by validate; `mint-ids` exits 2 |

**Known limit.** A removed id can be reused by a later mint, and an author can retype an id by hand. Neither can be caught without a PRD version to compare against, which is `FAFF-1535`'s.

## 5. SCENARIOS

```
Given an authored Draft PRD whose acceptance section has two criteria and no ids
When faff prd validate runs without --strict
Then it exits 1 and prints "criterion 1: no [ac-N] id" and "criterion 2: no [ac-N] id" for that file
```

```
Given the same PRD
When faff prd mint-ids <container> runs
Then it exits 0, the two criteria now start with [ac-1] and [ac-2], and no other line of the file changed
And faff prd validate then exits 0
```

```
Given a PRD whose criteria carry [ac-1], [ac-3] and one criterion with no id
When faff prd mint-ids runs twice
Then the first run writes [ac-4] on the criterion without an id, and the second run changes nothing and exits 0
```

```
Given a Frozen PRD with a criterion "[AC-2] The page MUST load in < 2 seconds"
When faff prd validate runs
Then it exits 1 with "criterion 1: id is not a lowercase [ac-N]"
And faff prd mint-ids exits 1 and leaves the file unchanged
```

```
Given a PRD "link-shortener" whose third criterion is "- [ac-3] Given a code never issued, When GET /{code}, Then the status is 404"
When faff prd criteria link-shortener --json runs
Then it exits 0, `violations` is empty, and the third entry of `criteria` has id "ac-3", citation "prd:link-shortener#ac-3", kind "scenario" and text starting "Given a code never issued"
```

- A PRD freshly created by `faff prd new` MUST pass `faff prd validate` without `--strict`.

## 6. DESIGN DECISION RATIONALE

**What form does the id take?**
- `[ac-N]`, read by `parseLocalAcId`: one grammar for authors of specs and PRDs, no new near-miss rule.
- A separate prefix such as `[req-N]`: distinguishes a PRD line from a spec line, but adds a second local grammar and near-miss rule for the same idea.
- A digest of the text as the id: rejected for specs by the operator on 31 December 2026 (recorded on `FAFF-1618`) because a typo fix renames the criterion everywhere; the same holds here.

**Chosen:** `[ac-N]` locally, cited as `prd:<slug>#ac-N`. The `prd:` prefix keeps a citation from being read as a spec id, and the slug is already unique within the PRD directory (one file per container, `prdSlug`).

**Who mints the id?**
- The author alone: the validator's refusal tells them what is missing, but every existing PRD needs hand edits.
- A faff command at creation or at acceptance: PRDs have no acceptance step today (`FAFF-1535` adds approval), and creation writes only placeholders.
- A faff command the author runs, plus the author: ids can be typed, and `mint-ids` fills the rest.

**Chosen:** the author may type ids, and `faff prd mint-ids` writes the missing ones. It follows the operator's rule that a deterministic command carries behaviour where it can, and it gives existing PRDs a one-command fix.

**When does the validator refuse?**
- Only under `--strict` or Frozen, where the form check runs today: a Draft PRD could be cited without ids, which is what the ticket forbids.
- Every authored PRD, every mode: the ticket's "forced".

**Chosen:** every authored PRD in every mode and status. A Draft with placeholder criteria only has no criteria and stays valid.

**What about whole-line italic lines, which the classifier skips?**
- Accept them: the scaffold's placeholder convention, but a requirement in italics then has no id.
- Teach `classifyAcceptanceCriteria` to read them: changes a parser spec scenarios share.
- Refuse them outside Draft, in `prd-criteria.ts`: keeps the scaffold valid.

**Chosen:** outside Draft, `prd-criteria.ts` refuses any whole-line italic line in the acceptance section (`line <n>: italic text is not read as a criterion`) and a section with no criteria; `admissibility.js` is unchanged, by operator decision of 1 January 2027 (ratified: human).

**Are PRDs that exist today refused at once, or warned first?**
- Refuse at once: `records/prd/` is empty and ADR 0069 says faff has no PRD of its own; nothing in skills, scripts or CI runs `faff prd validate` (CI runs only `prdr validate`, `validate.yml` line 132); `mint-ids` fixes an existing PRD in one command.
- Warn for one release first: needs a second code path and a later ticket to remove it.

**Chosen:** `faff prd validate` refuses a PRD without ids at once, with no warning period, by operator decision of 1 January 2027 (ratified: human).

**Does the id survive a text change, and is a digest kept beside it?**

**Chosen:** the id stays fixed when the text changes, and no digest is stored in the PRD. The PRD is the source text; a digest earns its keep in a record that copies or cites the text, where it shows the copy drifted. That record (a spec criterion's citation of an approved PRD version) is `FAFF-1535`'s, and it can compute the digest with the `FAFF-1620` normalisation. Storing a digest in the PRD would be self-declared by the same author who edits the text.

**Are ids unique within one document or across all of them?**

**Chosen:** within one document, with the citation unique across the PRD directory through the slug. A global counter would need shared state that faff does not keep for PRDs.

**How does a spec cite a PRD criterion, and does the pull request show it?**
- A new checklist field and renderer: needs a schema change and a writer, which `FAFF-1623` and `FAFF-1535` have placed in `FAFF-1535`.
- The citation in the criterion text: reaches the spec, the checklist and the pull request with no change, and is covered by the criterion's text digest once `FAFF-1623` ships.

**Chosen:** the citation `prd:<slug>#ac-N` in the spec criterion text. The version half of the citation is `FAFF-1535`'s, since PRDs have no version today.

**Where does the code live?**

**Chosen:** a new TypeScript module `prd-criteria.ts` holds the reader and the minting, and `prd.js` gets small JavaScript edits, per `AGENTS.md` (new modules TypeScript; a small edit to an existing JavaScript module stays JavaScript).

**How does minting find the line to write on?**
- Add a line index to `classifyAcceptanceCriteria`: a change to a shared parser that spec scenarios also use, and `FAFF-1623` edits the same module.
- Walk the section's lines to each unit's first line, then reread the result: no change to `admissibility.js`.

**Chosen:** walk and reread. The reread also refuses any insert that would merge two criteria.

## 7. OPEN QUESTIONS AND ASSUMPTIONS

### Open questions

None.

### Assumptions

- **Assumes:** `parseLocalAcId` in `ac-id.js` on main reads `[ac-N] ` and reports near misses as at `ff65d107`. Check: `node -e` over `parseLocalAcId("[ac-3] x")` and `parseLocalAcId("[AC-3] x")`.

### Requirements documents in the repository today

| File | Status | Criteria | Effect of this change |
|---|---|---|---|
| `records/prd/` (configured PRD directory) | none | none | `faff prd validate` still reports 0 PRDs |
| `verification/external-verification/faff-lab/PRD.md` and 17 files under `faff-lab/experiments/*-prd.md` | Draft | 12 to 24 each, none with ids | Not in a configured PRD directory, so no faff command reads them. They would fail only if copied into one; the build does not edit them |
| `verification/external-verification/results/2026-08-29-…/evidence/prd.md` and `2026-08-30-…/evidence/prd.md` | Active | 8 each, none with ids | Historical evidence of a past run; never edited |
| PRDs written by `scaffold-p2-task-api.sh` and `scaffold-p4-stripe-testmode.sh` into a test repository | no Status | a `## Stop conditions` list, no acceptance section | No criteria, so no id problem; unchanged |
| Test fixtures in `test/prd.test.mjs` | various | some without ids | Fixtures that must stay valid gain ids in the build |

### Relation to neighbouring tickets

| Ticket | What it does | Relation |
|---|---|---|
| `FAFF-1623` (Todo) | Stable `[ac-N]` id minted at prep on every spec DONE item, and a text digest on every checklist row | Neither blocks the other. Its admitted spec maps nothing back to a PRD: it puts the link in `FAFF-1535` and notes a later optional `requirement_ref` row field would be additive. It edits `admissibility.js`, `prep-attach.ts`, `graft-verify-build.ts`, `evidence.js` and `merge-gate-floor.js`; this ticket edits none of them. Both read `parseLocalAcId` and neither changes it. The existing "related" link is enough |
| `FAFF-1620` (Done, pull request 1728) | Record shapes, including `text_sha256` and its normalisation | Used by `FAFF-1535` when a citation record is built; this ticket stores no digest |
| `FAFF-1622` (In Progress) | Writes the digest on every checklist row | No overlap |
| `FAFF-1535` (Backlog) | A change cites an approved PRD version as its parent | This ticket gives it the criterion ids it asks about ("How do a PRD version and its criteria get stable identifiers?"). Versions, approval, citation checks and inherited-criterion authority stay there. This ticket blocks `FAFF-1535` (relation added by the operator on 1 January 2027) |

## 8. DONE

### From WHY
- [ ] On a Frozen PRD with two criteria and no ids, `faff prd validate --strict` exits 1 and names both criteria (the reproduced case now refused)
- [ ] `ac-id.js` and `admissibility.js` are unchanged in the diff

### From WHAT (reader)
- [ ] `readPrdCriteria` returns each criterion's position, id, text and kind, reading ids with `parseLocalAcId` after an optional task checkbox
- [ ] `readPrdCriteria` reports a missing id, a near-miss id, a duplicate id and a merged unit with the four messages in section 3, none quoting criterion text
- [ ] Outside Draft, each whole-line italic line outside a fence gives `line <n>: italic text is not read as a criterion` and a section with no criteria gives `acceptance section has no criteria`; a Draft, a PRD with no Status field, or a read with no status gives neither
- [ ] Criterion `text` keeps a near-miss id and a `holdout:` written after an id, and drops a valid id, a task checkbox and a leading `holdout:`, as the section 4 edge cases state

### From WHAT (minting)
- [ ] `mintPrdCriterionIds` keeps existing ids, numbers new ones from the highest existing `N` in order, and changes no byte other than the inserted `[ac-N] ` prefixes
- [ ] Minting a text with a near miss, a duplicate or a merged unit returns it unchanged with violations
- [ ] Minting refuses, unchanged, when the reread finds a different criterion count, or a criterion whose text or kind changed, with the message for that cause
- [ ] Minting an already fully identified text returns it unchanged with nothing minted

### From WHAT (validator, scaffold, verbs)
- [ ] `faff prd validate` reports reader violations for every authored PRD in every mode and status, and skips linked-mode PRDs
- [ ] The strict form check reads the criteria from `readPrdCriteria`, and its prose message quotes the criterion text without its id
- [ ] A PRD created by `faff prd new` passes `faff prd validate`, and its acceptance examples show `[ac-1]` and `[ac-2]`
- [ ] `faff prd mint-ids` exits 0, 1 or 2 per the verbs table and writes the file only when at least one id was minted
- [ ] `faff prd criteria` exits 2 without `--json`; with it, prints one object with `file`, `criteria` and `violations` on exit 0 and exit 1, each criterion carrying `k`, `id`, `citation`, `kind` and `text`, with `citation` `prd:<slug>#ac-N`
- [ ] `PRD_SURFACE.subcommands` lists `mint-ids` and `criteria`, and `docs/guide/cli.md`'s `prd list` row names both verbs

### From HOW
- [ ] `prd-criteria.ts` exists with its committed `.js` emit and both `build-manifest.json` entries, and `faff regions check` passes
- [ ] Tests for the reader, minting and both verbs are under `test/` and pass under `node --test`; no `--selftest` block is added
- [ ] Each edge case in section 4's table has a test

### Integration smoke test

```
1. faff prd new demo --root T            -> prints the new PRD's path
2. replace its acceptance section with two criteria without ids
3. faff prd validate --root T            -> exit 1, two "no [ac-N] id" lines
4. faff prd mint-ids demo --root T       -> exit 0, "minted 2 id(s)"
5. faff prd validate --strict --root T   -> exit 0
6. faff prd criteria demo --root T --json -> citations prd:demo#ac-1, prd:demo#ac-2
```

## Follow-up tickets

None.

## Methodology critique

Methodology: faffter-dark-methodology-agile-delivery

| Check | Finding | Suggested action |
|---|---|---|
| Size | One new module, small edits to `prd.js`, a scaffold text change, one docs row and tests; about one to two days | No issues |
| Workstream fit | In the project "Agentic delivery is defensible under a strict quality system", beside `FAFF-1623` and `FAFF-1535`; it supplies the PRD end of the trace those tickets need | No issues |
| Dependencies | None blocking. This ticket blocks `FAFF-1535`, which needs these ids. Open pull requests 1699, 1726 and 1729 touch `build-manifest.json` and `docs/guide/cli.md`, which conflict only textually; none touches `prd.js`, `ac-id.js` or `admissibility.js` | No issues |
| Risk | A new refusal on `faff prd validate`; no pipeline step runs it and no PRD is in this repository's configured directory | No spike needed |

```faff-contract:spec-readiness
{"confidence":"high","decisions":[{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"assumes"}],"self_review":[{"severity":"minor","disposition":"fixed","disposition_rationale":"Smoke test now reads the printed PRD path, not T/docs/prd/demo.md."},{"severity":"minor","disposition":"refuted","disposition_rationale":"No line index added to classifyAcceptanceCriteria: it is shared with spec readers and FAFF-1623 edits it; minting walks and rereads."},{"severity":"minor","disposition":"fixed","disposition_rationale":"An id before a second in-fence Given stops the split; added the merged-unit violation and reread refusal."},{"severity":"minor","disposition":"refuted","disposition_rationale":"Checked no skill, script or workflow runs faff prd validate (validate.yml line 132 runs prdr validate)."},{"severity":"minor","disposition":"refuted","disposition_rationale":"Checked sanitizePrBody leaves prd:task-api#ac-2 unchanged."},{"severity":"minor","disposition":"refuted","disposition_rationale":"Checked parseLocalAcId: [ac-3] reads; [AC-3] and [ac-03] are near misses."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Round 1: the reread compares text and kind per criterion, not only the count."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Round 1: criteria --json has one shape on exit 0 and 1, nothing on exit 2."},{"severity":"minor","disposition":"refuted","disposition_rationale":"Round 2: a fence marker is never a unit's first line (admissibility.js line 216)."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Round 2: two refusal messages, one per cause."},{"severity":"major","disposition":"fixed","disposition_rationale":"Round 3, checked in node at ff65d107: separate fences with a blank line keep ids; one fence or adjacent fences merge. New message and layout table."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Round 3: the strict check iterates readPrdCriteria criteria, so units are formed once."},{"severity":"minor","disposition":"refuted","disposition_rationale":"Round 3, checked in node: a fence opened after a blank line starts its own unit with [ac-N] before Given."},{"severity":"major","disposition":"refuted","disposition_rationale":"Round 4, checked against classifyAcceptanceCriteria at ff65d107 by running classifyAcceptanceCriteria(acceptanceSection(text)) in node on three sections without ids: each gave two units, so minting refuses."},{"severity":"major","disposition":"refuted","disposition_rationale":"Round 5, same node call on one fence with [ac-1] on the first block only: two units, the second without an id, so validate reports it and minting refuses."},{"severity":"minor","disposition":"refuted","disposition_rationale":"Round 5, same node call on a bare [ac-1] Given/When/Then block: kind scenario."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Round 5 infosec, widened in round 6 by operator decision: outside Draft, any whole-line italic line and an empty section are refused."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Round 5 QA, checked in node: text rules for holdout: and near-miss ids now defined."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Rollout Punt closed by operator decision: refuse at once."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Round 6: an absent Status field means no status, so no refusal; --json is required for criteria (exit 2 without); the HOW pseudocode passes status."}]}
```

confidence: high
build-tier: complex
admissibility: admissible
spec-review: approve
