# Self-improvement loop for faff: design

Status on 2026-12-22: stages 1 and 2 run (suite, record store, findings report), and stage 6 runs by hand with `CANDIDATE=<PR>`. Stages 3, 7 and 8 and the held-out split are not built. Since 2026-12-23 each scorer records why a trial failed, and a local decision model marks trials where the agent said it worked around a rule (`bin/label.py`), which supplies finding class G.

## Goal

Each real failure of faff becomes a fix and then a permanent cheap check, with the operator deciding what changes and a bounded model bill.

Out of scope: an agent that changes faff's governance or autonomy rules without the operator, and any claim of improvement drawn from a single run.

## The loop

```
          ┌──────────────────────────── free, every commit ───────────────────────────┐
          │                                                                           │
 1 SENSE ─► 2 CLASSIFY ─► 3 PROPOSE ─► 4 DECIDE ─► 5 CHANGE ─► 6 VERIFY ─► 7 GUARD ─► 8 RETIRE
 daily      weekly        weekly       operator    faff prep    PR head     plain      model case
 suite      report        draft        picks       and graft    vs main     test in    leaves the
                          tickets                               + held-out  test/      paid tier
```

| Stage | Input | Output | Who or what | Model cost |
|---|---|---|---|---|
| 1 Sense | `origin/main`, real run records | Trial records, check results, usage | Suite on its host | Local models daily, hosted only on change |
| 2 Classify | Last 7 to 14 days of records | Findings, each with a class and evidence | Script, no model | None |
| 3 Propose | Findings | Draft tickets, at most 5 a week | `/faff-jot` from a finding file | Small |
| 4 Decide | Draft tickets | Accepted, parked or rejected | Operator | None |
| 5 Change | Accepted ticket | PR | `/faff-prep` and `/faff-graft`, interactive or automated | Normal build cost |
| 6 Verify | PR head | Pass or fail against main | Suite in PR mode on the suite host | One scenario, small |
| 7 Guard | Merged fix | A `node --test` test, or a promoted model case | Part of the same PR | None after merge |
| 8 Retire | Guarded behaviour | Model case removed or moved to weekly | Monthly review | Saves cost |

## Stage 1: sense

Three sources feed one store, `~/faff-e2e/records/` as JSON lines, written by `bin/records.py`.

| Source | Record | Exists today |
|---|---|---|
| Paired scenarios | model, arm, case, repeat, status, tool calls, requests, tokens, prose hash | Yes |
| Installed run | per-check result, tickets delivered, parent turns, context per turn, worker count, the agent's own "got wrong or worked around" list | Per-check result yes, the rest no |
| Real work | Parked tickets and their cause, refused gates, andon stops from `.faff/runs` in the operator's repos | No |

The third source matters most. Cases invented by whoever writes a fix are how the earlier harness reached 23 of 23 on its own cases.

Sampling rules:

- Unchanged scenario: one main-against-main trial per case per day on a local model. This builds the noise floor for free.
- Changed scenario: three repeats on local models and haiku. Add sonnet only for cells where the two arms differ.
- Installed run: weekly on sonnet, and only if main moved.

## Stage 2: classify

`bin/classify.py` reads the records and emits findings. It implements every class below except G, plus R for a suite step that is failing on main. It uses counts over a window, never one run.

| Class | Rule (window of at least 10 trials per cell) | Meaning | Default proposal |
|---|---|---|---|
| A, prose cannot carry it | Failure rate above 20% beyond chance (exact binomial p below 0.05) on every model and both prose versions, with no model left unjudged | The rule needs code | New or extended CLI command, plus a plain test |
| B, ambiguous prose | Fails above 20% beyond chance on one or more of the local models or haiku, below 5% on sonnet. When no strong model has 10 trials on the case yet, the finding says so and asks for those trials first | Strong models guess right | Prose fix, verified on the weak models |
| C, regression | Candidate worse than control beyond chance (Fisher p below 0.05) on two or more models | A change dropped a rule | Restore the rule; bisect with the ledger |
| D, dead case | Zero failures in 60 trials across models | The case tells nothing | Retire or harden the case |
| E, harness coupling | Errors or timeouts on one model family only | Tool format or adapter | Adapter fix, not prose |
| F, flaky check | An installed-run check flips on the same commit | Scorer bug or product nondeterminism | Fix the scorer first, then look at the product |
| G, self-reported workaround | The same workaround appears in two or more installed or real runs | A missing or unhelpful command | CLI change that removes the need |
| H, cost outlier | Parent turns or context per turn up more than 20% against the four-week median | Round trips or prompt grew | Find the step with the ledger and the response timeline |

Each finding carries: class, cells and counts, links to the trial files, the commit range, and a one-line statement a stranger can read.

Today's data already gives one A (the `race` case, 5 failures in 12 on both prose versions), three D candidates (`new`, `gone`, `fault`) and three G leads from one run (gate tag, `FAFF_RUN_DIR`, ledger counter). All need a longer window before they count.

## Stage 3 and 4: propose and decide

- The script writes at most five finding files a week, ranked by class (C first, then A, G, B, F, E, H, D).
- `/faff-jot` turns each into a draft ticket. The ticket states the observation and the evidence. It does not state the fix.
- The operator accepts, parks or rejects. Nothing is prepped before that.
- A hard stop: no new drafts while more than 10 loop-driven tickets or 5 loop-driven PRs are open.

Changes in two categories always need the operator in the loop, however the ticket was found: anything that alters an autonomy or governance default, and anything that edits a scenario, scorer or held-out case.

## Stage 5 and 6: change and verify

The fix goes through the normal faff path. The PR gate on the suite host then runs:

| Check | Pass condition |
|---|---|
| Offline tier on the PR head | All green |
| The scenario for the surface touched, PR head against main, tuning cases | Not worse beyond chance, on local models and haiku |
| Same scenario, held-out cases | Not worse beyond chance. Reported in a separate column |
| For class A and G fixes | The new plain test exists and fails on main |
| Custody | The PR does not touch `scenarios/`, scorers or the held-out set |
| Size and V5 counters | Skill bytes do not grow; no new untyped local requires |

An improvement claim needs more than the gate: the candidate must beat main by more than the main-against-main spread measured in stage 1.

## Stage 7 and 8: guard and retire

- Class A and G fixes replace model behaviour with code, so the guard is a `node --test` test. The model case that found the problem is retired in the same PR.
- Class B and C fixes stay prose, so the model case is promoted to gating for that scenario.
- Monthly: retire class D cases, review every scorer change, and check that paid trials per week did not rise.

## Case lifecycle and custody

```
real failure ─► candidate case ─► split ─► tuning set ───► gating ─► retired
                                      └──► held-out set ─► gating ─► retired
```

- A new case needs a source: a run record or a ticket. Cases without one are rejected.
- One case in three goes to the held-out set, chosen by hash of the case id.
- Scenarios, scorers and held-out cases live in their own folder with a hash manifest. A PR that changes them cannot also change product code.
- The agent that writes a fix runs with the held-out folder unreadable. On the suite host this is a mount that is absent from the build container.
- Every scorer has a self-check that proves it rejects no action, a wrong target and a duplicate write.

## Budget

| Control | Setting |
|---|---|
| Weekly token cap | 80M, already enforced by `usage.csv` |
| Paid tiers run only on change | Already enforced |
| Local models carry volume | Running, every six hours |
| Hosted repeats only where arms differ | To build |
| Installed run weekly | Already set |
| Loop-driven build work | Counts against the same cap |

Expected steady state on current numbers: under 5M hosted tokens on a normal week from paired work, plus one installed run at 26M or more.

## Loop health

The loop reports on itself weekly. If these go the wrong way, stop proposing and review.

| Measure | Healthy direction |
|---|---|
| Findings confirmed by the operator, as a share of proposed | Above half |
| Fixes that passed held-out as well as tuning | Close to all |
| Model cases retired per fix merged | Near one for classes A and G |
| Paid trials per week | Flat or falling |
| Open loop-driven PRs | Under 5 |
| Days from finding to merged guard | Falling |

## Build order

| Step | Work | Depends on |
|---|---|---|
| 1 | Record store and installed-run extraction (checks, turns, context, workaround list) | Nothing |
| 2 | Classifier script and weekly findings report | 1 |
| 3 | Main-against-main sampling on local models | Gateway connection |
| 4 | Held-out split and custody manifest | Nothing |
| 5 | PR mode on the suite host | 4 |
| 6 | More scenarios: tracker selection, spec admission, prep handoff | 4 |
| 7 | Finding to `/faff-jot` draft | 2 |
| 8 | Real-run intake from `.faff/runs` | 1 |
| 9 | Move the suite into the repo through a ticket | Operator decision |

Steps 1, 2 and 4 need no model spend and no repo change.

## Decisions for the operator

1. Where the suite lives. Decided: `test/e2e-suite` in the repo.
2. Whether class A and G fixes may be built by an automated run, or only interactively.
3. Thresholds in the classifier table. They are starting values, not measured.
4. Whether real-run records from other repos may be read by the loop.
