# A lens new to the spec review window stops the review only when it raises a major or a blocker (`FAFF-1650`)

> Spec: faffter-dark-nlspec · 2027-01-01 · interactive · claude-code/unknown · faff 0.49.0 · confidence: high. Full spec on Linear FAFF-1650.

This spec is for the builder of `FAFF-1650` and its reviewers. It changes one rule in `faff spec-review round`: when a lens objects for the first time in the review window, the review now stops only if that lens raised a major or a blocker. It is built after `FAFF-1576`, whose in-window meaning of "new" it keeps.

## 1. WHY

**The idea the rest depends on.** The churn check answers "is a new voice raising something serious?", not "is there a new voice?". A lens objecting for the first time in the window with minor objections only is one more round of fixes; the cap, the convergence yield and the reviewer's own verdicts still bound the loop. A new lens with a major or a blocker still stops the review for a person (or for the judge in automated L3 and L4).

**Problem.** After `FAFF-1576`, any lens with no earlier objection in the window parks the review, whatever it raised. In the round records of 16 preps from 31 December 2026 and 1 January 2027 this happened 19 times; in 16 of them the new lens raised only minors. In 13 of those 16 the new lens's points needed no decision (they were fixed or refuted), one review is still open, and two needed a person; the cap still stops one of those two. Each park cost an operator round trip, a window reopen and, since `FAFF-1575`, another round anyway. This change lets those reviews run the next round themselves, so the text that is admitted is the text a round reviewed.

**Decided by the operator on 2 January 2027** (decision comment on this ticket): this rule, a replay test as the merge gate, the convergence yield's own churn test left as it is.

### Design principles

- **One rule, one home.** The rule lives in the churn comparator in `spec-review-churn.js`. The round decision calls it as a function; the spec judge's evidence bundle calls it through `faff spec-review-churn`. Both read the same result, so they cannot disagree.
- **`churn` means "this stops the review".** The result's `churn` is true only when a new lens raised a major or a blocker. `new_lenses` keeps listing every new lens, so a continuation past a minor-only new lens stays visible in `decision-<n>.json`.
- **A severity the rule cannot read stops the review.** Only `minor` lets a new lens through; `major`, `blocker` or any other value parks, the safe direction.
- **No stop that protects a ratified decision is weakened.** None exists in code today: in `decideRound` (`spec-review-round.ts` lines 255 to 305) the ratified rounds (`ratified-<k>.json`) only leave the cap count, and ratified scope reaches the reviewers as context. The two recorded disputes of a ratified decision in the 19 parks (`FAFF-1570` round 2, `FAFF-1620` round 3) were majors from the new lens, and this rule still parks both.

### Reference context

| System | Language | Relevance |
|---|---|---|
| `plugin/skills/faff/bin/lib/spec-review-churn.js` (`region:factory`, pure) | CJS JS | After `FAFF-1576`: `detectSpecReviewChurnInWindow`, `earlierLensSet`, `detectSpecReviewChurn` and `faff spec-review-churn`. The rule is added here |
| `plugin/skills/faff/bin/lib/spec-review-round.ts` and its emit `spec-review-round.js` | TypeScript | `decideRound`'s churn step builds the park cause from the result's lens list (line 296 today) |
| `plugin/skills/faff/bin/lib/spec-judge-evidence.js` | CJS JS | Shells `faff spec-review-churn` over the in-window rounds (line 288 today); degraded form at line 300 |
| `plugin/skills/faff/bin/lib/spec-review-convergence.js` | CJS JS | Its own consecutive-step `no_churn` uses `lensSet`, not the comparator; unchanged |
| `plugin/skills/faff/bin/lib/review-vocab.js` | CJS JS | `SPEC_REVIEW_SEVERITIES = ["blocker", "major", "minor"]` |
| `test/spec-review-churn.test.mjs`, `test/spec-review-round.test.mjs`, `test/spec-judge-evidence.test.mjs` | node:test | Existing cases; the corpus replay at `test/spec-review-round.test.mjs` line 702 |
| `test/fixtures/spec-review-round-corpus/` | JSON | 14 historical review directories, records reduced to verdict, lens and severity |

**Scope.** One comparator rule, the cause it feeds, the judge bundle's degraded form, a replay fixture and its test, and two lines of text.

## 2. OUT OF SCOPE

- **The convergence yield's consecutive-step churn test.** Operator decision of 2 January 2027: it stays. A minor-only new lens at the cap still blocks the yield, the stricter direction. Extension point: `spec-review-convergence.js`.
- **Whether a major or blocker from a returning lens should stop the loop under the cap.** Operator decision: out of scope, not filed. Today neither churn nor any other step stops it (`FAFF-1624` round 5). Extension point: `decideRound`.
- **The eval sweep.** It has no case for the review loop's stop rule (`eval/cases/`, 105 cases in 32 kinds); the operator chose the replay test as the gate.
- **A stop for a repeat of a refuted point.** Dispositions exist only at evidence collation (`evidence-collate.js`), not at round time. Extension point: the round record.
- **The code review loop's churn (`build-review-churn.js`).** A different loop.
- **`faff-prep/SKILL.md`.** The round command carries the rule; the skill's churn sentence (line 124, as `FAFF-1576` leaves it) and the preserved cause format (line 178) stay true.

## 3. WHAT: vocabulary, types and interfaces

### Vocabulary

| Term | Meaning |
|---|---|
| New lens | As `FAFF-1576` defines it: a lens of the current round's objections that no earlier round in the window objected with (outage entries skipped) |
| Stopping objection | An objection whose `severity` is anything other than the string `minor` |
| Parking lens | A new lens with at least one stopping objection in the current round |
| Minor-only new lens | A new lens whose current-round objections are all `minor` |

### Types

```
RECORD SpecReviewChurnResult:
  churn: Boolean                 # CHANGED: true iff parking_lenses is non-empty
  prev_lenses: List<String>      # as FAFF-1576 leaves it
  curr_lenses: List<String>      # as today
  new_lenses: List<String>       # as FAFF-1576 leaves it: every new lens, sorted
  parking_lenses: List<String>   # NEW: the new lenses with a stopping objection, sorted as lensSet sorts
  reason: String

  CONSTRAINT parking_lenses is a subset of new_lenses
  CONSTRAINT churn == (parking_lenses is non-empty)
```

### Interfaces in `spec-review-churn.js`

```
FUNCTION parkingLenses(newLenses: List<String>, curr: RoundRecord) -> List<String>
  # the new lenses with at least one current-round objection whose severity is not "minor";
  # tolerant of a missing or malformed objections array exactly as lensSet is

FUNCTION detectSpecReviewChurnInWindow(earlier, curr) -> SpecReviewChurnResult   # FAFF-1576's, extended
FUNCTION detectSpecReviewChurn(prev, curr, prevRoundNumber) -> SpecReviewChurnResult   # wrapper, unchanged
```

`parkingLenses` is exported beside the existing functions. `lensSet`, `earlierLensSet`, `readRoundRecord` and `roundNumberFromPath` keep their signatures and behaviour.

**Reason text.** `label` is as `FAFF-1576` defines it (`round <k>` or `the previous round`).

| Case | `reason` |
|---|---|
| `earlier` is empty | `no prior round on disk` (unchanged) |
| parking lenses exist | `new objecting lens(es) since <label>: <parking_lenses joined by ", ">` |
| new lenses, none parking | `new objecting lens(es) since <label> raised minor objections only: <new_lenses joined by ", ">` |
| no new lens | `FAFF-1576`'s two no-churn texts, unchanged |

**Park cause.** `decideRound` keeps the format `spec-review churn detected — new objecting lens(es) since round <prevK>: <lenses>`, with `<lenses>` now the parking lenses. A minor-only new lens in the same round is not named in the cause; it is in the decision record's `churn.new_lenses`.

### The standalone command

`faff spec-review-churn --prev FILE [--prev FILE ...] --curr FILE` keeps `FAFF-1576`'s flags, reads and exit codes, and prints the extended result.

## 4. HOW: behaviour

### The comparison

```
PROCEDURE detectSpecReviewChurnInWindow(earlier, curr):
  1. curr_lenses := lensSet(curr.objections)
  2. IF earlier is empty:
       RETURN { churn: false, prev_lenses: [], curr_lenses, new_lenses: [], parking_lenses: [], reason: "no prior round on disk" }
  3. prev := earlierLensSet(earlier)
  4. new_lenses := curr_lenses not in prev, sorted            # FAFF-1576, unchanged
  5. parking := parkingLenses(new_lenses, curr)
  6. RETURN { churn: parking non-empty, prev_lenses: prev, curr_lenses, new_lenses,
              parking_lenses: parking, reason per the table }

PROCEDURE parkingLenses(new_lenses, curr):
  1. out := empty set
  2. FOR each objection o in curr.objections (skip entries without a non-empty string lens):
       IF o.lens in new_lenses AND o.severity is not the string "minor": add o.lens to out
  3. RETURN out, sorted as lensSet sorts
```

### The round decision

```
PROCEDURE churn step of decideRound(i):       # FAFF-1576's step; only step 5 changes
  ...
  4. churn := detectSpecReviewChurnInWindow(earlier, current record)
  5. IF churn.churn: would-park (park, or judge at automated L3 and L4, as today) with cause
       "spec-review churn detected — new objecting lens(es) since round <last round in earlier>: <churn.parking_lenses>"
  6. ELSE continue to the cap step, with churn recorded in the decision (as today)
```

A minor-only new lens therefore reaches the cap step. Below the cap the action is `fix-and-rerun`. At the cap the convergence yield runs unchanged; its own consecutive-step test sees the new lens, so it does not yield, and the round parks with `spec-review loop cap reached — <verdict>`.

### The spec judge's evidence bundle

`faff spec-judge-evidence` gets `churn` from `faff spec-review-churn` over every in-window round (`FAFF-1576`), so its `churn` equals the round's `churn` for the same window, `parking_lenses` included. Its degraded form for fewer than two in-window rounds gains `parking_lenses: []`, so the bundle always has the same fields.

### Who sets the severity the rule reads

The severity comes from the reviewer, not from the prep agent: with the `spec-review-cli` transport, `faff spec-review dispatch --record-round` runs the lenses and records their verdict block itself, and `faff spec-review round` writes `round-<n>.json` only after `faff contract spec-review-verdict` accepts the block. Severity already decides other stops today: a methodology major or above routes `reject-approach` to plot, and the convergence yield requires a blocker-free latest round. At a later would-park the judge's bundle carries the latest round's objections in full (`standing_objections`, `spec-judge-evidence.js` line 263), severity and claim included, so a minor the judge thinks is a major is in front of it. This change adds no new writer of severity.

### Edge cases

| Case | Result |
|---|---|
| New lens with minors only, below the cap | `churn` false, `new_lenses` names it, `parking_lenses` empty; `fix-and-rerun` |
| New lens with a major and a minor | Parks; the cause names it |
| Two new lenses, one with a major, one with minors only | Parks; the cause names only the lens with the major |
| New lens whose objection has a severity other than `blocker`, `major` or `minor` | The comparator reports it as parking (only `minor` lets a lens through). Through `faff spec-review round` it never gets this far: the verdict contract refuses an unknown severity first (`contract-defs-review.js` line 198). It reaches the comparator only through `faff spec-review-churn` on a record file |
| Minor-only new lens at the cap | Cap step; the yield does not apply; parks on the cap |
| Returning lens with a blocker | Unchanged: not new, no churn (`FAFF-1576`) |
| Automated L3 or L4, minor-only new lens | `fix-and-rerun`, not `judge` |
| Current round approve, needs-human, unavailable or plot-destined reject-approach | Returns before the churn step, as today |

### The accepted limit

In an automated run a minor-only new lens whose fix needs a design decision does not stop the loop. The agent fixes it within the run's appetite and the next round reviews the fix. In the recorded parks this happened once (`FAFF-1639` round 5: an infosec minor whose fix needed the operator's decision about italic criteria). The operator accepted this limit with the rule on 2 January 2027. Interactive prep is not affected in practice: the prep skill leaves architecture, scope and taste choices to the person (`faff-prep/SKILL.md` line 303), so the prep agent stops for that decision while the loop itself would continue. The same holds for a dispute of a ratified decision raised only as a minor: under this rule it does not stop the loop. No such stop exists in code today; a dedicated check is a possible later ticket, not filed.

### Failure modes

- **The failure:** a review in which each round brings a different minor-only new lens now runs on instead of stopping. **How you'd know:** `decision-<n>.json` records with `churn.new_lenses` non-empty and `churn.churn` false, ending in `spec-review loop cap reached`. **What it means:** proceed. The cap (5 rounds per window at `appetite: high`) bounds it, and the yield never applies while lenses keep appearing.

**Anti-pattern:** putting the severity test in `decideRound`. Why: the judge's bundle would then report churn the round ignored, the disagreement this change exists to prevent.

**Anti-pattern:** reading severity from earlier rounds. Why: the rule asks what the new lens raised now; earlier rounds only decide whether the lens is new.

## 5. Scenarios

```
Given a spec review directory whose round 1 holds two minor architectural objections
When faff spec-review round records a round 2 revise verdict with one minor architectural objection and one minor QA objection, in interactive mode at appetite high
Then the action is fix-and-rerun and the churn result reports churn false, new_lenses QA and parking_lenses empty
```

```
Given a spec review directory whose round 1 holds one minor QA objection
When faff spec-review round records a round 2 revise verdict with one minor architectural objection and one major infosec objection, in interactive mode at appetite high
Then the action is park with cause "spec-review churn detected — new objecting lens(es) since round 1: infosec"
```

```
Given a spec review directory whose round 1 holds one minor architectural objection, and a run directory whose ledger has level L3
When faff spec-review round records, in autonomous mode at appetite high with that run directory, a round 2 revise verdict with one minor QA objection
Then the action is fix-and-rerun
```

```
Given the same directory and run directory at level L3
When the round 2 revise verdict carries one blocker QA objection instead
Then the action is judge and the cause names QA
```

```holdout
Given a spec review directory whose round 1 holds one minor architectural objection
When faff spec-review round records a round 2 revise verdict with one minor architectural objection and one minor methodology objection at appetite low
Then the action is park with cause "spec-review loop cap reached — revise" and the churn result reports churn false with new_lenses methodology
```

```
Given round-1.json with one minor QA objection and round-2.json with one minor QA objection and one minor infosec objection
When faff spec-review-churn runs with --prev round-1.json --curr round-2.json
Then it exits 0 and prints churn false, new_lenses infosec, parking_lenses empty and reason "new objecting lens(es) since round 1 raised minor objections only: infosec"
```

## 6. DESIGN DECISION RATIONALE

**Which rule stops a review when a lens objects for the first time in the window?** Options: any new lens parks (today after `FAFF-1576`: 19 of 19 recorded first-time parks stop); a new lens parks only with a major or blocker (4 stop, all 3 major-bearing cases among them, and the cap stops the fourth); any major in the round parks (8 stop, some on majors from lenses the loop otherwise lets through); no churn stop (1 stops, and both disputes of ratified decisions pass).
**Chosen:** a new lens parks only with a major or blocker. (ratified: human, 2 January 2027)

**Where does the rule live?** Options: in `decideRound`, beside the cause; in the comparator that both the round and the judge's bundle read.
**Chosen:** the comparator. Placing it in `decideRound` would leave the judge's bundle reporting the old rule.

**How does the result say a new lens was let through?** Options: keep `churn` as "a new lens exists" and add a separate stop flag; make `churn` the stop flag and add `parking_lenses`.
**Chosen:** `churn` is the stop flag, with `parking_lenses` added and `new_lenses` kept. `churn` has always meant "this parks the review" to `decideRound` and to the judge's bundle, and the two existing readers of the field (`spec-review-round.ts` line 293, the bundle) need no second flag.

**Which severities let a new lens through?** Options: everything below blocker; minor only; minor only, with unknown values treated as minor.
**Chosen:** `minor` only; `major`, `blocker` and any unreadable value park. A major from a new lens was where a person was needed in the records, and an unreadable value is a plumbing fault that should not pass silently.

**How is the change shown to hold before merge?** Options: the eval sweep; a replay of the recorded parks with outcomes pinned; live preps.
**Chosen:** the replay test, over the recorded churn parks and the fixture corpus, with each case's outcome pinned. (ratified: human, 2 January 2027) The eval sweep has no case for this rule.

**How are the recorded parks stored as fixtures?** Options: full round records; records reduced to verdict, lens and severity.
**Chosen:** reduced records, as the existing corpus stores them (`test/fixtures/spec-review-round-corpus/FAFF-381/round-2.json`). The rule reads nothing else, none of the copied rounds is `unavailable` (so the outage skip needs no claim), and review text stays out of the repository.

**Does the convergence yield's churn test change?** **Chosen:** no. (ratified: human, 2 January 2027)

## 7. OPEN QUESTIONS AND ASSUMPTIONS

**Open questions:** none.

**Assumptions:**

- **Assumes:** `FAFF-1576` is built and on `origin/main`: `detectSpecReviewChurnInWindow`, `earlierLensSet`, a repeatable `--prev` on `faff spec-review-churn`, `decideRound` passing every in-window round, and `spec-judge-evidence.js` passing every in-window round. Check: `grep -n detectSpecReviewChurnInWindow plugin/skills/faff/bin/lib/spec-review-churn.js plugin/skills/faff/bin/lib/spec-review-round.ts`. If absent, do not start.
- **Assumes:** the recorded round records exist on the build machine under `/Users/shftwst/workspace/scratch/faff-session-f6540ebf/scratchpad/` at the paths in Appendix A. Check: each listed directory holds `round-<k>.json` for every round up to the last case's round. If any is missing, stop and report.

## 8. DONE

### From WHY

- [ ] A lens new to the window with minor objections only no longer parks the review: the first scenario gives `fix-and-rerun` with `churn` false, `new_lenses` QA and `parking_lenses` empty.
- [ ] A lens new to the window with a major or blocker still parks (interactive, automated L1 and L2) or goes to the judge (automated L3 and L4): the second and fourth scenarios, and a test in `test/spec-review-round.test.mjs` that runs the fourth scenario's input at level L4 as well.
- [ ] The two recorded disputes of a ratified decision (`FAFF-1570` round 2, `FAFF-1620` round 3) still park in the replay test.

### From WHAT

- [ ] `detectSpecReviewChurnInWindow` returns `parking_lenses` with `churn` equal to "`parking_lenses` is non-empty", and `parking_lenses` is a subset of `new_lenses`; `parkingLenses` is exported.
- [ ] The reason reads `new objecting lens(es) since <label>: <parking lenses>` when a lens parks and `new objecting lens(es) since <label> raised minor objections only: <new lenses>` when none does; the empty and no-new-lens texts are `FAFF-1576`'s.
- [ ] An objection from a new lens with a severity other than `blocker`, `major` or `minor` makes that lens a parking lens in the comparator's result; a test in `test/spec-review-churn.test.mjs` covers it.
- [ ] `faff spec-review-churn` prints `parking_lenses` in its output; the last scenario passes.

### From HOW

- [ ] `decideRound`'s churn park cause names `parking_lenses` only; a round with one parking lens and one minor-only new lens names only the parking lens; a test in `test/spec-review-round.test.mjs` covers it.
- [ ] A minor-only new lens at the cap parks with `spec-review loop cap reached — <verdict>` (the holdout scenario), and `spec-review-convergence.js` is unchanged.
- [ ] `faff spec-judge-evidence` over in-window rounds where round 2 adds a minor-only new lens reports `churn` equal to the round's, `parking_lenses` included; its degraded form carries `parking_lenses: []`; a test in `test/spec-judge-evidence.test.mjs` covers both.
- [ ] `spec-review-round.js` and `build-manifest.json` are rebuilt from the TypeScript with `npm run build` in `plugin/skills/faff`, and `faff regions check` passes.
- [ ] Every existing test whose expectation changes under the rule (a new lens with minors only that used to park) keeps a twin in the same file where the same lens raises a major and parks, so no coverage is lost.

### From HOW (replay test, the merge gate)

- [ ] `test/fixtures/spec-review-churn-parks/` holds one directory per source in Appendix A, with each `round-<k>.json` reduced to `verdict` and each objection's `lens` and `severity`, and a `cases.json` with the 30 rows of Appendix B. None of the copied rounds is an `unavailable` record, so no outage entry's claim is needed.
- [ ] Each fixture directory also holds, as `summary-<k>.json`, the `summary` object copied unchanged from the source `decision-<k>.json` (written by faff at the time, not by the reduction), and `cases.json` records the sha256 of every source `round-<k>.json` it was reduced from. A test asserts that each reduced `round-<k>.json` gives the same `max_severity`, `counts` and `lenses` as its `summary-<k>.json`, so a dropped objection, a changed severity or a wrong lens fails in the repository.
- [ ] A test in `test/spec-review-round.test.mjs` replays each row: it copies the rounds before the row's round, writes `window.json` and `cap-reset.json` for the row's window start in the shapes `--open-window` writes, runs `faff spec-review round` on the row's round at appetite high, and asserts the interactive action, the automated L3 action, `churn.new_lenses` and `churn.parking_lenses` in Appendix B.
- [ ] The existing corpus replay test passes, still sees a churn park, and pins `FAFF-1014` round 2 as a churn park naming architectural (its round 2 holds one major architectural objection after a round 1 of one minor QA objection) and `FAFF-1058` round 2 and `FAFF-1112` round 3 as no churn with a minor-only new lens.

### Documentation

- [ ] The `spec-review-churn` row in `docs/guide/cli.md` says a new lens stops the review only with a major or blocker, and that `churn` is true only then while `new_lenses` lists every new lens and `parking_lenses` the ones that stop it.
- [ ] The header comment of `spec-review-churn.js` states the rule.

### Integration smoke test

```
1. Copy test/fixtures/spec-review-churn-parks/FAFF-1622/round-1.json and round-2.json into an empty directory
2. Move round-2.json out of that directory and wrap it in a faff-contract:spec-review-verdict block
3. Run faff spec-review round --issue FAFF-9001 --dir <dir> --verdict-file <block> --mode interactive --occupant single-pass --appetite high --json
4. Expect action fix-and-rerun, churn.new_lenses QA, churn.parking_lenses empty
```

The reduced fixture is a valid verdict: `spec-review-verdict.schema.json` makes every objection field other than `lens` and `severity` optional (its `FAFF-935` note), and the existing corpus replay already feeds such records to `faff spec-review round`.

## Appendix A. Sources of the recorded parks

All under `/Users/shftwst/workspace/scratch/faff-session-f6540ebf/scratchpad/`, each `<source>/.faff/spec-review/FAFF-<n>/`.

| Ticket | Source | Rounds to copy |
|---|---|---|
| `FAFF-1545` | `build/faff` | 1 to 8 |
| `FAFF-1559` | `build/faff` | 1 to 12 |
| `FAFF-1570` | `baseline/prep-1570` | 1 to 2 |
| `FAFF-1575` | `build2/faff` | 1 to 13 |
| `FAFF-1608` | `baseline/prep-1608` | 1 to 5 |
| `FAFF-1615` | `baseline/prep-1615` | 1 to 3 |
| `FAFF-1616` | `baseline/prep-1616` | 1 to 6 |
| `FAFF-1617` | `baseline/prep-1617` | 1 to 6 |
| `FAFF-1620` | `baseline/prep-1620` | 1 to 5 |
| `FAFF-1622` | `baseline/prep-1622` | 1 to 2 |
| `FAFF-1623` | `baseline/prep-1623` | 1 to 5 |
| `FAFF-1624` | `baseline/prep-1624` | 1 to 7 |
| `FAFF-1630` | `baseline/prep-1630` | 1 to 10 |
| `FAFF-1635` | `baseline/prep-1635` | 1 to 3 |
| `FAFF-1639` | `baseline/prep-1639` | 1 to 5 |

## Appendix B. Pinned outcomes

Window start and cap start are taken from each round's recorded `decision-<n>.json`. Every row ran at appetite high (cap 5). "Park" is the interactive action; the automated L3 action is `judge` on every park row, churn or cap alike, because both causes go through the same would-park path (`wouldPark`, `spec-review-round.ts` line 262), and the same as the interactive action otherwise. In every row the recorded `cap.from_round` equals the window start, so the replay writes the same round number to `window.json` and `cap-reset.json`. `FAFF-1630` round 9 was ratified; it is copied with the other rounds and raised architectural objections only, so it adds no lens to the union that round 10 (infosec) repeats.

| Ticket | Round | Window start | New lenses | Parking lenses | Action |
|---|---|---|---|---|---|
| `FAFF-1545` | 2 | 1 | methodology | methodology | park (churn) |
| `FAFF-1545` | 5 | 3 | methodology | none | fix-and-rerun |
| `FAFF-1545` | 8 | 7 | QA | none | fix-and-rerun |
| `FAFF-1559` | 3 | 1 | none | none | fix-and-rerun |
| `FAFF-1559` | 8 | 4 | none | none | park (cap) |
| `FAFF-1559` | 12 | 11 | infosec | none | fix-and-rerun |
| `FAFF-1570` | 2 | 1 | architectural, infosec | infosec | park (churn) |
| `FAFF-1575` | 9 | 6 | none | none | fix-and-rerun |
| `FAFF-1575` | 11 | 10 | infosec | none | fix-and-rerun |
| `FAFF-1575` | 13 | 12 | infosec | none | fix-and-rerun |
| `FAFF-1608` | 5 | 1 | infosec | none | park (cap) |
| `FAFF-1615` | 3 | 1 | QA, methodology | none | fix-and-rerun |
| `FAFF-1616` | 4 | 1 | none | none | fix-and-rerun |
| `FAFF-1616` | 6 | 5 | infosec | none | fix-and-rerun |
| `FAFF-1617` | 2 | 1 | infosec | none | fix-and-rerun |
| `FAFF-1617` | 6 | 3 | none | none | fix-and-rerun |
| `FAFF-1620` | 3 | 1 | architectural, infosec | infosec | park (churn) |
| `FAFF-1620` | 5 | 4 | architectural | none | fix-and-rerun |
| `FAFF-1622` | 2 | 1 | QA | none | fix-and-rerun |
| `FAFF-1623` | 2 | 1 | QA | none | fix-and-rerun |
| `FAFF-1623` | 5 | 3 | none | none | fix-and-rerun |
| `FAFF-1624` | 2 | 1 | QA | none | fix-and-rerun |
| `FAFF-1624` | 5 | 3 | none | none | fix-and-rerun |
| `FAFF-1624` | 7 | 6 | QA | none | fix-and-rerun |
| `FAFF-1630` | 3 | 1 | none | none | fix-and-rerun |
| `FAFF-1630` | 7 | 4 | none | none | fix-and-rerun |
| `FAFF-1630` | 10 | 8 | infosec | none | fix-and-rerun |
| `FAFF-1635` | 3 | 1 | none | none | fix-and-rerun |
| `FAFF-1639` | 3 | 1 | none | none | fix-and-rerun |
| `FAFF-1639` | 5 | 4 | QA, infosec | none | fix-and-rerun |

The 11 rows with no new lens are `FAFF-1576`'s case; they pin that this change leaves them as `FAFF-1576` decides them.

## Methodology critique

Lens: agile delivery (`issue-critique`).

- **Size:** one deliverable of about one day: one pure function and a changed field in the churn comparator, one cause argument in `decideRound` with its rebuilt emit, one field in the judge bundle's degraded form, a fixture directory with its replay test, and two lines of text. No split is needed.
- **Workstream fit:** the change serves the operator's aim that a review sees the text that is built and that stops carry a decision. The ticket is in project P-FAFF-106 "Agentic delivery is defensible under a strict quality system", the quality-system workstream it serves.
- **Dependencies:** blocked by `FAFF-1576`, which changes the same comparator and the same churn step; the tracker link exists. Open pull requests 1673, 1699, 1732 and 1736 edit other rows of `docs/guide/cli.md`; none touches the comparator, `decideRound` or the judge bundle.
- **Value and risk:** on the recorded parks, 15 of the 19 first-time stops become ordinary rounds; the 3 with a major from the new lens still stop, and the cap stops the fourth. The accepted limit (a first-time minor needing a design decision, once in the records) is stated in the spec.
- **De-risking:** the replay test pins the outcome of all 30 recorded churn parks, so the rule is checked on the cases that motivated it before merge.

```faff-contract:spec-readiness
{"confidence": "high", "decisions": [{"marker": "chosen"}, {"marker": "chosen"}, {"marker": "chosen"}, {"marker": "chosen"}, {"marker": "chosen"}, {"marker": "chosen"}, {"marker": "chosen"}, {"marker": "assumes"}, {"marker": "assumes"}], "self_review": [{"severity": "major", "disposition": "fixed", "disposition_rationale": "Checked that the convergence yield stays unchanged when the comparator changes: spec-review-convergence.js computes no_churn from lensSet over consecutive rounds and never calls detectSpecReviewChurn, so changing the comparator cannot alter the yield; the spec names this in its reference table and a DONE item keeps the file unchanged."}, {"severity": "minor", "disposition": "fixed", "disposition_rationale": "The WHY count said 14 of 16 minor-only parks needed no person; rechecked against the dispositions and admissions: 13 had no decision in the new lens's points, one is open, two needed a person."}, {"severity": "minor", "disposition": "fixed", "disposition_rationale": "The holdout at the cap was rechecked against capUsed and the convergence yield: at appetite low (cap 1) round 2 reaches the cap, counts 1 then 2 do not fall and the new lens breaks no_churn, so the cause is the cap cause."}, {"severity": "minor", "disposition": "fixed", "disposition_rationale": "Appendix B outcomes were computed by a script that applies FAFF-1576's window union and this rule to the recorded round and decision files (cap from cap.from_round, appetite high, convergence as spec-review-convergence.js computes it), not copied from the recorded actions."}]}
```

confidence: high
build-tier: complex
admissibility: admissible
spec-review: approve
