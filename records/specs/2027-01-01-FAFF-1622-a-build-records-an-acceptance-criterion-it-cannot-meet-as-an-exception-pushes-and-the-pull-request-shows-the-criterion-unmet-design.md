# `FAFF-1622`: a build records an acceptance criterion it cannot meet as an exception, pushes, and the pull request shows the criterion unmet

> Spec: faffter-dark-nlspec · 2027-01-01 · interactive · claude-code/unknown · faff 0.49.0 · confidence: high. Full spec on Linear FAFF-1622.

Spec for tracker issue `FAFF-1622`, the second of six sub-issues of `FAFF-1618` (acceptance criteria have no tamper-evident identity, and a build has no bounded way to handle one that is wrong). Audience: the builder, and the reviewers of the one pull request this ticket produces. The operator's decisions of 31 December 2026, recorded on `FAFF-1618`, are settled and not reopened here. The record shapes come from `FAFF-1620` (admitted, being built) and are used as they are.

## 1. WHY

A build that finds a criterion wrong or impossible puts an `exception` on that criterion's grade row. `faff graft record-criteria` stamps it with the criterion's text digest and the time, keeps the row `passed: false`, and lets the checkpoint push go ahead when every other criterion passed. `faff pr open` then shows the row unchecked and writes a fixed `## Exceptions` section from the anchored checklist. Every merge path still refuses, because the checklist is not all verified. Ratification is `FAFF-1624`.

**Problem.** Today graft routes a `spec-conflict` grade to spec repair, which means editing an approved spec after code exists and a fresh spec review; on 31 December 2026 that cost three tickets four to eight review rounds each. `record-criteria --require-verified` exits 4 on any unmet criterion and the skill chains the push behind that exit, so an honest "this criterion cannot be met" stops the build. This ticket gives that case a recorded route that leaves the criterion unmet.

**Design principles.**

- **The criterion stays unmet everywhere.** An excepted row keeps `passed: false`, `all_verified` stays false, the pull request checklist shows `[ ]`, and no reader treats the exception as a pass. This includes the unattended human-only skip in `readAcFloor`, which today would pass an excepted human-only row (verified in code, see section 3, "The human-only skip").
- **Commands carry the behaviour.** The recorder, the writer checks and the pull request section are code. Skill prose only tells the builder when to use the `exception` field.
- **The spec is not touched.** No spec repair, no new spec commit, no change to `faff spec commit` or `faff spec verify`.
- **No count sends work back.** Any number of criteria may carry an exception; each is one row and one record.

**Reference context.**

| System | Language | Relevance |
|---|---|---|
| `plugin/skills/faff/bin/lib/graft-verify-build.ts`, `cmdRecordCriteria` | TypeScript | Joins grade rows to the verified builder spec, writes the checklist, exits 4 under `--require-verified` |
| `plugin/skills/faff/bin/lib/evidence.js`, `anchoredAcChecklist`, `acChecklistWriterViolations`, `renderCriterion`, `renderAcChecklistDocument` | JavaScript | Checklist writer (picks named keys), its checks (also run by the renderer), the pull request block |
| `plugin/skills/faff/bin/lib/pr-open.ts`, `runPrOpen` | TypeScript | Renders the checklist from the anchor commit and appends it to the body; refuses a draft that carries its own `## Acceptance Criteria` heading |
| `plugin/skills/faff/bin/lib/merge-gate-floor.js`, `readAcFloor` | JavaScript | The merge floor every merge path and the `governance-check` leg call |
| `plugin/skills/faff-graft/SKILL.md`, Steps 8, 8b and 9 | Skill prose | Grading, the push chain, the review input |
| `plugin/skills/faff/references/kernel.md`, "Acceptance assessment" | Skill prose | Says conflicts require spec repair |
| `FAFF-1620` spec (comment `6a7e7129-4c0f-45fe-9835-d2d6d922ac4a`) | Spec | The `exception` object and `text_sha256` field on a criterion row, and the normalisation rule |

**Scope.** The grading recorder, the checklist writer and renderer, one refusal in `pr open`, one tightening in the merge floor, and the graft and kernel prose that route an unmeetable criterion here.

## 2. OUT OF SCOPE

| Item | Reason | Where it would go |
|---|---|---|
| Ratifying or rejecting an exception, and any merge path accepting one | The next ticket | `FAFF-1624`, `merge-gate-floor.js` |
| Writing or reading `ac-exception-ratification.json` | Part of ratification | `FAFF-1624` |
| `text_sha256` on rows without an exception, minted `ac-N` ids, 8-character display, duplicate-text refusal | Identifier work | `FAFF-1623` |
| Marking a criterion as not open to exception | Which criteria can never be excepted is an open question of the ratify ticket; nothing merges unratified in the meantime (section 6) | `FAFF-1624` |
| A restart outcome (pull request closed, worktree discarded, fresh prep) | A ratifier's choice | `FAFF-1624` |
| A judge on lights-out runs | Needs a decider independent of the runner | `FAFF-1625`, `FAFF-1499` |
| Listing punts the build settled and decisions made outside the criteria | Separate record | `FAFF-1621` |
| A new park cause or message for an unratified exception at merge | The existing merge-block park already stops for a person (section 4) | `FAFF-1624` if the operator wants the reason named |
| The `revise-spec` action name that `decideAssessment` returns for `spec-conflict` | Prep's spec review gate (`assessmentReviewGate`) consumes it before any build; graft's routing is prose | A later change to `verification-assessment.ts` if a build-time action is wanted |
| Any CI workflow | Adopters repeat this through graft and `faff` commands; CI only checks through the existing floor | none |

## 3. WHAT

### Vocabulary

| Term | Meaning |
|---|---|
| Excepted criterion | A criterion whose row in `ac-checklist.json` carries an `exception` object (`FAFF-1620` shape) |
| Exception input | The `exception` object on a grade row piped to `record-criteria`: `justification` and `built_instead` only |
| Normalised criterion text, text digest | As defined in the `FAFF-1620` spec: the row's `ac` trimmed, each run of characters JavaScript `\s` matches replaced by one space, then lowercase hex SHA-256 of the UTF-8 bytes |

### Grade row input (`record-criteria` standard input)

```
RECORD GradeRow:                       # existing keys unchanged
  ac_id, verified, passed, verifications, outcome?, assessment?
  exception: ExceptionInput?           # new, optional

RECORD ExceptionInput:                 # exactly these two keys
  justification: String                # contains a visible character; may span lines
  built_instead: String                # contains a visible character; may span lines

  CONSTRAINT neither string holds a control character other than line feed and tab
             (U+0000 to U+001F, U+007F, U+0080 to U+009F) nor a bidirectional override
             or isolate (U+202A to U+202E, U+2066 to U+2069)
```

The builder supplies neither `recorded_at` nor `text_sha256`; the recorder sets both. An exception input carrying any other key is refused.

The stored row is the `FAFF-1620` shape: `passed: false`, `text_sha256` (the text digest of the verified criterion text) and `exception { justification, built_instead, recorded_at }`, with `recorded_at` from the recorder's clock, ISO 8601 UTC ending in Z.

### Checks, in one place

A new TypeScript module `plugin/skills/faff/bin/lib/ac-exception.ts` (governance region, committed `.js` emit) holds the rules, so the recorder, the writer and the renderer share one copy:

```
INTERFACE AcException:
  criterionTextSha256(text: String) -> String      # the normalisation and digest of section 3
  exceptionViolations(row, index) -> List<String>  # stored-row checks below; names the index, never text
  renderExceptions(criteria) -> String | ""        # the ## Exceptions section, or "" when none
```

`exceptionViolations` on a stored row:

| Condition | Message |
|---|---|
| `exception` present and `passed` is not `false` | `criteria[i]: an excepted criterion stays unmet` |
| `exception` present and `ac_id` not a string | `criteria[i]: an excepted criterion needs its ac_id` |
| `exception.recorded_at` not an ISO 8601 UTC time of the form `YYYY-MM-DDTHH:MM:SS`, optional fraction, ending in Z | `criteria[i]: exception recorded_at is malformed` |
| `exception` present and `text_sha256` absent | `criteria[i]: an excepted criterion needs text_sha256` |
| `text_sha256` present and not equal to `criterionTextSha256(ac)` | `criteria[i]: text_sha256 does not match the criterion text` |
| `justification` or `built_instead` holds a character the `ExceptionInput` constraint forbids | `criteria[i]: exception text holds a control or bidirectional character` |

The module is governance-region because `evidence.js` is governance-region and a governance file never requires a factory file (`regions.js`, header comment). It is a library module, not a command, so no selftest is added.

### Recorder refusals (`record-criteria`)

All refusals exit 1 and write nothing, as every existing refusal does.

| Input | Refusal |
|---|---|
| `exception` not an object with exactly `justification` and `built_instead`, each a string with a visible character | `an exception needs justification and built_instead, each with visible text` |
| Either string holds a character the `ExceptionInput` constraint forbids | `exception text holds a control or bidirectional character` |
| `exception` with `passed: true` or `outcome: "passed"` | `an excepted criterion stays unmet; record passed false` |
| Any existing rule (methods, assessment, human-only, tool evidence) | Unchanged. An excepted row still records its failed check, or `outcome: "unverified"` with no methods |

### Exit codes of `record-criteria --require-verified`

| Checklist | Exit | Standard error |
|---|---|---|
| Every row passed | 0 | none |
| Every row passed or excepted, at least one excepted | 0 | `faff graft record-criteria: N criteria recorded unmet by exception` (`1 criterion` when one) |
| Any row neither passed nor excepted | 4 | unchanged: `checklist recorded with outstanding criteria` |

Without `--require-verified` the exit is 0 on any successful write, as today; the note is printed in both cases when an excepted row exists.

### Pull request text

`renderAcChecklistDocument` (used by `pr open --append-ac-checklist` on the anchor-commit blob and by `faff evidence render ac-checklist`) changes in two places:

1. An excepted row renders unchecked, as today, with one extra line after `Verified:`:
   `  Exception: unmet by exception, recorded <recorded_at>; see Exceptions`
2. After the checklist and before any `## Deferred acceptance criteria` section, `renderExceptions` appends:

```
## Exceptions

<N> acceptance criteria are unmet by exception. Merging stays refused until a person ratifies each one.

### `<ac_id>`

Criterion: <ac as a code span>
Text digest: `<text_sha256>`
Recorded: <recorded_at>

Justification:

<fence>text
<justification>
<fence>

Built instead:

<fence>text
<built_instead>
<fence>
```

- `<N>` sentence: `1 acceptance criterion is unmet by exception. Merging stays refused until a person ratifies it.` for one.
- Sections follow checklist order.
- `<fence>` is a run of backticks one longer than the longest backtick run in the text, at least three, so the justification cannot close the fence or start a heading. The same idea as `codeSpan` in `evidence.js`.
- `Criterion:` holds `ac` in a code span built as `codeSpan` in `evidence.js` does, so criterion text renders as literal text.
- The `### <ac_id>` heading cannot carry injected Markdown: `ac_id` comes from the verified builder spec's criteria, not the grade row, and the schema pattern `^[a-z][a-z0-9]{1,15}-[1-9][0-9]*#(ac-[1-9][0-9]*|done:[1-9][0-9]*)$` allows no newline, backtick or space. The renderer reads a stored blob that may not have come through `record-criteria`, so the check must hold there too: `renderAcChecklistDocument` validates the blob against the schema before printing (verified in `evidence.js`), which enforces the `ac_id` pattern. The schema engine does not enforce a date-time format, so `exceptionViolations` checks the `recorded_at` form itself and the renderer refuses a malformed one. The writer also refuses an `ac` that spans lines.
- The full digest is shown; `FAFF-1623` owns the shortened display.
- The whole body still passes through `pr-body sanitize` and `check`, so tracker ids in the text are neutralised as anywhere else.

`pr open --append-ac-checklist` refuses a draft that carries its own `## Exceptions` heading, with cause `body-unsafe` and blocker `omit the Exceptions section when using --append-ac-checklist`, the same test it applies to `## Acceptance Criteria`. So only the command writes that section.

### The human-only skip

`readAcFloor` skips a pending row on an unattended run when it is listed in `human-only-acs.json` with only human methods and no assessment or a `qa-pending` one. It does not look at `exception`. Probed on main `f151d6f7`: a checklist with one passed row and one excepted human-only row, listed, returned `{"complete":true,"called_out":["faff-9#done:2"]}`. Once this ticket lets builds write exceptions, that would merge an excepted criterion with no ratification. The `skippable` test gains one condition: the row carries no `exception`. This only narrows the floor; no row that fails today passes after it.

## 4. HOW

**Flow at grading and push.**

```
PROCEDURE grade_with_exception (graft Step 8 and 8b):
  1. Builder grades every DONE criterion as today.
  2. For a criterion the build cannot meet (wrong, infeasible, or in conflict with
     another criterion or existing behaviour):
     a. Record the failed check or outcome "unverified", passed false, as today.
     b. Add exception { justification, built_instead } to that grade row.
     c. Do not edit, amend or recommit the spec. Do not route to spec repair.
  3. Pipe all rows to record-criteria --require-verified, chained to the checkpoint
     exactly as today:  record-criteria ... --require-verified && worktree checkpoint --build-complete ...
  4. record-criteria, per row with exception:
     a. Refuse per the recorder table.
     b. Set text_sha256 := criterionTextSha256(verified criterion text).
     c. Set exception.recorded_at := now, UTC.
  5. writeAcChecklist keeps text_sha256 and exception (anchoredAcChecklist picks them),
     runs exceptionViolations inside acChecklistWriterViolations, redacts known
     secrets from every string as today, writes.
  6. Exit per the exit table. Exit 0 lets the chained checkpoint push.
```

**Review.** Step 9 already forwards the Step 8 checklist to the review slot. The graft prose adds one sentence: name each excepted criterion, its justification and what was built instead in the review input, so the reviewer judges whether the justification holds and whether the work built instead stays inside the ticket. A reviewer `fail` is handled as today. No change to the review slot's skill.

**Pull request.** Step 9b is unchanged in its commands. `pr open` mints the anchor, renders the checklist with the Exceptions section from the committed blob, and opens the pull request. It checks only the review verdict today, so no change is needed for it to open with an excepted row.

**Merge and lights-out runs.** Every merge path calls `readAcFloor`, which returns not complete for a checklist with `all_verified: false` and no skippable row, so the merge gate reports `ACs not all verified`. The landing procedure already treats a refused merge as a merge block: it records the reason, drafts the pull request and parks for a person (`faff-graft/references/landing.md`, the "Authorize" bullet). That is the park for a person the operator decided for lights-out runs; a dispatched build returns `pr-ready` and its dispatcher reaches the same gate. The existing interactive `merge-gate --human-override` handoff, which a person runs in their own terminal with a recorded reason, is unchanged; this ticket neither widens nor narrows it. Git-only mode opens no pull request; `faff evidence render ac-checklist` prints the same section from the run directory.

**Regrade.** A regrade moves the old checklist to `grade-history/` and writes a new one from new grade rows, so the builder supplies the exception again and it gets a new `recorded_at`. Nothing carries over silently.

**Prose edits.**

| File | Edit |
|---|---|
| `faff-graft/SKILL.md` Step 8, "Assess" | Replace "Route `spec-conflict` to spec repair before regrading" with the rule in step 2 of the procedure above, pointing at the `exception` field of the grade row |
| `faff-graft/SKILL.md` Step 8b | "Only if gates and all grades pass" becomes "Only if gates pass and every grade passed or carries an exception" |
| `faff-graft/SKILL.md` Step 9 | The review-input sentence above |
| `faff/references/kernel.md`, "Acceptance assessment" | "conflicts require spec repair" becomes: at prep a conflict requires spec repair; at build a criterion the build cannot meet is recorded as an exception on its grade and stays unmet |
| `docs/guide/cli.md`, `graft record-criteria` row | The `exception` input, the recorder-set fields and the new exit rule |

Keep each edit to the sentence it replaces or one added sentence; `faff validate-adapters` line caps apply.

**Files the build changes.**

| File | Change |
|---|---|
| `plugin/skills/faff/bin/lib/ac-exception.ts` and `.js` emit | New (section 3) |
| `plugin/skills/faff/bin/lib/graft-verify-build.ts` and `.js` emit | Exception input, refusals, stamped fields, exit rule, note |
| `plugin/skills/faff/bin/lib/evidence.js` | `anchoredAcChecklist` picks `text_sha256` and `exception`; `acChecklistWriterViolations` calls `exceptionViolations`; `renderCriterion` adds the Exception line; `renderAcChecklistDocument` appends `renderExceptions` |
| `plugin/skills/faff/bin/lib/pr-open.ts` and `.js` emit | The `## Exceptions` draft refusal |
| `plugin/skills/faff/bin/lib/merge-gate-floor.js` | The `skippable` condition |
| `plugin/skills/faff/tsconfig.json`, `plugin/skills/faff/build-manifest.json` | The new module |
| The prose files in the table above | As listed |
| `test/` | A new `test/ac-exception.test.mjs`; cases added to `test/spec-commit.test.mjs` (record-criteria), `test/evidence-write.test.mjs`, `test/pr-open.test.mjs`, `test/faff-1475-ac-floor.test.mjs`; the `FAFF-1620` case in `test/ac-exception-schema.test.mjs` that expects `faff evidence write ac-checklist` to drop `text_sha256` and `exception` is changed to expect them kept |

`evidence.js` and `merge-gate-floor.js` are existing JavaScript modules; these are small edits and stay JavaScript. `evidence.js` still has a selftest: cases this change touches move to `test/`, none are added to the block (`AGENTS.md`).

**Anti-pattern:** a new grading state or a `passed: "excepted"` value. Why: every reader of `passed` treats non-true as unmet, which is the behaviour wanted; a third value would need every reader changed and the schema widened, which is not additive.

**Anti-pattern:** rendering the justification as plain Markdown or in a blockquote. Why: builder text could then add headings such as `## Acceptance Criteria` or `## Exceptions` that read as faff's own sections.

**Anti-pattern:** computing `text_sha256` from the grade row's text. Why: the grade row carries no criterion text; the digest must come from the verified builder spec's criterion text, the same `text` the row's `ac` is written from.

### Edge cases

- Every criterion excepted: `all_verified: false`, `--require-verified` exits 0, the note counts all of them. The pull request opens; merge is refused.
- An excepted human-only criterion: existing human-only rules still apply to its methods; the unattended skip no longer passes it.
- `text_sha256` present on a row without an exception (a future `FAFF-1623` writer): accepted when it matches, refused when it does not.
- A checklist written before this change: no `exception` and no `text_sha256`, so the new checks and the Exceptions section do nothing; rendering is byte-identical.
- A known secret in the justification: redacted by the writer before it is stored, so the rendered section shows the placeholder.

## 5. SCENARIOS

```
Given a captured spec with two DONE criteria and grade rows where the first passed and the second has passed false, outcome unverified, no methods and an exception with a justification and built_instead
When faff graft record-criteria runs with --require-verified
Then it exits 0
And standard error says 1 criterion recorded unmet by exception
And the written ac-checklist.json has all_verified false, the second row passed false, its exception with a recorded_at ending in Z, and a text_sha256 equal to the SHA-256 of the second criterion's whitespace-normalised text
```

```
Given the same grade rows but the excepted row has passed true
When faff graft record-criteria runs with --require-verified
Then it exits 1
And its refusal says an excepted criterion stays unmet
And no ac-checklist.json is written
```

```
Given the same grade rows but the second row has no exception
When faff graft record-criteria runs with --require-verified
Then it exits 4
```

```
Given a run directory whose ac-checklist.json has one passed row and one excepted row whose justification contains a line starting with "## Acceptance Criteria" and a run of four backticks
When faff evidence render ac-checklist runs
Then the excepted row is rendered with an unchecked box and an Exception line
And the output has one "## Exceptions" section naming the row's ac_id, its criterion text, its full text digest and its recorded time
And the justification appears inside a fence of at least five backticks
And the justification's "## Acceptance Criteria" line appears only inside that fence
```

```
Given a run directory whose ac-checklist.json has an excepted row whose text_sha256 does not match its criterion text
When faff evidence render ac-checklist runs
Then it exits non-zero
And its refusal names the row index and the field text_sha256, not the digest value
```

```
Given a prepared pull request draft that contains a "## Exceptions" heading
When faff pr open runs with --append-ac-checklist
Then it returns token refused with cause body-unsafe
```

## 6. DESIGN DECISION RATIONALE

**How does the builder raise an exception: a field on the grade row, or a separate command?**
- Grade row: one call, the recorder already joins rows to the verified criteria and owns the checklist write; the exception can never name a criterion that is not in the spec.
- Separate command after grading: a second write to the same file, and a window in which the checklist and the exception disagree.

**Chosen:** an optional `exception` object on the grade row, stamped by `record-criteria`.

**Who may raise an exception (the folded-in waiver, `FAFF-1549`)?**
- Builder only, through the grade row; in an interactive build the operator can direct the builder to record one.
- Also a terminal-only command for the operator, like the ratify command.

**Chosen:** the grade row only. The person's act in the folded-in waiver is the decision to accept the unmet item, and that is ratification (`FAFF-1624`, terminal-only, self-declared). A second raising command would record the same row with the same result and no extra assurance, since the merge still waits for ratification. (ratified: human)

**What stops the route being used to skip hard criteria?**
- A spec marker for criteria not open to exception: new spec syntax and parser work, and the ratify ticket already lists "which criteria can never be excepted" as its open question.
- The criterion stays unmet and unmergeable until a person ratifies; the code review sees each exception; the pull request shows each one with its justification.

**Chosen:** the second. No merge path accepts an exception before `FAFF-1624`, and `FAFF-1624` can add a never-excepted rule where the ratifier acts. The human-only skip is closed so the floor has no other way past. (ratified: human)

**Should a count of exceptions warn?** The operator decided no small count forces a restart; a warning threshold would be the same number chosen without a reason.

**Chosen:** no threshold. `record-criteria` prints the count and the Exceptions section states it. (ratified: human)

**Where does the push gate live?** Prose would leave the builder to judge which unmet rows allow a push; `--require-verified` already decides the chained push by its exit code.

**Chosen:** the command. `--require-verified` exits 0 when every row passed or is excepted; the skill chain stays `record-criteria ... && worktree checkpoint ...`.

**Does this ticket change the merge floor, given the ticket says no merge check changes?**
- Leave `readAcFloor` alone: an unattended run could then merge an excepted human-only criterion unratified (probe in section 3), which breaks the operator's rule that no stand-in counts as meeting a criterion.
- One condition in the human-only `skippable` test.

**Chosen:** the one condition. It only makes the floor refuse more, and it closes a path this ticket opens. Everything that accepts an exception stays in `FAFF-1624`. The pull request for this ticket states plainly that one merge check got stricter. (ratified: human)

**Where do the rules live?** Inline in `evidence.js` and `graft-verify-build.ts` gives two copies of the digest and the checks; one new module gives one.

**Chosen:** `ac-exception.ts`, governance region, since `evidence.js` requires it. New library code is TypeScript (`AGENTS.md`).

**How is builder text shown in the pull request?** Plain Markdown can forge headings; a fence longer than any backtick run in the text is inert and still readable.

**Chosen:** fenced, info string `text`.

**Is `text_sha256` written on every row now?** Every row is `FAFF-1623`'s deliverable, with its own questions; excepted rows are what `FAFF-1620` requires of an exception writer.

**Chosen:** excepted rows only; the writer check accepts a matching digest on any row so `FAFF-1623` needs no change here.

## 7. OPEN QUESTIONS AND ASSUMPTIONS

No open questions.

**Operator decisions, 1 January 2027.** Alec Hill accepted four design points as recommended (his answer: "yes"):

| Decision | Section |
|---|---|
| One added condition in `readAcFloor` so an excepted row is never skipped; the pull request for this ticket states plainly that one merge check got stricter | 3, "The human-only skip"; 6 |
| Only the builder raises an exception, through the grade row | 6 |
| No never-excepted marker in this ticket | 6 |
| No threshold on the count of exceptions | 6 |

**Assumes:** `FAFF-1620` has merged, so both v0.4 `ac-checklist.schema.json` copies accept `exception` and `text_sha256` on a criterion row. Before starting, the builder checks that `verification/evidence/v0.4/schema/ac-checklist.schema.json` on `origin/main` defines both properties; if not, the build waits.

**Assumes:** draft pull request 1699 (`FAFF-1500`) and pull request 1725 still edit other parts of `merge-gate-floor.js`, `pr-open.ts`, `evidence.js`, `kernel.md` and `faff-graft/SKILL.md` (checked 1 January 2027: review precondition, review verdict reader, inherited anchors, Step 9 review prose). Before starting, the builder runs `gh pr view 1699 --json state,files` and `gh pr view 1725 --json state,files` and rebases onto main if either has merged.

## 8. DONE

### From WHY

- [ ] A build whose only unmet criterion carries an exception gets exit 0 from `record-criteria --require-verified`, so the chained checkpoint push runs (scenario 1).
- [ ] An excepted row is stored with `passed: false` and the checklist with `all_verified: false`.
- [ ] `readAcFloor` returns not complete for a checklist whose only pending row is excepted, attended and unattended, including when that row is human-only, listed in `human-only-acs.json` and has only human methods.
- [ ] The pull request body for this ticket states that one merge check got stricter: the unattended human-only skip no longer passes an excepted row.
- [ ] No file under `plugin/skills/faff/bin/lib/` that commits or verifies a spec (`spec-commit.ts`, `spec-commit.js`) changes.

### From WHAT (recorder)

- [ ] `record-criteria` accepts an `exception` with `justification` and `built_instead` and stores `exception.recorded_at` as an ISO 8601 UTC time ending in Z.
- [ ] `record-criteria` stores `text_sha256` equal to the SHA-256 of the verified criterion's whitespace-normalised text, recomputed in the test from the spec text, including a criterion with a double space and a trailing space.
- [ ] `record-criteria` refuses, exit 1, nothing written: an exception with `passed: true`; with `outcome: "passed"`; missing `built_instead`; a whitespace-only `justification`; a `justification` holding an escape character (U+001B), a carriage return or U+202E; an extra key; and an exception input that supplies `recorded_at` or `text_sha256`.
- [ ] A `justification` spanning several lines is stored unchanged apart from secret redaction.
- [ ] `--require-verified` exits 0 when every row passed or is excepted, and 4 when any row is neither; standard error names the excepted count in both the one and many forms.
- [ ] A known secret value in `justification` or `built_instead` is stored as the redaction placeholder.

### From WHAT (writer and checks)

- [ ] `ac-exception.ts` exists with a committed `.js` emit, is governance-region, and exports `criterionTextSha256`, `exceptionViolations` and `renderExceptions`; `faff regions check` passes.
- [ ] `faff evidence write ac-checklist` keeps `text_sha256` and `exception` on a row, and refuses each condition in the `exceptionViolations` table with its message naming the row index and no criterion text; `faff evidence render ac-checklist` refuses a stored excepted row whose `ac_id` holds a newline or whose `recorded_at` is not the UTC form, and prints nothing.
- [ ] A checklist without `exception` or `text_sha256` renders byte-identically to main.

### From WHAT (pull request text)

- [ ] `faff evidence render ac-checklist` on a checklist with an excepted row prints the unchecked row with its Exception line and the `## Exceptions` section in the layout of section 3 (scenario 4), before any `## Deferred acceptance criteria` section.
- [ ] The Exceptions sentence uses the singular form for one excepted row and the plural form for two.
- [ ] A justification containing a run of four backticks is fenced with at least five; a justification containing a `## Acceptance Criteria` line does not add a second such heading outside a fence.
- [ ] `faff pr open --append-ac-checklist` with a draft containing a `## Exceptions` heading returns `refused`, cause `body-unsafe`.
- [ ] A `faff pr open` test with an excepted row in the anchored checklist opens the pull request and its body holds the Exceptions section after sanitising.

### From HOW (prose)

- [ ] `faff-graft/SKILL.md` Step 8 tells the builder to record a criterion it cannot meet as an exception on its grade row, with the spec neither revised nor recommitted, and no longer routes `spec-conflict` to spec repair.
- [ ] `faff-graft/SKILL.md` Step 8b allows the push when every grade passed or carries an exception, and Step 9 names excepted criteria in the review input.
- [ ] `kernel.md` "Acceptance assessment" separates prep (spec repair) from build (exception).
- [ ] `docs/guide/cli.md` describes the `exception` input and the exit rule for `graft record-criteria`.
- [ ] `faff validate-adapters` passes.

### From HOW (tests and gate)

- [ ] `test/ac-exception.test.mjs` passes, and the cases added to `test/spec-commit.test.mjs`, `test/evidence-write.test.mjs`, `test/pr-open.test.mjs` and `test/faff-1475-ac-floor.test.mjs` pass.
- [ ] No `--selftest` block gains a case.
- [ ] The full gate passes (`faff graft verify-build`).

### Integration smoke test

```
1. Scratch repository with a committed spec of two DONE criteria and a run directory, as the
   record-criteria tests in test/spec-commit.test.mjs build them.
2. Pipe two grade rows, the second with passed false, outcome unverified, no methods and an
   exception, to: faff graft record-criteria ... --require-verified && echo pushed
   Expect "pushed" and the note on standard error.
3. faff evidence render ac-checklist --run-dir <run> --issue <issue>
   Expect an unchecked second row and one ## Exceptions section.
4. faff evidence validate on a directory holding the written ac-checklist.json exits 0.
5. readAcFloor on the run directory returns complete: false.
```

## Follow-up tickets

None new. `FAFF-1624` adds ratification and the merge acceptance; `FAFF-1623` adds the digest to every row.

## Methodology critique

Methodology: faffter-dark-methodology-agile-delivery

| Check | Finding | Suggested action |
|---|---|---|
| Size | One pull request: a small new module, the recorder, writer and renderer changes, one refusal in `pr open`, one condition in the merge floor, five prose edits and tests. About two days, as the ticket says. | No issues |
| Workstream fit | Sits in the project "Agentic delivery is defensible under a strict quality system" beside its five siblings and delivers the second step of the exception route. | No issues |
| Dependencies | Blocked by `FAFF-1620` (schema) and blocks `FAFF-1624` (links present). Draft pull request 1699 and pull request 1725 edit other parts of three of the same files. | Build after `FAFF-1620` merges; rebase on whichever of 1699 and 1725 lands first |
| Integration risk | The merge-floor condition is the only change to a merge check; it narrows the unattended human-only skip and is covered by the existing floor tests plus one case. | No spike needed |

```faff-contract:spec-readiness
{"confidence":"high","decisions":[{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"assumes"},{"marker":"assumes"}],"self_review":[{"severity":"minor","disposition":"fixed","disposition_rationale":"The lights-out paragraph cited the ADR-collision guard's blocked bullet in landing.md as the merge-block park; corrected to the Authorize bullet, which routes a refused merge to the merge-block handling, rechecked in the file."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Scenario 4 required exactly one Acceptance Criteria line while its justification holds one inside a fence; reworded to require the justification's line only inside the fence. Checked that pr-narrative-evidence splits at the first such heading, which is the generated one."},{"severity":"minor","disposition":"refuted","disposition_rationale":"Checked that faff evidence render ac-checklist exits 1 on a writer-check refusal (cmdEvidenceRender in evidence.js), so scenario 5 is observable."},{"severity":"major","disposition":"fixed","disposition_rationale":"The unattended human-only skip in readAcFloor would pass an excepted row; probed on main f151d6f7 (complete true, called_out the excepted id). Added one condition to the skippable test, stated as the only merge-floor change and why it is needed despite the ticket's no-merge-change line."},{"severity":"minor","disposition":"refuted","disposition_rationale":"Checked that a refused record-criteria run moves any prior checklist into grade-history before validation, so the scenario's no-checklist-written outcome holds."},{"severity":"minor","disposition":"fixed","disposition_rationale":"The merge paragraph said every merge path refuses; added that the existing interactive merge-gate --human-override handoff is unchanged, verified in merge-gate.js."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Spec review round 1 (infosec): exception text could carry terminal escapes or bidirectional overrides into the pull request and the render output. Added a constraint refusing control characters other than line feed and tab, and bidirectional overrides and isolates, in both the recorder and the writer check, with a DONE case."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Spec review round 2 (infosec): the Criterion line and the ac_id heading render outside a fence. The criterion text now renders in a code span, and the spec states why the heading cannot carry injected Markdown: ac_id comes from the verified spec and the schema pattern allows no newline, backtick or space."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Spec review round 2 (QA): scenario 5 now says the refusal names the row index and the field text_sha256, not the digest value."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Spec review round 3 (infosec): the heading and the Recorded and Exception lines render outside a fence from a stored blob. Partly refuted: renderAcChecklistDocument validates the blob against the schema before printing (checked in evidence.js), so the ac_id pattern holds at render. Fixed for recorded_at, whose form the schema engine does not check: exceptionViolations now checks it, and a DONE case covers both at render."}]}
```

confidence: high
build-tier: complex
admissibility: admissible
