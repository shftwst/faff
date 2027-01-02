# FAFF-1556: Sentry ages one member per worker, and an unattended run parks only that member

> Spec: faffter-dark-nlspec · 2027-01-01 · interactive · claude-code/unknown · faff 0.49.0 · confidence: high. Full spec on Linear FAFF-1556.

Spec for FAFF-1556 (Sentry's stall check treats waiting and finished build members as stalled, and an unattended run can park them). Readers: the builder and the human reviewers. Line numbers are from `origin/main` at `f1151d07e`.

Order of work:

- FAFF-1556 merges first. It blocks FAFF-1544 (faff records the `build-start` event itself when it prepares a build dispatch).
- This spec changes FAFF-1544's spec. The list is under "What this changes in FAFF-1544's spec".

## WHY

Sentry's member stall check should age a worker, and today it ages every issue that has a `build-start` row and no ledger outcome. After this change Sentry sorts those issues into four states and ages only the one member each worker should be making progress on:

| State | Meaning | Aged by the member check | Named by the run-scoped verdict |
|---|---|---|---|
| running | an independent issue, or the member a chain's worker is on | yes | yes |
| waiting | a chain member the worker has not reached | no | no |
| finished | a chain member the worker has moved past | no | no |
| returned | the worker came back and the return was verified; the issue waits for the serial merge | no | no |

Sentry learns the chain from a new optional `data.chain` list on the `build-start` row, and learns the verified return from a `returned.<issue>` file that `faff dispatch verify-member --record` writes. A checkpoint that acts on `pause` parks the issues Sentry names, so it parks only running members.

What closes at this merge: the returned state, because both bundled executors already run `verify-member --record`. The waiting and finished states close when FAFF-1544 writes `data.chain`; until then hand-written rows are aged as today.

**Problem.** `sentryInflightMembers` (`plugin/skills/faff/bin/lib/sentry.js` line 710) lists every issue with a row and no outcome, `evalMemberStall` (line 740) ages each one from the later of its own heartbeat and its own row, and the run-scoped grace (lines 849 to 856) names the whole list. A collision chain runs in one worker that ticks only its current member, and a returned member stops ticking until the serial merge records its outcome, so these members pass the 900-second window while nothing is wrong, and an unattended run parks them (`plugin/skills/faff/bin/lib/run-checkpoint.ts` lines 172 to 186 and 220 to 223). In run `run-20260901-071649-fly-l3` three issues that had never ticked were tripped 8490 seconds after their rows, one second after the first of the four shipped (events seq 18 to 25, read for this spec).

Design principles:

- **Supervise workers, name members.** Each worker has exactly one running member at a time. A stale worker yields one verdict, for that member.
- **Fail toward supervision.** A row with no usable chain, a missing return file or a malformed input leaves the member aged exactly as today. No input can only be read as "skip this member".
- **Dispatch still starts the obligation.** A dispatched independent issue that never ticks, and a chain whose worker never ticks, still trip from the row.
- **No new evidence vocabulary from a writer in this change.** The one schema addition lands here with no writer, as `verification/evidence/README.md` lines 48 to 55 require. The verdict keeps its present fields.
- **The grace keeps its trigger.** The run-scoped grace still applies while any issue has a row and no outcome. Only the names it carries change.

Reference context:

| System | Language | Relevance |
|---|---|---|
| `plugin/skills/faff/bin/lib/sentry.js` lines 352 to 389, 710 to 763, 804 to 805, 833, 849 to 856, 1257 to 1272 | JavaScript, governance region | signal normalisation, the in-flight list, the member check, the member cap, the run-scoped grace, the heartbeat file reads |
| `plugin/skills/faff/bin/lib/heartbeat.js` lines 105 to 121, 148 to 167 | JavaScript, governance region | `heartbeat.<issue>` naming, the silent-null reader, the atomic single-value write |
| `plugin/skills/faff/bin/lib/dispatch-verify.ts` lines 126 to 177 | TypeScript, factory region | `verify-member`; with `--record` and verdict `agree` it appends the `evidence_persisted` entry (lines 167 to 171) |
| `plugin/skills/faff/bin/lib/run-checkpoint.ts` lines 172 to 186, 220 to 223 | TypeScript | turns the verdicts' `member` and `evidence.in_flight` names into `park_issues`. Not edited |
| `plugin/skills/faffter-dark-concurrency-parallel/SKILL.md` lines 40, 45, 48, 52, 56 to 67, 86 | Markdown | one worker per chain, ticks for the current member, the member-park procedure, `verify-member --record` on each return |
| `plugin/skills/faffter-noon-concurrency-sequential/SKILL.md` line 40 | Markdown | the sequential executor also runs `verify-member --record` for each returned member |
| `verification/evidence/v0.4/schema/events/build-start.schema.json` and its bundled copy under `plugin/skills/faff/contracts/evidence-v0.4/` | JSON Schema | closed `data` object; `faff events append` drops keys outside it (`events.js` line 595) |

Scope: the change sits in Sentry's member supervision and the two commands and one skill file that feed or act on it; it does not change who writes `build-start`.

## OUT OF SCOPE

| Item | Reason | Where a later issue would extend it |
|---|---|---|
| Who writes the `build-start` row, and writing `data.chain` on it | FAFF-1544 makes `faff dispatch prepare-build` the writer. A schema lands before its writer, in a separate pull request | `plugin/skills/faff/bin/lib/dispatch-prepare.ts` |
| The length of the stall window | The ticket keeps it out | `sentry.stall_window_secs` |
| Recording the verified return as an event in `events.jsonl` | A new event type needs its schema merged before a writer, so it cannot ship in this pull request. The file is enough to order the return against the dispatch | `dispatch-verify.ts`, a new event schema |
| New fields on the `sentry-checkpoint` verdict that list held members | The verdict schema is closed, and Sentry would be the writer | `sentry-checkpoint.schema.json` |
| The Stop hook that still blocks a session after a Sentry abort | FAFF-1446 owns it | `inflightcheck.js` |
| The hand-written `agent-dispatch` event | FAFF-1558 owns it. It names a fan-out of several units, not a chain | `events.js` |
| Executors that verify returns without `--record` | They get no return file and their returned members age as today | `plugin/skills/faff/references/l4.md` obligation 6 |

One excluded item was an open question. The operator settled it on 30 December 2026: leave it.

- **Hand-written rows before FAFF-1544.** A hand-written row carries no `data.chain` unless the agent adds it, so its chain members are aged as today. The hand step is prose that agents skip (64 of 225 built issues have no row, per the ticket), FAFF-1544 removes it, and a writer cannot ship in the same pull request as the schema. A later issue would extend `plugin/skills/faff-beep-boop/SKILL.md` line 385.

## Already shipped against this surface

- FAFF-327 (Done): the in-flight list, `evalMemberStall`, the member cap at `pause`.
- `FAFF-553` (named in the code): the run-scoped in-flight grace.
- `FAFF-1140` (named in the code): one rule for when a run acts on abort and pause.

## WHAT

### Vocabulary

| Term | Meaning |
|---|---|
| In-flight member | An issue with a `build-start` row and no key in `ledger.outcomes` (today's rule, unchanged) |
| Chain | The ordered issues one `prepare-build` call sent to one worker, as written in `data.chain` on each member's row |
| Usable chain | A `data.chain` value that is an array of two or more distinct non-empty strings and includes the row's own issue |
| Ticked | A member whose `heartbeat.<issue>` timestamp parses and is not earlier than its latest `build-start` row |
| Lead | The one member of a group that Sentry treats as running |
| Held member | An in-flight member in state waiting, finished or returned |
| Return file | `<run_dir>/returned.<issue>`: one ISO timestamp and a newline, written by `verify-member --record` |
| Stall window | `sentry.stall_window_secs`, 900 seconds in the delivery profile |

### Types

```
RECORD BuildStartRow (one addition):
  data.chain: List<String>?          # optional; schema: array of strings, nothing else constrained
                                     # no writer in this change; hand rows may carry it through faff events append

RECORD InflightMember:               # sentryInflightMembers output
  issue: String
  last_build_start_ts: IsoTimestamp  # unchanged
  chain: List<String> | null         # new: the usable chain of the row that supplied last_build_start_ts, else null

ENUM MemberState: running | waiting | finished | returned

RECORD MemberStatus:                 # sentryMemberStates output, one per in-flight member, input order kept
  issue, last_build_start_ts, chain  # copied
  state: MemberState

RECORD SentrySignals (one addition):
  member_returns: Map<String, IsoTimestamp | null>   # the caller's returned.<issue> reads;
                                                     # normalised exactly as member_beats is (sentry.js lines 380 to 387)

FILE returned.<issue>:               # in the run directory, beside heartbeat.<issue>
  content: IsoTimestamp + "\n"       # the time verify-member finished recording; atomic tmp-and-rename write
```

The member-scoped verdict and the run-scoped verdict keep today's fields: `signal`, `severity`, `scope`, `member`, `evidence.heartbeat_age_secs`, `evidence.source`, and for the grace `evidence.in_flight` and `evidence.grace`.

### Interfaces

| Surface | Change |
|---|---|
| `sentryInflightMembers(events, ledger, profile)` | Same members as today. Each entry gains `chain` |
| `sentryMemberStates(inflight, ledger, memberBeats, memberReturns, nowMs)` | New pure function, exported. Returns `List<MemberStatus>` |
| `evalMemberStall(inflight, memberBeats, nowMs, th, profile)` | Unchanged. `evaluateDerailment` passes it the running members only |
| `evaluateDerailment` | The grace still tests the whole in-flight list for emptiness. `evidence.in_flight` holds the running members' issues, in list order |
| `faff sentry check` | Also reads `returned.<issue>` for each in-flight member. Flags, exit codes and payload keys unchanged |
| `heartbeat.js` | Two new exports beside the member heartbeat pair: a return-file reader with the silent-null contract of `readMemberHeartbeatFile`, and a writer over `atomicWriteSingleValueFile` |
| `faff dispatch verify-member --record` | On verdict `agree`, after the ledger step succeeds, writes `returned.<issue>`. Stdout, exit codes and the ledger are unchanged |
| `build-start` schema, v0.4 | `data.chain` added to the per-type source, the composed `run-event.schema.json` and the bundled copy |
| `faff run checkpoint`, `faff dispatch await-return`, the detached poller | No code change. They read the Sentry payload. The poller never acts on `pause` (`sentry-poller.js` lines 193 to 196). `await-return` returns the checkpoint's answer and acts on nothing itself (`dispatch-await.ts` lines 48 to 58), so a `pause` with an empty `in_flight` reaches the orchestrator as `continue` with the `pause-unattributed` judgement |

## HOW

### Flow

```
events.jsonl ──┐
run-ledger ────┤                         ┌─ running ──> evalMemberStall ──> member verdicts ─┐
heartbeat.<i> ─┼─> in-flight list ─> states ┤                                                  ├─> park_issues
returned.<i> ──┘        │                └─ waiting / finished / returned: no verdict         │
                        └─ non-empty? ──> run-scoped grace ──> evidence.in_flight = running ──┘
```

### Classifying the in-flight members

`sentryMemberStates` decides, for every in-flight member, whether its worker should be making progress on it now.

```
FUNCTION sentryMemberStates(inflight, ledger, memberBeats, memberReturns, nowMs):
  1. FOR each member m in inflight:
       m is RETURNED when all of these hold:
         a. ledger.evidence_persisted is an array holding an object whose issue equals m.issue
         b. memberReturns[m.issue] parses to a time R
         c. R > time of m.last_build_start_ts
            # strictly later: rows carry whole seconds, and on a tie the member
            # counts as dispatched again and is aged
         d. R <= nowMs
  2. Group the members that are not returned:
       a. a member with chain == null is a group of one
       b. members whose chain lists are equal, element for element, form one group
  3. FOR each group:
       a. ticked(m): memberBeats[m.issue] parses and is >= time of m.last_build_start_ts
       b. lead = the ticked member with the newest heartbeat;
                 on equal heartbeats, the one earlier in the chain
       c. IF no member is ticked: lead = the group member earliest in the chain
       d. lead is RUNNING
       e. group members earlier in the chain than lead are FINISHED
       f. group members later in the chain than lead are WAITING
  4. RETURN one MemberStatus per member, in inflight order
```

Notes on the procedure:

- A group of one has only a lead, so an issue with no usable chain is always running or returned. That is today's behaviour plus the returned state.
- Two rows are grouped only when both carry the same list. A row cannot join a chain that the other rows do not name.
- A chain member that already has an outcome or is returned is not in the group; the rest of the chain is classified without it.
- A finished member is skipped only while a later member of its chain is the lead. A member whose build failed and left no evidence can never be returned, so it leaves the finished state by one of two routes. If the worker returns, the orchestrator records its outcome. If the worker dies, the lead trips and is parked, which takes it out of the group; the newest-ticked member left becomes the lead, and so on, until the failed member is a group of one, is the lead and is aged from its last heartbeat. With later members returned and waiting for the merge, the same holds at once: they are outside the group, so the failed member is the lead.
- The waiting and finished states depend on order: a member earlier in `data.chain` than the lead is taken as finished. That holds only while a chain's worker builds its members in list order and starts a member after the one before it reaches a terminal state, which is what line 40 of `plugin/skills/faffter-dark-concurrency-parallel/SKILL.md` requires. A worker that skipped ahead would leave the skipped member finished and unaged until the worker returned or died; the run time ceiling still bounds that case.
- Step 1 needs both the ledger entry and the file. The ledger is written only by the dispatcher under custody; the file orders the verification against the latest dispatch.

### The two checks

```
PROCEDURE evaluateDerailment (member and run-scoped parts only):
  1. inflight = sentryInflightMembers(events, ledger, profile)
  2. running  = members of sentryMemberStates(inflight, ledger, member_beats, member_returns, now_ms)
                whose state is running
  3. FOR each verdict of evalMemberStall(running, member_beats, now_ms, thresholds, profile): push it
  4. Run-scoped grace (sentry.js lines 849 to 856), every guard as today, including inflight.length > 0:
       evidence.in_flight = issues of running
       evidence.grace = "in-flight-unit"
       mapped intervention = "pause"
```

- `evalMemberStall` keeps its formula: the lead's age is now minus the later of its own heartbeat and its own row.
- The member cap (`sentry.js`, the line `if (v.signal === "wall-clock-runaway" && v.scope === "member") mapped = "pause"`) is applied to each member-scoped verdict and reads no list, so it is unchanged: every verdict it sees is now for a running member.
- When every in-flight member is returned, the grace still applies and `evidence.in_flight` is an empty array. `namedIssues` then returns nothing and the checkpoint answers `continue` with a `pause-unattributed` judgement (`run-checkpoint.ts` line 221), which the run surfaces (`plugin/skills/faff-beep-boop/SKILL.md` line 77).
- `sentryInflightMembers` takes `chain` from the row that supplies `last_build_start_ts`. When two rows of one issue carry the same timestamp, the later row in the file supplies both.

### faff sentry check

`cmdSentry` already loops over the in-flight list to read `heartbeat.<issue>` (lines 1257 to 1272). In the same loop it reads `returned.<issue>` into `member_returns`. `normalizeSentrySignals` keeps only string or null values under string keys, as it does for `member_beats`. When `--member-beats-json` is supplied, the return files are still read from the run directory.

### faff dispatch verify-member

```
PROCEDURE cmdVerifyMember (addition):
  1. Existing steps up to and including the --record ledger step (lines 167 to 171)
  2. IF --record is set AND verdict is "agree" AND the ledger step did not fail
     AND (the ledger step appended a new evidence_persisted entry OR no returned.<issue> file exists):
       a. write returned.<issue> = current time as ISO, through the heartbeat.js writer
       b. IF the write throws: print one stderr line starting "faff dispatch verify-member:";
          change nothing else
  3. Print the same JSON line and return the same exit code as today
```

- The file is written whether or not the return persisted evidence files. Without a ledger entry it has no effect on Sentry (step 1a of the classification).
- An identical replay never moves the time forward: when the ledger step appends nothing (`dispatch-verify.ts` line 91, the entry equals the last one for the issue) and the file exists, the file is left as it is. Without this, a repeated `verify-member --record` on the first dispatch's evidence after a second dispatch would give the file a time later than the new row, and a hung second build would read as returned.
- A second return whose evidence entry is byte-identical to the first is treated as a replay, so that member stays running and is aged. The error is toward supervision.
- `--against-ledger` and calls without `--record` write nothing.

### Schema

- Add `chain` (`{"type": "array", "items": {"type": "string"}}`) to `data.properties` in `verification/evidence/v0.4/schema/events/build-start.schema.json`. Run `node scripts/evidence-v0.3-compose.mjs` so the composed schema and the bundled copy follow, and `--check` passes. v0.3 is unchanged.
- Add `chain` to the `build-start` row of `verification/evidence/v0.4/logs.md` (line 49 at `f1151d07e`; find the row by its name).
- Pull request 1705 (Commissaire's decision records in the v0.4 schemas) merged on 31 December 2026 as `4bdcfe5f6`. It edited `verification/evidence/README.md`, `verification/evidence/v0.4/logs.md` and the bundled `logs.md`, so build from `main` at or after that commit and find the `build-start` row by name.
- Add a changelog entry to `verification/evidence/README.md`, dated on the day of the build, that names FAFF-1556, says the field is optional and additive, says no writer emits it yet and that FAFF-1544 adds the writer.
- The schema does not constrain length or uniqueness. Sentry applies the usable-chain test.

### Member-park procedure

Step 1 of the procedure in `plugin/skills/faffter-dark-concurrency-parallel/SKILL.md` (line 60) lets a park go ahead when "the member's subagent has returned (its slot is idle)". That clause parks a member whose worker came back before its return was verified. The new line:

```
1. **Confirm the member boundary first**: if the member's subagent has returned, verify its members (obligation 6) and re-run the checkpoint; park only if the verdict still names it. Otherwise act ONLY when its liveness is genuinely dead per the verdict (`heartbeat.<issue>` AND its `build-start` baseline are both older than the stall window). **Never** interrupt a subagent that is actually still running; a live-but-slow member is left to keep polling.
```

The new line is 455 bytes and the old one 458, so the file shrinks. No other line of the file changes. A return that cannot be recorded (the first failure mode under "A verified return that Sentry cannot see") still has a way out: after the verification the verdict still names the member, and the executor parks it as today.

### Edge cases

| Input | Result |
|---|---|
| `data.chain` missing, not an array, shorter than two entries, with a repeated or empty entry, or without the row's own issue | `chain` is null; the member is a group of one |
| Rows of one worker carry different lists | Only rows with equal lists group together |
| A heartbeat older than the member's latest row (left from an earlier dispatch) | Not ticked for lead selection; `evalMemberStall` still takes the later of the two |
| `ledger.evidence_persisted` absent or not an array | No member is returned |
| Return file absent, blank, unparseable, earlier than the latest row, or later than now | Not returned |
| A member dispatched again after a verified return | The new row is later than the file, or in the same second, so the member is no longer returned. It is classified by its new row: running when that row has no usable chain or when it is its group's lead |
| The chain's worker returned and only some members are verified yet | The verified ones are returned; the rest stay one group until verified |
| No `build-start` rows | Empty lists; the payload is byte for byte today's (the regression test at `test/sentry.test.mjs` line 1524 keeps passing) |
| A sequential run | Same rules. After FAFF-1544 its members have rows, and a returned member waiting on a long merge is not aged |
| The return-file write fails | `verify-member` output and exit are unchanged; the member is aged as today |

### Failure modes

**Rows without a chain.**
- The failure: hand-written rows carry no `data.chain`, so a chain's waiting and finished members are still aged alone until FAFF-1544 writes the field.
- How you'd know: a `sentry-checkpoint` verdict names a member whose row has no `data.chain` while another issue dispatched in the same second is ticking.
- What it means: expected before FAFF-1544 merges. After it, the same sighting on a row that faff wrote is a defect in the writer.

**A verified return that Sentry cannot see.**
- The failure: the return persisted no evidence files (`evidence.js` line 1686 returns no entry), the return-file write failed, or an executor verified without `--record`. The first case is the limit the operator accepted under "What tells Sentry that a member has returned?".
- How you'd know: a member verdict names an issue whose worker has returned and that has no outcome.
- What it means: proceed. The member is aged as today. The new step 1 of the member-park procedure has the executor verify it first and park it only if the next checkpoint still names it.

**A forged input hides a hung member.**
- The failure: a worker writes its own `returned.<issue>`, keeps one chain member's heartbeat fresh, or appends `build-start` rows whose equal `data.chain` lists group another worker's issue with its own.
- How you'd know: a member with no outcome, a return file later than its row, and an `evidence_persisted` entry that predates the row; a worker that never returns while its chain's lead keeps ticking; or rows with one `data.chain` for issues that the dispatch plan sent to different workers.
- What it means: proceed. A return file counts only with a ledger entry, so a first dispatch cannot hide itself. A forged chain is not a new reach: a process that can append a row can already tick any issue's heartbeat, because `faff heartbeat` checks only that the run is `running` (`heartbeat.js` line 547), and that hides another worker's hang today. The forged rows stay in the event log. Who may append rows or tick a heartbeat is not narrowed here. The run-elapsed ceiling is unchanged.

**A worker silent for longer than the window between two chain members.**
- The failure: the worker finished one member and has not ticked for the next within 900 seconds. The lead is still the finished member, and it trips.
- How you'd know: a member verdict for a chain member whose pull request is already open.
- What it means: a property of the window length, which is out of scope. Narrow only if run records show it.

**A returned member that is never merged.**
- The failure: the executor drops a returned member from its merge queue. No member verdict fires.
- How you'd know: an issue with an `evidence_persisted` entry and no outcome at run close.
- What it means: proceed. Before this change the member would have been parked while the queue was healthy; the run-elapsed ceiling still bounds the run. An orchestrator that died after the last verified return ran no checkpoint before this change either, so no signal is lost.

### Anti-patterns

- **Anti-pattern:** infer a chain from adjacent `seq` values or equal timestamps. Why: two `prepare-build` calls can write adjacent rows, and a wrong group lets one worker's ticks cover another worker's hang.
- **Anti-pattern:** drop held members from `sentryInflightMembers`. Why: the grace, `cmdSentry`'s file reads and FAFF-1544's readers all use "a row and no outcome".
- **Anti-pattern:** read `worker-timing.jsonl` from Sentry. Why: it is best-effort telemetry that exists only when `FAFF_WORKER_TIMING=1` is set by prose (`run-timing.ts` line 1), so its absence proves nothing.
- The region rule (`regions.js` line 1489) forbids a governance module requiring a factory module. `sentry.js` requires nothing new: it reads `returned.<issue>` as a file in the run directory, as it already reads the `heartbeat.<issue>` files that factory skills write. Of the two halves of the returned state, the ledger entry written under custody is the one Sentry trusts; the file only orders that entry against the latest row.
- **Anti-pattern:** add a field to the verdict's `evidence`. Why: the `sentry-checkpoint` schema is closed and Sentry would be writing it in the same pull request as the schema.
- **Anti-pattern:** treat an `evidence_persisted` entry alone as "returned". Why: the entry has no time and survives a second dispatch of the same issue.

### Build constraints

- `sentry.js` and `heartbeat.js` stay JavaScript: both edits are small changes to existing modules.
- `dispatch-verify.ts` is TypeScript: rebuild and commit `dispatch-verify.js` and `build-manifest.json` (`cd plugin/skills/faff && npm install && npm run build`).
- New tests go under `test/` and run with `node --test`. Add no selftest case. If an existing selftest case in `sentry.js` (lines 1754 to 1786) or `heartbeat.js` has to change, move it into `test/`.
- No new command and no new flag, so `regions.js` and `lint-cli-coverage.js` need no entry.
- `plugin/skills/faffter-dark-concurrency-parallel/SKILL.md` must not grow in bytes. No other `SKILL.md` or `references/*.md` file is edited.
- The skill edit removes one condition under which a member is parked. It adds no autonomous action.

### Test fixture for the scenarios

- A temporary run directory with a ledger whose owner is `running`, `admitted` holding the issues, a fresh run heartbeat unless the scenario says otherwise, and an `events.jsonl` whose rows carry the stated times, written the way the fleet fixtures in `test/sentry.test.mjs` (line 1423 onward) write theirs.
- The stall window is 900 seconds. "Acts on pause" means the config sets `autonomous.unattended: true`.
- Heartbeat and return files are real files in the run directory. A `faff sentry check` case that needs a later clock passes `--now-ms`, never a value earlier than a return file it relies on.
- "Verified" means `faff dispatch verify-member --record` ran with a held manifest and exited 0 for a return with at least one evidence file.

### What this changes in FAFF-1544's spec

| Part of FAFF-1544's spec | Change |
|---|---|
| `BuildStartRow` ("no data key") | Every row of a unit with two or more members carries `data.chain`: every member's issue, in member order, the same list on each row. A one-member unit carries no `data`, as FAFF-1544's single-issue scenario already expects; Sentry also reads a one-entry list as no chain |
| Its tests | Add one: the rows `prepare-build` writes for a two-member unit go to `faff sentry check`, which gives no verdict for the waiting member. No other run exercises the writer and the reader together, so the refresh's cut must not remove this test |
| "a hand row may carry `data` and a faff row never does" | No longer true for chains; the signs of a duplicate hand row need rewording |
| Its assumption that this ticket covers both parking paths | Holds for rows that carry `data.chain` and for returns verified with `--record`. FAFF-1544 is the first writer of the field, so its own rows are covered from its first run |
| What `prepare-build` prints | No change |
| "Abandoned launch": Sentry ages the member from its row | Still true for an independent issue and for a chain's first member. A later chain member is not aged alone; the chain trips through its lead |
| The in-flight grace in sequential runs | No change: the grace still applies while any issue has a row and no outcome |
| Before its build | FAFF-1544's spec is paused and not approved, so it cannot be promoted or built as it stands. Its review resumes only with these edits applied. FAFF-1544's description says so in its first paragraph since 31 December 2026, and the list is on that ticket as checklist comments |

## Rule inventory

| Prose rule | Command behaviour | Covering test | Disposition |
|---|---|---|---|
| `a member intervention acts ONLY when the member's subagent has returned (its slot is idle)` | Sentry names no member whose verified return is recorded, and no waiting or finished chain member, so the checkpoint's `park_issues` leaves them out | test/sentry-member-states.test.mjs | changed: a returned worker's members are verified first and parked only if the verdict still names them; the dead-liveness condition and the never-interrupt rule are kept in the same line |

## Scenarios

```
Given a chain of FAFF-A, FAFF-B and FAFF-C whose build-start rows are two hours old and each carry data.chain listing the three in that order
And FAFF-A ticked its heartbeat 60 seconds ago and the other two have never ticked
When faff sentry check runs on the run directory
Then the payload holds no member-scoped verdict
And the intervention is continue
```

```
Given the same chain where FAFF-A last ticked one hour ago and FAFF-B ticked 60 seconds ago
When faff sentry check runs
Then the payload holds no verdict that names FAFF-A or FAFF-C
```

```
Given the same chain where FAFF-A last ticked two hours ago, FAFF-B last ticked 1000 seconds ago and FAFF-C has never ticked
And the run acts on pause
When faff run checkpoint runs for the build phase
Then the Sentry payload holds exactly one member-scoped verdict, for FAFF-B, with source heartbeat.FAFF-B
And park_issues is exactly FAFF-B
```

```
Given a chain of FAFF-A and FAFF-B whose rows are 1000 seconds old and carry data.chain, and neither has ticked
When faff sentry check runs
Then exactly one member-scoped verdict is raised, for FAFF-A, with source build-start
```

```
Given an independent issue FAFF-X whose row is two hours old and whose last tick is one hour old
And its return was verified with faff dispatch verify-member --record after that tick, and it has no ledger outcome
When faff sentry check runs
Then no verdict names FAFF-X
```

```holdout
Given an independent issue FAFF-X whose return was verified with faff dispatch verify-member --record and which has no ledger outcome
And a second build-start row for FAFF-X is appended after the verification, with no tick since
When faff sentry check runs 1000 seconds after that row
Then a member-scoped verdict names FAFF-X with source build-start
```

```
Given an independent issue FAFF-Y whose only build-start row is 1000 seconds old, has no data.chain, and which has never ticked
When faff sentry check runs
Then a member-scoped verdict names FAFF-Y with source build-start
```

```
Given a run heartbeat 1000 seconds old and a run elapsed time under the ceiling
And a chain of FAFF-A, FAFF-B and FAFF-C with data.chain where FAFF-B is the last to have ticked, 1000 seconds ago
And an independent issue FAFF-X that is verified and has no outcome
And the run acts on pause
When faff run checkpoint runs for the build phase
Then the run-scoped verdict has grace in-flight-unit and in_flight exactly FAFF-B
And park_issues is exactly FAFF-B
```

```holdout
Given a run heartbeat 1000 seconds old, a run elapsed time under the ceiling, and FAFF-X verified with no outcome as the only issue with a build-start row
And the run acts on pause
When faff run checkpoint runs for the build phase
Then the checkpoint's Sentry result has intervention pause, grace in-flight-unit and an empty in_flight
And the checkpoint's action is continue with an empty park_issues
And needs_judgement holds one pause-unattributed entry
```

```
Given two issues FAFF-P and FAFF-Q whose rows are 1000 seconds old and carry no data.chain, where FAFF-P ticked 60 seconds ago and FAFF-Q never ticked
When faff sentry check runs
Then a member-scoped verdict names FAFF-Q
```

```holdout
Given FAFF-P whose row lists data.chain as FAFF-P then FAFF-Q, and FAFF-Q whose row has no data.chain
And FAFF-Q ticked 60 seconds ago and FAFF-P's row is 1000 seconds old with no tick
When faff sentry check runs
Then a member-scoped verdict names FAFF-P
```

```
Given an admitted issue with a build-start row and a return that matches its evidence files
When faff dispatch verify-member --record exits 0 for it
Then the run directory holds returned.<issue> with one ISO timestamp not earlier than the row
And the command's stdout has the same keys as before this change
```

```
Given a return whose digest differs from the file on disk
When faff dispatch verify-member --record exits 1 for it
Then the run directory holds no returned.<issue> file
```

```
Given an open run
When a build-start row is appended through faff events append with data {"chain":["FAFF-A","FAFF-B"]}
Then the stored row keeps data.chain and has no dropped_keys entry
```

## Design decision rationale

The table above, in the approved revision of this spec, is the source for the refresh: FAFF-1544's checklist comment points here and repeats the rows only as a reminder, so a later edit to this table needs no second edit there. Checked on the tracker on 31 December 2026: FAFF-1544's description opens with the paused-spec paragraph, its checklist comment of 31 December 02:00 UTC lists the rows of this table, and its comment of 02:14 UTC adds the joint test. The refresh is done at FAFF-1544's next prep, which reads the description first.

The refresh was drafted at prep on 31 December 2026 to show that it fits. Revision 7 of FAFF-1544's spec is 97,854 characters; the draft of revision 8 applies every row of the table above and is 96,883, with 5,735 characters added and 6,706 cut (the list of earlier revisions, the narrative on a closed draft, option lists of decisions already taken, repeated anti-patterns and four fully applied critique rows). No decision line, DONE item or scenario was cut, and the joint test is in as a scenario and a DONE item. The sizes and the list of cuts are in a comment on FAFF-1544 dated 31 December 2026. The draft is posted and reviewed there after this spec is approved.

### How does Sentry learn which members share a worker?

- A `data.chain` list on each member's `build-start` row. The dispatcher writes the row, the event chain protects it, and the row already means "this issue was handed to a worker". It needs a schema change, and after FAFF-1544 the writer is `prepare-build`, so FAFF-1544's spec changes.
- Infer the chain from rows with adjacent `seq` or equal time. No field, but two calls can be adjacent, and a wrong group hides a hang.
- Have each worker tick every member of its chain. It is worker prose, it cannot tell a finished member from a hung one, and it does nothing for returned members.
- A file that `prepare-build` writes in this ticket. It works with hand rows, but it puts a supervision input outside the event log and adds a write that FAFF-1544 then has to fold into its all-or-nothing dispatch.

The operator decided this on 30 December 2026: "Row field, FAFF-1544 writes it".

**Chosen:** an optional `data.chain` on the `build-start` row, schema and reader in this ticket, writer in FAFF-1544. The ticket's open question named this cost, and no other option tells a waiting member from a dispatched issue that never started. (ratified: human)

### What protects chains dispatched with hand-written rows before FAFF-1544?

- Nothing new: a hand row without the field is aged as today, and the exposure ends when FAFF-1544 merges. FAFF-1544 is blocked only by this ticket.
- A separate ticket adds `--data '{"chain":[…]}'` to the hand step in `faff-beep-boop/SKILL.md` line 385. It cannot ship in this pull request (schema first, writer second), it is prose that agents already skip, and FAFF-1544 deletes the step.

The operator decided this on 30 December 2026: "Leave it".

**Chosen:** hand-written rows stay without the chain until FAFF-1544 writes the field; no ticket for the hand step. (ratified: human)

### What tells Sentry that a member has returned?

- The `evidence_persisted` entry alone. It is written under custody, but it has no time, it survives a second dispatch of the issue, and an identical replay is not appended (`dispatch-verify.ts` line 91), so no count of entries is reliable.
- A `returned.<issue>` file written by `verify-member --record`, required together with the ledger entry. The file gives the order against the latest row; the entry is the part a worker cannot write. One pull request, no evidence vocabulary.
- A new event type appended by `verify-member`. It is the better record, but its schema must merge before its writer, which puts a third ticket between this one and FAFF-1544.
- The `member-verify-start` line in `worker-timing.jsonl`. It exists, but only when `FAFF_WORKER_TIMING=1` is set by prose, it is best-effort, and governance code would depend on a factory file.

Spec review round 9 disputed requiring both: a verified return that persisted no evidence files has a return file and no ledger entry, so it is still aged and can be parked. The options were to keep both and state the limit, to have `verify-member --record` write a custody entry for every verified return (which widens this ticket into the evidence writer that draft 1699 rewrites), or to accept the return file alone (which lets any process that can write into the run folder hide a hung member). The operator decided this on 31 December 2026: "Keep both, state the limit".

**Chosen:** the ledger entry and a return file later than the member's latest row and no later than now. A return with no evidence files stays supervised as today: that errs toward aging a member, never toward hiding one, and the member-park procedure verifies it before parking. The event is listed under Follow-up tickets. (ratified: human)

### Is every return verified with --record?

Both bundled executors run `faff dispatch verify-member --record` for each returned member (`faffter-dark-concurrency-parallel/SKILL.md` line 86, `faffter-noon-concurrency-sequential/SKILL.md` line 40, `faff/references/l4.md` line 71).

**Assumes:** the bundled executors keep running `faff dispatch verify-member --record` for every returned member before the serial merge. A test pins those lines (DONE).

### Does a member that was dispatched and never started still trip?

- Yes: an independent issue ages from its row, and a chain with no tick trips through its first member. This keeps the reason FAFF-327 gave for using the row as a baseline (`sentry.js` lines 699 to 706) and the "Abandoned launch" case in FAFF-1544's spec.
- No: age only members that have ticked. A worker that dies before its first tick is then never flagged while other workers keep the run heartbeat fresh.

**Chosen:** yes.

### Are held members removed from the in-flight list?

- Remove them: one list, but the run-scoped grace would stop applying during a long serial merge, and a stale run heartbeat would then map to `abort`, which the detached poller acts on.
- Keep the list and classify it: the grace keeps its trigger, and only the names in `evidence.in_flight` narrow to running members.

Two reviewers objected that a stuck orchestrator with every member returned is then silent until the run-elapsed ceiling. The code does not bear that out as a change:

- A dead orchestrator runs no checkpoint in either design, and the detached poller never acts on `pause` (`sentry-poller.js` lines 193 to 196). Nothing parks those members today either.
- The one case that changes is an orchestrator that still runs checkpoints while its run heartbeat is stale. Today that parks every verified member, which is the defect this ticket removes. After the change it gets `continue` with a `pause-unattributed` judgement.

The operator decided this on 31 December 2026: "Keep it, say why".

**Chosen:** keep the list and classify it. When every in-flight member is returned the verdict still maps to `pause` with an empty `in_flight`, and the checkpoint surfaces it without parking anything. (ratified: human)

### Which member does a stale chain's verdict name?

- The lead only: one worker, one verdict. Parking it frees the slot, and step 6 of the member-park procedure already parks the chain's remainder.
- Every member: today's result for a dead worker, and the cause of this ticket for a live one.

**Chosen:** the lead only, with the verdict's present fields and the lead's own heartbeat and row as its baseline.

### What does the member-park boundary check say about a returned worker?

- Keep "has returned (its slot is idle)" as a reason to park: it parks a returned member in the seconds before its return is verified, and any returned member Sentry could not see.
- Send a returned worker's members to obligation 6 and the next checkpoint: a return is always settled by the return path, which records an outcome or a verified return.

**Chosen:** the second, with one way out: a member the verdict still names after its return was verified is parked. The line gets shorter and keeps the dead-liveness condition and the never-interrupt rule.

### Where does the refresh of FAFF-1544's spec live on the tracker?

This spec changes FAFF-1544's paused spec, and FAFF-1544 cannot be reviewed or built until those edits are made.

- In FAFF-1544's own description, with the edits listed in its checklist comments. The description is what prep reads first, so the next prep of FAFF-1544 cannot miss it, and FAFF-1544 stays in Backlog with an unapproved spec, which no automated run builds.
- A separate ticket for the refresh that blocks FAFF-1544. It shows as a blocker edge, and it is a ticket whose whole content is an edit to another ticket's spec.
- A comment only. Easy to miss.

The operator decided this on 31 December 2026: "FAFF-1544's description".

**Chosen:** the refresh is stated in the first paragraph of FAFF-1544's description and listed in its checklist comments; no separate ticket. (ratified: human)

## Open questions and assumptions

The ticket's five open questions are answered by the sections above: chain membership (`data.chain`), the new row field (yes, and FAFF-1544 writes it), the verified return (the ledger entry plus a return file), the never-started member (still trips), and the run-scoped check (names running members only).

- Hand-written rows before FAFF-1544 stay without the chain, by the operator's decision of 30 December 2026 (see the decision above and OUT OF SCOPE).
  - Until FAFF-1544 writes the field, an unattended parallel run can still park a chain's waiting or finished member, as it can today.
- **Assumes:** the bundled executors keep running `faff dispatch verify-member --record` for every returned member before the serial merge.
  - Check before starting: the three lines cited in the decision still say so.
- **Assumes:** a chain's worker builds its members in `data.chain` order, one after the other (line 40 of `plugin/skills/faffter-dark-concurrency-parallel/SKILL.md`: member N+1 starts only after member N reaches a terminal state). A test pins that line (DONE).
  - Check before starting: line 40 still says so.

## Methodology critique

Methodology: faffter-dark-methodology-agile-delivery

| Area | What is there | Why it matters | Suggested action |
|---|---|---|---|
| Sizing | One outcome (Sentry names only the member a worker is on) across `sentry.js`, `heartbeat.js`, `dispatch-verify.ts`, the v0.4 `build-start` schema with its two docs, one line of the parallel executor's skill file and three test files. The parts do not ship apart: the reader, the return file and the skill line all close the same two parking paths. | Within one to three days. A split would leave one of the three held states still parked. | No issues. |
| Workstream fit | FAFF-1556 has no project, priority or labels. FAFF-1544 has none either, and the two are tied by a blocker link. `FAFF-327` (Done, added Sentry's member supervision) is linked as related. | The order of work is carried by the blocker link, so the missing project does not hide it. | No issues. |
| Dependencies on the tracker | "FAFF-1556 blocks FAFF-1544" is on the tracker. The spec names `FAFF-1446` (the stop hook still blocks a session after a Sentry abort, Backlog) and `FAFF-1558` (no command writes the `agent-dispatch` event, Backlog) only as owners of excluded items. The assumption that both bundled executors verify returns with `--record` holds at `f1151d07e`: parallel `SKILL.md` line 86, sequential `SKILL.md` line 40, `l4.md` line 71. No open pull request edits those files. | Nothing the build needs is unlinked. | No issues. |
| Follow-up ticket not on the tracker | The spec's follow-up "record a verified return as an event in `events.jsonl`" has no ticket. A search of team FAFF for it returned none. | Until it exists, `returned.<issue>` is a supervision input outside the event log with no ticket that says so. | File it when the spec is attached, related to FAFF-1556. |
| Open pull request on the same files | Pull request 1705 (adds Commissaire's decision records to the v0.4 schemas; open, not a draft, mergeable, updated 31 December) edits `verification/evidence/README.md`, `verification/evidence/v0.4/logs.md` and the bundled `logs.md`. The spec adds a changelog entry to the first and edits line 49 of the second. No other open pull request touches `sentry.js`, `heartbeat.js`, `dispatch-verify.ts`, `run-checkpoint.ts`, the `build-start` schema, the two executor skill files or the Sentry tests. | Whichever merges second has to rebase the changelog, and line 49 may have moved. `scripts/evidence-v0.3-compose.mjs --check` fails until the bundled copy is composed again. | In the spec, find the `build-start` row of `logs.md` by name, and add a build constraint: rebase onto pull request 1705 if it merged first, then run the compose script again. |
| Hand-off to FAFF-1544: size of its spec | FAFF-1544's paused spec (round 7, `/Users/shftwst/workspace/scratch/faff-1544-prep/r7/spec.md`) is 97,859 bytes. The table "What this changes in FAFF-1544's spec" asks for edits in at least four places: the `BuildStartRow` type (line 141, "no data key"), the duplicate hand row signs (line 344), "Abandoned launch" (line 320) and the assumption on both parking paths (lines 671 and 776 to 781). | The refresh adds text to a spec that sits about 2,000 characters under the tracker's 100,000-character limit for a comment. A refresh that only adds cannot be attached. | Say in the "FAFF-1544's spec refresh" follow-up row that the refresh has to cut as much as it adds. |
| Hand-off to FAFF-1544: no run exercises writer and reader together | FAFF-1544's merge gate is one parallel-mode installed run, and its spec says the parallel fixture's extra tickets are independent, so "a passing run may not have exercised a collision chain" (line 379). FAFF-1556 tests `data.chain` with rows written by fixtures, since no writer exists yet. The changes table has no row for tests. | After both merges, the first real chain whose rows carry `data.chain` could be in an unattended run. A mismatch between what `prepare-build` writes and what Sentry accepts as a usable chain (member order, the same list on every row) would show up there as a parked waiting member. | Add one row to the changes table: FAFF-1544's tests pass the rows `prepare-build` writes for a two-member unit to `faff sentry check` and expect no verdict for the waiting member. |
| Hand-off to FAFF-1544: one-member units | The changes table says a one-member unit "may carry a one-entry list or no `data`". FAFF-1544's spec has a scenario that expects "no data key" for a single issue (line 417). | Two allowed shapes leave the writer's choice to the refresh, and one of them contradicts a scenario FAFF-1544 already has. | Name one shape in the table: no `data` for a one-member unit. Sentry reads both the same way, so nothing changes in FAFF-1556. |
| Exposure between the two merges | Chains dispatched with hand-written rows are aged as today until FAFF-1544 writes the field. The returned state works from FAFF-1556's merge, because `verify-member --record` already runs in both executors. The operator ratified this on 30 December 2026, and FAFF-1544 is blocked only by FAFF-1556. | Already stated in the spec's out-of-scope list, failure modes and open questions. | No issues. |
| Integration smoke test | Steps 5 and 6 run `faff sentry check` and `faff run checkpoint` "at now + 1000 s". `faff sentry check` takes `--now-ms` (`sentry.js` line 113). `faff run checkpoint` has no clock flag (`run-checkpoint.ts` lines 479 to 486) and starts `faff sentry check` on the real clock. Step 5 also asks for a refreshed run heartbeat under a clock moved forward, which a real tick cannot give. | Step 6 cannot be run as written, so the one check that joins Sentry's names to `park_issues` on a live run directory would be skipped or improvised. The scenarios are not affected: their fixture writes rows with past times. | Reword the smoke test to back-date the rows and heartbeat files, as the scenario fixture does, and drop the "now + 1000 s" wording from steps 5 and 6. |
| Custody of the new file | `returned.<issue>` is written at the root of the run directory. The custody manifest covers a fixed list: `corrective/`, `run-ledger.json`, nine files under the issue's folder and `events.jsonl` (`corrective-integrity.js` lines 203 to 225). `heartbeat.<issue>` sits outside that list in the same way. `dispatch-verify.ts` already requires `heartbeat.js` (line 12), so the new writer adds no dependency between regions. | The new file cannot make a later `verify-member` call report a changed run directory. | No issues. |
| De-risking spike | The change uses existing mechanisms: a pure function over events, the ledger and heartbeat files, an atomic single-value file, and an additive optional schema field. | Nothing here is new enough to need a spike before the build. | No issues. |

### What prep did with this critique

This table is prep's, not the lens's.

| Suggested action | What was done |
|---|---|
| File the follow-up for the verified-return event | Filed as FAFF-1589, related to FAFF-1556 |
| Find the `logs.md` row by name and add a rebase constraint for pull request 1705 | Done under Schema. Checked with `gh pr view 1705`: open, not a draft, edits the three files named |
| Say the FAFF-1544 refresh has to cut as much as it adds | Done, and then shown: the refresh was drafted at 96,883 characters against 97,854, see "What this changes in FAFF-1544's spec" |
| Add a test row to the changes table | Done |
| Name one shape for a one-member unit | Done: no `data` |
| Reword the smoke test without a moved clock | Done. Checked: `run-checkpoint.ts` has no clock flag |
| State of pull request 1705 | The critique above was written on 30 December, when the pull request was open. It merged on 31 December 2026 as `4bdcfe5f6`. The Schema section holds the current state, and no rebase is needed for a branch cut from `main` at or after that commit |

## Follow-up tickets

| Ticket to file | Why |
|---|---|
| FAFF-1589, filed on 30 December 2026: record a verified return as an event in `events.jsonl` (schema first, then the writer in `verify-member`) | The return file is not part of the evidence format; an event would let a reader of the run record see why Sentry skipped a member |
| FAFF-1544's spec refresh, stated in FAFF-1544's description and listed in its checklist comments (the operator chose the description as its place on 31 December 2026) | The table under "What this changes in FAFF-1544's spec". That spec is about 2,000 characters under the tracker's comment limit, so the refresh has to cut as much as it adds |

## DONE

### From WHY

- [ ] A chain's waiting member, a chain's finished member and a verified member waiting for the merge get no member-scoped verdict while their worker or the merge queue is healthy.
- [ ] A checkpoint that acts on `pause` returns no held member in `park_issues`, under a member-scoped verdict and under the run-scoped grace.
- [ ] A dispatched independent issue that never ticks still trips from its row after the stall window.

### From WHAT

- [ ] `sentryInflightMembers` returns the same issues and timestamps as before for every existing test, and each entry has `chain`.
- [ ] `sentryMemberStates` is exported and returns one state per in-flight member, in input order.
- [ ] The v0.4 `build-start` schema accepts `data.chain` as an array of strings, and `node scripts/evidence-v0.3-compose.mjs --check` exits 0.
- [ ] `verification/evidence/README.md` has a dated changelog entry naming FAFF-1556 that says no writer emits the field yet.
- [ ] `verification/evidence/v0.4/logs.md` lists `chain` among the `build-start` data keys.
- [ ] The member-scoped and run-scoped verdicts carry no field they did not carry before.

### From HOW

- [ ] A stale chain yields exactly one member-scoped verdict, for its lead.
- [ ] A chain with no tick yields one verdict for its first member with source `build-start`.
- [ ] A row whose `data.chain` is malformed, has one entry or omits its own issue is treated as having no chain.
- [ ] Two rows group only when their `data.chain` lists are equal.
- [ ] A member is returned only with an `evidence_persisted` entry and a return file later than its latest row and no later than now; a return file with the same second as the latest row leaves the member aged.
- [ ] A member dispatched again after a verified return is no longer returned, and is aged from the new row when that row has no usable chain or the member is its group's lead.
- [ ] The run-scoped grace applies whenever any issue has a row and no outcome, and its `in_flight` lists running members only.
- [ ] In a chain A, B, C where A has no evidence and no outcome, and B and C are returned, `faff sentry check` classifies A as running and ages it from its last heartbeat.
- [ ] With only returned members in flight, the checkpoint answers `continue` with one `pause-unattributed` judgement and an empty `park_issues`.
- [ ] `faff dispatch verify-member --record` writes `returned.<issue>` on verdict `agree` and on no other verdict.
- [ ] A repeated `faff dispatch verify-member --record` whose ledger step appends nothing leaves an existing `returned.<issue>` byte-identical; after a later `build-start` row for that issue, `faff sentry check` classifies the member as running.
- [ ] A failed return-file write leaves `verify-member`'s stdout and exit code unchanged and prints one stderr line.
- [ ] With no `build-start` rows the `faff sentry check` payload is byte for byte what it was before.
- [ ] With `--member-beats-json` giving a member a heartbeat 1000 seconds old, a row older than that, an `evidence_persisted` entry and a valid `returned.<issue>` in the run directory, `faff sentry check` raises no member-scoped verdict for it. The same call with the return file removed raises one, so the return file is what decides.
- [ ] `faff events append` keeps a `chain` key on a `build-start` row and reports no dropped key.
- [ ] Line 60 of `plugin/skills/faffter-dark-concurrency-parallel/SKILL.md` reads as given under "Member-park procedure", and the file is smaller in bytes than at `f1151d07e`.

### Test files

- [ ] `test/sentry-member-states.test.mjs` exists and passes, covering the classification procedure and the `faff sentry check` scenarios.
- [ ] `test/run-checkpoint.test.mjs` passes with cases for `park_issues` under both verdict scopes.
- [ ] `test/dispatch-verify-returned.test.mjs` exists and passes, covering the return file on agree, on mismatch, on a failed write and on an identical replay after a second dispatch.
- [ ] `test/sentry.test.mjs`, `test/sentrycheck.test.mjs`, `test/sentry-poller.test.mjs`, `test/evidence-return.test.mjs` and `test/evidence-payload-coverage.test.mjs` pass without a weakened assertion. Their fixtures carry no `data.chain` and no return file, so every in-flight member in them is running and the grace's `in_flight` is unchanged.
- [ ] `faff regions check` and `faff rule-inventory check` exit 0, and `dispatch-verify.js` and `build-manifest.json` match a fresh build.
- [ ] No `--selftest` block gains a case.
- [ ] A test in `test/` reads the bundled executor skill files and fails when a line cited under "Is every return verified with --record?" no longer calls `faff dispatch verify-member --record`, in the way `test/beep-boop-admission-prose.test.mjs` pins skill wording. A later change that drops `--record` then fails a test.
- [ ] The same test fails when the collision-group line of `plugin/skills/faffter-dark-concurrency-parallel/SKILL.md` no longer says that member N+1 starts only after member N reaches a terminal state.
- [ ] `test/sentry-member-states.test.mjs` has the pair of `--member-beats-json` cases from the DONE item above: no member-scoped verdict with the return file, one verdict without it.
- [ ] When the pull request is opened, its description records one check, made once: FAFF-1544's description and comments held the paused-spec paragraph, the checklist, the joint test and the note on the drafted refresh on that date. A later edit on FAFF-1544 does not fail this ticket

## Integration smoke test

No row is edited after it is written: the rows are composed with past times when the run directory is created, as the fleet fixtures in `test/sentry.test.mjs` do, and only heartbeat files (plain files outside the event chain) change afterwards.

```
1. Create a temporary run directory the way the fleet fixtures do: a ledger whose owner is running with
   FAFF-A, FAFF-B, FAFF-C and FAFF-X admitted and autonomous.unattended true, a fresh run heartbeat, and
   an events.jsonl composed at creation with build-start rows timed 1000 s in the past: FAFF-A, FAFF-B
   and FAFF-C with data.chain [A, B, C], and FAFF-X without data
2. Tick FAFF-A and FAFF-X (faff heartbeat <run-dir> --unit <issue>)
3. Write evidence files for FAFF-X; run verify-member --record for FAFF-X; expect exit 0 and returned.FAFF-X
4. faff sentry check: expect no verdicts
5. Overwrite heartbeat.FAFF-A with a time 1000 s in the past; tick the run heartbeat;
   faff sentry check: expect one member verdict, for FAFF-A
6. faff run checkpoint: expect action park-issues with park_issues [FAFF-A]
7. Record a parked outcome for FAFF-A in the ledger (faff run-ledger record-outcome), which takes it out of the in-flight list;
   faff sentry check: expect one member verdict, for FAFF-B, source build-start
```

confidence: high
build-tier: complex
admissibility: admissible

```faff-contract:spec-readiness
{"confidence":"high","decisions":[{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"assumes"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"}],"self_review":[{"severity":"major","finding":"The withheld scenario for a second dispatch after a verified return placed the new build-start row 1000 seconds in the past, which is earlier than a return file written by a real verify-member call, so the member would still read as returned.","disposition":"fixed","disposition_rationale":"The scenario now appends the second row after the verification and runs faff sentry check 1000 seconds after that row."},{"severity":"major","finding":"The open question on hand-written rows was tagged non-blocking but its excluded item was a table row, which faff punt-scan does not read, so the Punt counted as blocking.","disposition":"fixed","disposition_rationale":"The item is now a bold-led bullet under OUT OF SCOPE and the Punt topic repeats its name; faff punt-scan reports both occurrences eligible and no blocking Punt."},{"severity":"minor","finding":"The test fixture said events.jsonl is built through the real append path, which cannot produce rows with past timestamps.","disposition":"fixed","disposition_rationale":"The fixture now writes rows with the stated times as the fleet fixtures in test/sentry.test.mjs do, and says when --now-ms is used."},{"severity":"minor","finding":"A return file with a timestamp in the future would keep a member in the returned state after a later dispatch.","disposition":"fixed","disposition_rationale":"The classification requires the return time to be no later than now, and the edge-case table lists it."},{"severity":"minor","finding":"The Punt marker's usual form uses an em dash, which the house style forbids.","disposition":"fixed","disposition_rationale":"The marker uses a hyphen; faff punt-scan strips either character and reads the marker the same way."},{"severity":"minor","finding":"Chain protection takes effect only when rows carry data.chain, and FAFF-1544 is the first writer, so a chain dispatched with hand-written rows between the two merges is exposed as it is today.","disposition":"accepted-risk","disposition_rationale":"Stated in OUT OF SCOPE, Failure modes and the table of changes to FAFF-1544's spec, and raised as the non-blocking open question; the evidence README requires the schema to merge before any writer."},{"severity":"minor","finding":"The schema addition is made in v0.4 only, while an earlier change to the Sentry events edited v0.3 and v0.4 together.","disposition":"accepted-risk","disposition_rationale":"The event validator reads the bundled v0.4 schemas (evidence.js line 43), and the compose check in DONE fails if the two trees must move together."},{"severity":"minor","finding":"Methodology critique. The smoke test asked for a moved clock that faff run checkpoint cannot take, the logs.md edit was cited by line while pull request 1705 edits the same file, and the hand-off table left the one-member shape and a joint test open.","disposition":"fixed","disposition_rationale":"The smoke test back-dates rows and heartbeat files; the schema section finds the row by name and names the rebase; the hand-off table names one shape and adds the test row; FAFF-1589 is filed."},{"severity":"major","finding":"Spec review round 1. The forged-input failure mode did not cover a forged data.chain; the interfaces table asserted no change for await-return and the poller without saying what they do on a pause with no names; the FAFF-1544 refresh had no place on the tracker; smoke test step 7 relied on an unstated ledger write.","disposition":"fixed","disposition_rationale":"The failure mode covers a forged chain and cites the heartbeat write guard; the interfaces row cites both consumers; the refresh is a comment on FAFF-1544; step 7 names the ledger write."},{"severity":"minor","finding":"Spec review round 2. The reworded member-park line forbade parking a returned member outright, which left no action for a return that persists no ledger entry; the FAFF-1544 hand-off had no stated precondition.","disposition":"fixed","disposition_rationale":"The line parks a returned member only if the verdict still names it after verification; the hand-off table states that FAFF-1544's spec is unapproved until refreshed."},{"severity":"major","finding":"Spec review round 3. The edge case and DONE item for a second dispatch said the member is always running, which the classification does not give for a chain member whose chain-mate has the newer tick; the joint writer and reader test could be lost in the FAFF-1544 refresh; the --record assumption had no checkable item.","disposition":"fixed","disposition_rationale":"The edge case and DONE item follow the classification; the hand-off row says the test must survive the cut and FAFF-1544 carries a comment saying so; a DONE item checks the three executor lines at build time."},{"severity":"major","finding":"Spec review round 4. Two lenses disputed the choice to keep returned members in the in-flight list, saying a stuck orchestrator is then silent; the methodology lens said the FAFF-1544 refresh had no owner on the tracker; pull request 1705 merged during prep.","disposition":"fixed","disposition_rationale":"The operator ratified the choice and the decision states why no signal is lost; FAFF-1544's description now carries the precondition by the operator's decision; the schema section names the merge commit."},{"severity":"minor","finding":"Spec review round 5. The operator's choice of where the FAFF-1544 refresh lives was a table row and not a marked decision; pull request 1705 appeared as open in the critique and merged in the Schema section; WHY did not say which parking path closes at this merge; the member cap's input was not stated.","disposition":"fixed","disposition_rationale":"The choice is a ratified decision with its options; prep's table dates the critique and gives the merge; WHY states what closes at merge; the cap is per verdict and reads no list, checked in sentry.js."},{"severity":"major","finding":"Spec review round 6. The smoke test appended rows through the live path and then back-dated them, which the event chain does not allow.","disposition":"fixed","disposition_rationale":"The run directory is now created with past-timed rows, as the fixtures do, and only heartbeat files change afterwards."},{"severity":"major","finding":"Spec review round 7. A repeated verify-member --record on the first dispatch's evidence after a second dispatch rewrote the return file with a later time, so a hung second build read as returned; the region argument for reading the return file was not stated.","disposition":"fixed","disposition_rationale":"Checked in dispatch-verify.ts line 91: an identical replay appends nothing, so the file is now left unchanged in that case, with a DONE item and a test. The region rule is about require edges and is stated."},{"severity":"major","finding":"Spec review round 8. A reviewer read a finished member with no evidence as never supervised again; a withheld scenario named the Sentry intervention where the DONE item names the checkpoint's action; the hand-off table could drift from the copy on FAFF-1544.","disposition":"fixed","disposition_rationale":"The first is refuted from the classification itself (the member becomes the lead once later members leave the group) and is now stated, with a DONE item. The scenario names both outputs. The table is declared the single source."},{"severity":"major","finding":"Spec review round 9: requiring both a ledger entry and a return file leaves a verified return with no evidence files aged; a second dispatch in the same second as the return file left the member returned.","disposition":"fixed","disposition_rationale":"The operator ratified keeping both with the limit stated. The time comparison is now strict, so a tie counts as dispatched again."},{"severity":"major","finding":"Spec review round 9, methodology: the edits this ticket forces on FAFF-1544's spec were promised to fit under the comment limit and not shown to.","disposition":"fixed","disposition_rationale":"The operator chose to draft the refresh now. It is 96,883 characters with every row applied; sizes and cuts are on FAFF-1544, and a DONE item re-checks the hand-off at merge."},{"severity":"minor","finding":"Spec review round 10 (void for the parser fault; methodology only): a DONE item made the merge depend on another ticket's editable text; the --record assumption was checked once and not tracked.","disposition":"fixed","disposition_rationale":"The hand-off item is a dated one-time check in the pull request description; a test now pins the executor lines."}]}
```
