# `FAFF-1624`: a person ratifies an acceptance criterion exception before the pull request opens, and every merge path then accepts it

> Spec: faffter-dark-nlspec · 2027-01-01 · interactive · claude-code/unknown · faff 0.49.0 · confidence: high. Full spec on Linear FAFF-1624.

Spec for tracker issue `FAFF-1624`, the third of six sub-issues of `FAFF-1618` (acceptance criteria have no tamper-evident identity, and a build has no bounded way to handle one that is wrong). Audience: the builder and the reviewers of the one pull request this ticket produces. Binding inputs: the operator's decisions of 31 December 2026 on `FAFF-1618`, and the split decision of 1 January 2027 on this ticket (comment `723c2705-355e-4abc-930f-4ac84802e3ad`), which moved ratifying after the pull request is open to `FAFF-1629`. The record shapes come from `FAFF-1620` (built, draft pull request 1728) and the exception from `FAFF-1622` (admitted); both are used as written.

## 1. WHY

After `FAFF-1622`, a build can record a criterion it cannot meet as an exception: the row stays `passed: false`, and every merge path refuses. Nothing lifts that refusal. This ticket adds the person's decision:

- `faff ac-exception ratify` and `faff ac-exception reject`, which a person runs at a terminal. Each appends one entry for one criterion to `ac-exception-ratification.json` in the run directory and appends its stamp event;
- `faff ac-exception status`, which shows each excepted criterion and its decision state, with the commands to run;
- a pure reader, and one rule in `readAcFloor`, so the merge gate, the git-only gate, the already-merged reconcile and the anchor leg of `governance-check` accept an excepted row whose latest ratification still matches its evidence, on an attended run (anchored level L1 or L2) only. The run-directory leg of `governance-check` never accepts one;
- the merge record and the `governance-check` output name each ratified exception;
- interactive graft offers ratification after the review passes and before the pull request opens, so the anchored evidence and the pull request's Exceptions section carry the decision from the first push.

**Design principles.**

- **The criterion stays unmet.** A ratified row keeps `passed: false`; `all_verified` stays false; the pull request checklist keeps `[ ]`. The floor accepts the row beside the failed check and never rewrites it.
- **A person decides; CI only checks.** Only the terminal-only command writes a ratification. `governance-check` reads the committed anchor and accepts or refuses. No CI workflow writes anything.
- **Bound to evidence, not the head.** A ratification applies only while the checklist digest and the criterion's text digest match what the person ratified. A regrade or a reworded criterion voids it.
- **Trusted on attended runs only.** The record is self-declared: a pseudo-terminal passes the terminal check, and a process can write the file and a matching stamp itself. The floor therefore accepts it only when the anchored run level is L1 or L2, where a person drives the build. Automated runs keep refusing until a person's decision can be trusted there (`FAFF-1629`, `FAFF-1499`). Trust is never decided from the live run ledger.
- **Known limits, stated, not closed here.** On an attended run the builder shares the operator's shell and can write a ratification and its stamp itself. The anchored level is also copied from the live ledger by the build at Step 9b, so an automated run can anchor L2 and ratify its own exception. Both are one limit, closed by signed decisions (`FAFF-1499`) (ratified: human, 1 January 2027, the operator: "yes"). The merge gates still judge the rows that are not excepted from the run-directory checklist; `FAFF-1638` closes that.
- **Copy the review acceptance record.** `faff review-acceptance record` (`FAFF-1500`, draft pull request 1699, ADR 0144) is the pattern: terminal check, git identity, issue lock, schema check, stamp event, reader trusting only the stamped bytes.

**Reference context.**

| System | Language | Relevance |
|---|---|---|
| `plugin/skills/faff/bin/lib/merge-gate-floor.js`: `readAcFloor`, `alreadyMergedReconcile`, `writeMergeRecord`, `readAnchoredBytes`, `readAnchoredHumanOnly` | JavaScript | The floor, the reconcile, the merge record, head-pinned anchored reads |
| `plugin/skills/faff/bin/lib/merge-gate.js` and `merge-gate-local.js` | JavaScript | The pull request and git-only gates, the callers of the above |
| `plugin/skills/faff/bin/lib/governance-check.js`: `evaluateMergeFloorLeg`, `evaluateAnchorDir`, `evaluateRunDir`, the text and Markdown renderers | JavaScript | The required CI check's merge floor leg |
| `plugin/skills/faff/bin/lib/human-only-acs.ts` | TypeScript | The stamped-file reader pattern: a fault or an unmatched stamp means no effect |
| `plugin/skills/faff/bin/lib/events.js`: `mintIssueAnchor`; `corrective-integrity.js`: `correctiveIntegrityDirs`; `bundle-recover.js`: `reconstructProjection` | JavaScript | The files the anchor, the custody stamp and bundle recovery carry |
| `plugin/skills/faff/bin/lib/pr-open.ts` and `evidence.js` `renderAcChecklistDocument` | TypeScript, JavaScript | The pull request checklist and Exceptions section, rendered from the anchor commit |
| `FAFF-1620` shapes: `ac-exception-ratification.json`, the `ac-exception-ratification-stamp` event | JSON Schema | The record this command writes |
| `FAFF-1622` module `ac-exception.ts`: `criterionTextSha256`, `exceptionViolations`, `renderExceptions` | TypeScript | The text digest, the stored-row checks, the Exceptions section |
| `review-acceptance.ts` (pull request 1699) | TypeScript | The command this one copies |

## 2. OUT OF SCOPE

| Item | Reason | Where it would go |
|---|---|---|
| Ratifying after the pull request is open: minting and pushing new evidence to an open pull request, refreshing its text | Split decision of 1 January 2027 | `FAFF-1629` |
| A judge's ruling on a lights-out run | A signed Commissaire `waive` decision, operator decision of 1 January 2027 on `FAFF-1625` | `FAFF-1625`, `FAFF-1499` |
| A restart outcome (close the pull request, discard the worktree, fresh prep) | Accepted recommendation: a person rejects with a reason; a restart command is a follow-up | A follow-up ticket |
| Expiry of a ratification | Accepted recommendation: none; the digests already void it | none |
| Marking a criterion as never open to exception | Accepted recommendation: none in this ticket | none |
| Any change to `merge-gate --human-override` | Accepted recommendation: unchanged | none |
| Writing a Commissaire decision record | No decision writer exists | `FAFF-1499` |
| Any CI workflow change | CI reads the anchor through the existing leg | none |

## 3. WHAT

### Vocabulary

| Term | Meaning |
|---|---|
| Excepted row | A criterion row of `ac-checklist.json` carrying an `exception` object (`FAFF-1620`, written by `FAFF-1622`) |
| Ratification entry | One entry of `ratifications` in `ac-exception-ratification.json` |
| Latest entry | For one `ac_id`, the last entry in `ratifications` naming it |
| Checklist digest | Lowercase hex SHA-256 of the exact `ac-checklist.json` bytes |
| Text digest | `criterionTextSha256(ac)` from `FAFF-1622`, the rule of `FAFF-1620` |
| Accepting source | Something that can accept an excepted row at the floor. This ticket implements one: a person's ratification entry |
| Attended run | A run whose anchored `run-ledger.json` `level` is `L1` or `L2`, read from the anchor and never from the live run ledger |

### Command `faff ac-exception`

```
faff ac-exception ratify --run-dir DIR --issue ID --ac-id ID --reason TEXT [--decision-ref REF] [--json]
faff ac-exception reject --run-dir DIR --issue ID --ac-id ID --reason TEXT [--decision-ref REF] [--json]
faff ac-exception status --run-dir DIR --issue ID [--json]
```

`ratify` and `reject` differ only in the entry's `outcome` (`ratified`, `rejected`). Each call names exactly one criterion. Steps, in order:

| Step | What happens | On failure |
|---|---|---|
| Terminal | Standard input must be a terminal (`process.stdin.isTTY === true`) | exit 2, "standard input is not a terminal; run this command yourself in a real terminal" |
| Paths | `guardWriterPaths(runDir, issue)` | exit 2 with its message |
| Identity | `decided_by` is `Name <email>` from the repository's git `user.name` and `user.email`, each passing the Reason step's character rule | exit 2 if either is unset or fails the rule |
| Reason | `--reason` and `--decision-ref` trimmed; `--reason` non-empty; each one line with no control character (U+0000 to U+001F, U+007F to U+009F) and no bidirectional override or isolate (U+202A to U+202E, U+2066 to U+2069), the character rule of `FAFF-1622`'s exception input | exit 1 |
| Checklist | Read `<run-dir>/<issue>/ac-checklist.json` as bytes; it must parse, pass `acChecklistWriterViolations`, and hold exactly one row whose `ac_id` equals `--ac-id` | exit 1, naming the id, never the criterion text |
| Row | The row carries `exception`, `passed: false`, and `text_sha256` equal to `criterionTextSha256(ac)` | exit 1, "criterion <id> carries no exception" or "... text digest does not match" |
| Lock | Take `withFileLock(<run-dir>/ac-exception-<issue>.lock)`. Every step from here to Stamp runs under it. Read the checklist again and refuse if its digest changed | exit 1, "the checklist changed while recording; run the command again" |
| Prior file | Under the lock: if `ac-exception-ratification.json` exists it must validate and be the file the latest stamp for the issue hashes (the reader below); the new entry is appended to the entries read here. First, a `.tmp` file whose digest is the latest stamp's (an interrupted call) is renamed into place. With no `.tmp`, a file matching this issue's stamp before the latest is taken as the prior file, and the command says one recorded decision is missing | exit 2, "the ratification file does not match its latest stamp; nothing written" |
| Entry | Append `{ac_id, text_sha256, outcome, subject: {kind: "ac-checklist", sha256: <checklist digest>}, decided_by, role: "operator", authentication: "self-declared", reason, decision_ref, recorded_at: now (UTC)}`. `reason` and `decision_ref` pass through `redactKnownSecrets`, and a URL `decision_ref` loses its query string, as `review-acceptance.ts` does | exit 2 if the redaction config cannot be read |
| Validate and write | `stampFaffVersion`, `validateEvidenceDocument("ac-exception-ratification.json", doc)`, then `writeEvidenceFile` to `ac-exception-ratification.json.tmp` | exit 2 on a schema fault; nothing written |
| Stamp | Require `<run-dir>/events.jsonl`; append `{phase: "build", type: "ac-exception-ratification-stamp", issue, data: {issue, sha256: <digest of the .tmp bytes>}}` with `appendEventRecord`, then rename the `.tmp` file into place | exit 2, "the decision does not count until it is stamped"; the old file is unchanged |
| Output | Plain: one line naming the criterion, the outcome and `decided_by` with "(self-declared, nothing verifies the name)". `--json`: the entry | exit 0 |

Nothing in the command reads or checks the review verdict, the branch, an open pull request or the run level. The command does not read the live run ledger; the floor applies the attended-run rule from the anchor. The plain output always adds: "this counts only if the run's anchored level is L1 or L2".

`status` reads the run directory only and never writes. For each excepted row, in checklist order, it reports `ac_id`, the criterion text, `justification`, `built_instead` and a `state`:

| `state` | Meaning |
|---|---|
| `unratified` | No entry names the row |
| `ratified` | The latest entry is `ratified` and its digests match |
| `rejected` | The latest entry is `rejected` and its digests match |
| `stale` | The latest entry's checklist or text digest no longer matches |

If the file exists but is not the file its latest stamp hashes, every row reports `unratified` and `status` prints "the ratification file does not match its latest stamp". `--json` prints `{issue, exceptions: [...], ratify_commands, reject_commands, text}`. Each command is exact and single-quoted for a POSIX shell, with `--reason=''` left for the person to fill in; a value holding a control character gives `null`, as `recordCommand` in `review-acceptance.ts` does. Exit 0; exit 2 if the checklist is missing or unreadable. All displayed text passes through `sanitiseDisplay`. The text adds: "status reads the run directory; the merge paths judge the anchor".

### Reader `ac-exception-ratification.ts` (new, governance region)

```
INTERFACE AcExceptionRatification:
  readRatifications(fileBytes: Bytes | null, eventsBytes: Bytes | null, issue: String)
    -> Map<ac_id, RatificationEntry> | null     # latest entry per ac_id; null = nothing trusted
  exceptionState(row, entry: RatificationEntry | undefined, checklistDigest: String)
    -> "unratified" | "ratified" | "rejected" | "stale"
```

- `readRatifications` is pure and total: it never touches git or the filesystem and never throws. It returns `null` when either input is null, the bytes are not UTF-8 JSON, `schema_version` is not 1, `issue` differs (case-insensitive), `ratifications` is not a non-empty list of objects with string `ac_id`, `text_sha256`, `outcome`, `decided_by`, `reason`, `recorded_at`, `role: "operator"`, `authentication: "self-declared"`, `decision_ref` a string or null, and `subject.kind: "ac-checklist"`, any entry's `decided_by`, `reason` or `recorded_at` fails the `FAFF-1620` schema pattern for that field, any `decided_by` or `reason` holds a control character or a bidirectional override or isolate, or the SHA-256 of `fileBytes` is not the `data.sha256` of the last `ac-exception-ratification-stamp` event whose `issue` and `data.issue` name the issue. The stamp scan follows `lastStampSha` in `human-only-acs.ts` (a torn final line is ignored; any other unparseable line means no trust).
- `exceptionState` gives `unratified` when there is no entry. It gives `stale` unless `entry.subject.kind` is `ac-checklist`, `entry.subject.sha256` equals the checklist digest, and `entry.text_sha256` equals both `row.text_sha256` and `criterionTextSha256(row.ac)`. Otherwise it gives the entry's outcome when that is `ratified` or `rejected`, and `stale` for any other `outcome` value, so an unknown outcome is never accepted.

### The floor rule (`readAcFloor`)

`readAcFloor(runDir, issue, humanOnly, specContext, sources)` gains one optional argument, `sources`: a list of accepting sources, empty or absent meaning none. This ticket implements one kind:

```
INTERFACE AcceptingSource:
  kind: String                                           # "person-ratification" here
  assess(row, checklistDigest: String) -> { accepted: Boolean, line: String | null, record: Object | null }

personRatificationSource({ fileBytes, eventsBytes, stampIssue, level, checkChecklist, anchoredChecklistBytes }) -> AcceptingSource
  # in ac-exception-ratification.ts; pure

acceptingSourcesFor({ readAnchored, issue, level, checkChecklist: Boolean }) -> AcceptingSource[]
  # in merge-gate-floor.js; the one place that builds the sources
  # readAnchored(name) -> Bytes | null reads one file of the issue's anchor; each caller supplies it
  # level is the anchored level, or null
```

`acceptingSourcesFor` reads `ac-exception-ratification.json` and `events.jsonl` through `readAnchored`, and `ac-checklist.json` too when `checkChecklist` is true. It returns `[]` when `level` is null, and otherwise `[personRatificationSource(...)]`. With `checkChecklist` true, a missing or unreadable anchored checklist means no excepted row is accepted. `FAFF-1625` adds its source inside this helper, so no caller changes.

`personRatificationSource` runs `readRatifications` once. Its `assess` takes the first row that applies, top to bottom:

| Condition | `accepted` | `line` |
|---|---|---|
| `fileBytes` is not null and `readRatifications` returned `null` | false | `<ac_id>: the ratification file is not trusted (malformed, or not the file its latest stamp hashes)` |
| `exceptionState` is `unratified` | false | `<ac_id>: unmet by exception, not ratified` |
| `exceptionState` is `rejected` | false | `<ac_id>: exception rejected` |
| `exceptionState` is `stale` | false | `<ac_id>: ratification no longer matches the checklist or the criterion text` |
| The source was built with `checkChecklist` and `anchoredChecklistBytes` is null, or its SHA-256 is not `checklistDigest` | false | `<ac_id>: ratification no longer matches the checklist or the criterion text` |
| `level` is not `L1` or `L2` | false | `<ac_id>: a self-declared ratification counts only on an attended run (L1 or L2)` |
| Otherwise (`exceptionState` is `ratified`) | true | null |

`record` is `{ac_id, text_sha256, decided_by, recorded_at}` when accepted.

`readAcFloor` reads `ac-checklist.json` once as bytes. The parse, `readAcComplete`'s checks (refactored to take the parsed document), the delivery-scope, tool-evidence, narrative and assessment checks, and `checklistDigest` all come from those same bytes. After `readAcComplete` is false and there is no narrative problem:

```
PROCEDURE readAcFloor:
  1. The checklist parses, all_verified is false, criteria is non-empty, and the delivery-scope,
     tool-evidence and assessment checks pass (the checks the human-only path runs today).
  2. For each row not passed:
       accepted(row) := row.exception is present AND row.passed is false AND row.ac_id is a string
                        AND some source in sources has assess(row, checklistDigest).accepted
       skippable(row) := the existing unattended human-only test, unchanged (it refuses excepted rows)
  3. Complete when every row not passed is accepted or skippable, and, if any row was skipped,
     at least one row passed (the existing human-only rule).
  4. Return { complete, called_out: skipped ids, ratified: [record of the accepting assessment, per accepted row],
              exception_lines: [for each excepted row not accepted, the line of every source, in source order,
                                or "<ac_id>: not ratified, no trusted anchored level" when sources is empty] }
```

A checklist where every row is excepted and ratified is complete. This is a deliberate widening of the floor, accepted on 1 January 2027 (comment `723c2705-355e-4abc-930f-4ac84802e3ad`): each such row carries a named person's ratification bound to its text and to the checklist, which the human-only skip's "at least one row passed" rule does not have, so that rule is not applied to accepted rows.

The human-only skip still applies only on an unattended run, and a ratification only on an attended one, so one checklist never uses both. `FAFF-1625` adds a verified Commissaire `waive` decision for the same criterion and digests as a second `AcceptingSource`, built in `acceptingSourcesFor`, without changing `readAcFloor` or its callers.

Lines carry only the `ac_id`, which the schema pattern restricts, and never `reason`, `decided_by` or criterion text.

### Where each caller gets its inputs

Every caller that can accept a ratification calls `acceptingSourcesFor` and passes the result as `sources`. Only the `readAnchored` function and the level differ.

| Caller | `readAnchored` | `level` | `checkChecklist` |
|---|---|---|---|
| `merge-gate.js`, pull request path (line 268) and its already-merged reconcile (line 226) | `readAnchoredBytes` of `.faff/anchors/<run>/<issue>/<name>` at the head being merged, re-read when a stacked rebase moved the head, as `readAnchoredHumanOnly` is | `resolveAnchorLevel`'s level (`ledgerLevel`) | true: the run-directory checklist `readAcFloor` evaluates must be byte-identical to the anchored one for an excepted row to be accepted |
| `merge-gate-local.js` (lines 237 and 260) | Same, with `repo` null, at `headShaBefore` | Same | true |
| `governance-check.js` anchor leg (`evaluateAnchorDir`) | Reads `<anchor>/<name>`; `stampIssue` is the issue resolved from `chain-head.json` | The anchor's own `run-ledger.json` `level`, as `readAnchorDirHumanOnly` reads it | false: the floor already reads `<anchor>/ac-checklist.json` |
| `governance-check.js` run-directory leg (`evaluateRunDir`) | Not called | None | Passes no sources, so it never accepts a ratification |

A missing file means bytes `null`, so nothing is ratified and the floor behaves as it does after `FAFF-1622`. An unreadable anchored checklist or level means no row is accepted. No path reads `level` from the live run ledger to decide whether a ratification counts.

### Outputs that name ratified exceptions

- **Merge record.** `writeMergeRecord` gains an optional last argument. When it is a non-empty list, the record gets `ac_exceptions_ratified: [{ac_id, text_sha256, decided_by, recorded_at}]`. This holds at every call site: the already-merged reconcile, and the merge gates' success paths (`merge-gate.js` lines 371 and 389, `merge-gate-local.js` line 344). The record still passes through `redactKnownSecrets`. An adopter who merges by hand gets no merge record; the committed anchor and the passing check are the record.
- **Merge gate result.** Both gates add `ac_exceptions_ratified` (the ids) to their JSON result, and append `exception_lines` to `blockers` on a refusal.
- **`governance-check`.** Each floor result gains `ac_exceptions_ratified`. The text and Markdown renderers append ` (exceptions ratified: <ac_id> by <name> at <recorded_at>, ...)` after the existing called-out note. `<name>` is the part of `decided_by` before ` <`, passed through `sanitiseDisplay` with `|` escaped in Markdown. On a failing floor the reasons carry `exception_lines`.
- **Pull request text.** `renderAcChecklistDocument` and `FAFF-1622`'s `renderExceptions` take an optional ratification map. For each excepted row, after the `Recorded:` line, the section prints one line: `Ratified: by <name> on <recorded_at>`, `Rejected: by <name> on <recorded_at>`, or `Ratification: none`, the name in a code span built as `FAFF-1622` builds the criterion's, so a backtick cannot end it; followed by the reason in a fence built as the justification's is. When every excepted row is ratified, the opening sentence reads `<N> acceptance criteria are unmet by exception. A person ratified each one.` (singular form for one). `pr open --append-ac-checklist` passes the reader's result for `HEAD:<dest>ac-exception-ratification.json` and `HEAD:<dest>events.jsonl` from the anchor commit, the commit whose checklist it already renders. `faff evidence render ac-checklist` passes the run directory's files.

### Files the anchor and the custody stamp carry

- `mintIssueAnchor` (`events.js`) adds `ac-exception-ratification.json` to its optional floor files, after `review-acceptance.json`.
- `correctiveIntegrityDirs(runDir, issue)` gains `<runDir>/<issue>/ac-exception-ratification.json`, one more member; the member-count comment and tests follow.
- `reconstructProjection` (`bundle-recover.js`) restores the file with the other scoped evidence.
- `anchor-manifest.md`, in both v0.4 trees, states that the mint copies the file (17 of 18 entries copied), replacing `FAFF-1620`'s "until `FAFF-1624`" sentence.

## 4. HOW

**Interactive flow.**

```
PROCEDURE graft Step 9, after a recorded review pass (and the review standing check of pull request 1699), interactive only:
  1. If ac-checklist.json has no excepted row, continue to Step 9b as today.
  2. Run: faff ac-exception status --run-dir "$run_dir" --issue <ISSUE> --json
  3. Show its text, the ratify and reject commands, and say: each exception needs a person's
     decision at a terminal; the criterion stays unmet; merging is refused until each one is ratified.
  4. Stop for the operator. Never run ratify or reject, and never write the ratification file.
  5. On the operator's word, run status again:
       any row rejected or stale -> stop and show it; do not open the pull request
       otherwise             -> continue to Step 9b (rows left unratified keep the merge refused)
```

An automated run makes no offer: it continues to Step 9b, the pull request opens with unratified exceptions, and the merge block parks it, as after `FAFF-1622`. Ratifying that pull request is `FAFF-1629`.

**Merge.** Step 10 is unchanged. Every merge path reads the anchor at the head it enforces. An exception ratified before Step 9b is in the first anchor, so the floor and the required check pass on it.

**Prose edits.**

| File | Edit |
|---|---|
| `plugin/skills/faff-graft/SKILL.md`, Step 9 after the standing check | The procedure above, in at most four lines |
| `docs/guide/cli.md` | Rows for `ac-exception ratify`, `reject` and `status`, stating the record is self-declared |
| `docs/guide/governance-check.md` | One sentence: the anchor leg's merge floor accepts an excepted criterion whose stamped ratification matches the anchored checklist on an attended run; the run-directory leg never does, and reports such a row as not ratified |

**Files the build changes.**

| File | Change |
|---|---|
| `plugin/skills/faff/bin/lib/ac-exception-ratification.ts` and `.js` emit | New reader (governance region) |
| `plugin/skills/faff/bin/lib/ac-exception-ratify.ts` and `.js` emit | New command module (factory region) |
| `plugin/skills/faff/bin/faff`, `regions.js` (`REGION_MAP["ac-exception"] = "factory"`, `REGION_SELFTEST_ARGV["ac-exception"] = null`), `lint-cli-coverage.js` (`TEST_FILE_COVERAGE`) | Register the command |
| `merge-gate-floor.js`, `merge-gate.js`, `merge-gate-local.js`, `governance-check.js` | The floor rule, the inputs, the merge record field, the output lines |
| `evidence.js`, `ac-exception.ts` and emit, `pr-open.ts` and emit | The ratification lines in the Exceptions section |
| `events.js`, `corrective-integrity.js`, `bundle-recover.js` | The file in the anchor, the custody stamp and recovery |
| `anchor-manifest.md` (both v0.4 trees), `tsconfig.json`, `build-manifest.json` | As above |
| The prose files in the table above | As listed |
| `test/` | New `test/ac-exception-ratification.test.mjs` and `test/ac-exception-ratify.test.mjs`; cases in `test/faff-1475-ac-floor.test.mjs`, `test/governance-check.test.mjs`, `test/pr-open.test.mjs`, `test/evidence-write.test.mjs` and the anchor-mint, custody and bundle-recover tests |

Existing JavaScript modules stay JavaScript. Cases this change touches in a module that still has a selftest (`merge-gate-selftest.js`, `events.js`) move to `test/`; none are added to a selftest block.

**Anti-pattern:** setting `passed: true` or `all_verified: true` on a ratified row, or writing a second checklist. Why: the criterion must stay unmet everywhere, and a rewritten checklist changes the digest the ratification binds to.

**Anti-pattern:** reading the ratification, or the checklist digest it binds to, from the run directory alone in the merge gates. Why: the gates enforce the anchored head, as `readAnchoredHumanOnly` does, and a run-directory-only file would let a merge pass on evidence the pull request does not carry, while `governance-check` judges the anchor.

**Anti-pattern:** a second rule that decides acceptance inside `governance-check`, or a second accepting-source kind written into `readAcFloor`'s body. Why: the check must call `readAcFloor`, the one rule every merge path shares, and a new kind of ratifier is a new entry built in `acceptingSourcesFor`.

**Anti-pattern:** reading `level` from the live `run-ledger.json` to decide whether a ratification counts. Why: the build can rewrite it; `resolveAnchorLevel` reads the anchored level for the same reason.

### Edge cases

- A later `ratify` after a `reject` for the same `ac_id` counts; the file keeps both.
- A regrade: `record-criteria` writes a new checklist, so every entry goes `stale` and the person decides again.
- The ratification file restored to earlier bytes: the latest stamp no longer hashes it, so nothing is ratified.
- Two exceptions, one ratified: the floor refuses and names the other.
- An excepted human-only row on an unattended run: never skipped (`FAFF-1622`); accepted only by a ratification.
- `ratify` run after the pull request opened: the file and stamp are written in the run directory, but the anchor at the pull request's head does not carry them, so every merge path keeps refusing until `FAFF-1629`.
- A pseudo-terminal passes the terminal check, and `faff events append` can write a matching stamp: the self-declared limit of `FAFF-1620` and ADR 0144, stated under the design principles.
- An automated run (L3 or L4) with a ratification file in its anchor: every merge path refuses, naming the attended-run line.
- The run-directory checklist regraded after the anchor was committed: the merge gates refuse the excepted row, because the digests differ; `governance-check` judges the anchor as before.
- A row that is not excepted, changed in the run-directory checklist after the anchor was committed: the merge gates still judge it from the run directory, as on main today. Known limit; `FAFF-1638` makes the gates judge the anchored checklist.
- The live run ledger rewritten to L2 on an automated run: nothing changes; no path reads the live level.

## 5. SCENARIOS

```
Given a run directory at run-ledger level L2 whose ac-checklist.json has one passed row and one excepted row
When faff ac-exception ratify runs for the excepted row with standard input not a terminal
Then it exits 2 and its message does not contain the criterion text
And no ac-exception-ratification.json exists and events.jsonl is unchanged
```

```
Given the same run directory
When faff ac-exception ratify runs for the excepted row under a pseudo-terminal with a reason
Then it exits 0
And ac-exception-ratification.json holds one entry with outcome ratified and subject.sha256 equal to the SHA-256 of the checklist bytes
And the last line of events.jsonl is an ac-exception-ratification-stamp whose data.sha256 is the SHA-256 of the file bytes
```

```
Given an anchor directory whose run-ledger.json has level L2, with that checklist, that ratification file and an events.jsonl carrying its stamp
When faff governance-check runs on the anchor directory
Then the merge_floor leg passes
And its output names the excepted row as ratified
```

```
Given the same anchor directory with the checklist bytes changed by a regrade of the passed row
When faff governance-check runs on the anchor directory
Then the merge_floor leg fails
And its reasons say the ratification no longer matches the checklist or the criterion text
```

```
Given the same anchor directory where the latest entry for the excepted row has outcome rejected
When faff governance-check runs on the anchor directory
Then the merge_floor leg fails
And its reasons say the exception was rejected
```

```
Given a scratch repository whose committed anchor at the head has run-ledger level L2, one passed row, and one excepted row with a matching ratification and stamp, and whose run-directory checklist is byte-identical to the anchored one
When faff merge-gate --local runs on that head
Then the AC floor passes
And its JSON result lists the excepted row in ac_exceptions_ratified
```

```
Given a run directory with four excepted rows, one with no entry, one ratified, one rejected, and one whose entry names an earlier checklist digest
When faff ac-exception status --json runs
Then it reports the states unratified, ratified, rejected and stale in checklist order
And each ratify and reject command it gives parses back into the same run directory, issue and criterion id
```

```
Given a scratch repository whose committed anchor at the head has run-ledger level L3, one passed row, and one excepted row with a matching ratification and stamp
When faff merge-gate --local runs on that head
Then it refuses to merge
And its blockers include the line naming the excepted row and the attended-run rule (L1 or L2)
```

```
Given a pull request already merged on a stub forge whose anchor at the merged head has run-ledger level L2, one passed row, and one excepted row with a matching ratification and stamp
When faff merge-gate runs for that pull request
Then it records the already-merged branch
And merge-record.json holds ac_exceptions_ratified naming the excepted row with its decided_by and recorded_at
```

```
Given the anchor directory of scenario 3 with one byte of ac-exception-ratification.json changed after stamping
When faff governance-check runs on the anchor directory
Then the merge_floor leg fails
And its reasons say the ratification file is not trusted
```

```
Given the anchor directory of scenario 3 whose only entry has outcome waived, with a matching stamp
When faff governance-check runs on the anchor directory
Then the merge_floor leg fails
And its reasons say the ratification no longer matches the checklist or the criterion text
```

```
Given the run directory of scenario 2 after the ratification
When faff governance-check runs on the run directory
Then the merge_floor leg fails
And its reasons say the excepted row is not ratified
```

## 6. DESIGN DECISION RATIONALE

**Where do the merge gates read the ratification from: the run directory or the anchored head?**
- Run directory, as pull request 1699 reads the review acceptance: the gate could pass on evidence the pull request lacks.
- Anchored bytes at the head being merged, as `readAnchoredHumanOnly` does.

**Chosen:** anchored bytes for the file, the stamp and the checklist digest, with the run-directory checklist required to be byte-identical to the anchored one. The gate and `governance-check` then judge the same document for every excepted row; rows that are not excepted are a known limit (`FAFF-1638`).

**At which run levels may the floor trust a self-declared ratification?** Round 1 (infosec): an automated run could write the file and stamp itself. Options: every level, attended levels only, or hold until `FAFF-1499`.

**Chosen:** attended levels only. The merge floor trusts a self-declared ratification only for attended runs (anchored level L1 or L2); automated runs keep refusing until a person's decision can be trusted there (`FAFF-1629`, `FAFF-1499`). (ratified: human, 1 January 2027, the operator: "as recommended") The level is read only from the anchor; the command does not check it (next decision).

**Is the builder's ability to write its own ratification on an attended run closed here?** Round 2 (infosec). Options: a stated limit, as ADR 0144 does, or hold until `FAFF-1499`.

**Chosen:** a stated known limit, with no design change. Signed decisions (`FAFF-1499`) close it. (ratified: human, 1 January 2027, the operator: "rest as recommended")

**Where does the attended-run rule read the level?** Spec review round 2 (infosec): the live run ledger is writable by the build.

**Chosen:** only from the anchor. The run-directory leg of `governance-check` never accepts a ratification, the command does not check the level, and nothing reads `level` from the live run ledger to decide trust. (ratified: human, 1 January 2027, the operator: "rest as recommended")

**Do the merge gates judge the rows that are not excepted from the anchored checklist?** Spec review round 2 (architectural): they judge them from the run directory, as on main today.

**Chosen:** out of scope, stated as a known limit; follow-up `FAFF-1638`. (ratified: human, 1 January 2027, the operator: "rest as recommended")

**How does the command recover when an interrupted write lost its `.tmp` file?** Spec review round 6 (architectural).

**Chosen:** with no `.tmp` and the file in place matching the stamp before the latest, the next call starts from that file, says one recorded decision is missing, and appends. Only the interrupted decision is lost. (ratified: human, 1 January 2027, the operator: "a")

**Does `ratify` write one entry or several per call?** The operator decided one criterion per record.

**Chosen:** one `--ac-id` per call, one entry per call.

**How does the floor allow a second kind of ratifier later?** The operator decided on `FAFF-1625` that a judge's ruling is a signed Commissaire `waive` decision, not a new value in this file.

**Chosen:** `readAcFloor` takes a list of `AcceptingSource` values, built by one shared helper, `acceptingSourcesFor`, that every accepting caller uses (spec review round 2, architectural). `FAFF-1625` adds its source there. No enum value, field or code path is added for the judge. (ratified: human, 1 January 2027, the operator: "rest as recommended")

**When does interactive graft offer ratification?** After the pull request opens needs new evidence pushed (`FAFF-1629`); before Step 9b, the first anchor carries the decision.

**Chosen:** before Step 9b. A rejected or stale row stops graft, because the pull request could not merge.

**Does the command check the review verdict?** The offer comes after a review pass, and every merge path already requires the pass.

**Chosen:** no. The command checks only the row and its digests.

**Which outcomes does the command offer?** The shape has `ratified` and `rejected`, and widening the enum is not additive (`FAFF-1620`, "Enum growth is not additive").

**Chosen:** `ratify` and `reject`. A restart is a follow-up command (accepted recommendation).

**How much of `decided_by` is shown in the pull request and the check output?** The full value carries an email address; the anchor already holds it.

**Chosen:** the name part only, in a code span; the anchor keeps the full value.

**Where does the reader live?** `merge-gate-floor.js` and `governance-check.js` are factory; `evidence.js`'s renderer is governance and must require it.

**Chosen:** a new governance-region TypeScript module, pure, like `human-only-acs.ts`. The command is factory, like `review-acceptance`.

## 7. OPEN QUESTIONS AND ASSUMPTIONS

No open questions. The five recommendations accepted on 1 January 2027 are settled (comment `723c2705-355e-4abc-930f-4ac84802e3ad`), and so are the attended-runs rule and the round 2 decisions (section 6).

**Assumes:** `FAFF-1620` (draft pull request 1728, head `a610df93`) merges as built: the ratification schema and example with the fields of section 3; `ac-exception-ratification-stamp` in `DELIVERY_PROFILE.event_types` and `issue_scoped_types`; the manifest entry; and `anchor-manifest.md` saying the mint does not copy the file until this ticket. Before starting, the builder checks that `verification/evidence/v0.4/schema/ac-exception-ratification.schema.json` exists on `origin/main`; if not, the build waits.

**Assumes:** `FAFF-1622` merges as admitted (spec comment `b385829a-eb75-48ae-9196-13b5350cfd9f`): excepted rows keep `passed: false` and carry `ac_id`, `text_sha256` and `exception{justification, built_instead, recorded_at}`; `ac-exception.ts` (governance region) exports `criterionTextSha256`, `exceptionViolations` and `renderExceptions`; the human-only skip refuses excepted rows; the merge blocker stays "ACs not all verified"; a regrade moves the old checklist to `grade-history/`. The builder confirms these on `origin/main` before starting; if `FAFF-1622` has not merged, the build waits.

**Assumes:** `FAFF-1500` (draft pull request 1699) merges with `faff review-acceptance record` as described in ADR 0144: `review-acceptance.ts` with its terminal check, `decidedBy`, `withoutQuery`, lock and stamp; `test/helpers/pty-run.mjs`; `review-acceptance.json` in `optionalFloorFiles`, `correctiveIntegrityDirs` and `reconstructProjection`; the `{ stampIssue }` option on `evaluateMergeFloorLeg`; and a standing check after Step 9's review pass. The builder rebases onto it and places each addition after the review-acceptance one. If it has not merged, the build waits, because this ticket is blocked by it.

**Assumes:** line numbers in this spec are from main `27bde803` and will move; the builder finds each call by the function named.

## 8. DONE

### From WHY

- [ ] On an L2 run, a checklist with one passed row and one excepted row whose latest entry is a matching ratification passes the merge floor in `faff merge-gate` (stub forge), `faff merge-gate --local`, the already-merged reconcile, and the `governance-check` anchor leg; the row stays `passed: false` and `all_verified` stays false in every file.
- [ ] The same evidence with the anchored ledger at L3 or L4 is refused by each of those paths with the attended-run line (scenario 8 for the git-only gate), the git-only gate accepts it at L2 (scenario 6), and the already-merged reconcile at L2 writes `ac_exceptions_ratified` (scenario 9).
- [ ] The `governance-check` run-directory leg refuses the same L2 evidence (scenario 12), and rewriting the live `run-ledger.json` level changes no path's result.
- [ ] The same checklist with no ratification file is refused by each of those paths, as after `FAFF-1622`.
- [ ] No CI workflow file changes.

### From WHAT (command)

- [ ] `ratify` and `reject` with standard input not a terminal exit 2 and write nothing (scenario 1).
- [ ] Under a pseudo-terminal, `ratify` writes one entry with every field of section 3 and appends one stamp whose digest is the file's (scenario 2); `reject` writes `outcome: rejected`.
- [ ] A second call for another row appends a second entry, and the stamp then hashes the two-entry file. With the issue lock held by the test, a second `ratify` waits; after release, both entries are in the file. A stamp append that fails leaves the old file unchanged, and the next call completes the interrupted write; with the `.tmp` removed, the next call starts from the file matching the earlier stamp and says one decision is missing.
- [ ] The command refuses, writing nothing: no git identity, or a `user.name` holding a newline (2); an empty or multi-line reason (1); a reason or decision reference holding U+001B, U+202E or U+2066 (1); an unknown `ac_id` (1); a row without an exception (1); a passed row (1); a row whose `text_sha256` does not match its text (1); a checklist that changed under the lock (1); an existing file that does not match its latest stamp (2); a run directory without `events.jsonl` (2). No refusal message contains criterion text.
- [ ] A known secret in `--reason` is stored as the redaction placeholder; a URL `--decision-ref` is stored without its query string.
- [ ] `status --json` reports `unratified`, `ratified`, `rejected` and `stale` for four rows set up for each (scenario 7), and gives ratify and reject commands that parse back into the same arguments. With a file that does not match its latest stamp, every row is `unratified` and the text says so.
- [ ] `faff ac-exception --help` lists the three verbs; `faff regions check` and `lint-cli-coverage` pass.

### From WHAT (reader and floor)

- [ ] `readRatifications` returns `null` for each fault in section 3 (non-UTF-8, wrong `schema_version`, other issue, empty list, missing field, a wrong `role`, `authentication` or `subject.kind`, a `decided_by` not of the form `Name <email>`, a multi-line `reason`, a `decided_by` or `reason` holding U+202E or a newline, no stamp, stamp for another issue, digest mismatch, a corrupt middle line in the events) and never throws.
- [ ] For one `ac_id` with a ratified entry followed by a rejected one, the state is `rejected`; in the reverse order it is `ratified`.
- [ ] `exceptionState` returns `stale` when the checklist digest differs, when the entry's text digest differs from the row's, and when the row's `text_sha256` differs from `criterionTextSha256(ac)`.
- [ ] `readAcFloor` is complete for a checklist where every row is excepted and ratified at L2 (no row passed), and not complete for the same evidence at L4.
- [ ] `readAcFloor` with two stub sources accepts a row that only the second accepts; with an empty list it accepts no excepted row.
- [ ] `readAcFloor` on an unattended run with a skippable human-only row and a ratified excepted row refuses the excepted row with the attended-run line and skips the human-only row as today.
- [ ] Refusals carry one `exception_lines` entry per excepted row that is not accepted and per source, with the wordings of the `assess` table in section 3, and the merge gates' `blockers` include them; with two stub sources that both refuse a row, both lines appear.
- [ ] `faff merge-gate` reads the ratification from the anchored bytes at the head it enforces: a ratification present only in the run directory leaves the floor refused, a run-directory checklist that differs by one byte from the anchored one leaves the excepted row refused, and so does an anchor with no `ac-checklist.json` (tested on `faff merge-gate --local` too).
- [ ] The `assess` order holds: at L4 an unratified row gives the "not ratified" line and a ratified one the attended-run line; a file that does not match its latest stamp gives the "not trusted" line at every merge path (scenario 10); an entry with `outcome: "waived"` and a matching stamp is `stale` and not accepted (scenario 11).

### From WHAT (outputs)

- [ ] After a merge through either gate, `merge-record.json` holds `ac_exceptions_ratified` with `ac_id`, `text_sha256`, `decided_by` and `recorded_at`; a merge with no ratified exception writes no such key.
- [ ] `governance-check` text and Markdown output name each ratified exception with the name part of `decided_by` and its time (scenario 3); scenarios 4 and 5 fail with their reasons.
- [ ] `faff evidence render ac-checklist` prints `Ratified: by`, `Rejected: by` and `Ratification: none` lines with the reason fenced, and the "A person ratified each one" sentence when all are ratified; a checklist without exceptions renders byte-identically to main.
- [ ] `faff pr open --append-ac-checklist` with a ratified exception in the anchor commit opens the pull request with the `Ratified: by` line in its body after sanitising.
- [ ] `faff events anchor` copies `ac-exception-ratification.json` into the anchor; `correctiveIntegrityDirs(runDir, issue)` has one more member; bundle recovery restores the file.
- [ ] `anchor-manifest.md` in both v0.4 trees says the mint copies the file.

### From HOW (prose, tests and gate)

- [ ] `faff-graft/SKILL.md` Step 9 offers ratification in interactive builds with exceptions, never runs `ratify` or `reject` itself, stops on a rejected or stale row, and makes no offer in automated runs; `faff validate-adapters` passes.
- [ ] `docs/guide/cli.md` and `docs/guide/governance-check.md` carry the rows and the sentence of section 4.
- [ ] The new tests live in `test/` and no selftest block gains a case.
- [ ] The full gate passes (`faff graft verify-build`).

### Integration smoke test

```
1. Scratch repository with a committed spec of two DONE criteria and a run directory, built as the
   record-criteria tests in test/spec-commit.test.mjs do; grade the second criterion with an
   exception (FAFF-1622) and record it.
2. Under a pseudo-terminal: faff ac-exception ratify --run-dir <run> --issue <issue> --ac-id <second id> --reason "checked"
3. faff events anchor --run-dir <run> --issue <issue> --dest <anchor>
4. faff governance-check on <anchor>: merge_floor passes and names the ratified exception.
5. Regrade with the same rows, re-anchor, run governance-check: merge_floor fails with the "no longer matches" reason.
```

## Follow-up tickets

- `FAFF-1629` (filed): ratify after the pull request is open.
- `FAFF-1638` (filed): the merge gates judge the anchored checklist, not the run-directory copy.
- `FAFF-1499` (Backlog): signed decisions, which close the self-declared limit.
- A restart command: close the pull request, discard the worktree and send the ticket back to prep with the exceptions as input. Not filed; accepted as a follow-up on 1 January 2027.

## Methodology critique

Methodology: faffter-dark-methodology-agile-delivery

| Check | Finding | Suggested action |
|---|---|---|
| Size | One pull request, about two and a half days, matching the split decision | No issues |
| Workstream fit | The third step of the exception route in the QMS project | No issues |
| Dependencies | Blocked by `FAFF-1622` and `FAFF-1500`; needs `FAFF-1620`. Blocks `FAFF-1629` and `FAFF-1625`. Pull request 1699 edits the same files. | Build after 1699, 1728 and the `FAFF-1622` build merge; place each addition after the review-acceptance one |
| Integration risk | The floor widens by design, bounded by the stamped, digest-bound reader and DONE items on every merge path | No spike needed |

```faff-contract:spec-readiness
{"confidence":"high","decisions":[{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"assumes"},{"marker":"assumes"},{"marker":"assumes"},{"marker":"assumes"}],"self_review":[{"severity":"minor","disposition":"fixed","disposition_rationale":"Merge gates first read the ratification from the run directory; now anchored bytes at the enforced head, as readAnchoredHumanOnly."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Merge record field now named at every writeMergeRecord call on 27bde803."},{"severity":"minor","disposition":"refuted","disposition_rationale":"Checked: the run-dir leg passes no human-only set, so its human-only behaviour is unchanged."},{"severity":"minor","disposition":"refuted","disposition_rationale":"Checked: evidence.js is governance region; factory modules may require governance modules."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Outputs show only the name part of decided_by; the anchor keeps the full value."},{"severity":"major","disposition":"fixed","disposition_rationale":"Round 1 (architectural): the checklist digest now comes from the anchored checklist; the run-directory copy must be byte-identical."},{"severity":"major","disposition":"fixed","disposition_rationale":"Round 1 (architectural): readAcFloor takes a real list of AcceptingSource values."},{"severity":"major","disposition":"fixed","disposition_rationale":"Round 1 (infosec): operator decision, attended runs only (L1, L2). Round 2 moved the level check to the anchor."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Round 1 (architectural): the checklist is read once."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Round 1 (infosec): reader pattern checks and bidirectional-override refusal added."},{"severity":"major","disposition":"fixed","disposition_rationale":"Round 2 (infosec): the builder can self-ratify on an attended run. Operator decision: known limit, closed by FAFF-1499."},{"severity":"major","disposition":"fixed","disposition_rationale":"Round 2 (infosec): no path reads the live ledger level; the run-directory leg passes no sources."},{"severity":"major","disposition":"fixed","disposition_rationale":"Round 2 (architectural): non-excepted rows judged from the run directory. Operator decision: known limit, FAFF-1638."},{"severity":"major","disposition":"fixed","disposition_rationale":"Round 2 (architectural): one shared helper, acceptingSourcesFor, builds the sources for every accepting caller."},{"severity":"minor","disposition":"refuted","disposition_rationale":"Round 2 (architectural): the fully excepted widening was accepted on 1 January 2027 (comment 723c2705)."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Round 2 (QA): scenarios for the L3 refusal and the reconcile record added."},{"severity":"major","disposition":"fixed","disposition_rationale":"Round 3 (architectural): a missing anchored checklist now refuses."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Round 3 (architectural): assess rows ordered so the attended-run line never masks an unratified row."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Round 3 (infosec): the lock covers the whole read-modify-write."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Round 3 (infosec): a tampered file gets a distinct not-trusted line."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Round 3 (QA): scenarios pin level L2; an unknown outcome is stale."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Round 4 (architectural): every source's line reaches the blockers."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Round 4 (QA): scenarios for the git-only gate accepting and for status added."},{"severity":"blocker","disposition":"fixed","disposition_rationale":"Round 5 (infosec): the build copies the anchored level. Operator: part of the known limit, closed by FAFF-1499."},{"severity":"major","disposition":"fixed","disposition_rationale":"Round 5 (QA): code-structure items moved from DONE to section 3."},{"severity":"major","disposition":"fixed","disposition_rationale":"Round 5 (QA): scenarios 10 and 11 cover the not-trusted file and the waived outcome."},{"severity":"major","disposition":"fixed","disposition_rationale":"Round 5 (QA): the concurrency item is now a held-lock test."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Round 5 (architectural): write .tmp, stamp, rename; the reader checks every field."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Round 5 (QA, infosec): scenario 1 checks the refusal text, scenario 7 the reject commands, scenario 12 the run-directory leg; the name span cannot be ended by a backtick."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Round 6 (architectural): lost .tmp recovery; operator chose (a)."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Round 6 (infosec): the character rule now applies to user.name and user.email (exit 2) and in the reader."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Round 7 (QA): the status untrusted-file branch is now in DONE."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Round 7 (architectural): graft stops on a stale row as well as a rejected one."}]}
```

confidence: high
build-tier: complex
admissibility: admissible
