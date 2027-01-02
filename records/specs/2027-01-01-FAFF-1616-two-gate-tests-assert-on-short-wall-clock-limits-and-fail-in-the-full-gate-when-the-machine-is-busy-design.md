# FAFF-1616: Make two gate tests independent of machine load, and make a dying test file name its running case

> Spec: faffter-dark-nlspec · 2027-01-01 · interactive · claude-code/unknown · faff 0.49.0 · confidence: high. Full spec on Linear FAFF-1616.

This spec covers `FAFF-1616` ("Two gate tests assert on short wall-clock limits and fail in the full gate when the machine is busy"). It is written for the build agent, which should be able to build from it alone, and for the human reviewer.

## 1. WHY: problem and principles

**How the failures happen.** The full gate's UNIT rung runs `./scripts/unit-dagger.mjs`, which calls the Dagger `check` function in `.dagger/modules/ci/src/index.ts`. That function runs the whole suite twice at once, on Node 20 and Node 24, each as `node --test --test-reporter=tap --test-concurrency=16` in its own container on the shared engine, beside the typecheck and validation steps. The two files in this ticket fail in that setting for two different reasons:

* `test/gates-budget-ceiling.test.mjs` fails an assertion. Its first case asserts that a `faff gates run` call returned in under 4,000 ms of wall-clock time, measured in the test process. That time includes starting a Node process for the CLI, which is outside the call clock the ceiling is measured on. On a busy machine the start alone uses up the margin.
* `test/gates-rung-stdout-overflow.test.mjs` fails because its test process dies, not because an assertion fails. Every box failure of this file is a file-level record (`not ok 253 - /repo/test/gates-rung-stdout-overflow.test.mjs`, `error: 'test failed'`) with no failing case reported before it. Node's test runner writes exactly that record when a test file's process exits or is killed before it reports its cases. The file's 70 MiB case holds about 300 MB of memory at its peak. The leading explanation is that the machine's out-of-memory killer ends that process when the rest of the suite is using memory too; this is inferred, not proven.

**Problem statement.** Each failure returns `fix-gates` to a build whose change is sound, and three builds were stopped behind the overflow file on 1 January 2027. The gate record names the overflow file but cannot say which case was running or why the process ended, so nobody can confirm the cause. This change removes both files' dependence on an idle machine and makes the next process death in the full run name its case and its exit signal.

**Evidence.**

| Evidence | What it shows | Verified or inferred |
| -- | -- | -- |
| Gate outputs `box-vb*.json` from the builds of `FAFF-1607`, `FAFF-1608`, `FAFF-1615`, `FAFF-1617` and `FAFF-1633` (session scratch `build/` and `build2/`) | Ten overflow-file failures. Every one is the file-level record with `error: 'test failed'`. Both forms appear: `/repo/test/...` (Node 20) and `test/...` (Node 24) | Verified: read from the files |
| Same outputs, other failures | Case-level failures in the same runs name the case at the top level, for example `not ok 6779 - a unit that cannot finish by the ceiling is recorded errored, ...` (budget-ceiling, `FAFF-1607` build) and `not ok 8669 - budget baseline under a held ledger lock ...` | Verified |
| Node 26 on the host: a test file whose second case sends itself `SIGKILL` | One `not ok N - test/a.test.mjs` record with `signal: 'SIGKILL'` and `error: 'test failed'`; the case that passed first is not reported; the file's earlier stderr lines appear as `# ` lines ahead of the record | Verified on Node 26; the box's Node 20 and 24 record lines match |
| `grep -A 16 '^not ok' /tmp/report.tap` in `runSuite` (`index.ts`) | The Dagger failure output prints the record and its YAML block, including `signal:` and `exitCode:`, on the Dagger CLI's stderr | Verified in code |
| `unit-dagger.mjs` inherits the Dagger CLI's stderr; the gate keeps a 500-character tail plus `GateDiagnostic`'s first result line and `error:` line | The signal and the YAML block never reach the gate record | Verified in code and in the gate outputs |
| Overflow file alone on the host, `/usr/bin/time -l` | Peak resident memory about 300 MB (Node 26) | Verified |
| Overflow file, 64 copies run 24 and 48 at a time on the 8-core host | 0 failures. Case 5 (70 MiB) took up to 2.9 s, case 6 (`sleep 5`, 500 ms limit) up to 0.93 s | Verified: the death does not reproduce on macOS, which has no comparable out-of-memory killer |
| Budget-ceiling file, 32 copies run 48 at a time beside the overflow file | 32 of 32 failed case 1, each with `the call stopped at the ceiling, not when the unit finished` (actual false). At 16 at a time, 16 of 16 passed | Verified: reproduces under load |
| Overflow file alone in the box through the same engine | 6 of 6 pass on Node 20 and Node 24 | Reported in the ticket comment of 1 January 2027, 21:45 UTC |

**Design principles.**

* **Each test keeps proving what it proves today.** The budget-ceiling case still proves the call returns at the ceiling and does not wait for the unit. The overflow case still proves that real output past the ceiling is classified `stdout-overflow` with its own detail, and never as a timeout.
* **Replace an elapsed-time bound with an observable order, not a wider bound.** A wider bound still fails on a busy enough machine. An order ("the unit never finished before the call returned") does not depend on speed.
* **The next failure must explain itself.** Whatever the cause of the process death, the next full run that hits it must say which case was running and what signal or exit code ended it, without a rerun.

**Reference context.**

| System | Language | Relevance |
| -- | -- | -- |
| `test/gates-budget-ceiling.test.mjs` case 1 | Node ESM | Holds the `Date.now() - t0 < 4000` assertion |
| `test/helpers/gates-budget.mjs` | Node ESM | `repo`, `pkg`, `gates` helpers; package scripts run as `npm run <name>` |
| `test/gates-rung-stdout-overflow.test.mjs` | Node ESM | Six cases; case 5 writes 70 MiB through `yes \| head` |
| `plugin/skills/faff/bin/lib/gates-exec.js` | JavaScript (legacy module, no `.ts` source) | `runSingleSpawnSync` passes `maxBuffer: MAX_RUNG_STDOUT_BYTES`; `classifyRungResult` writes the overflow detail from the same constant |
| `.dagger/modules/ci/src/index.ts` `runSuite` | TypeScript (Dagger module, contributor-only) | The full suite's failure output. Pull request 1733 has merged (`dcba305b`): the rule inventory step is gone from this file's validate ladder; `runSuite` is unchanged |
| `.dagger/modules/ci/src/feedback.mjs`, `test/ci-feedback.test.mjs` | Node ESM | Pure helpers for the Dagger module and their tests |
| `scripts/unit-dagger.mjs`, `test/gates-dagger-runner.test.mjs` | Node ESM | The UNIT runner and its tests, which use a fake `dagger` client |

**Scope statement.** Two test files, one optional parameter on one gate function, and the contributor-only Dagger runner's failure output.

## 2. OUT OF SCOPE

* **The other intermittent files.** `test/adversarial-call.test.mjs` (elapsed bounds of 260 to 1,000 ms, comment of 31 December 2026), `test/ledger-concurrency.test.mjs`, `test/shipped-closeout.test.mjs`, `test/review-acceptance-schema.test.mjs` (also a file-level process death, `FAFF-1633` build, first gate run), the tsconfig `realSources()` case, and the files of `FAFF-1401`, `FAFF-1440` and `FAFF-1453`. Why excluded: the ticket asks for the two named files first. **Chosen:** the other files stay out; the failure log this change adds is what shows their cause. (ratified: human) "all as recommended" (operator, 1 January 2027). Extension point: each file's own cases; the case-start helper defined under WHAT can be reused by any file.
* **The gate record naming every failing test.** Why excluded: `FAFF-1254` tracks it ("The UNIT rung's detail names every failing test"). This spec only writes the failure output to a file and names the file in the record. Extension point: `plugin/skills/faff/bin/lib/gates-failure-detail.ts` (`GateDiagnostic`).
* **The shared engine's memory and load since 17:40 UTC on 1 January 2027.** Why excluded: engine operations, outside this repository.
* **Cases 2 and 3 of `test/gates-budget-ceiling.test.mjs`.** They leave about one second between a `sleep 3` unit and a 4 second ceiling on the call clock. Why excluded: neither failed in the box outputs or in the host runs at 48 at a time. Extension point: the same file; the failure modes under HOW name the signal.
* **The Node 20 and Node 24 containers running at the same time, and the `--test-concurrency=16` setting.** Why excluded: a suite-wide tuning change with its own cost; the two fixes here remove the known load dependence without it. Extension point: `runSuite` and `check` in `index.ts`.
* **`FAFF-1640`** (CI's coverage archive step). Why excluded: a separate CI workflow defect. Extension point: `.github/workflows/validate.yml`.

## 3. WHAT: vocabulary and interfaces

| Term | Meaning |
| -- | -- |
| Process death | A test file's process ends before it reports its cases. Node records it as one file-level `not ok` with `error: 'test failed'` and a `signal:` or `exitCode:` field. |
| Case-start line | One line a test file writes to stderr as each case starts, naming the file and the case. Node's TAP reporter shows it as a `# ` line. |
| Failure log | A file the UNIT runner writes when a full Dagger check fails, holding the Dagger CLI's error output. |
| Test ceiling | A per-stream output limit a test passes to the single-spawn rung path in place of `MAX_RUNG_STDOUT_BYTES`. |

**Single-spawn path, optional ceiling.**

```
FUNCTION runSingleSpawnSync(rung, root, rung_timeout_ms, max_stream_bytes = MAX_RUNG_STDOUT_BYTES) -> RungResult
  # spawnSync maxBuffer := max_stream_bytes
  # runRung never passes max_stream_bytes, so production behaviour is unchanged

FUNCTION classifyRungResult(..., max_stream_bytes = MAX_RUNG_STDOUT_BYTES)
  # the stdout-overflow detail names the ceiling that applied:
  #   "rung output (stdout or stderr) exceeded the <N> MiB per-stream ceiling; ..."
  #   N = max_stream_bytes / 1 MiB, printed without trailing zeros when fractional
```

A trailing argument or an options object are both fine; no existing caller changes, and the production detail stays byte-identical (`exceeded the 64 MiB per-stream ceiling`).

**Case-start line.**

```
FORMAT case_start_line:
  "faff-case-start: <repository-relative test file> > <case title>\n"   # written to stderr
```

A small helper under `test/helpers/` registers it for a file. The test file passes its own `import.meta.url`, from which the helper derives the repository-relative path, so a file can only name itself through the helper. The helper replaces CR and LF in a title with spaces, so each case-start line and each `UNIT died:` entry is one physical line. Only the two files in this ticket use it.

**Failure log.**

```
FILE .faff/gates/unit-failure.log       # gitignored (.faff/.gitignore ignores everything but named subtrees)
  written:   when a full Dagger check (no test paths) exits non-zero
  content:   the Dagger CLI's stderr from that call, redacted first (below), then cut to its last 16 MiB
  mode:      0600, replaced on each failed check
  redacted:  passed through the same secret redaction the gate applies to its detail
             (the configured secret values from knownSecrets and the secret-shape scrub
             redactDetail uses) before it is written
  guarded:   the directory is checked and created with checkProgressDir, and the log path is
             confirmed ignored by git (the ensureProgressIgnored rule) before the write
  summary:   before the announcement, one stdout line per file-level process death, passed
             through the same redaction as the log before it is printed:
             "UNIT died: <file> (<signal or exitCode>) last case: <case title or none>"
             at most 3 lines, each cut to 120 characters, then "UNIT died: and <n> more"
             if there are more
  announced: the runner's last stdout line on failure is
             "UNIT failure output: .faff/gates/unit-failure.log"
```

The summary lines come from a second pure function in `feedback.mjs`, `deathSummary(text) -> String[]`, which reads the collected Dagger stderr and returns one entry per file-level record present in `failureExcerpt`'s output there, with its `signal:` or `exitCode:` value and the case-start line printed beside it. It counts only what the excerpt holds: records cut by the excerpt's 200-line cap are not counted, so `<n>` in "and <n> more" is the number of further records in the excerpt, and the full report stays in the container. Three lines of 120 characters plus the announcement stay under the gate's 500-character tail.

`unit-dagger.mjs` already imports `plugin/skills/faff/bin/lib/gates.js` as a default import, and `gates-progress.js` exports `checkProgressDir`, `ensureProgressIgnored`, `redactDetail` and `knownSecrets`, so the runner imports them the same way; no shipped export changes.

No faff command other than the gate's own progress code reads `.faff/gates/` (checked with a search of `plugin/skills/faff/bin/lib` on `origin/main`), so no run artifact, evidence anchor or bundle picks the log up.

The runner forwards the Dagger CLI's stderr to its own stderr as it arrives. When the runner's own stderr is a terminal, it keeps today's `inherit` and writes no log, so an operator at a terminal keeps Dagger's interactive progress display; the gate always runs the runner with piped output, so gate runs always get the log.

**Dagger failure output.** When the suite fails, the output `runSuite` prints keeps today's `not ok` blocks and adds, for each file-level process death, the last case-start line that file wrote. The selection is a pure function in `feedback.mjs` so `test/ci-feedback.test.mjs` can cover it with TAP fixtures. It runs in the container against `/tmp/report.tap`; `feedback.mjs` is already part of the module's source upload.

```
FUNCTION failureExcerpt(tap: String) -> String
  1. FOR each top-level "not ok N - <name>" line, in report order:
     a. Append that line and up to 16 following lines (today's block)
     b. IF <name> is a test file path (absolute "/repo/test/..." or "test/..."):
        append the last "# faff-case-start: <that file, repository-relative> > ..." line
        that appears before the record, or "# no case-start line for <file>" if none
  2. Cap the result at 200 lines, as today's "head -200" does
  3. Append the report's last 15 lines, as today's "tail -15" does
```

**Decision: how to make the overflow case stop depending on free memory.**

* Keep the 70 MiB case and run the file alone after the concurrent suite: splits `runSuite` into concurrent and serial runs on both Node versions; the case still holds 300 MB.
* Diagnosis only: the gate stays blocked until someone acts on the next failure.
* Overflow a small test ceiling through the production single-spawn path: the same `spawnSync` ENOBUFS branch and classifier run on real output, with a few megabytes of memory. The 64 MiB value and its wiring are checked without generating 64 MiB.

**Chosen:** overflow a test ceiling of 1 MiB with about 2 MiB of real output through `runSingleSpawnSync`, and check the production ceiling separately (see HOW). It removes the memory use whatever the engine is doing, needs no change to how the suite is scheduled, and keeps the classifier under real output. The trade-off, recorded under design decision rationale: no test any longer pushes 64 MiB through the path.

**Decision: how the budget-ceiling case proves the call did not wait.**

* Widen the bound (for example a longer `sleep` and a larger limit): still a race, and the retry step at the end of the case then needs a higher ceiling and a longer run.
* Assert on the cut unit's recorded `duration_ms` in the progress file: it leaves out the CLI's start, but it is still an elapsed bound.
* An order: the unit writes a marker file only if it runs to completion; the test asserts the marker is absent when the call returns.

**Chosen:** the marker. The unit becomes `sleep 4 && touch <marker>`, with the marker path outside the fixture repository (a temporary directory of the test's own), so it never changes the tree the gate hashes for `--resume`. After the first call the test asserts the marker does not exist, beside the existing `status 3`, `units_done 1`, `exceeds-call-budget` and `ceiling_secs 2` assertions. The case drops its `Date.now()` check. The ceiling cut kills the unit's process group (`spawnAsync` `killGroup`), so the marker cannot appear later either; step 4b of the procedure checks this.

## 4. HOW: behaviour

**Budget-ceiling case 1 after the change.**

```
PROCEDURE ceiling_case():
  1. marker := <own temp dir>/finished            # outside the fixture repo
  2. dir := repo(pkg({ lint: "sleep 4 && touch <marker>", test: "true" }))
  3. first := gates(dir, --json --resume --budget-secs 1 --run-dir <owned> --unit ABC-1)   # ceiling 2 s
  4. ASSERT marker does not exist                 # the call returned before the unit could finish
  4b. Wait 4 s after the call returns (the unit ran for less than that before the cut), then ASSERT marker still does not exist
      # proves the ceiling cut stopped the unit, not only that the call returned early
  5. ASSERT first.status = 3, units_done = 1, the done record's reason = "exceeds-call-budget", ceiling_secs = 2
  6. The rest of the case (needs-human on the next call, ceiling retry with --budget-secs 8) is unchanged
```

**Overflow file after the change.**

* Case 5 calls `runSingleSpawnSync` with a 1 MiB test ceiling and a command that writes about 2 MiB (the existing `yes | head -c <bytes>` form is fine). It asserts `status: "errored"`, `reason: "stdout-overflow"` and a detail matching `exceeded the 1 MiB per-stream ceiling`.
* A new case pins the production wiring without output: `classifyRungResult` given a synthetic `{ error: { code: "ENOBUFS" }, status: null }` and no ceiling argument yields a detail matching `exceeded the 64 MiB per-stream ceiling`. Case 1 still pins `MAX_RUNG_STDOUT_BYTES` at 64 MiB.
* Another new case pins that the production rung path passes no ceiling, so `spawnSync` receives `maxBuffer` equal to `MAX_RUNG_STDOUT_BYTES` (see DONE).
* Cases 1 to 4 and case 6 keep their assertions verbatim.
* The file registers the case-start helper, so each case writes its case-start line.

**Budget-ceiling file.** It registers the case-start helper too. No other case changes.

**Runner on a failed full check.** When its own stderr is not a terminal, `unit-dagger.mjs` pipes the Dagger CLI's stderr, forwards each chunk to its own stderr, and on a non-zero exit writes everything it received to the failure log and prints the announcement line last on stdout. On success, or for focused or affected runs, it writes no log and leaves an earlier one in place. The gate's detail is the last 500 characters of the runner's stderr followed by its stdout (`gates-exec.js`, `(stderr + stdout).slice(-500)`), so the forwarded Dagger output comes first and the announcement, the last stdout line, always lands at the end of the gate record. The runner redacts the collected stderr before cutting it to its last 16 MiB, so no secret is split at the cut.

**Anti-pattern:** raising the 4,000 ms bound or adding a retry. Why: both still fail on a busy enough machine, and a retry hides a real defect behind a second pass.

**Anti-pattern:** lowering `MAX_RUNG_STDOUT_BYTES` or the production `maxBuffer`. Why: real UNIT rungs emit several megabytes of TAP; the ceiling exists for them.

**Anti-pattern:** adding the file to `gates.serial_tests` as the fix. Why: that setting only affects the local file pool; the full Dagger suite does not read it.

**Edge cases.**

| Case | Behaviour |
| -- | -- |
| A file-level death with no case-start line (a file outside this ticket) | The excerpt prints `# no case-start line for <file>`; the record and its `signal:` line still print |
| The same file fails on Node 20 and Node 24 | Each version's output carries its own excerpt; the failure log holds both |
| The failure log cannot be written (read-only `.faff/`) | The runner prints the reason on stderr and keeps its non-zero exit; a log failure never turns a failed check into a pass |
| Two checks fail in a row | The second log replaces the first |
| The runner's stderr is a terminal | Today's behaviour: Dagger's stderr is inherited and no log is written |
| The log path is not ignored by git, or `.faff/gates` is a symlink | No log is written; the runner prints the reason on stderr and keeps its non-zero exit |

**Failure modes.**

* **The failure:** the overflow file still dies in the box after this change, so memory was not the cause.
  * **How you'd know:** the gate record names the failure log, and the log shows the file-level record with its `signal:` or `exitCode:` and the last case-start line.
  * **What it means:** the fixes stay (the memory use was real and the elapsed bound was reproduced). Reopen this ticket with the case and signal from the log.
* **The failure:** Node 20 or Node 24 does not report a dying file's stderr as `# ` lines ahead of its record.
  * **How you'd know:** the builder's fixture from a real Node 20 and Node 24 run (see Assumptions) has no `# faff-case-start:` lines.
  * **What it means:** narrow: keep the failure log and the signal; record the case-start gap as discovered scope.
* **The failure:** cases 2 or 3 of the budget-ceiling file fail under load.
  * **How you'd know:** a case-level `not ok` naming either case in a box gate output.
  * **What it means:** a follow-up on the same file.

## Scenarios

```
Given a fixture repository whose lint unit sleeps 4 seconds and then writes a marker file outside the repository
When faff gates run --json --resume --budget-secs 1 returns with the CLI process start delayed 3 seconds
Then it exits 3 with units_done 1
And the marker file does not exist
And the progress record for the unit has reason exceeds-call-budget and ceiling_secs 2
```

```
Given a single-spawn rung that writes about 2 MiB to stdout under a 1 MiB test ceiling
When the rung runs
Then the result is errored with reason stdout-overflow
And the detail says the output exceeded the 1 MiB per-stream ceiling
```

```
Given a Dagger TAP report in which one test file's process was killed after it wrote case-start lines for two cases
When the failure excerpt is built from that report
Then the excerpt holds the file-level not ok line with its signal line
And the excerpt holds the case-start line of the second case
```

```
Given a full Dagger check that exits non-zero
When the UNIT runner finishes
Then .faff/gates/unit-failure.log holds the Dagger CLI's error output
And the runner's last stdout line is UNIT failure output: .faff/gates/unit-failure.log
And the runner exits non-zero
```

```
Given a full Dagger check in which one test file's process was killed with SIGKILL while its second case was running
When the UNIT runner finishes
Then the line before the announcement reads UNIT died: followed by that file, SIGKILL and the second case's title
```


## 5. DESIGN DECISION RATIONALE

**Where to fix the overflow file's memory use?** Options and trade-offs are under WHAT. **Chosen:** small test ceiling. What is lost is a run of 64 MiB through the path; the path, the branch and the message are the same code, and the constant and its wiring are still pinned.

**Replace the elapsed bound with an order or widen it?** Options are under WHAT. **Chosen:** the marker, placed outside the fixture repository so the gate's tree hash is unaffected.

**Where should the diagnosis reach the builder?**

* Extend `GateDiagnostic` to carry the signal and the case into the 500-character record: shipped code, overlaps `FAFF-1254`, and the record has little room.
* Write the Dagger failure output to a gitignored log and name the log in the record: contributor-only, keeps all of the output, no change to shipped detail rules.
* **Chosen:** the failure log, plus the case-start lines and the excerpt function so the output itself names the running case. `FAFF-1254` can later move the same facts into the record.

**How does the diagnosis reach a reader who cannot open the log?** The log is a file in the build checkout; the box or checkout may not be kept, and today's evidence came from saved gate outputs.

* State that the gate runs in a worktree that stays on the host: not checked for every setup, and the gate record still names nothing.
* Print a short summary of each dying file on the runner's stdout before the announcement, so it lands in the gate's 500-character tail.
* **Chosen:** the summary lines. (ratified: human) "all as recommended" (operator, 1 January 2027). The gate record names the file, its signal or exit code and the running case; the log keeps the full output.

**What counts as a passing smoke test while other files are still intermittent?**

* Require a clean full gate: the build can be blocked by files this ticket leaves out.
* Accept a failure confined to other files when the gate record names the failure log.
* **Chosen:** the second. (ratified: human) "all as recommended" (operator, 1 January 2027). This ticket's build can therefore pass while the full gate still fails on another file; a failure in either of the two files in scope still fails the smoke test.

**Case-start lines in two files or in the suite preload?**

* Preload (`test/hermetic-env.mjs`): every file gains them, a wider change with output in every report.
* Two files through a helper: matches the ticket's scope; other files opt in later.
* **Chosen:** the helper, used by the two files.

## 6. OPEN QUESTIONS AND ASSUMPTIONS

**Open questions.** None. The operator settled the scope and smoke-test questions on 1 January 2027 (see OUT OF SCOPE and DESIGN DECISION RATIONALE).

**Assumptions.**

* **Assumes:** Node 20 and Node 24 pass a top-level `beforeEach` hook a context whose `name` is the case title, and show a test file's stderr as `# ` lines in the TAP report ahead of a file-level record. Check before building: run a three-case fixture whose second case kills its own process through Dagger focused feedback (`./scripts/unit-dagger.mjs <fixture path>` in the box) or the Node 20 and 24 images, and save the two TAP reports as the `test/ci-feedback.test.mjs` fixtures. If the hook context lacks `name`, write the line as the first statement of each case instead.
* **Assumes:** the build runs its full gate in the command-only box on the shared engine, as the failing builds did. Check: `uname -s` prints `Linux` and `./scripts/unit-dagger.mjs --status` names a Dagger engine. No DONE item rests on the pull request description; records go in the build's acceptance evidence or in the tests (operator, 1 January 2027; see `FAFF-1645`). The delayed-start control, the load run and the memory measurement may run in the box or on any other host.

## 7. DONE: definition of done

### From WHY

- [ ] Budget-ceiling load independence, by a fixed control: delay the CLI process's start by 3 seconds (for example with `NODE_OPTIONS=--import` of a module that waits 3 seconds before returning). The unchanged case 1 fails under that delay; the changed case 1 passes under it in 32 of 32 runs; each run must finish and report case 1, and a run that does not counts as a failure. Supporting check: 32 copies of `test/gates-budget-ceiling.test.mjs` alone, run 48 at a time, show 0 failures of case 1, a copy that does not report case 1 counting as a failure (failures of cases 2 or 3 are recorded as the follow-up failure mode, not as a failure of this item). Commands, counts and results are recorded in the build's acceptance evidence for this item (the `verified` text `faff graft record-criteria` stores).
- [ ] Overflow memory: the overflow file's peak resident memory, run alone on the same host, is below 100 MB (about 300 MB before the change on the 8-core macOS host). The measurement and command are recorded in the build's acceptance evidence for this item (the `verified` text `faff graft record-criteria` stores). This item, not a load run, carries the overflow file's fix, because the process death does not reproduce on macOS; the box smoke test below is the check in the setting where it did.
- [ ] Apart from two named changes, no assertion in either file is removed or weakened (diff review). The two changes: budget-ceiling case 1's `Date.now() - t0 < 4000` check is replaced by the marker assertion, and overflow case 5's output size and detail assertion follow the 1 MiB test ceiling, with the 64 MiB detail moved to the new synthetic case.

### From WHAT

- [ ] `runSingleSpawnSync` and `classifyRungResult` accept an optional per-stream ceiling; `runRung` and every other existing caller pass none, and the production overflow detail is byte-identical.
- [ ] A test in `test/gates-rung-stdout-overflow.test.mjs` pins that the production rung path uses the default ceiling: a rung run through `runRung` (or whatever entry the CLI uses) reaches `spawnSync` with `maxBuffer` equal to `MAX_RUNG_STDOUT_BYTES`, checked by a spy on the spawn call or an equivalent observation, without generating 64 MiB.
- [ ] Unless the fixture capture below shows no `# faff-case-start:` lines: a test helper under `test/helpers/` writes `faff-case-start: <file> > <case title>` to stderr as each case starts, and both files use it. In that fallback, the third scenario is replaced by a test that the excerpt holds the file-level record with its `signal:` line.
- [ ] `feedback.mjs` exports the failure excerpt function, and `runSuite` in `index.ts` prints its result on failure in place of today's `grep` and `tail` lines.
- [ ] `feedback.mjs` exports `deathSummary`; `scripts/unit-dagger.mjs` prints its lines (at most 3, each at most 120 characters, then an "and <n> more" line) just before the announcement on a failed full check.
- [ ] `scripts/unit-dagger.mjs`, with its stderr not a terminal, writes `.faff/gates/unit-failure.log` (mode 0600, redacted, in a checked and git-ignored directory) on a failed full check and prints `UNIT failure output: .faff/gates/unit-failure.log` as its last stdout line.

### From HOW

- [ ] Budget-ceiling case 1 asserts the marker is absent after the first call and again 4 seconds after the call returned, keeps its other assertions, and has no wall-clock assertion.
- [ ] Overflow case 5 drives 2 MiB through a 1 MiB test ceiling and asserts `stdout-overflow` and the 1 MiB detail; a new case asserts the 64 MiB detail from a synthetic ENOBUFS result; cases 1 to 4 and 6 are unchanged.
- [ ] The Node 20 and Node 24 fixtures in `test/ci-feedback.test.mjs` are captured from real runs of the assumption's three-case fixture, and each fixture file starts with a comment naming the Node version and the command that captured it. If the captures show no `# faff-case-start:` lines, the case-start helper and step 1b of the excerpt are left out, the gap is recorded as discovered scope, and the failure log and the signal line still ship.
- [ ] `test/ci-feedback.test.mjs` covers the excerpt function with those fixtures: a killed file with case-start lines, a killed file without them, and an ordinary case failure, which keeps today's block.
- [ ] A test covers the helper: a title containing CR or LF produces one case-start line with spaces in their place, and the path comes from the passed `import.meta.url`.
- [ ] `test/gates-dagger-runner.test.mjs` covers the runner with its fake client: a failed full check writes the log and prints the announcement last, preceded by one `UNIT died:` line for a killed file in the fake output and by nothing when no file died; a configured secret value in the fake client's stderr appears neither in the log nor in a `UNIT died:` line; four killed files give 3 `UNIT died:` lines, each at most 120 characters, then `UNIT died: and 1 more`, and a record cut by the excerpt's 200-line cap is not counted; a runner whose stderr is a terminal inherits the Dagger CLI's stderr and writes no log; two failed checks in a row leave a log holding only the second check's output; a passing check, a focused run, a failed log write and an unignored log path behave as the edge-case table says.
- [ ] `test/gates-budget-ceiling.test.mjs`, `test/gates-rung-stdout-overflow.test.mjs`, `test/ci-feedback.test.mjs`, `test/gates-dagger-runner.test.mjs` and `test/gates-local-shard.test.mjs` pass on the host.

### Integration smoke test

```
PROCEDURE smoke:
  1. In the command-only box, run the full gate on the branch: faff gates run --json
  2. Expect the UNIT rung to pass on its first run, or to fail only on test files other than
     the two in this ticket with the gate record naming .faff/gates/unit-failure.log.
     The failure log decides which files failed: a file-level death names its file in the
     "not ok" line; a case failure names it in the record's location: field.
     Either kind of failure, a file-level death or a case failure, in another file meets step 2
  3. Run it once more; this second run must also meet step 2 on its own (the two runs may differ in which other files fail)
  4. Record both results, the summary lines, the failing files read from each failure log
     and the log's path in the build's
     acceptance evidence for this procedure (faff graft record-criteria)
```

## Already shipped against this surface

* `FAFF-1356` (Done): halved, then quartered, the local gate's shard concurrency for timing-sensitive tests. It did not touch the Dagger suite, which has its own `--test-concurrency=16`.

## Methodology critique

Methodology: faffter-dark-methodology-agile-delivery

**Right-sized? (ticket size)**

* Two test fixes, one optional parameter in `gates-exec.js`, two pure functions in `feedback.mjs` with their calls in `index.ts` and the runner, and the runner's failure log, each with tests: one to two days, one pull request.
* No split: the diagnosis and the fixes serve one outcome. Fixes without the diagnosis would leave the cause unconfirmable.

**Workstream fit?**

* No issues. A bug with no project, raised to High at the operator's word on 1 January 2027, with builds waiting on it.

**Dependencies surfaced?**

* `FAFF-1254` (name the failing tests in the unit rung) overlaps the diagnosis. The spec keeps to a log file and leaves the gate record's rules to `FAFF-1254`; no blocker either way.
* The other intermittent files (the comments on this ticket of 31 December 2026 and 1 January 2027, and `FAFF-1401`, `FAFF-1440`, `FAFF-1453`) stay out by the operator's decision. `test/review-acceptance-schema.test.mjs` failed with the same file-level record as the overflow file, which fits the memory explanation; the case-start helper and the failure log will show whether it shares the cause.

**Risk profile?**

* The main risk is that memory is not the cause of the overflow file's deaths; the failure log turns the next death into evidence. No spike is needed.
* The Node 20 and 24 TAP shapes are checked at the start of the build (the first assumption).

confidence: high
build-tier: complex
admissibility: admissible
spec-review: approve

```faff-contract:spec-readiness
{"confidence":"high","decisions":[{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"assumes"},{"marker":"assumes"}],"self_review":[{"severity":"major","finding":"Piping the Dagger CLI's stderr in every case would replace Dagger's interactive progress display for an operator at a terminal.","disposition":"fixed","disposition_rationale":"The runner pipes and logs only when its own stderr is not a terminal; the gate always runs it with piped output. Added to the interface, the edge-case table and the DONE item."},{"severity":"minor","finding":"The rejected option 'time the call inside the CLI' claimed the gate output has no call-clock end, which was not checked.","disposition":"fixed","disposition_rationale":"Replaced with the verified alternative: the cut unit's recorded duration_ms in the progress file (gates-select.js), still an elapsed bound."},{"severity":"major","finding":"faff admissible --author-diagnostics flagged the Scenarios assertion bullets that name repository test files.","disposition":"fixed","disposition_rationale":"Moved both checks (the load run and the memory measurement) to DONE, where they already had items; recheck reports no major findings."}]}
```
