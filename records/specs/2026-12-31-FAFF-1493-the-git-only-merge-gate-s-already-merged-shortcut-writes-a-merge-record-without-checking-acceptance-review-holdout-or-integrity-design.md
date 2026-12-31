# Spec: the git-only merge gate checks the run's records before it writes a merge record for a branch its base already contains

> Spec: faffter-dark-nlspec · 2026-12-30 · interactive · claude-code/unknown · faff 0.48.1 · confidence: high. Full spec on Linear FAFF-1493.

Spec for FAFF-1493 (the git-only merge gate's already-merged shortcut writes a merge record without checking acceptance, review, holdout or integrity). Readers: the builder, and the operator who reviews the build.

Code citations are from `origin/main` at `f1151d07e`. Paths are relative to the repository root. `lib/` stands for `plugin/skills/faff/bin/lib/`.

## 1. Why

**How it works today.** `faff merge-gate --local` asks git whether the branch is already an ancestor of the base branch. If it is, the gate writes `<run-dir>/<issue>/merge-record.json` and returns `merge-ok` at once (`lib/merge-gate-local.js` lines 225 to 228). The acceptance checklist, the review verdict, the holdout record and the Commissaire grant are read only after that point (lines 240 to 247), and the integrity result computed at line 221 is copied into the record without being acted on.

**Problem.** Anything that moves the local base branch to the feature tip, for example `git update-ref` in a terminal or a check script running as the same OS user, turns a run with a failed review into `merge-ok` with a merge record. Later steps take the record as proof of a gated merge: `faff merge observe` requires it and `faff reconcile` counts a shipped outcome against it. This change sends the already-merged case through the same record checks the pull-request path has applied since FAFF-690 (fixes from a re-audit of the merge gate's checks).

**Design principles**

- **One rule, one function.** The pull-request path's check is `alreadyMergedReconcile` (`lib/merge-gate-floor.js` lines 134 to 153). The git-only gate calls it and does not copy it.
- **The normal path is not edited.** Lines 230 to 329 of `lib/merge-gate-local.js` keep their order and content. FAFF-1488 (the git-only gate reads its records after running the repository's checks) owns that order.
- **A refusal reports the merge truthfully.** The branch is in the base, so a refusal says `merged: true`. It writes no merge record and deletes none.
- **This narrows the gap and does not close it.** The reconcile reads the run's records from the run directory, and a process running as the same OS user can rewrite those files before it moves the base branch. After this change a merge record needs records that read as passing; it does not prove they were never rewritten. FAFF-1488, FAFF-1498 and FAFF-1511 hold that, as the table under Out of scope says.

**Reference context**

| File | Language | Relevance |
|---|---|---|
| `lib/merge-gate-local.js` lines 151 to 330 | JavaScript | `cmdMergeGateLocal`; the shortcut at lines 223 to 228 is the edit site |
| `lib/merge-gate-floor.js` lines 123 to 153 | JavaScript | `alreadyMergedReconcile`, reused as it is |
| `lib/merge-gate.js` lines 213 to 215 | JavaScript | The pull-request call site, the model for the new call |
| `lib/merge-gate-declaration.js` lines 321 to 346 | JavaScript (TypeScript emit) | The committed declaration read that feeds the integrity result |
| `test/merge-gate-local.test.mjs` | JavaScript | Tests of the git-only gate through the real `faff` entry point |
| `test/merge-gate-committed-declaration.test.mjs` lines 445 to 459 | JavaScript | A test that pins today's shortcut result; this change reverses it |

**Scope.** One branch of `cmdMergeGateLocal`: what the git-only gate does when the branch is already in its base.

## 2. Out of scope

| Item | Reason | Where a later ticket extends it |
|---|---|---|
| Stopping a check script from moving the base branch or rewriting the run's records | FAFF-1498 (the decision on repository checks that run as the gate's OS user) owns it | `lib/gates-exec.js`, `lib/merge-gate-local.js` line 237 |
| The order of record reads on the normal path | FAFF-1488 owns it | `lib/merge-gate-local.js` lines 237 to 259 |
| The pull-request path's inexact read of the committed declaration for a merged pull request | The ticket's Scope section limits this change to the shortcut in `cmdMergeGateLocal`; see decision 7 | `lib/merge-gate.js` lines 204 to 205, `readRemote` in `lib/merge-gate-declaration.js` |
| Refusing to replace a merge record that names another head | FAFF-1545 (the gate refuses an inherited anchor and never replaces a merge record that names another change), In Progress | `writeMergeRecord` in `lib/merge-gate-floor.js` line 209 |
| An already-merged head gated under another run whose records pass, which gets that run's first merge record | FAFF-1565 (the gate refuses a head that differs from the change its evidence was recorded for) | `alreadyMergedReconcile`, which after this change serves both paths |
| Tying the records to the commit being merged | FAFF-1511 (no record the gate checks names the commit being merged) | The anchored records under `.faff/anchors/` |
| Bare branch names passed to git, and replace refs | FAFF-1502 (the git-only gate passes branch names without `refs/heads/`) and `FAFF-1537` (the gate's git calls ignore replace refs) | `gitRun` callers in `lib/merge-gate-local.js` |
| The fence comment at lines 311 to 319 | FAFF-1524 (the comment overstates what the merge fence denies) | Same lines |
| `--check-only` on an already-merged branch | Both paths answer the already-merged case before they read the mode, so `--check-only` writes the record too. FAFF-1584 (`faff merge-gate --check-only` writes a merge record when the change is already merged) fixes it for both paths, by the operator's decision of 30 December 2026 | `lib/merge-gate.js` line 213, `alreadyMergedReconcile` |

## 3. What

**Vocabulary**

| Term | Meaning |
|---|---|
| Already-merged branch | A branch for which `git merge-base --is-ancestor <branch> <base>` succeeds |
| Reconcile | The check of a run's records for a change that is already merged: it merges nothing, and writes the merge record only when the records pass |
| Custody stamp | The building session's own check that its records match a snapshot it took (`custody-verdict.json`) |
| Committed declaration | The setting, committed on the base branch, that says runs are unattended. An unattended L3 run needs a custody stamp |
| Anchor | The snapshot of the run's evidence committed with the change under `.faff/anchors/<run>/<issue>/` |
| Dispatched run | A run whose directory holds `lane-boundary.json`. The gate requires a custody stamp for it before anything else (`lib/merge-gate-floor.js` lines 444 to 493) |

**Result of the already-merged branch of `faff merge-gate --local`**

```
RECORD AlreadyMergedResult:
  verdict: "merge-ok" | "refuse"
  merged: true                              # always: git says the branch is in the base
  blockers: List<String>                    # empty on merge-ok; one line per failed check on refuse
  ci_state: "not-observed-already-merged"   # was "n/a"; the repository checks did not run on this call
  head_sha: String                          # the branch tip
  integrity: String                         # the display value, as today
  ac_called_out: List<String>               # human-only criteria skipped; [] on refuse
  note: String                              # "already merged" on merge-ok; on refuse, the existing
                                            # refusal note of alreadyMergedReconcile (floor.js line 152)
  committed_declaration?: Object            # present when the committed read ran, as today

  CONSTRAINT verdict == "merge-ok"  => exit 0 and merge-record.json written
  CONSTRAINT verdict == "refuse"    => exit 1 and merge-record.json neither written nor changed
```

The shape is the one `alreadyMergedReconcile` already emits on the pull-request path. Two fields differ from today's git-only shortcut: `ci_state` changes value, and `warnings: []` is no longer present (the text output treats a missing list as empty, `lib/merge-gate-local.js` line 157).

**Checks applied** (all inside `alreadyMergedReconcile`, lines 136 to 147)

| Check | Refuses when | Blocker line |
|---|---|---|
| Acceptance | `readAcFloor(...).complete` is false | `ACs not all verified` |
| Review | the review verdict is not `pass` | `review verdict is <value>` |
| Holdout | the holdout posture is `strict` and the result is not `meets-spec` | `holdout guarantee (strict): <value>` |
| Integrity | the state is `violated` | `corrective-artifact integrity violated` |
| Integrity | the state is `unasserted-refuse` | `corrective-artifact integrity unasserted at <level>` |
| Committed declaration | the committed read is `declared` or `unreadable` | the line from `committedDeclarationBlockers` |

**Merge record.** Written by `writeMergeRecord` as today, with `pr: 0` and no `landing` field. It now also carries `ac_called_out` when an unattended run skipped human-only criteria, which today's shortcut drops.

## 4. How

**Approach.** Replace the two statements inside the `if` at `lib/merge-gate-local.js` lines 225 to 228 with one call to `alreadyMergedReconcile`, and add that name to the import from `./merge-gate-floor` at line 12. Everything the call needs is in scope at that point.

```
PROCEDURE already_merged_branch(in cmdMergeGateLocal, at the existing is-ancestor test):
  1. IF NOT is_ancestor(branch, base): continue to the ff-only check (unchanged)
  2. humanOnly := readAnchoredHumanOnly(cwd, null, runDir, issue, headShaBefore, ledgerLevel)
  3. RETURN alreadyMergedReconcile(
       emit, runDir, issue,
       pr = null,
       headSha = headShaBefore,
       level, integrity,
       humanOnly,
       landing = null,
       specContext = { cwd, headSha: headShaBefore })
```

- Step 2 uses the same arguments as the normal path's read at line 244, so the acceptance check gives the same answer on both branches of the function.
- `alreadyMergedReconcile` itself is not edited, apart from its header comment (lines 123 to 133), which should say that both paths call it.
- The comment at `lib/merge-gate-local.js` lines 223 to 224 is rewritten to say the record is written only when the records pass.

**What stays ahead of the new call, unchanged**

| Step | Lines | Result on an already-merged branch |
|---|---|---|
| Remote guard, flag checks, branch and base resolution | 169 to 186 | Exit 2 as today |
| Custody check for a dispatched run | 199 to 207 | Refuse with `merged: true` as today |
| Anchor level and `--level` agreement | 209 to 216 | Exit 2 as today |
| Integrity with the committed declaration | 218 to 221 | Computed as today, and now acted on |

**Edge cases**

| Case | Result |
|---|---|
| A merge record from an earlier gated merge exists and a later call's records fail | Refuse, `merged: true`; the existing record is left as it is |
| Second call after a gated merge, records still passing | `merge-ok`, note `already merged`; the record is rewritten with a new `merged_at`, as today |
| L3 run, no stamp, base declares unattended | Refuse with the integrity line followed by the committed declaration line |
| Holdout posture `pass-through` | The holdout check adds no blocker, as on the normal path |
| `--human-override` or `--accept-review-unavailable` with `--interactive` | No effect on the reconcile; a refusal stays a refusal (decision 3) |
| Run directory missing or records unreadable | The readers fail closed: `ACs not all verified` and `review verdict is missing` |

**Anti-pattern:** copying the reconcile's checks into `cmdMergeGateLocal`. Why: draft pull request 1699 (`FAFF-1500`, a code review cannot pass with an open finding) already changes the review read inside `alreadyMergedReconcile`; a copy would miss that change and the two paths would drift.

**Anti-pattern:** reaching the reconcile through `decideFloor` with a made-up `ci_state`. Why: the sentinel `not-observed-already-merged` is display only and is never a floor input (`lib/merge-gate-floor.js` lines 130 to 131).

**Tests.** New cases go in `test/merge-gate-local.test.mjs`, through the real entry point with `runCli`, using its `scaffoldRepo`, `seedRunDir` and `commitAnchor` helpers. "Moved by hand" means `git update-ref refs/heads/main <feature tip>` after the anchor is committed. Unless a row says otherwise, the run directory holds no `lane-boundary.json`, so the run is not dispatched and the custody check does not apply, and the test repository commits no unattended declaration.

| Case | Setup | Expect |
|---|---|---|
| The ticket's repro | Review `fail`, checklist unverified, L3 anchor, base moved by hand | Exit 1, `refuse`, `merged: true`, blockers exactly `ACs not all verified` and `review verdict is fail`, no `merge-record.json` |
| Review alone fails | As above with the checklist verified | Exit 1, only the review line |
| Integrity unasserted | Passing records, L4 anchor, no custody stamp, base moved by hand | Exit 1, `corrective-artifact integrity unasserted at L4`, no record |
| Strict holdout | Passing records plus the stale-holdout run facts used at `test/merge-gate-controlflow.test.mjs` line 730, base moved by hand | Exit 1, `holdout guarantee (strict): blocked`, no record |
| Passing records, moved by hand | Passing records, L3, base moved by hand | Exit 0, `merge-ok`, `ci_state` `not-observed-already-merged`, record written |
| Earlier record survives a refusal | Gated merge, then the review record rewritten to `fail`, then a second call | Exit 1; the record's bytes are unchanged |
| Skipped human-only criteria reach the record | An unattended run with a custody stamp whose checklist passes only because a human-only criterion is called out, set up as the called-out case at `test/faff-1475-ac-floor.test.mjs` line 101, base moved by hand | Exit 0, `merge-ok`; `ac_called_out` in the result and in `merge-record.json` lists that criterion |

Existing tests:

| Test | Change |
|---|---|
| `test/merge-gate-local.test.mjs` line 279 (second call is idempotent) | None; must pass |
| `test/merge-gate-local.test.mjs` line 638 (dispatched run, custody omitted) | None; must pass |
| `test/merge-gate-committed-declaration.test.mjs` line 445 ("the already-merged shortcut keeps its verdict and record, and reports the committed read") | Rewritten: the same setup now exits 1 with `refuse`, `merged: true`, the integrity line, the committed declaration line, `committed_declaration.state` `declared`, and no merge record |
| `lib/merge-gate-selftest.js` lines 520 to 522 (idempotent second call) | None; must pass (decision 9) |

## Scenarios

> 1 holdout scenario(s) withheld from this view — evaluated code-blind against the running feature; full spec on the tracker.

```
Given a no-remote repository whose feature branch carries a committed L3 anchor
And the run's review verdict is fail and its acceptance checklist is unverified
And the base branch has been moved to the feature tip outside the gate
When the operator runs faff merge-gate --local --execute --json for that run
Then the command exits 1 with verdict refuse and merged true
And the blockers name the acceptance checklist and the review verdict
And no merge-record.json exists in the run's issue directory
```

```
Given a branch the git-only gate merged with passing records
When the operator runs the same faff merge-gate --local --execute command again
Then the command exits 0 with verdict merge-ok and note "already merged"
And ci_state is "not-observed-already-merged"
```

```
Given an already-merged branch on an L3 run with passing records and no custody stamp
And the config committed on the base branch declares runs unattended
When the operator runs faff merge-gate --local --execute --json
Then the command exits 1 with verdict refuse and merged true
And the blockers include the integrity line and the committed declaration line
And no merge-record.json is written
```

```
Given a branch the git-only gate merged, with its merge-record.json in place
And the review verdict has since been rewritten to fail
When the operator runs faff merge-gate --local --execute --json again
Then the command exits 1 with verdict refuse
And the earlier merge-record.json is byte-for-byte unchanged
```

## 5. Design decision rationale

**1. Call the shared reconcile, or write a git-only copy?**

| Option | For | Against |
|---|---|---|
| Call `alreadyMergedReconcile` | One rule for both paths; picks up draft 1699's review change; a two-line edit | The git-only result changes `ci_state` and loses `warnings` |
| Git-only copy | Keeps today's result shape | Two rules to keep in step; FAFF-690 added the shared function to end exactly that drift |

**Chosen:** call `alreadyMergedReconcile` unchanged. The ticket's Expected section names the pull-request path's checks as the rule, and every argument is already in scope.

**2. What does the result report for the repository checks?**

Today's shortcut reports `ci_state: "n/a"`. The reconcile reports `not-observed-already-merged`, which says what happened: the checks did not run on this call. No file under `plugin/` or `test/` reads either value for this case (searched at `f1151d07e`; the only assertions on the already-merged result read `note`, `verdict`, `merged`, `blockers` and `committed_declaration`).

**Chosen:** `not-observed-already-merged`, as the shared function emits it.

**3. Does a human override apply to a refused reconcile?**

The pull-request reconcile takes no override: `lib/merge-gate.js` line 213 returns before the override code. An operator who merged by hand with failing records has no gated merge to record.

**Chosen:** no override on the git-only reconcile, matching the pull-request path.

**4. Does the git-only reconcile also check Commissaire's grant?**

The normal git-only path refuses a governed run with no valid merge grant (`lib/merge-gate-local.js` lines 242 to 243 and 260). The pull-request reconcile does not check the grant, and the ticket's Expected section lists four checks without it.

| Option | For | Against |
|---|---|---|
| No grant check (parity with the pull-request reconcile) | Matches the ticket's Expected section; the shared function stays as it is; `faff merge land-default` already requires a covering grant before it accepts an existing merge record on a governed run (`resolveLanding`, `lib/merge-authorize.ts` lines 326 to 337) | A governed run moved by hand gets a merge record with no sign-off checked at the gate. Whether a direct gate call followed by `faff merge observe` then passes was not traced |
| Check the grant before the reconcile | Fails closed at the gate; an ungoverned run resolves `not-applicable` and is unaffected | The trust file is read from the local base ref (line 242), which already contains the change, so the read has the same weakness as decision 6; the two paths' reconciles diverge |

The grant read at a base that already contains the change is weaker than it looks, and the built-in landing already checks the grant for a governed run. The operator decided this on 30 December 2026: "No grant check".

**Chosen:** no grant check in the git-only reconcile. It applies the same four checks as the pull-request reconcile. (ratified: human)

**5. Does the git-only reconcile re-run the repository checks?**

The pull-request reconcile skips CI because a merged pull request's CI cannot be observed and branch protection required it (`lib/merge-gate-floor.js` lines 126 to 130). The git-only path has no branch protection, so a branch moved by hand may never have had its checks run by the gate.

| Option | For | Against |
|---|---|---|
| Do not re-run; report `not-observed-already-merged` | A repeat call stays a cheap no-op; the gate runs no repository code in this branch, which is the route FAFF-1498 is deciding about | Passing records plus a hand-moved base yields a merge record with checks the gate never saw |
| Re-run `runLadder` and refuse on failure | Closes that gap | Every repeat call runs the full checks; the checks run in the working directory, which need not be the merged tip; it adds a second place where repository code runs as the gate's user before FAFF-1498 decides |

The operator decided this on 30 December 2026: "Do not re-run". FAFF-1498 decides it together with the other check-run routes.

**Chosen:** the reconcile does not re-run the repository checks and reports `not-observed-already-merged`. (ratified: human)

**6. Does this ticket handle the inexact read of the committed declaration?**

Once the reconcile acts on integrity, the committed declaration is read at the base tip (`readLocal`, `lib/merge-gate-declaration.js` lines 162 to 193). For an already-merged branch the base tip contains the change, so a change that removed the declaration reads as `not-declared`, and an unstamped L3 run with passing records gets a merge record. Before this change the shortcut ignored integrity altogether, so the case is no worse; it is not closed either. An exact read needs the base commit from before the change, and after a fast-forward nothing records it: the merge base of the two refs is the feature tip itself.

| Option | For | Against |
|---|---|---|
| Leave it, and file one ticket for the exact read on both paths | Keeps this change to the ticket's Scope; the missing fact (the base before the change) is the same on both paths and close to FAFF-1511 | The case stays open until that ticket is built |
| Handle it here | Closes the case with this build | Needs a new design for finding the earlier base, or a blanket refusal of unstamped L3 runs in the reconcile, which would break the idempotent second call at `test/merge-gate-local.test.mjs` line 279 |

The operator decided this on 30 December 2026: "New ticket, both paths".

**Chosen:** this ticket leaves the inexact read as it is. One follow-up ticket covers the exact read on the git-only and pull-request paths. (ratified: human)

**7. Does the pull-request case belong in this ticket?**

The ticket's Scope section reads "In scope: the already-merged shortcut in `cmdMergeGateLocal`". The pull-request reconcile is another function in another file, read through the forge.

**Chosen:** out of scope. FAFF-1582 holds it.

**8. Build order against the work in flight, and which change reverses the result FAFF-1490 kept**

| Work | State | Overlap with this change |
|---|---|---|
| FAFF-1490 (a local config overlay could turn off the custody stamp requirement) | Merged, pull request 1671 | Its spec kept today's shortcut result and its test pins it (`test/merge-gate-committed-declaration.test.mjs` line 445). This change reverses that result |
| Draft pull request 1699 (`FAFF-1500`) | Open draft | Edits the import at `lib/merge-gate-local.js` line 12 and the review read in `alreadyMergedReconcile`. One import line conflicts whichever merges second; the shared call picks up its review change either way |
| FAFF-1545 | In Progress, no open pull request on these files | Its spec puts a merge-record check directly ahead of lines 225 to 228 and has each caller of `writeMergeRecord` add a returned conflict line to the result's `warnings`. This change deletes those lines and its already-merged result has no `warnings`. Whichever merges second routes that warning through `alreadyMergedReconcile` and keeps FAFF-1545's check ahead of the call. That is a design step, not a line shift |
| FAFF-1488 | Backlog, waits on FAFF-1498 | Edits the normal path's read order, which this change leaves alone |

**Chosen:** build on `main` as it stands, with no blocking relation to any of the four. This change is the one that reverses the result FAFF-1490 kept. Whichever of this change, draft 1699 and FAFF-1545 merges later rebases. For FAFF-1545 the later change also carries the conflict warning through the shared function, as the table says.

**9. Selftest**

`merge-gate` keeps a runnable selftest (`lib/regions.js` line 800). Its one already-merged case (`lib/merge-gate-selftest.js` lines 520 to 522) uses passing records and already has a sibling in `test/` (`test/merge-gate-local.test.mjs` line 279).

**Chosen:** add nothing to the selftest and leave its existing case in place; all new cases go in `test/`.

## 6. Open questions and assumptions

**Open questions**

None. The ticket asked whether the reconcile checks the grant, whether it re-runs the repository checks and whether it handles the inexact read of the committed declaration. The operator answered all three on 30 December 2026 (decisions 4, 5 and 6).

**Assumptions**

**Assumes:** at build start `main` still holds the shortcut as cited, and neither draft pull request 1699 nor a change for FAFF-1545 has merged. Check: `git log --oneline -3 origin/main -- plugin/skills/faff/bin/lib/merge-gate-local.js` shows `4f6c75561` first. If draft 1699 has merged, rebase the citations; the design does not change. If FAFF-1545 has merged, keep its merge-record check ahead of the new call and pass its conflict warning through `alreadyMergedReconcile` into the result's `warnings`; if that needs a change to the shared function's signature, stop and ask for this spec to be refreshed.

## Methodology critique

Methodology: faffter-dark-methodology-agile-delivery

Checked against the code at `f1151d07e`, the tracker and the open pull requests on 30 December 2026.

| Area | What is there | Why it matters | Suggested action |
|---|---|---|---|
| Sizing | One call replaces two statements; six new tests, one rewritten. Under a day. | No issues. | None. |
| Workstream fit | FAFF-1493 and its follow-up FAFF-1582 (exact read of the committed declaration for a merged change) both sit in "Graft evidence is tamper-evident end-to-end". | No issues. | None. |
| Implicit blockers | No blocking link is needed: every argument of `alreadyMergedReconcile` is in scope at line 225, and the cited tests and line numbers match the code. | No issues. | None. |
| Integration risk 1 | The out-of-scope table gives "an anchor inherited from the base" to FAFF-1545 (the gate refuses an inherited anchor and never replaces another change's merge record). FAFF-1545's admitted spec puts that read after the already-merged branch, so it never runs here. The case this change leaves open (a head merged by hand, gated under another run whose records pass, gets that run's first merge record) is held by `FAFF-1565` (the gate refuses a head that differs from the change its evidence was recorded for). `FAFF-1565` has no link to FAFF-1493. | A reader takes the case as closed by FAFF-1545. The prep of `FAFF-1565` names "the two already-merged branches" as its edit site and cannot see that this change turns them into one shared function. | In the spec, split the row: the merge-record guard stays with FAFF-1545, the inherited head on an already-merged branch goes to `FAFF-1565`. Link `FAFF-1565` to FAFF-1493 as related. |
| Integration risk 2 | Decision 8 calls the overlap with FAFF-1545 a rebase. FAFF-1545's admitted spec (comment of 28 December) places its merge-record check directly before lines 225 to 228, and has each caller of `writeMergeRecord` add a returned conflict line to the result's `warnings`. This spec deletes those lines and drops `warnings` from the git-only already-merged result. | Whichever change merges second has a design step, not a line shift: the conflict warning has to travel through `alreadyMergedReconcile`, or it is lost on this branch. | Add that to the FAFF-1545 row of decision 8 and to the assumption in section 6: the second change routes the warning through the shared function, and FAFF-1545's check stays ahead of the call. |
| Integration risk 3 | Draft pull request 1699 (`FAFF-1500`, a code review cannot pass with an open finding) is the only open pull request on the merge gate files. It edits the import line and the review read inside the function this change starts calling. `FAFF-1500` has no link to FAFF-1493. | After this change the git-only already-merged result depends on that draft's review rule. The next prep or rebase of either ticket does not see the other from the tracker. | Link `FAFF-1500` to FAFF-1493 as related. |

No de-risking spike is needed: the function is reused unchanged and the pull-request path already exercises it under test (`test/merge-gate-controlflow.test.mjs` lines 319 to 395).

### What prep did with this critique

This table is prep's, not the lens's.

| Suggested action | What was done |
|---|---|
| Split the out-of-scope row and link FAFF-1565 | Done in the table under Out of scope; FAFF-1565 is linked as related |
| Say that the overlap with FAFF-1545 is a design step | Done in decision 8 and in the assumption, which stops for a refresh if the shared function's signature has to change |
| Link the ticket behind draft pull request 1699 | FAFF-1500 is linked as related |

## 7. Follow-up tickets

- FAFF-1582 (for a change that is already merged, the gate reads the unattended declaration from a base branch that contains the change), filed on 30 December 2026. It covers the exact read on the git-only and pull-request paths (decisions 6 and 7).
- FAFF-1584, filed on 30 December 2026 for `--check-only` on an already-merged change, on both paths.

## 8. Done

### From the ticket (Done when)

- [ ] The ticket's repro (review `fail`, checklist unverified, L3 anchor, base moved by hand) exits 1 with verdict `refuse` and `merged: true`, and leaves no `merge-record.json`
- [ ] A test in `test/merge-gate-local.test.mjs`, run under `node --test`, covers the repro
- [ ] A second gate call on a branch the gate merged with passing records returns `merge-ok` with note `already merged`
- [ ] The test at `test/merge-gate-local.test.mjs` line 279 passes unchanged
- [ ] An already-merged dispatched run with no custody stamp refuses with `merged: true`
- [ ] The test at `test/merge-gate-local.test.mjs` line 638 passes unchanged
- [ ] Every other existing test in `test/merge-gate-local.test.mjs` passes unchanged, including the governed landing recovery test at line 161

### From what (result and checks)

- [ ] An already-merged branch whose review verdict is not `pass` refuses with the line `review verdict is <value>`
- [ ] An already-merged branch on an L4 run with no custody stamp refuses with `corrective-artifact integrity unasserted at L4`
- [ ] An already-merged branch with a strict holdout that does not meet the spec refuses with a `holdout guarantee (strict)` line
- [ ] An already-merged unstamped L3 run whose base declares runs unattended refuses with the integrity line followed by the committed declaration line
- [ ] Every refusal of an already-merged branch exits 1 and reports `merged: true`
- [ ] An already-merged branch with passing records, moved by hand, returns `merge-ok` with `ci_state` `not-observed-already-merged` and writes the merge record
- [ ] A refused call leaves an earlier `merge-record.json` byte-for-byte unchanged
- [ ] For an unattended run that skipped a human-only criterion, the already-merged result and the merge record both list it in `ac_called_out`

### From how (implementation)

- [ ] `cmdMergeGateLocal` calls `alreadyMergedReconcile` for an already-merged branch and holds no copy of its checks
- [ ] `alreadyMergedReconcile` keeps its signature, and no line of `lib/merge-gate-local.js` after the already-merged branch changes
- [ ] The comments at `lib/merge-gate-local.js` lines 223 to 224 and `lib/merge-gate-floor.js` lines 123 to 133 describe the new behaviour
- [ ] `test/merge-gate-local.test.mjs` holds the seven new cases in the Tests table
- [ ] The test at `test/merge-gate-committed-declaration.test.mjs` line 445 is rewritten to expect the refusal and passes
- [ ] `faff merge-gate --selftest` passes with no case added to `lib/merge-gate-selftest.js`
- [ ] `test/merge-gate-controlflow.test.mjs` and `test/faff-1475-ac-floor.test.mjs` pass unchanged

**Integration smoke test**

```
1. git init a repository with no remote; commit a base; branch "feature"; commit work
2. Seed <run-dir>/<issue>/ with review-verdict.json (signal fail) and ac-checklist.json (all_verified false)
3. Commit .faff/anchors/<run>/<issue>/run-ledger.json with level L3 on "feature"
4. git update-ref refs/heads/main <feature tip>
5. faff merge-gate --local --issue <issue> --run-dir <run-dir> --execute --json
6. EXPECT exit 1; verdict "refuse"; merged true; no <run-dir>/<issue>/merge-record.json
7. Rewrite both records to passing; repeat step 5
8. EXPECT exit 0; verdict "merge-ok"; note "already merged"; merge-record.json present
```

confidence: high
build-tier: complex
admissibility: admissible
spec-review: approve

```faff-contract:spec-readiness
{"confidence":"high","decisions":[{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"assumes"}],"self_review":[{"severity":"major","finding":"Decision 2 said no file reads the already-merged ci_state value, but the search behind that claim had failed to run when the draft was written.","disposition":"fixed","disposition_rationale":"Search re-run at f1151d07e: only the pull-request tests in test/merge-gate-controlflow.test.mjs assert the sentinel, and nothing reads \"n/a\" for the git-only already-merged case. Claim stands as written."},{"severity":"major","finding":"Decision 4 said faff merge observe requires a covering grant. The check is in resolveLanding (lib/merge-authorize.ts lines 326 to 337), which the built-in landing calls; the observe subcommand was not traced.","disposition":"fixed","disposition_rationale":"Reworded to name faff merge land-default, and the untraced direct route is stated in the options table."},{"severity":"minor","finding":"The result type quoted a refusal note from the code that contains an em dash.","disposition":"fixed","disposition_rationale":"The type now points at the existing string by file and line and does not quote it."},{"severity":"minor","finding":"Decision 8 said FAFF-1545 has no branch pushed, which rests on the explore findings alone.","disposition":"fixed","disposition_rationale":"Reworded to what was checked: the open pull request list shows only draft 1699 touching the merge-gate files."},{"severity":"minor","finding":"DONE named two existing tests but not the rest of test/merge-gate-local.test.mjs, where the governed landing recovery test at line 161 reaches the same function.","disposition":"fixed","disposition_rationale":"Added a DONE item for the remaining tests in that file."},{"severity":"minor","finding":"The brief places merge-gate in the governance region; lib/regions.js line 535 registers it as factory, with a selftest at line 800.","disposition":"fixed","disposition_rationale":"Decision 9 cites the code (lib/regions.js lines 535 and 800): the selftest stays runnable and gains no cases."},{"severity":"minor","finding":"Methodology critique. The spec gave the inherited-anchor case to FAFF-1545, whose check does not run on an already-merged branch, and called the overlap with FAFF-1545 a rebase although its conflict warning has to pass through the shared function.","disposition":"fixed","disposition_rationale":"The out-of-scope table names FAFF-1565 for that case, and decision 8 and the assumption describe the design step."},{"severity":"major","finding":"Review round 1. The Why section read as if the reconcile closed the route it names, though the same OS user can rewrite the records; a test fixture named lane-boundary.json without defining it; nothing tested ac_called_out on the record; --check-only writing a record was left as existing behaviour.","disposition":"fixed","disposition_rationale":"A design principle states the limit and names the tickets that hold it; the vocabulary defines a dispatched run and the Tests note gives the default fixture; a seventh test and a DONE item cover ac_called_out; FAFF-1584 holds --check-only by the operator's decision."}]}
```
