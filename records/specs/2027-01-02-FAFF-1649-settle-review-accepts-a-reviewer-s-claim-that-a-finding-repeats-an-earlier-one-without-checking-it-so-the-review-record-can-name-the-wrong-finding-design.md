# FAFF-1649: a later review round never settles an earlier round's finding

> Spec: faffter-dark-nlspec · 2027-01-01 · interactive · claude-code/unknown · faff 0.49.0 · confidence: high. Full spec on Linear FAFF-1649.

Spec for the builder of `FAFF-1649` and its human reviewers. Bug fix in the code-review evidence collation. One delivery, about one to one and a half days.

## 1. WHY

**The model.** The collated review record, `review-verdict.json`, groups a finding's occurrences across review rounds into one entry, and that entry takes its outcome from its last occurrence. A reviewer's claim that a finding repeats an earlier one (`carried_id`) joins two findings into one entry. So a later finding's outcome is written against the earlier finding. After this change, only identity the command works out for itself (same file and same normalised title) groups occurrences into one entry. A reviewer's claim is recorded as a link between two entries, and each entry is settled only by its own occurrences.

**Problem.** In the `FAFF-1617` build (pull request 1736), the round 2 second-opinion reviewer labelled two new findings `carries: P1` and `carries: P2`. Round 1's P1 and P2 were different points, and both had been fixed. `resolveRoundChain` accepted both carries because the files matched. `collateReviewRounds` then settled the two round 1 findings `refuted`, under round 2's titles. Replaying the build's two inputs through `faff graft settle-review` on `main` at `371162ae` reproduces the recorded verdict byte for byte, apart from `faff_version`. Without the two `carried_id` values, the same inputs give 7 entries, with P1 and P2 settled `fixed`.

**Operator decision (1 January 2027, ticket comment `c7249411-6635-44cf-8a4c-092d212ca22c`).** A later occurrence never settles an earlier one, and each occurrence keeps its own outcome. The option of having the build author confirm each carry was rejected, because it gives the "same claim" judgement to the party under review. The merged finding keeps its first title. Correction of a recorded review after the fact is out of scope.

**Design principles**

- **The command decides grouping, not a model.** A `carried_id` never changes which entry an occurrence settles.
- **Nothing a reviewer claimed is dropped.** An accepted carry stays visible in the anchored record as a link.
- **Round records, churn, dialogue and the judge keep the carried identity.** They use it to track a defect that keeps coming back between rounds, and none of them writes an outcome into evidence.

**Reference context**

| System | Language | Relevance |
|---|---|---|
| `plugin/skills/faff/bin/lib/evidence-collate.js` (`collateReviewRounds`, `resolvedRoundIds`, `mergedFinding`, `settle`) | JavaScript, governance region | The collation this change alters |
| `plugin/skills/faff/bin/lib/finding-id.js` (`resolveRoundChain`, `resolveCarriedIds`, `findingId`) | JavaScript, governance region | Decides whether a carry is accepted. Unchanged |
| `plugin/skills/faff/bin/lib/evidence.js` (`recordReviewRound`, `prepareCollatedReview`, `recordedPassSource`, `reviewVerdictSummary`) | JavaScript, governance region | Writes rounds and the verdict, and replays the collation for publication |
| `plugin/skills/faff/bin/lib/contract-defs-review.js` (`contractReviewVerdict` findings normaliser) | JavaScript | Copies the collated fields it knows |
| `plugin/skills/faff/contracts/review-verdict.schema.json`, `plugin/skills/faff/contracts/evidence-v0.4/schema/review-verdict-anchored.schema.json`, `verification/evidence/v0.4/schema/review-verdict-anchored.schema.json` | JSON Schema | Closed finding objects. The two anchored copies are identical |
| `verification/evidence/v0.4/evidence-documents.md` and its copy `plugin/skills/faff/contracts/evidence-v0.4/evidence-documents.md`; `verification/evidence/README.md` | Markdown | Describe how findings merge. The README changelog records schema changes |
| `plugin/skills/faff/bin/lib/merge-gate-floor.js` (`readReviewVerdict`) | JavaScript | Publication read that replays the collation. Code unchanged |

**Scope.** This changes how `review-verdict.json` groups and settles findings across rounds. It adds one optional field that links the entries a reviewer said were the same, and nothing else.

## 2. OUT OF SCOPE

| Item | Reason | Where a future issue would extend it |
|---|---|---|
| A way to correct a recorded round or verdict after the fact | The operator kept it out of this ticket | `evidence.js` `recordReviewRound` and `writeCollatedReviewVerdict`. Follow-up ticket not filed |
| Tighter checks on when a carry is accepted (line, title, source) | The operator chose to change settlement, not acceptance | `finding-id.js` `carryRefusal` |
| The build author confirming or rejecting carries | Rejected by the operator | `graft-settle-review.ts` |
| Spec-review evidence | Its objections are keyed per round (`n#i`) and never merged across rounds, so no reviewer claim changes another objection's outcome | `evidence-collate.js` `collateSpecReviewRounds` |
| Recollating already-anchored verdicts | Anchored verdicts stay as written. See section 4, "Existing records" | none |
| Churn, dialogue and judge identity | They read round records through `resolveRoundChain`, which keeps honouring carries | `build-review-churn.js`, `build-review-round.ts`, `build-judge-evidence.js` |
| The prompt text that asks reviewers to carry findings | Unchanged. A carry still counts for churn and dialogue | `faffter-noon-review/SKILL.md`, `faffter-dark-adversarial-review/SKILL.md`, `faff/bin/lib/review-prior.js` |

## 3. WHAT

### Vocabulary

| Term | Meaning |
|---|---|
| round-record id | The `finding_id` that `resolveRoundChain` gives a finding in a round record, honouring accepted carries. Unchanged by this ticket |
| own id | The id `resolvedRoundIds` gives a finding when every `carried_id` is removed from the rounds first: `<file>::<normalised title>` (or `nolocation::<title>`), with the `#n` duplicate suffix, and `round-<n>#<i>` for a title-less finding or a repeat within one round. `resolvedRoundIds` already ignores stored `finding_id` values |
| entry | One object in `review-verdict.json` `findings[]` |
| accepted carry | A round 2+ finding whose `carried_id` `resolveRoundChain` accepted (`carry: "accepted"`), so its round-record id is the previous round's finding's id |

### Finding entry in `review-verdict.json` (additive)

```
RECORD CollatedFinding:            # existing fields unchanged in type
  finding_id: String               # the entry's id: the own id of its occurrences (see HOW)
  title: String | null             # CHANGED rule: the first occurrence's title (first non-null)
  ... location, action, location_present, action_present, severity, source, model,
      disposition, refutation, disposition_rationale, first_round, last_round, occurrences  # as today
  carried_from: String             # NEW, optional: finding_id of the entry holding the previous
                                   # round's finding this entry's first occurrence carried.
                                   # Present only when that occurrence has an accepted carry.
  CONSTRAINT carried_from, when present, equals the finding_id of another entry in the same
             verdict whose occurrences include round (first_round - 1). A link is written
             only when the carrying occurrence is its entry's first occurrence (step 4d), so
             the carrying round is first_round and the carried finding is in first_round - 1
  CONSTRAINT carried_from != finding_id
```

JSON Schema cannot express the two constraints, because they span entries. The writer enforces them: `collatedReviewViolations` in `evidence.js`, which already checks `first_round` and `occurrences` ranges, refuses a verdict whose `carried_from` names no other entry, or names an entry with no occurrence in round `first_round - 1`, or equals the entry's own `finding_id`. A refusal writes nothing. The link always names an entry, never an occurrence. If that entry spans more rounds through title grouping, the link still means "the entry that holds the finding this entry's first occurrence carried".

**Chosen:** a new optional property `carried_from`, omitted when there is no accepted carry. It goes in the finding item of all three review-verdict schemas and is copied by the `contractReviewVerdict` normaliser when it is a string. The change is additive: every committed anchor that validated still validates, because no existing document has the key and the key is not required. Leaving it optional departs from the anchored writer's habit of null-filling every documented key. I accept that so the change stays additive, and the README changelog entry says so. The alternative, recording no link, loses the reviewer's claim from anchored evidence, since round records are never anchored.

The `finding_id` values in round records, the `review-round` schema and `carried_id` in round records do not change.

## 4. HOW

### Collation

`collateReviewRounds(rounds, terminalSignal, park)` groups occurrences by own id, not round-record id. The round-record ids are used only to build the links.

```
PROCEDURE collateReviewRounds(rounds, terminalSignal, park):
  1. accepted := per round, the entries resolveRoundChain returns over each contiguous run
     (as resolvedRoundIds runs it); an occurrence has an accepted carry exactly when its
     entry reads carry: "accepted". Never infer a carry from two ids differing
  2. own := resolvedRoundIds(rounds with carried_id removed from every finding)
  3. Group every occurrence by own[r][i] into entries, in first-appearance order.
  4. FOR each occurrence (round r, index i) with an accepted carry, handle P<k>:
       a. prev := finding k-1 (zero-based) of round r-1. It exists, because
          resolveRoundChain accepts a carry only for a handle within that round
       b. E_prev := the entry that holds prev; E_cur := the entry that holds (r, i)
       c. IF E_prev is E_cur: write no link. Both occurrences already share one entry,
          because their own ids match, and the entry's occurrences list both rounds
       d. ELSE IF (r, i) is E_cur's first occurrence: set E_cur.carried_from :=
          E_prev.finding_id (the entry's id, never prev's own id or stored id)
       e. ELSE: leave carried_from unset. E_cur already began in an earlier round, and an
          entry holds at most one link. The round record keeps the claim
  5. Settle each entry with settle() over its own occurrences only, unchanged.
     The verdict's `signal` is not computed from the entries: it stays the terminal
     round's signal (or the park or judge signal), as prepareCollatedReview sets it today
  6. title := the first occurrence's non-null title, else the latest non-null title.
     Every other field is picked as mergedFinding picks it today.
```

**Chosen:** group by own id and link on the accepted carry. It is the only grouping the command can work out without trusting a claim, and it is what the operator's rule asks for: each entry settles only on its own occurrences. Grouping by same file and normalised title is the identity `FAFF-1266` defined, and the command derives it without any model input, so it still groups. In the `FAFF-1617` case the result is the 7 entries the reproduction gave without carries, plus `carried_from` on the two round 2 entries.

**Chosen:** the entry's title is its first occurrence's title, as the operator asked. Under this grouping all occurrences of an entry share a normalised title, so this only fixes which spelling is shown. Today the highest-severity occurrence's title is used, with the later one winning a tie.

**What "fixed" means is unchanged.** An entry whose last occurrence is before the terminal round, with no reviewer settlement on record, settles `fixed` on `pass`, as `settle` does today. In a collated verdict, `fixed` means the finding was not raised again in its own words. So a true carry that was later refuted reads like this: the earlier finding is `fixed`, and the later finding is `refuted`, with `carried_from` naming the earlier one. A reader who wants the reviewer's view follows the link. Both copies of `evidence-documents.md` say this.

**Anti-pattern:** copying the later entry's disposition back onto the earlier entry through `carried_from`. Why: that is the overwrite this ticket removes.

**Anti-pattern:** dropping `carried_id` from round records or from `resolveRoundChain`. Why: churn, the dialogue loop and the judge use the carried identity to see a defect that comes back between rounds.

### Readers: what each sees before and after

| Reader | Reads | Before | After |
|---|---|---|---|
| `faff graft settle-review` and `faff evidence write review-verdict` (`prepareCollatedReview`) | the collation | Carry-joined entries, settled by the last occurrence | Entries by own id, each settled on its own, with `carried_from` links. The receipt's `findings_count` and `resolved_count` can rise when a carry is split |
| `readReviewVerdict` publication read, used by `faff pr open` (`recordedPassSource` replays the collation and compares it with the file) | signal, after the replay | Replay of the old rule | Replay of the new rule. `recordedPassSource` calls the same `prepareCollatedReview`, and so the same `collateReviewRounds`, as the writer, so a verdict written by the new rule replays identically. A file written by the old rule with an accepted carry no longer matches, so it reads `missing` (see "Runs in flight") |
| `readReviewVerdict` landing read: `merge-gate`, `merge-gate-local`, `land`, `governance-check` (CI) | `signal` via `computeReviewVerdict`. No replay | Unchanged | Unchanged. `carried_from` is copied through by the normaliser |
| `contractReviewVerdict` normaliser | finding fields | Copies the known fields, drops unknown ones | Also copies `carried_from` when it is a string |
| Graft Step 9b review-findings comment (`faff-graft/SKILL.md`, "Where findings go") | `resolved_count`, `rounds_total` from the last evidence write | As today | Counts follow the new entries. No prose change |
| Build judge (`--judge-admitted`) | judge files by round-record id | Verdict ids equal round-record ids | Verdict ids are own ids. See the `Assumes:` on pull request 1699 |
| Churn, dialogue round recorder, judge case files, `review-prior` | round records via `resolveRoundChain` | Carried identity | Unchanged |
| e2e journeys (`e2e/domain/journey/journeys/pull-request.ts`, `pull-request-merge.ts`, `merge-gate.ts`; `e2e/application/use-cases/review-comment-lab.ts`) | `round_history`, `signal`, the receipt | Single-round or no-carry fixtures | Unchanged. None carries a finding |

### Existing records

- **Anchored verdicts on `main`** are never recollated. The landing read and the CI check read `signal` and validate shape only, and round records are not anchored. They read exactly as before. 92 anchored verdicts have `round_history: recorded`, and 7 of their entries were joined by a carry. Those stay as written.
- **Runs in flight.** Take a run whose `review-verdict.json` was written by the old rule and whose rounds hold an accepted carry. After upgrading, `faff pr open` reads it as `missing`, because the replay no longer matches. A retried `settle-review` for that terminal round fails with the existing fault "review-verdict.json already exists with different evidence". Both are refusals; neither publishes a wrong record. **Chosen:** such a build starts a new graft run, with a new review in that run's own folder. Nothing regenerates the old run's verdict, and the publication read does not accept the old rule's output (ratified: human, 2 January 2027, ticket comment `9ab8e70f-6d7e-4e4a-9bfd-57c7afa64d39`). Regenerating from recorded rounds is close to the after-the-fact correction kept out of scope. Accepting the old output keeps a wrong record publishable. The landing read used by the merge paths does not re-run the collation, so an already-open pull request such as 1736 is affected only if `faff pr open` is run again. The `verification/evidence/README.md` changelog entry names this case and its remedy. The release notes are generated from commits, so no completion item rests on them.

### Edge cases

- A chain of carries over three rounds: round 3 carries round 2's entry, which carried round 1's. Each entry links to the entry holding the previous round's occurrence, so the links form a chain, and no entry links to itself.
- Two findings in one round carry the same previous finding: `resolveRoundChain` already refuses the second (`claimed-twice`). Only the first gets a link.
- A refused carry (`carry: "refused"`) makes no link, as today it makes no join.
- A carry across a gap in round numbers: `resolvedRoundIds` restarts at a gap, so there is no accepted carry and no link.
- A title-less finding: its own id is `round-<n>#<i>`, so it never groups with another round's finding. Today it joins an earlier finding only through an accepted carry. After this change it stands as its own entry, with `carried_from` naming the earlier entry when it carried one (step 4d).
- On a park (`--park needs-human|unavailable`), settlement follows today's park rule per entry, and links are written the same way.

### Failure modes

- **The failure:** an own-id collision. A carried round 2 finding happens to have the same file and normalised title as an unrelated round 1 finding, and so groups with it. **How you'd know:** a test in which the carried finding's own id equals an earlier finding's id shows one grouped entry with no link. **What it means:** proceed. That is title identity, which the command derived without any model input.
- **The failure:** the judge's overturn lookup keys on round-record ids. After this change it can miss a split entry, so a judge-admitted verdict would keep an overturned finding unsettled. **How you'd know:** the DONE test for a judge admission over a carried finding fails. **What it means:** apply the lookup rule under "Judge admission" below. Do not revert the grouping.

### Judge admission

The judge's ledger names findings by round-record id, taken from the last round it judged. The verdict does not store round-record ids. The match is made inside the collation, where the round records (which store round-record ids) and the entries being built are both at hand. It is never made later from `review-verdict.json`. The rule for matching an overturn to a verdict entry:

```
PROCEDURE judge_overturn_entry(ledger_finding_id):
  1. matches := the occurrences in the terminal round whose round-record id equals ledger_finding_id
  2. IF exactly one: the overturn applies to the entry that holds that occurrence
  3. ELSE (none, or more than one): refuse the judge admission with a reason naming the id.
     Fail closed; never pick one
```

Round-record ids are unique within a round (`resolvedRoundIds`), so step 3 happens only when the ledger names an id that is not in the terminal round. An overturn settles the entry exactly as a terminal-round disposition would settle it through `settle()`. Where title grouping has joined an earlier occurrence into that entry, the entry is one finding by the ratified title-grouping decision, so this is the same outcome any terminal-round disposition gives. Whatever shape pull request 1699's lookup has when it merges, the build applies this rule to it.

## Scenarios

```
Given the FAFF-1617 round 1 input with three open findings and the round 2 pass input with four findings, where "Empty-slice part before the block in layout" carries P1, "Part files written before the marker in prepareReviewComment" carries P2, and the other two carry nothing
When both are recorded with faff graft settle-review as rounds 1 and 2
Then review-verdict.json holds 7 findings
And the round 1 findings titled "Final part over the budget in layout" and "Stale part files after a single-comment re-run of prepareReviewComment" are settled fixed with first_round 1 and last_round 1
And the round 2 finding titled "Empty-slice part before the block in layout" is settled refuted with carried_from equal to the finding_id of the "Final part over the budget in layout" finding
And the round 2 finding titled "Part files written before the marker in prepareReviewComment" is settled refuted with carried_from equal to the finding_id of the "Stale part files after a single-comment re-run of prepareReviewComment" finding
And the other two round 2 findings have no carried_from
```

```
Given a round 1 finding "descriptor never closed" in a.js that is open, and a pass round 2 where the same title and file appear again with disposition refuted and no carried_id
When the rounds are collated
Then one finding is written for it, with occurrences for rounds 1 and 2, disposition refuted and no carried_from
```

```
Given a round 1 finding titled "Leaks fd" and a round 2 finding in the same file titled "leaks FD on error" that carries P1 with severity major
When the rounds are collated with a pass terminal round
Then the round 1 finding keeps the title "Leaks fd" and is settled fixed
And the round 2 finding has its own finding_id and carried_from naming the round 1 finding
```

```holdout
Given three rounds where round 2's only finding carries round 1's only finding and round 3's only finding carries round 2's, all in one file with different titles, and round 3 passes with that finding refuted
When the rounds are collated
Then three findings are written
And the round 3 finding's carried_from names the round 2 finding and the round 2 finding's carried_from names the round 1 finding
And only the round 3 finding is settled refuted
```

```
Given a review-verdict.json written under the old rule for rounds that hold an accepted carry
When faff pr open reads it for publication
Then the review precondition does not pass and no pull request is opened
```

## 6. DESIGN DECISION RATIONALE

- **Which remedy?** The options were tighter carry checks, same-reviewer carries only, author confirmation, settling each occurrence on its own, and after-the-fact correction. **Chosen:** each entry is settled only by its own occurrences. This is the operator's decision of 1 January 2027 (ratified: human). The checks would not have caught this case: P1's line was the same as the new finding's. Author confirmation hands the judgement to the party under review. Correction is kept for a follow-up.
- **How is the reviewer's claim kept?** The options were a link field on the later entry, a link list on the earlier entry, or no link. **Chosen:** `carried_from` on the later entry. The later entry is where the claim was made. One optional string per entry keeps the change additive. A list on the earlier entry would invite readers to treat the link as part of the earlier entry's outcome.
- **Which title does an entry show?** **Chosen:** the first occurrence's title (ratified: human). Under own-id grouping the titles differ only in spelling.
- **Should title-identity grouping also stop joining, or be marked?** The options were: keep grouping by own id as written; give every occurrence its own entry; or keep the grouping and add a field saying an entry was joined by title. **Chosen:** keep own-id grouping as written, with no marker field (ratified: human, 2 January 2027, ticket comment `34a0ed01-2df7-4b29-bdc2-0df0ff56ee61`). Same file and same normalised title is identity the command works out itself, with no model claim, and it has been the rule since finding ids were introduced. Under this design it is the only thing that can join occurrences, so an entry with more than one occurrence was joined by title by definition. Splitting every repeat would also remove the round-to-round history that `FAFF-1268` built and that the 1699 standing check reads.

## 7. OPEN QUESTIONS AND ASSUMPTIONS

### Open questions

None.

### Assumptions

- **Assumes:** pull request 1699 (`FAFF-1500`, refuse a review pass with an open finding or a serious risk only the builder accepted) has merged before this build starts. Check: `gh pr view 1699 --json state` reads `MERGED`, and `evidence.js` on `origin/main` has `planReviewRound` and `judgeOverturns`. Its pass check reads the collation this ticket changes, and its judge lookup matches ledger finding ids to verdict entries. The build applies the rule under "Judge admission" to its lookup. If 1699 has not merged, stop and report. Do not build against the draft.
- **Assumes:** `FAFF-1570` (faff pr open accepts a review pass that carries no record of its rounds) is merged, or in progress, with `readReviewVerdict`'s publication read still replaying the collation through `recordedPassSource` and comparing it with the file. Check: read `readReviewVerdict` in `merge-gate-floor.js` on `origin/main`. If it no longer replays, the "Runs in flight" refusal above must be re-checked against the new read before building.

## 8. DONE

### From WHY
- [ ] Recording the `FAFF-1617` round 1 and round 2 inputs (copied into a fixture under `test/`) through `faff graft settle-review` writes 7 findings, with both carried round 1 findings `fixed` and no round 1 finding `refuted`
- [ ] No collated finding takes its disposition, refutation or rationale from an occurrence whose own id differs from the entry's id

### From WHAT
- [ ] `carried_from` is an optional string property of the finding item in `contracts/review-verdict.schema.json`, `contracts/evidence-v0.4/schema/review-verdict-anchored.schema.json` and `verification/evidence/v0.4/schema/review-verdict-anchored.schema.json`, not in `required`, and the two anchored copies stay byte-identical
- [ ] Every committed `.faff/anchors/**/review-verdict.json` still validates against the changed anchored schema (a test walks them)
- [ ] `contractReviewVerdict` copies `carried_from` when it is a string and drops it otherwise
- [ ] A collated entry's `title` is its first occurrence's non-null title
- [ ] `verification/evidence/README.md` has a changelog entry naming the additive optional key and why it is not null-filled. Both copies of `evidence-documents.md` say that findings group on their own id, that an accepted carry is recorded as `carried_from`, and that each entry is settled only by its own occurrences

### From HOW
- [ ] `collateReviewRounds` groups by own id and sets `carried_from` per steps 4a to 4e. Unit tests in `test/evidence-collate.test.mjs` or `test/evidence-review-rounds.test.mjs` cover: a split carry, a carry whose own id matches the earlier finding (one entry, no link), a carry from a title-less finding (two entries, and `carried_from` names the earlier entry) and from a finding with a duplicate-title suffix (the link names the earlier entry's `finding_id`), a finding with no `carried_id` in a round where another finding's carry changes its duplicate suffix, so its round-record id and own id differ (no link), a carried finding whose own id collides with an unrelated earlier finding (one grouped entry, no link), a chain over three rounds, a refused carry, a gap in round numbers, and a park
- [ ] Round records still store `carried_id` and round-record ids unchanged: the existing `test/evidence-review-rounds.test.mjs` and `test/finding-id.test.mjs` carry assertions pass without change to their round-record expectations
- [ ] Churn, dialogue and judge case-file tests (`test/build-review-churn.test.mjs`, `test/build-review-round.test.mjs`, `test/build-judge-evidence.test.mjs`) pass unchanged
- [ ] A judge-admitted verdict over a carried finding that the judge overturned settles that finding's entry as the judge decided, and an overturn naming an id that is not in the terminal round refuses the admission (tests in `test/`)
- [ ] The `verification/evidence/README.md` changelog entry names the in-flight case: a build whose verdict was written by the old rule with an accepted carry starts a new graft run
- [ ] `faff pr open`'s publication read refuses a `review-verdict.json` written by the old rule for rounds with an accepted carry (test in `test/pr-open.test.mjs` or the evidence tests)
- [ ] The governance region's selftests (`faff regions selftest`) still pass. Any selftest case in a touched governance module that asserts the old grouping moves to `test/`

### From HOW (edge cases)
- [ ] Two findings carrying the same previous finding: only the accepted one gets a link
- [ ] No entry's `carried_from` equals its own `finding_id`, and every `carried_from` names an entry present in the same verdict that holds an occurrence in round `first_round - 1`. `collatedReviewViolations` refuses a verdict that breaks either rule (unit test with a hand-built document)
- [ ] A verdict written by the new rule for rounds with accepted carries passes the publication read's replay (`readReviewVerdict` with `forPublication: true` returns `pass` on a pass)
- [ ] The verdict's `signal` equals the terminal round's signal whatever the entries' dispositions (a pass round whose findings are all `refuted` still writes `pass`)

### Integration smoke test

```
1. Make a run folder under .faff/runs/ with an issue folder.
2. settle-review round 1 with the FAFF-1617 round 1 fixture → exit 0, signal fail.
3. settle-review round 2 with the FAFF-1617 round 2 fixture → exit 0, findings_count 7.
4. Read review-verdict.json: 7 findings, two carried_from links, schema-valid.
5. readReviewVerdict(runDir, issue, { forPublication: true }) → "pass".
```

## Follow-up tickets

- Correction of a recorded review round or verdict after the fact, with the correction itself recorded. Not filed. Not part of this build.

## Methodology critique

Methodology: faffter-dark-methodology-agile-delivery

| Check | Finding | Suggested action |
|---|---|---|
| Size | One collation rule, one optional schema key in three copies, one normaliser line, two doc copies and tests. About one to one and a half days. The judge lookup adjustment depends on pull request 1699's shape. | No split |
| Workstream fit | Review evidence integrity, in the same project as `FAFF-1500` and `FAFF-1570`. | No issues |
| Dependencies | Must follow pull request 1699 (`FAFF-1500`), which rewrites the round writer and adds the judge lookup this change must keep working. Shares the publication read with `FAFF-1570`. | Build after 1699 merges. Consider a blocked-by link from 1699's ticket (`FAFF-1500`) |
| Risk | Runs in flight that have an accepted carry are refused at `faff pr open` after upgrading. | Name it in the evidence README changelog entry |

confidence: high
build-tier: complex
admissibility: admissible
spec-review: approve

```faff-contract:spec-readiness
{"confidence":"high","decisions":[{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"assumes"},{"marker":"assumes"}],"self_review":[{"severity":"minor","disposition":"fixed","disposition_rationale":"Checked in evidence.js that the landing read of readReviewVerdict never replays the collation (replay only under forPublication), so anchored verdicts are not recollated; stated in Existing records."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Checked that the e2e journeys and the review-comment lab use no carried_id, so they need no change; listed in the readers table."}]}
```
