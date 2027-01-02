# Spec: faff pr open refuses a review pass that carries no record of its rounds

> Spec: faffter-dark-nlspec · 2027-01-01 · interactive · claude-code/unknown · faff 0.49.0 · confidence: high. Full spec on Linear FAFF-1570.

Issue: FAFF-1570, "faff pr open accepts a review pass that carries no record of its rounds". This spec is for the builder and for the people who review the change. It is a bug fix, expected to take under a day.

## 1. Why

`faff pr open` checks the code review before it commits, pushes or opens anything. It reads `<run-dir>/<ISSUE>/review-verdict.json` through `readReviewVerdict(runDir, issue, { forPublication: true })` in `plugin/skills/faff/bin/lib/merge-gate-floor.js`. That read replays the recorded review rounds only when the file says `round_history: "recorded"`. For any other value, or no value, it skips the replay and judges the file on its own, so a file that a person or an agent wrote by hand with `signal: "pass"` reads as `pass`.

Problem: the refusal text in `pr-open.ts` says a pass "must satisfy the final review contract and match the recorded rounds or judge admission", but nothing enforces that for a file that does not claim recorded rounds. A hand-written pass marked `"terminal-only"` opens a pull request today, even with a failing review round on disk; a pass with no `round_history` or an unknown value is stopped only later, by the anchor schema check, with exit 3 and a cause that blames a build-evidence defect. This change makes the publication read accept a pass only when faff's own writers can be shown to have produced it, and refuses everything else at the review check with a reason that names the missing record.

**Design principles**

- **Only faff's two writers decide what a pass is backed by.** `prepareCollatedReview` in `evidence.js` stamps `"recorded"`, and `anchoredTerminalReview` stamps `"terminal-only"` (written only by `writeTerminalReviewVerdict`, the `--terminal-only` manual recovery writer). The publication read must check the trace each writer leaves, not the label in the file.
- **The terminal-only writer already leaves a trace.** `writeTerminalReviewVerdict` refuses when any round file exists under `review-rounds/`, and it appends an `evidence-terminal-only` event for the issue to the run's `events.jsonl` before it writes the file. The event's comment in `governance-profile.js` says it exists "so a file edit alone cannot hide the missing history". No reader checks it today; this change is the first.
- **The landing read stays as it is.** Callers that pass no options (`land`, `merge-gate`, `merge-gate-local`, `governance-check`) read historical anchors, 388 of which hold a pass with no `round_history`. The comment in `readReviewVerdict` says keeping those reads intact is deliberate.
- **No new skill prose.** The fix is in library code and tests only.

**Reference context**

| System | Language | Relevance |
|---|---|---|
| `plugin/skills/faff/bin/lib/merge-gate-floor.js`, `readReviewVerdict` | JavaScript | The publication read this change tightens |
| `plugin/skills/faff/bin/lib/evidence.js`, `recordedPassSource`, `prepareCollatedReview`, `anchoredTerminalReview`, `terminalReviewRefusal`, `writeTerminalReviewVerdict`, `TERMINAL_ONLY_WRITER` | JavaScript | The two writers and the round-file test the terminal-only writer applies |
| `plugin/skills/faff/bin/lib/events.js`, `parseJsonlEntries` | JavaScript | Existing parser for `events.jsonl` lines |
| `plugin/skills/faff/bin/lib/human-only-acs.js`, `lastStampSha` | JavaScript | Existing example of reading an issue-scoped writer event from `events.jsonl` |
| `plugin/skills/faff/bin/lib/pr-open.ts` (emit `pr-open.js`) | TypeScript | The only caller that passes `forPublication: true`; refuses anything but `pass` |
| `plugin/skills/faff/contracts/evidence-v0.4/schema/review-verdict-anchored.schema.json` | JSON Schema | Requires `round_history`, enum `recorded` or `terminal-only`; today's late, misleading stop |

**Scope:** one function's publication branch in `merge-gate-floor.js`, a small helper if the builder wants one, and tests under `test/`.

**Answers to the ticket's two open questions**

- No supported producer still writes a pass with no `round_history`. The only writers of `review-verdict.json` in `bin/lib` are `prepareCollatedReview` (always `"recorded"`) and `anchoredTerminalReview` (always `"terminal-only"`); the other writes are selftest fixtures in `events.js`. The 388 committed anchors with no `round_history` are historical and read only by the landing read, which this change leaves alone. So a flat refusal at publication needs no extra route for a live producer.
- The writers are already the only places that stamp `round_history`. Rather than add a new stamping point, this change makes the publication read check the trace those writers leave, so a stamp written by hand is not enough.

## 2. Out of scope

- **The landing read** (`readReviewVerdict` with no options, used by `land`, `merge-gate`, `merge-gate-local`, `governance-check`). Historical anchors depend on it. A later issue would extend `readReviewVerdict`'s non-publication branch.
- **FAFF-1515** (faff pr open refuses a genuine review pass when a secret was redacted in the verdict but not in the round files, or when the round files are gone). It concerns the `"recorded"` replay in `recordedPassSource`, which this change leaves as it is.
- **FAFF-1516** (no test catches four one-line changes to the review evidence collation and the pr open refusal). Its own tests extend `test/evidence-review-rounds.test.mjs` and `test/pr-open.test.mjs`.
- **FAFF-1500** (a code review cannot pass with an open finding or a serious risk that only the builder accepted), draft pull request 1699. It rewrites `readReviewVerdict` into `readReviewState` but keeps the `round_history === "recorded"` condition, so it does not fix this defect. It rebases over this change (see the base decision in section 3). The order is carried by the tracker's blocking link from this ticket to that one.
- **Checking the hash chain of `events.jsonl` in this read.** The read accepts any parseable event line that matches; it does not consult the chain. When round files exist the result is `unrecorded` before the event is read, so a forged event cannot publish over recorded rounds. What remains is a forged event in a run dir with no round files, and a person able to write the run directory could produce the same state by running the terminal-only writer. So this read aims to stop a hand-written file, not a deliberate forgery of the event log. The anchor step that `faff pr open` runs later verifies the chain. A later issue would extend the helper this change adds.
- **The refusal text in `pr-open.ts`.** Not changed (see the naming decision in section 3).
- **Changing either writer.** `writeTerminalReviewVerdict` and `prepareCollatedReview` already stamp and trace correctly.

## 3. What

### Vocabulary

| Term | Meaning |
|---|---|
| publication read | `readReviewVerdict(runDir, issue, { forPublication: true })`, called only by `faff pr open` |
| landing read | `readReviewVerdict(runDir, issue)` with no options |
| round files | files under `<run-dir>/<ISSUE>/review-rounds/` whose names match `round-*.json`, the same test `terminalReviewRefusal` applies |
| terminal-only event | an `events.jsonl` record with `type: "evidence-terminal-only"`, whose `issue` and `data.issue` name this issue (case-insensitive, as `lastStampSha` compares), and whose `data.writer` equals `TERMINAL_ONLY_WRITER` (`"faff evidence write review-verdict --terminal-only"`) |
| backed pass | a pass the publication read accepts as coming from one of faff's two writers |

### Types

```
ENUM PublicationReviewResult:          # what the publication read returns
  pass | fail | needs-human | unavailable | missing   # unchanged meanings
  unrecorded                            # NEW: a pass whose rounds are not recorded

RECORD TerminalOnlyEvent:               # one line of <run-dir>/events.jsonl, written by appendEventRecord
  type: "evidence-terminal-only"
  issue: String                         # equals this issue, case-insensitive
  data:
    issue: String                       # equals this issue, case-insensitive
    writer: "faff evidence write review-verdict --terminal-only"
```

`events.jsonl` lives at the run directory root, next to the issue folder (`writeTerminalReviewVerdict` appends to `path.dirname(issueDir)`).

### Interface

`readReviewVerdict(runDir, issue, { forPublication })` keeps its signature and stays a plain string return. With `forPublication` false nothing changes. With `forPublication` true it may now also return `unrecorded`.

### Design decisions

**How a terminal-only pass is treated at publication.** Options: accept it only when the terminal-only event is present and no round files exist (recommended); refuse every terminal-only pass at publication, so manual recovery could never open a pull request through `faff pr open`; or return `needs-human` so a person looks at every terminal-only pass. The recommendation matches the writer's documented purpose (`evidence-documents.md`: `--terminal-only` is for manual recovery of a run dir with no recorded rounds) and the 14 committed terminal-only anchors, all of which carry the event. This is a policy choice about manual recovery, so it is the operator's.

**Chosen:** accept a terminal-only pass at publication only when the run's `events.jsonl` holds the writer's own `evidence-terminal-only` event for this issue and no round files exist; refuse anything else. Decided by the operator on 30 December 2026 (ratified: human). Ratified again by the operator on 1 January 2027 against the round 2 infosec objection that the event line can be forged: round files give `unrecorded` before the event is read, and a forged event with no round files is a state the writer itself can produce (ratified: human). Under the alternatives, refusing every terminal-only pass would have made control case G a refusal and the pr-open CLI fixture record a round; sending each to a person would have returned `needs-human`, which `faff pr open` refuses the same way.

**How the refusal names its cause.** Options: return a new word, `unrecorded`, so the existing `pr-open.ts` text reads "review verdict is unrecorded. A pass must satisfy the final review contract and match the recorded rounds or judge admission."; or return `missing` and edit the `pr-open.ts` text, which means rebuilding and committing `pr-open.js` and `build-manifest.json`. Every caller that passes `forPublication: true` is `pr-open.ts` (and its emit), and it only compares the result with `"pass"`; the landing callers never see the new word. Returning `missing` would also make an unrecorded pass indistinguishable from a deleted file.

**Chosen:** return `unrecorded`. It follows the existing pattern of short result words interpolated into the refusal, needs no TypeScript rebuild, and the cause is distinct from `missing`. Under the alternative the builder edits `pr-open.ts`, rebuilds its emit and manifest, and the new unit tests expect `missing`.

**Which base to build on.** Options: main, with pull request 1699 rebasing over a small conflict in `readReviewVerdict` and its one CLI test that hand-writes a terminal-only verdict; or on top of 1699. Pull request 1699 is a draft held behind the eval sweep because it changes autonomous posture; this change is a correctness fix in library code, which is not in that class, so stacking it would hold a bug fix behind an unrelated gate.

**Chosen:** build on main. Under the alternative the change waits for 1699 to merge, and the edit goes into `readReviewState` instead of `readReviewVerdict` with the same pseudocode.

## 4. How

### Approach

The publication read gets one new gate, placed before today's replay and contract check, that decides whether a `pass` is backed. The landing read skips the gate entirely.

```
PROCEDURE readReviewVerdict(runDir, issue, forPublication):
  1. Read and parse <runDir>/<issue>/review-verdict.json
     IF unreadable or not JSON: RETURN missing            # unchanged
  2. IF forPublication AND block.signal == "pass":
     a. IF block.round_history == "recorded":
          replay through recordedPassSource as today      # unchanged; Appendix A case E stays missing
     b. ELSE IF block.round_history == "terminal-only":
          IF round files exist for the issue: RETURN unrecorded
          IF the review-rounds folder cannot be listed: RETURN unrecorded
          IF no terminal-only event for the issue in <runDir>/events.jsonl: RETURN unrecorded
          continue to step 3 with the block as written
     c. ELSE (absent, null, or any other value, including different case such as "Recorded"):
          RETURN unrecorded
  3. Contract check and conformance exactly as today (contractReviewVerdict at
     publication, computeReviewVerdict for landing); a nonconformant pass stays needs-human
```

```
PROCEDURE hasTerminalOnlyEvent(runDir, issue):
  1. Read <runDir>/events.jsonl as text
     IF absent or unreadable: RETURN false
  2. Parse lines, ignoring blank and unparseable lines   # ignoring a bad line can only remove an event
  3. RETURN true IF any record has
       type == "evidence-terminal-only"
       AND record.issue equals issue (case-insensitive)
       AND record.data.issue equals issue (case-insensitive)
       AND record.data.writer == TERMINAL_ONLY_WRITER
     ELSE false
```

The round-file test is the same one `terminalReviewRefusal` uses: list `review-rounds/` and look for names matching `round-*.json`; a missing folder means no round files; any other listing error counts as rounds present. Sharing one helper between the writer and the reader is fine but not required.

`pr-open` needs no change: step 4 of `runPrOpen` refuses any result other than `pass` with exit 1, token `refused`, cause `review-not-pass`, before the ADR check, the anchor commit, the push and `gh pr create`.

**Anti-pattern:** checking `round_history` alone, or accepting `"terminal-only"` on the label. Why: case D in Appendix A is a hand-written `"terminal-only"` label, and it opens a pull request today.

**Anti-pattern:** moving the gate into `contractReviewVerdict` or `computeReviewVerdict`. Why: the landing read uses `computeReviewVerdict`, and 388 historical anchors with no `round_history` would stop reading as `pass`.

**Anti-pattern:** stamping or rewriting `round_history` anywhere new. Why: the two writers are the only stampers; a third would weaken the trace this check relies on.

### Edge cases

| Input at publication | Result |
|---|---|
| pass, no `round_history`, with or without round files | `unrecorded` |
| pass, `round_history` any value other than `recorded` or `terminal-only` (including `null`, `"Recorded"`, `"bogus"`) | `unrecorded` |
| pass, `terminal-only`, no event | `unrecorded` |
| pass, `terminal-only`, event present, round files present (rounds recorded after the recovery write) | `unrecorded` |
| pass, `terminal-only`, event for a different issue only | `unrecorded` |
| pass, `terminal-only`, event present, no round files, contract conformant | `pass` |
| pass, `terminal-only`, event present, no round files, nonconformant | `needs-human` (unchanged) |
| pass, `recorded` | replay as today (`pass`, `missing`, or the replayed terminal round's result) |
| signal `fail`, `needs-human` or `unavailable`, any `round_history` | unchanged |
| unreadable or non-JSON file | `missing` (unchanged) |
| no `events.jsonl` in the run dir | treated as no event |

All of these are terminal refusals for `faff pr open`; none is retryable without fixing the evidence (recording the rounds and collating, or running the terminal-only writer on a run dir with no rounds).

## Scenarios

```
Given a run dir whose review-verdict.json is a pass with no round_history and no round files
When faff pr open runs for that issue
Then it exits 1 with token refused and cause review-not-pass
And the blocker reads "review verdict is unrecorded. A pass must satisfy the final review contract and match the recorded rounds or judge admission."
And the feature branch has no new anchor commit, origin is unchanged and gh pr create is not called
```

```
Given a run dir whose review-verdict.json is a pass with round_history "bogus"
When faff pr open runs for that issue
Then it exits 1 with token refused and cause review-not-pass
And nothing is committed, pushed or opened
```

```
Given a run dir whose review-verdict.json is a pass with no round_history and a round-1 file recording an unresolved failing finding
When faff pr open runs for that issue
Then it exits 1 with token refused and cause review-not-pass
And nothing is committed, pushed or opened
```

```
Given a run dir whose review-verdict.json was written by hand as a pass with round_history "terminal-only" and events.jsonl holds no evidence-terminal-only event
When faff pr open runs for that issue
Then it exits 1 with token refused and cause review-not-pass
And nothing is committed, pushed or opened
```

```
Given a hand-written terminal-only pass as above and a round-1 file recording an unresolved failing finding
When faff pr open runs for that issue
Then it exits 1 with token refused and cause review-not-pass
And nothing is committed, pushed or opened
```

```holdout
Given a run dir whose review-verdict.json is a pass with round_history "Recorded" (capital R) and a valid recorded pass round on disk
When faff pr open runs for that issue
Then it exits 1 with token refused and cause review-not-pass
And gh pr create is not called
```

```holdout
Given a run dir with no round files where faff evidence write review-verdict --terminal-only wrote a pass, and a round-1 file is then added under review-rounds/
When faff pr open runs for that issue
Then it exits 1 with token refused and cause review-not-pass
And gh pr create is not called
```

```
Given a run dir whose review-verdict.json is a pass with round_history "recorded" and no round files
When faff pr open runs for that issue
Then it exits 1 with token refused, cause review-not-pass and a blocker that starts "review verdict is missing."
```

```
Given a run dir where faff graft settle-review --round 1 recorded and collated a passing review
When faff pr open runs for that issue
Then it exits 0 with token opened and gh pr create is called once
```

```
Given a run dir with no round files where faff evidence write review-verdict --terminal-only wrote a passing verdict
When faff pr open runs for that issue
Then it exits 0 with token opened and gh pr create is called once
```

```
Given three run dirs holding a pass with no round_history, a pass with round_history "bogus" and a hand-written terminal-only pass with no event
When the landing read runs (readReviewVerdict with no options)
Then it returns pass for each of them, as it does on main today
```

## 5. Design decision rationale

**How should a terminal-only pass be treated at publication?**
- Accept with the event and no round files: keeps the documented manual-recovery route working and is backed by the writer's existing trace. Risk: trusts an event line that a determined person could forge.
- Refuse every terminal-only pass: simplest and strictest, but removes the only route to publish after a run whose rounds were never recorded, which `evidence-documents.md` says the writer exists for.
- Send to a person (`needs-human`): keeps a human in the loop for every recovery, but `pr-open` refuses `needs-human` the same way it refuses anything else, so in practice it matches "refuse every one" with a different word.

Outcome: accept with the event and no round files, decided by the operator on 30 December 2026 (section 3).

**How should the refusal name its cause?**
- `unrecorded`: distinct cause, no TypeScript rebuild, reads naturally in the existing sentence.
- `missing` with new text in `pr-open.ts`: one fewer word in the result set, but merges two causes and needs a rebuilt emit and manifest.

Outcome: `unrecorded` (section 3), because the only publication caller compares with `"pass"` and the sentence already reads correctly.

**Which base?**
- Main: small, independent fix; pull request 1699 takes a small rebase.
- On 1699: avoids the rebase, but holds a bug fix behind the eval sweep that gates 1699.

Outcome: main (section 3). Premise dated 30 December 2026: pull request 1699 is a draft held behind the eval sweep.

## 6. Open questions and assumptions

### Open questions

None. The one open question, how a terminal-only pass is treated at publication, was decided by the operator on 30 December 2026 and is recorded in section 3.

### Assumptions

**Assumes:** `faff pr open` runs the review check (step 4 of `runPrOpen` in `pr-open.ts`) before the ADR check, the anchor commit, the push and `gh pr create`. Check: read `runPrOpen` before starting; case E in Appendix A (refused with nothing committed or pushed) already shows it on f1151d07.

**Assumes:** `events.jsonl` at the run directory root is where `writeTerminalReviewVerdict` appends the event. Check: `writeTerminalReviewVerdict` appends to `path.dirname(issueDir)`; the pr-open CLI test "review evidence with a rejected pass cannot reach the anchor, push or PR" runs that writer against a minted run dir.

## Already shipped against this surface

- FAFF-1268 (Done): record every code-review round and collate it into `review-verdict.json`. Added `review-rounds/round-<n>.json` and the `"recorded"` collation.
- FAFF-1277 (Done): verdict files carry `schema_version` in the v0.3 shape. Added the `--terminal-only` writer, its `"terminal-only"` stamp and the `evidence-terminal-only` event.
- Pull request 1613 (merged 27 December 2026): verify the final review or judge decision before publication. Added the `"recorded"` replay through `recordedPassSource` and the `forPublication` option this change extends.

## 7. Done

### From why
- [ ] At publication, a `pass` whose `round_history` is absent or is any value other than `recorded` or `terminal-only` reads as `unrecorded`, and `faff pr open` refuses it with exit 1, token `refused`, cause `review-not-pass`, before any commit, push or `gh pr create`.
- [ ] At publication, a `terminal-only` pass reads as `pass` (subject to the unchanged contract check) only when the run's `events.jsonl` holds a terminal-only event for the issue and no round files exist; otherwise it reads as `unrecorded`.
- [ ] The landing read returns the same value as on main for every input in the edge-case table.

### From what
- [ ] `readReviewVerdict` keeps its signature; `unrecorded` is the only new value, and only the publication read returns it.
- [ ] The terminal-only event match requires `type`, `issue`, `data.issue` and `data.writer` as defined in the vocabulary table; an event for another issue or with another writer does not count.
- [ ] `pr-open.ts`, `pr-open.js` and `build-manifest.json` are unchanged.

### From how
- [ ] The round-file test at publication matches the one `terminalReviewRefusal` applies (names matching `round-*.json`; a missing folder is no rounds; any other listing error counts as rounds present).
- [ ] An absent or unreadable `events.jsonl` counts as no event.
- [ ] Every repro case in Appendix A ends with the result in its "after this change" column: the five unbacked passes are refused at the review check with no anchor commit, no push and no `gh pr create`; the hand-written "recorded" pass with no rounds still reads `missing`; the two passes written by faff's own writers still open a pull request.
- [ ] No skill prose (`SKILL.md` or references) changes.

### Tests
- [ ] A test in `test/`, run under `node --test`, asserts the publication read returns `unrecorded` for a pass with no `round_history`, and the landing read still returns `pass` for it.
- [ ] A test in `test/`, run under `node --test`, asserts the publication read returns `unrecorded` for a pass with `round_history` set to a value other than `"recorded"` (at least `"bogus"` and a hand-written `"terminal-only"` with no event), and for a terminal-only pass with the event but with a round file present.
- [ ] A CLI-level test in `test/pr-open.test.mjs` runs the real `faff pr open` against a hand-written terminal-only pass with no event and asserts exit 1, cause `review-not-pass`, a blocker containing `unrecorded`, origin unchanged and no `gh pr create` call.
- [ ] The existing test "publication checks the pass without reclassifying an archived review" in `test/evidence-review-rounds.test.mjs` keeps every case and expected value it has today, with each verdict written as a terminal-only pass backed by a terminal-only event in the fixture's `events.jsonl`, so it still covers the publication contract check (pass, missing and needs-human cases) and the landing read.
- [ ] The `cliFixture` in `test/pr-open.test.mjs` backs its passing verdict, and every CLI-level test that opened a pull request on main still opens one, while tests that expect a refusal or a park still get the same token and cause. The default fixture writes its pass through the `--terminal-only` writer, because the test "review evidence with a rejected pass cannot reach the anchor, push or PR" runs that writer over the fixture's verdict and the writer refuses once round files exist. The `emptyEvents` variant backs its pass with a recorded and collated round instead, because emptying `events.jsonl` removes the terminal-only event; "an empty events.jsonl parks as anchor-genesis-invalid" still exits 3 with that cause.
- [ ] A test asserts that a pass written by `faff evidence write review-verdict --terminal-only` on a run dir with no rounds still reads `pass` at publication, and one collated from a recorded passing round still reads `pass`.
- [ ] `node --test test/evidence-review-rounds.test.mjs test/pr-open.test.mjs` passes, and no other test file that passed on main fails.

### Integration smoke test

```
1. Mint a run dir with faff run-ledger init-interactive on a feature branch with a bare origin and a stub gh
2. Record one passing round with faff evidence record-review-round and collate with faff evidence write review-verdict
3. Run faff pr open: expect exit 0, token opened, one gh pr create call
4. In a second run dir, hand-write a pass with round_history "terminal-only" and no event
5. Run faff pr open: expect exit 1, cause review-not-pass, blocker containing "unrecorded", no gh pr create call
```

## Appendix A. The repro cases

Run on f1151d07 with the real CLI, a local bare remote and a stub `gh`.

| Case | Verdict file and run dir | `faff pr open` on main | After this change |
|---|---|---|---|
| A | pass, no `round_history`, no round files | exit 3, needs-human, cause `anchor-schema-refused`, nothing committed or pushed | exit 1, refused, `review-not-pass`, blocker says `unrecorded` |
| B | pass, `round_history` "bogus" | as case A | as case A |
| C | pass, no `round_history`, a round file recording a failing finding | as case A | as case A |
| D | pass, "terminal-only" written by hand, no event | exit 0, opened, pushed, `gh pr create` called | as case A |
| D2 | as case D, with a round file recording a failing finding | exit 0, opened | as case A |
| E | pass, "recorded" written by hand, no round files | exit 1, refused, blocker says `missing` | unchanged |
| F | pass written by `faff graft settle-review --round 1` | exit 0, opened | unchanged |
| G | pass written by `faff evidence write review-verdict --terminal-only` | exit 0, opened | unchanged |

> Revised on 2026-12-30: the operator decided the terminal-only question (accept with the writer's event and no round files); confidence raised to high.
>
> Revised on 2027-01-01: the operator ratified the terminal-only decision against the round 2 infosec objection; the out-of-scope line on the hash chain states the real residual; the order against pull request 1699 is carried by a blocking link.

## Methodology critique

Methodology: faffter-dark-methodology-agile-delivery

Checked against the tree at f1151d07: `pr-open.ts` and its emit are the only callers that pass `forPublication: true`; the judge-admitted writer goes through `prepareCollatedReview` and stamps `"recorded"`, so the "two writers" claim holds; `bundle-recover.js` restores `events.jsonl` along with `review-verdict.json`, so a recovered terminal-only pass keeps its event.

### Sizing

The ticket is the right size. The code change is one branch in `readReviewVerdict` plus a small event-reading helper. Most of the work, and most of the risk, is in the test fixtures: the default `cliFixture` in `test/pr-open.test.mjs` switches to the terminal-only writer, and its `emptyEvents` variant switches to a recorded round. That fits inside one to three days. Nothing in it would ship on its own, so there is no split to make. FAFF-1516 (no test catches four one-line changes to the review evidence collation and the `faff pr open` refusal) touches the same test files but does not have to ship with this ticket, so it stays separate.

### Workstream fit

FAFF-1570 has no project. The outcome it serves, "a pull request opens only on a review pass faff can show it produced", is the outcome of the strict quality-system project (P-FAFF-106, "Agentic delivery is defensible under a strict quality system"), which already holds FAFF-1500 (a code review cannot pass with an open finding or a serious risk that only the builder accepted). Left in project-less Backlog, the ticket has no order relative to FAFF-1500, which rewrites the same function. Recommended: put FAFF-1570 in P-FAFF-106. That is the operator's call.

### Implicit dependencies

No blocker links are missing. The dependencies are about order:

- FAFF-1500, draft pull request 1699, rewrites `readReviewVerdict` into `readReviewState` and keeps the bare `round_history === "recorded"` condition. Building this fix on main and having 1699 rebase is sound: holding a correctness fix behind the eval sweep that gates 1699 would delay it for an unrelated reason. The risk is that the rebase drops the new check without anyone noticing; the new CLI tests in `test/pr-open.test.mjs` catch that only if 1699 runs them after the rebase. Recommended: a "related to" link between FAFF-1570 and FAFF-1500, and a note on FAFF-1500 that the publication branch of `readReviewState` must keep the new check.
- FAFF-1516: if it lands second, any fixture it writes as a hand-written pass will be refused at publication; if it lands first, its fixtures need rewriting. Recommended order: FAFF-1570 first, with a note on FAFF-1516 that its pass fixtures must come from faff's own writers.
- FAFF-1515 (faff pr open refuses a genuine review pass when a secret was redacted in the verdict but not in the round files, or when the round files are gone) changes the `"recorded"` replay, which this change leaves alone. They meet only in the same function, so a merge conflict is the most to expect.

### Risk and need for a spike

No spike is needed: Appendix A shows all the cases run on the real CLI. Two risks remain:

- (Decided by the operator on 30 December 2026: accept with the event and no round files.) The open choice about terminal-only passes needs a decision before the build. It changes control case G, its scenario and the `pr-open` fixture strategy, so starting before it is decided may mean redoing test work. The recommended option is the smallest change in behaviour, since it keeps the documented manual-recovery route.
- Runs that hand-write a verdict will now be refused. The graft skill already says "never hand-write it", so this enforces an existing rule in code and is not a change in autonomous behaviour of the kind the eval sweep holds back. Before merge, check whether the daily end-to-end suite (branch `test/e2e-suite`, not in this tree) has any fixture or scorer that hand-writes `review-verdict.json`.

### Suggested action

Ready once the operator answers the terminal-only question. Before promoting: get that answer; move FAFF-1570 into P-FAFF-106 if the operator agrees; link it as related to FAFF-1500 with a note about the rebase; note on FAFF-1516 that FAFF-1570 lands first. Nothing needs splitting or merging.

confidence: high
build-tier: complex
admissibility: admissible
spec-review: approve

```faff-contract:spec-readiness
{"confidence": "high", "decisions": [{"marker": "chosen"}, {"marker": "chosen"}, {"marker": "chosen"}, {"marker": "assumes"}, {"marker": "assumes"}], "self_review": [{"severity": "major", "disposition": "fixed", "disposition_rationale": "Backing the pr-open cliFixture pass only through the terminal-only writer would turn the empty events.jsonl test into an unrecorded refusal and lose its anchor-genesis coverage; the DONE item now has that variant back its pass with a recorded round and keep exit 3 anchor-genesis-invalid. Rechecked: recording and collating rounds appends no event in evidence.js."}, {"severity": "major", "disposition": "fixed", "disposition_rationale": "The terminal-only decision carried three Punt markers (sections 3, 5 and 6), which faff punt-scan counted as three blocking punts; it now has one Punt in Open Questions with the alternatives, and the rationale sections say Outcome without a marker. Rechecked with punt-scan: one punt."}, {"severity": "minor", "disposition": "fixed", "disposition_rationale": "Repro case letters A to G were used without definition; Appendix A now defines each case with its result on main and after the change, and every in-body reference points there."}, {"severity": "minor", "disposition": "fixed", "disposition_rationale": "The landing-read scenario said 'the same value as on main', which a code-blind evaluator cannot judge; it now names three verdicts and expects pass for each, matching the repro output on f1151d07."}, {"severity": "minor", "disposition": "fixed", "disposition_rationale": "An anti-pattern claimed faff contract review-verdict shares the contract functions without a check; narrowed to the verified fact that the landing read uses computeReviewVerdict."}, {"severity": "minor", "disposition": "refuted", "disposition_rationale": "Checked the claim that all 14 committed terminal-only anchors carry the writer's event: a scan of .faff/anchors on f1151d07 found 14 of 14 with an evidence-terminal-only record matching type, issue and data.writer, and counts of 388 pass without round_history, 81 recorded, 1 needs-human without."}, {"severity": "minor", "disposition": "accepted-risk", "disposition_rationale": "The new check reads events.jsonl lines without verifying the hash chain, so any parseable matching forged line would pass when no round files exist; with round files present the result is unrecorded before the event is read, and anyone able to write the run directory can run the terminal-only writer. Recorded under Out of scope."}]}
```
