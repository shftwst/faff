# The spec review's churn check counts a lens as new only when it has not objected earlier in the review window (`FAFF-1576`)

> Spec: faffter-dark-nlspec · 2027-01-01 · interactive · claude-code/unknown · faff 0.49.0 · confidence: high. Full spec on Linear FAFF-1576.

This spec is for the builder of `FAFF-1576` and for its reviewers. It changes how `faff spec-review round` decides that a spec review has churned, and nothing else.

## 1. WHY

**The idea the rest depends on.** The churn check asks whether a lens objects now that has not objected in any earlier round of the same review window. Today it asks only about the one round before. A lens that objected in round 1, raised nothing in round 2 and objects again in round 3 is not a new reviewer, so it must not stop the loop.

**Problem.** `decideRound` in `spec-review-round.ts` (lines 286 to 297) takes the nearest earlier round in the window and passes only that round to `detectSpecReviewChurn` in `spec-review-churn.js` (lines 66 to 85), which reports any lens missing from that one round as new. On 30 December 2026 the `FAFF-1559` review parked at round 3 with "new objecting lens(es) since round 2: QA", 4 minor objections and the cap at 3 of 5, although QA had objected in round 1. This change makes the comparison cover every earlier round in the window, so that round continues as fix-and-rerun while a lens objecting for the first time in the window still parks.

**Measured effect.** In the round records of 16 preps run on 31 December 2026 and 1 January 2027, 25 reviews parked on churn. In 10 of them every lens named as new had objected earlier in the same window. This change turns 9 of those into fix-and-rerun; the tenth (`FAFF-1559` round 8) had used 5 of 5 rounds and would go to the cap check instead. The other 15 named a lens with no earlier objection in the window and park as before.

### Design principles

- **A lens that has objected once in the window is never new again.** The set a round is compared with grows as the window advances; it never shrinks when a lens goes quiet.
- **Park causes and result shapes stay as they are.** faff-prep preserves the churn cause verbatim, and `decision-<n>.json` and the standalone command carry the same fields. Only the set a lens is compared with changes, and with it the no-churn reason when that set spans more than one round.
- **The window is the boundary.** Rounds before `window_start` (a human unpark or a window governance change opens a new window) are never compared with, exactly as today.
- **An outage is not an objection.** In an `unavailable` round record the lens that was down appears as an entry with no `claim` (the same reading `outagedLenses` in `spec-review-round.ts` makes). That entry does not count as an earlier objection.

### Reference context

| System | Language | Relevance |
|---|---|---|
| `plugin/skills/faff/bin/lib/spec-review-churn.js` (`region:factory`, pure) | CJS JS | `detectSpecReviewChurn`, `lensSet` and the `faff spec-review-churn` command; gains the window form |
| `plugin/skills/faff/bin/lib/spec-review-round.ts` `decideRound` (lines 286 to 297) and its committed emit `spec-review-round.js` | TypeScript | Passes every earlier round in the window instead of the nearest one |
| `plugin/skills/faff/bin/lib/spec-judge-evidence.js` (lines 281 to 300) | CJS JS | Shells `faff spec-review-churn` over the last two in-window rounds for the spec judge's evidence bundle, commented as "the same pairing faff-prep's own churn check uses" |
| `plugin/skills/faff/bin/lib/spec-review-convergence.js` `detectSpecReviewConvergence` | CJS JS | Reuses `lensSet`; its own round-by-round no-churn test is unchanged |
| `test/spec-review-churn.test.mjs`, `test/spec-review-round.test.mjs` (corpus replay at line 702) | ESM JS | Existing tests; the corpus replay compares the round's churn with the standalone command |
| `test/fixtures/spec-review-round-corpus/` | JSON | Historical round records the corpus replay reads |
| `docs/guide/cli.md` line 570, `plugin/skills/faff-prep/SKILL.md` line 124 | Markdown | Describe the churn comparison in one line each; two tests match the SKILL.md sentence |

**Scope.** The change sits inside the churn comparison of the spec review's round decision and the one other caller of that comparison, the spec judge's evidence bundle; the cap, the convergence yield, window governance and every other route are untouched.

## 2. OUT OF SCOPE

| Item | Reason | Where a future ticket would extend it |
|---|---|---|
| Whether a lens objecting for the first time in the window, for example with minors only, should park at all | The ticket puts it out of scope as a separate question for the operator. It covers 12 of the 15 measured churn parks this change leaves; the follow-up ticket is `FAFF-1650`, which this ticket blocks in the tracker and which may revisit the park-path tests and cause text pinned here | `decideRound` churn branch in `spec-review-round.ts` |
| The convergence yield's own no-churn test, which compares each round with the one before | It decides whether the loop may run past the cap, a stricter test than the churn park; the ticket covers the churn comparison only | `detectSpecReviewConvergence` in `spec-review-convergence.js` |
| The build review's churn check | A separate module keyed on finding ids, not lenses | `build-review-churn.js` |
| Objection identity within a lens (one architectural objection replaced by another) | The round record carries no stable objection id; `FAFF-707` accepted this gap | `spec-review-churn.js` header |
| Rounds that the verdict contract refuses (`round-<n>.rejected.json`, added by pull request 1729) | They are not round records; the round reads only `round-<n>.json` | `roundFilesInDir` in `spec-review-convergence.js` |

## 3. WHAT: vocabulary, types and interfaces

### Vocabulary

| Term | Meaning |
|---|---|
| Review window | The rounds from `window_start` to the current round `n`, as `decideRound` already reads them |
| Earlier rounds | The round records on disk numbered from `max(1, window_start)` to `n - 1`, in ascending order |
| Earlier objecting lenses | The deduplicated lenses of every objection in the earlier rounds, leaving out outage entries, sorted by code point as `lensSet` sorts them (so `QA` comes before lower-case names) |
| Outage entry | An objection with no `claim` (absent, null or empty) in a record whose `verdict` is `unavailable` |
| New objecting lens | A lens of the current round's objections that is not among the earlier objecting lenses |

### Types

```
RECORD EarlierRound:
  round: Integer | null          # from the file name round-<n>.json; null when unknown
  record: RoundRecord            # the parsed { verdict, objections } record

RECORD SpecReviewChurnResult:   # shape unchanged
  churn: Boolean                 # true iff new_lenses is non-empty
  prev_lenses: List<String>      # now: the earlier objecting lenses of the whole window
  curr_lenses: List<String>      # the current round's lenses, as today
  new_lenses: List<String>       # curr_lenses not in prev_lenses, sorted
  reason: String
```

With more than one earlier round, `prev_lenses` holds the union of every earlier round in the window, while the churn cause and reason name only the latest of them (round `k`); read `prev_lenses` as the whole set the current round was compared with.

### Interfaces in `spec-review-churn.js`

```
FUNCTION earlierLensSet(earlier: List<EarlierRound>) -> List<String>
  # the earlier objecting lenses: every earlier round's lenses, skipping outage entries
  # (no claim in an unavailable record); tolerant of malformed entries exactly as lensSet is

FUNCTION detectSpecReviewChurnInWindow(earlier: List<EarlierRound>, curr: RoundRecord) -> SpecReviewChurnResult

FUNCTION detectSpecReviewChurn(prev, curr, prevRoundNumber) -> SpecReviewChurnResult
  # kept and exported; returns
  # detectSpecReviewChurnInWindow(prev is null ? [] : [{ round: prevRoundNumber, record: prev }], curr)
```

Both new functions are exported beside the existing ones. `lensSet`, `readRoundRecord` and `roundNumberFromPath` keep their signatures and behaviour, because `spec-review-convergence.js` and other modules import them.

**Reason text.** Let `label` be `round <k>`, where `k` is the highest non-null `round` among the earlier rounds, or `the previous round` when none has one. Today's code writes the word "round" before its fallback too, giving "since round the previous round"; the label now carries the word itself.

| Case | `reason` |
|---|---|
| `earlier` is empty | `no prior round on disk` (as today) |
| churn | `new objecting lens(es) since <label>: <new_lenses joined by ", ">` (the same text as today whenever a round number is known) |
| no churn, one earlier round | `objecting lens-set held steady or shrank since <label>` (the same text as today whenever a round number is known) |
| no churn, two or more earlier rounds | `every objecting lens already objected in an earlier round of the window` |

The no-churn text changes with two or more earlier rounds because the comparison is then with the union, not with round `k`: rounds 4 and 5 objecting from B and then A, and round 6 from A and B, is no churn although the set grew since round 5. The churn text stays true in every case, since a lens absent from the union is also absent from round `k`.

The park cause built from it in `decideRound` stays `spec-review churn detected — new objecting lens(es) since round <prevK>: <lenses>`, where `prevK` is the highest earlier round in the window, the same number it names today.

### The standalone command

```
faff spec-review-churn --prev FILE [--prev FILE ...] --curr FILE
```

- `--prev` becomes repeatable (the `repeatable` flag option of `argv.js`); at least one `--prev` and exactly one `--curr` are required, as today.
- Each `--prev` file is one earlier round; its round number comes from its file name. Order on the command line does not matter.
- With one `--prev`, every output is identical to today's for the same files, except the outage-entry rule when that file is an `unavailable` record.
- Choosing which rounds to pass is the caller's job, as today: the command does not check that a `--prev` round lies inside the window or below `--curr`. The comparison's callers, the round decision (through the function) and the spec judge's evidence bundle (through the command), pass only in-window rounds below the current one.

## 4. HOW: behaviour

### The round decision

`decideRound` collects the window's earlier rounds and asks whether the current round names a lens none of them named.

```
PROCEDURE churn step of decideRound(i):
  1. earlier := []
  2. FOR k FROM max(1, i.windowStart) TO i.n - 1 ascending:
       IF i.records has k: append { round: k, record: i.records.get(k) } to earlier
  3. IF earlier is empty: churn := null; continue to the cap step (as today)
  4. churn := detectSpecReviewChurnInWindow(earlier, current record)
  5. IF churn.churn: park (or judge, as today) with cause
       "spec-review churn detected — new objecting lens(es) since round <last round in earlier>: <new_lenses in sorted order joined by ", ">"
  6. ELSE continue to the cap step with churn recorded (as today)
```

Nothing before or after this step changes: approve, needs-human, unavailable and plot-destined reject-approach return before it, and the cap and convergence yield follow it.

### The comparison

```
PROCEDURE detectSpecReviewChurnInWindow(earlier, curr):
  1. curr_lenses := lensSet(curr.objections)
  2. IF earlier is empty: RETURN { churn: false, prev_lenses: [], curr_lenses, new_lenses: [], reason: "no prior round on disk" }
  3. prev := earlierLensSet(earlier)
  4. new_lenses := curr_lenses not in prev, sorted
  5. RETURN { churn: new_lenses non-empty, prev_lenses: prev, curr_lenses, new_lenses, reason per the table }

PROCEDURE earlierLensSet(earlier):
  1. prev := empty set
  2. FOR each { record } in earlier:
       FOR each objection o in record.objections with a non-empty string lens:
         IF record.verdict = "unavailable" AND o.claim is absent, null or "": skip o
         add o.lens to prev
  3. RETURN prev, sorted by code point
```

`earlierLensSet` is the only place the outage skip is applied; the comparison never reads earlier records itself.

### The command

```
PROCEDURE cmdSpecReviewChurn(args):
  1. Parse; missing --prev or --curr -> usage error, exit 2 (as today)
  2. Read --curr; malformed or missing -> exit 2 (as today)
  3. FOR each --prev path:
       malformed JSON -> message on stderr naming the path, exit 2, nothing on stdout
       missing or unreadable -> skip it
       else append { round: roundNumberFromPath(path), record }
  4. Print detectSpecReviewChurnInWindow(earlier, curr) as JSON, exit 0
```

While at least one `--prev` is read, a skipped one can only make churn more likely, never less, which matches the module's rule of taking the branch that parks sooner. When every `--prev` is missing, `earlier` is empty and the command keeps today's degrade to `churn: false` with "no prior round on disk"; the existing test "missing --prev degrades to churn:false, exit 0" pins that for one file, and the round and the judge's bundle never reach it, because both read only round files that are present. This change leaves that degrade exactly as it is on main.

### The spec judge's evidence bundle

`faff spec-judge-evidence` already reads the in-window round files (`files`, from `roundFilesInDir`, which matches only `round-<n>.json`, filtered by `--window-start`), the same records the round reads. With two or more, it passes every file but the last as a `--prev` and the last as `--curr`, so the bundle's `churn` equals the round's for the same window. With fewer than two the bundle keeps today's `fewer than two in-window rounds` form.

### Edge cases

| Case | Result |
|---|---|
| The `FAFF-1559` sequence: round 1 architectural, infosec, QA; round 2 architectural, infosec; round 3 architectural, infosec, QA | No churn; `prev_lenses` is `QA, architectural, infosec`; fix-and-rerun while the cap allows |
| A lens objected only in a round before `window_start` and objects now | New; parks |
| An earlier round approved (no objections) | Contributes nothing |
| An earlier `unavailable` round: served lenses with claims, the down lens without | The served lenses count; the down lens does not |
| A gap in round numbers inside the window | The rounds present are read; the label is the highest one |
| An earlier round has a ratified file (`ratified-<k>.json`) | Still an earlier round; ratification changes only the cap count |
| Lenses alternate A, B, A, B | No churn after the second round; the cap and the convergence yield stop the loop |

### Failure modes

- **The failure:** a loop that does not converge but keeps returning to the same lenses is no longer caught by churn. **How you'd know:** such a review stops with `spec-review loop cap reached` instead of a churn cause, and the round count per review rises towards the appetite cap (5 at `high`). **What it means:** proceed; the cap still bounds every window, and churn was never the only stop.

**Anti-pattern:** reading rounds before `window_start` into the earlier set. Why: a human unpark opens a new window on purpose, and the existing test "window bounds churn" pins that a round before it is never compared with.

**Anti-pattern:** rewording the churn cause or renaming `prev_lenses`. Why: faff-prep preserves the cause verbatim and the corpus replay compares the round's churn object with the command's output field by field.

## 5. Scenarios

```
Given a spec review directory holding round 1 with objections from architectural, infosec and QA and round 2 with objections from architectural and infosec, in one window
When faff spec-review round records a round 3 revise verdict with objections from architectural, infosec and QA at appetite high
Then the action is fix-and-rerun and the churn result reports churn false with prev_lenses QA, architectural, infosec
```

```
Given a spec review directory holding round 1 and round 2 with objections from architectural only
When faff spec-review round records a round 3 revise verdict with objections from architectural and infosec
Then the action is park with cause "spec-review churn detected — new objecting lens(es) since round 2: infosec"
```

```
Given a directory whose recorded review window starts at round 3, with round 1 objecting from QA and round 3 objecting from architectural
When faff spec-review round records a round 4 revise verdict with objections from architectural and QA
Then the action is park and the churn result names QA as the new lens
```

```holdout
Given round 1 with a claimed architectural objection and round 2 an unavailable record whose infosec entry has no claim
When faff spec-review round records a round 3 revise verdict with claimed objections from architectural and infosec
Then the action is park and the churn result names infosec as the new lens
```

```
Given round-1.json objecting from QA and architectural and round-2.json objecting from architectural
When faff spec-review-churn runs with --prev round-1.json --prev round-2.json --curr a record objecting from QA
Then it exits 0 and prints churn false with prev_lenses QA, architectural
```

## 6. DESIGN DECISION RATIONALE

**Compare with every earlier round in the window, or with the union of lenses since the window opened?** (the ticket's first open question)

- Every earlier round: a lens is new when no earlier round names it.
- Union: a lens is new when the union of earlier lenses lacks it.

These are the same test: a lens is absent from the union exactly when it is absent from every round. **Chosen:** compute the union once, because it is one set operation and its result is what `prev_lenses` reports.

**Which rounds make up the window?**

- The whole directory: simplest, but it would undo a human unpark, which opens a new window so that earlier rounds no longer count.
- The current window, `max(1, window_start)` to `n - 1`: the bound `decideRound` already applies to the nearest round and to convergence.

**Chosen:** the current window, the bound the existing code and test already use.

**How does an `unavailable` earlier round count?**

- Every entry counts, as `lensSet` reads any record: a down lens would mask that lens's first real objection anywhere later in the window.
- Only entries with a claim count: matches `outagedLenses`, which already identifies a down lens by its missing claim.

**Chosen:** only entries with a claim count in an `unavailable` record. A lens that was down did not object. In the 83 rounds measured for this ticket one was `unavailable`, so the rule rarely applies, but without it the wider window would widen the masking too.

**How does the standalone command take several rounds?**

- Keep it at one `--prev`: the corpus replay could no longer check the round against it, and the command would give a different answer from the round.
- `--dir` with `--window-start`, as `spec-review-convergence` has: a second input style on one command, and the current round would need a separate flag.
- Repeatable `--prev`: one file per earlier round, and the one-file form keeps working.

**Chosen:** repeatable `--prev`, the smallest change that keeps the command and the round in agreement.

**Which round number does the cause name?**

- The first round of the window: more exact about where the comparison starts, but it changes the cause of every park that still happens.
- The highest earlier round, as today: the statement stays true (a lens absent from every earlier round is new since that round) and no cause changes for a park that still happens.

**Chosen:** the highest earlier round, so causes that faff-prep preserves verbatim keep their form.

**Does the spec judge's evidence bundle change too?**

- Leave it on the last two rounds: the judge would read `churn: true` for a round the loop itself did not treat as churn.
- Pass every in-window round: one argument list changes, and its comment stays true.

**Chosen:** pass every in-window round, so the judge and the round agree.

**Does the convergence yield change too?** `detectSpecReviewConvergence` has its own no-churn condition over each step. **Chosen:** leave it unchanged. It decides whether the loop may run past the cap, which should stay the stricter test, and the ticket scopes the change to the churn comparison.

## 7. OPEN QUESTIONS AND ASSUMPTIONS

No open questions. The ticket's second open question (whether a lens objecting for the first time should park) is out of scope, as the ticket states; its follow-up ticket is `FAFF-1650`.

No assumptions: every fact above was checked on main at `f986151e`.

## 8. DONE

### From WHY

- [ ] `faff spec-review round`, given round 1 objecting from architectural, infosec and QA and round 2 from architectural and infosec, records a round 3 revise verdict from architectural, infosec and QA at appetite high and returns action fix-and-rerun with `churn.churn` false.
- [ ] A test in `test/spec-review-round.test.mjs` under `node --test` replays that `FAFF-1559` sequence and asserts fix-and-rerun for round 3.
- [ ] `faff spec-review round`, given rounds 1 and 2 objecting from architectural only, records a round 3 verdict adding infosec and returns action park with cause `spec-review churn detected — new objecting lens(es) since round 2: infosec`.
- [ ] A test in `test/` asserts that a lens objecting for the first time in the window still parks, and that two new lenses give the cause `spec-review churn detected — new objecting lens(es) since round 2: QA, infosec` (sorted by code point, joined by ", ", as on main).
- [ ] Every test in `test/spec-review-churn.test.mjs` passes without edits.
- [ ] `test/spec-review-round.test.mjs` passes, and `git diff` of that file against main shows changed lines inside existing tests only in the corpus replay's call of `faff spec-review-churn`, which passes every earlier round in the window as a `--prev`; every other change adds new `test(...)` blocks; its `seen` check still requires a churn case. The replay copies rounds 1 to k-1 of each corpus review into a scratch directory, re-records round k through `faff spec-review round`, and asserts that the written record equals the recorded one and that the churn and convergence objects equal the standalone commands' output; it asserts no action, and the recorded `round-<k>.json` carries no churn object, so only the churn call's arguments change and the new reason text has nothing recorded to differ from.

### From WHAT

- [ ] `spec-review-churn.js` exports `detectSpecReviewChurnInWindow` and `earlierLensSet`, and `detectSpecReviewChurn`, whose signature `(prev, curr, prevRoundNumber)` is unchanged from main (line 71) and whose only caller in `bin/lib` on main is `decideRound`, returns for every case in `SPEC_REVIEW_CHURN_CASES` the same `churn` and `new_lenses` as on main; none of those cases has an `unavailable` earlier record, so the outage rule does not apply to them, and the only case with no round number also has no earlier round, so it takes the `no prior round on disk` path and never reaches the changed fallback label (the case loops assert only `churn` and `new_lenses`).
- [ ] `faff spec-review-churn` accepts `--prev` more than once, prints the window result, exits 0 when every `--prev` file is missing with `churn` false, and exits 2 with nothing on stdout when any `--prev` file is malformed JSON.
- [ ] When no earlier round has a round number, the churn reason reads `new objecting lens(es) since the previous round: <lenses>`, and with one such earlier round and no churn it reads `objecting lens-set held steady or shrank since the previous round`; a test in `test/spec-review-churn.test.mjs` covers both.
- [ ] With two or more earlier rounds and no churn, the reason reads `every objecting lens already objected in an earlier round of the window`; a test in `test/spec-review-churn.test.mjs` covers rounds objecting from B, then A, then A and B.
- [ ] `lensSet` keeps its behaviour on main (the outage skip lives only in `earlierLensSet`), and `test/spec-review-convergence.test.mjs` passes without edits.
- [ ] `faff spec-review-churn` without `--curr` is a usage error with exit 2, and with a `--curr` file that is missing or malformed JSON it exits 2 with nothing on stdout, as on main; a test in `test/spec-review-churn.test.mjs` covers all three with two `--prev` files given.
- [ ] A test in `test/spec-review-churn.test.mjs` covers the command with two `--prev` files, one missing `--prev` among others, and one malformed `--prev` among others.
- [ ] A test in `test/spec-review-churn.test.mjs` runs the command with a single `--prev` that is an `unavailable` record whose QA entry has no claim and whose architectural entry has one, and a `--curr` objecting from QA: it reports `churn` true, `new_lenses` QA and `prev_lenses` architectural.

### From HOW

- [ ] `decideRound` compares the current round with every round record from `max(1, window_start)` to `n - 1`, and a round before `window_start` never enters the earlier set (the existing "window bounds churn" test passes, plus a new case where a lens from before the window parks).
- [ ] In an `unavailable` earlier round an entry with no claim does not count as an earlier objection; a test covers a down lens that objects for the first time in a later round and parks.
- [ ] `spec-review-round.js` and `build-manifest.json` are rebuilt from `spec-review-round.ts` with `npm run build` in `plugin/skills/faff`, and `faff regions check` passes.
- [ ] `faff spec-judge-evidence` over in-window rounds objecting from QA, then architectural, then QA reports `churn.churn` false, equal to `faff spec-review-churn` given rounds 1 and 2 as `--prev` and round 3 as `--curr`; a test in `test/spec-judge-evidence.test.mjs` covers it, and every existing test in that file passes without edits.

### Documentation

- [ ] The `spec-review-churn` row in `docs/guide/cli.md` shows the repeatable `--prev` and says it compares with every earlier round given.
- [ ] `plugin/skills/faff-prep/SKILL.md` line 124 reads "The round checks churn against the previous round in the window and every round before it in the window", so the two existing tests that match "checks churn against the previous round in the window" (`test/spec-review-churn.test.mjs` and `test/spec-review-pin.test.mjs`) pass without edits, and `faff validate-adapters` passes.
- [ ] The header comment of `spec-review-churn.js` states the window rule in place of "the prior round".

### Integration smoke test

```
1. In an empty directory write round-1.json (verdict revise; one minor objection each from architectural, infosec and QA) and round-2.json (verdict revise; one minor objection each from architectural and infosec), the lens sets of the recorded FAFF-1559 rounds 1 and 2
2. Write a faff-contract:spec-review-verdict block with verdict revise and one minor objection each from architectural, infosec and QA
3. Run faff spec-review round --issue FAFF-9001 --dir <dir> --verdict-file <block> --mode interactive --occupant single-pass --appetite high --json
4. Expect action fix-and-rerun and churn.prev_lenses QA, architectural, infosec
```

## Methodology critique

Lens: agile delivery (`issue-critique`).

- **Size:** one deliverable of about one day. It is one pure function and its wrapper, one call site in `decideRound`, one repeatable flag, one argument list in the judge's evidence bundle, three one-line text changes and their tests. No split is needed, and nothing here belongs with another ticket.
- **Workstream fit:** the ticket has no project. Its motivation is fewer review stops that carry no new information, which serves the operator's aim of a defensible review that does not stall the work. Suggested action: the operator may place it in the quality-system project; no change is made here.
- **Dependencies:** pull request 1729, merged before this spec's last check, added `round-<n>.rejected.json` files that the round never reads; this spec is checked against main with it. Four open pull requests (1673, 1699, 1732, 1736) edit other rows of `docs/guide/cli.md`; draft 1736 edits a different paragraph of `faff-prep/SKILL.md`; 1699, 1732 and 1736 regenerate `build-manifest.json`, which a rebuild resolves. No blocker link is needed.
- **Value and risk:** measured on 25 churn parks from 31 December 2026 and 1 January 2027, this change removes 10 of them (9 become fix-and-rerun and one reaches the cap check). The other 15 named a lens that had not objected earlier in the window; 12 of those raised only minor objections from the new lens. Whether those should stop the loop is the ticket's out-of-scope question, filed as `FAFF-1650`; this ticket blocks it in the tracker, and it may revisit the park-path tests and cause text pinned here.
- **De-risking:** none needed; the behaviour is deterministic and replayable from recorded rounds.

```faff-contract:spec-readiness
{"confidence": "high", "decisions": [{"marker": "chosen"}, {"marker": "chosen"}, {"marker": "chosen"}, {"marker": "chosen"}, {"marker": "chosen"}, {"marker": "chosen"}, {"marker": "chosen"}], "self_review": [{"severity": "major", "disposition": "fixed", "disposition_rationale": "Two existing tests (test/spec-review-churn.test.mjs line 302, test/spec-review-pin.test.mjs line 1016) match the faff-prep SKILL.md sentence 'checks churn against the previous round in the window'; the DONE item now keeps that phrase and extends it, so both pass without edits."}, {"severity": "major", "disposition": "fixed", "disposition_rationale": "spec-judge-evidence.js shells spec-review-churn over the last two in-window rounds and claims parity with prep's churn check; the spec now passes every in-window round there too, with a test, and the existing judge tests keep their results (single-lens fixtures)."}, {"severity": "minor", "disposition": "fixed", "disposition_rationale": "The measured effect said 10 parks become fix-and-rerun; FAFF-1559 round 8 was at 5 of 5 and would reach the cap check, so the text now says 9 plus one cap check."}]}
```

confidence: high
build-tier: complex
admissibility: admissible
spec-review: approve
