# A code review's second opinion records which provider and model gave it

> Spec: faffter-dark-nlspec · 2026-12-30 · interactive · claude-code/unknown · faff 0.49.0 · confidence: high. Full spec on Linear FAFF-1568.

Spec for FAFF-1568 (the code review's second opinion leaves a faff-written record of which provider and model answered). Audience: the builder, and the human reviewers of this spec.

> Revised on 2026-12-30: spec review round 1 corrections (record written only for an explicit `--run-dir`, a symlinked folder is refused, what the record does not prove, more scenarios); FAFF-1561 references removed after the operator reframed that ticket; the operator's answers to the open questions folded in (no verdict schema change and no anchoring here, both FAFF-1564's scope; warn and keep exit 0 on a record failure; no reader function); spec review round 2 observations folded in; round 3 corrections (the winner file lives in performReview's snapshot directory so it survives until the record step, the write invariant stated, more scenarios); round 4 corrections (winner-file failure scenarios made constructible, snapshot and empty-reply scenarios added).

## 1. Why

When the code review's second-opinion helper (`review-spawn.mjs code-review`, which runs `code-review.mjs`, which runs `review-call.mjs`) finishes with exit 0 and has a run directory, it writes one small JSON file, `<run dir>/phase2-attribution/<diff_sha256>.json`. The file names the provider and model of the backend that answered, the SHA-256 of the diff bytes that backend was sent, and when the review completed. `review-call.mjs` already knows which configured backend won the fallback chain (it builds its attribution header from that object); this change has it hand the same object to `code-review.mjs` through a private side file, and `code-review.mjs` writes the record. Nothing in the record is read from the model's reply or from anything the calling session supplies.

Problem: today the only place the answering provider and model appear is the header line in the helper's stdout. A clean second opinion produces no finding, so the session records nothing that names a reviewer; on 30 December 2026 the reviewer of pull request 1705 had to be read out of a scratch file by hand. This change gives every completed second opinion a record faff writes itself, clean pass or not.

What the record is, until FAFF-1564 lands: FAFF-1564 (review evidence does not always name the reviewing model) owns carrying the model into the anchored review verdicts and refusing a missing one. Until it does, the record is a file in the gitignored run folder that no check reads. It is a source for FAFF-1564 and for people, not yet evidence.

Design principles:

- **The record comes from the chain's winner object, never from text.** The values are copied from the backend element `review-call.mjs` selected (`res.winner`, `res.winnerIndex`), the same object `attributionHeader` formats. Parsing stdout is ruled out because stdout is mostly model-written.
- **Only a final exit 0 writes a record.** The record is written after the whole wrapper (including the process-group hard kill and the mandatory remap) has returned 0. Any other ending writes nothing.
- **No new reviewer behaviour.** Exit codes, stdout, the handoff line and the checkpoint behave as today. A record that cannot be written is reported on stderr and changes nothing else.

Reference context:

| System | Language | Relevance |
|---|---|---|
| `plugin/skills/faffter-dark-adversarial-review/code-review.mjs` | JavaScript (ESM) | `performReview` (lines 94-148) and `dispatchCodeReview` (lines 150-188); writes the record |
| `plugin/skills/faffter-dark-adversarial-review/review-call.mjs` | JavaScript (ESM) | `parseArgs` (around line 1957), `attributionHeader` (lines 886-891), `main` OK branch (lines 2769-2820); reports the winner |
| `plugin/skills/faffter-dark-adversarial-review/review-spawn.mjs` | JavaScript (ESM) | lines 46-55, the `code-review` entry, `runBounded`, and the catch that turns a thrown error into exit 2 (line 54) |
| `plugin/skills/faff/bin/lib/` (new `phase2-attribution.ts`) | TypeScript, committed `.js` emit | path, build and write of the record |
| `test/impure/code-review-dispatch.test.mjs` | JavaScript test | local HTTP stub provider pattern the new tests copy |

Scope: one record file per completed second opinion of the code review, written inside the gitignored run directory (`.faff/runs/<run id>/`, `.gitignore` line 42). Nothing in the build's anchored evidence changes.

## 2. Out of scope

- **Attribution in the anchored review verdicts, and a writer that refuses a missing model.** FAFF-1564 (review evidence does not always name the reviewing model: code-review findings can carry a null model and the spec-review verdict has no model field). It reads this record as the source of the second opinion's provider and model; see "Interface FAFF-1564 can rely on".
- **The record as anchored, tamper-evident evidence.** Also FAFF-1564's scope, with the signing work in FAFF-1546 (the evidence schemas define Commissaire's decision record).
- **A reader function.** No reader exists in faff; the file shape and `attributionPath` are the interface. FAFF-1564's description asks for the model in the verdicts and does not name a reader function, so none is added.
- **Records for other callers of `review-call.mjs`.** The spec-review lenses (`fan-out.mjs`), the build judge (`build-judge-evidence.js` line 61) and the evaluator (`evaluate-call.mjs`) do not go through `code-review.mjs`. The new `review-call.mjs` flag is opt-in, so they are unchanged. The spec-review model is FAFF-1564's (it already names `pinned-reviewer.json` and `served-<n>.json` as its source).
- **Telling a real "no findings" reply from one that ignored its input.** FAFF-1562 (a code review that passes has been tested against a planted defect).
- **Posting reviewer names on the pull request.** FAFF-1563 (graft posts a table of review findings on the pull request).
- **FAFF-1561.** It is now about the governance check's `on-missing` setting and reads nothing from this ticket.
- **Records when no run directory is given.** The helper writes nothing then, as the ticket's "given a run directory" says.

## 3. What

### Vocabulary

| Term | Meaning |
|---|---|
| Second opinion | One run of `review-spawn.mjs code-review`, the code review's cross-model pass. |
| Winner | The backend element of the configured chain that produced the accepted reply, after any fallback (`res.winner` in `review-call.mjs`, set at lines 2492 and 2512). |
| Winner file | A private, temporary JSON file `review-call.mjs` writes when asked, holding the winner's identity. Lives in the private snapshot directory that `performReview` creates (step 5) and removes in its own `finally`, so it outlives `dispatchCodeReview`, whose temp directory is removed before it returns (`code-review.mjs` lines 166 and 186). |
| Attribution record | The durable file `<run dir>/phase2-attribution/<diff_sha256>.json` written by `code-review.mjs`. |
| Run directory | The directory passed as `--run-dir`, and only that. `FAFF_RUN_DIR` still feeds the mandatory-review check at `code-review.mjs` line 181 as today, but it never chooses where a record is written. |
| Record failure | The second opinion completed (final exit 0) but no record was written: the run directory does not resolve (plain path), the folder cannot be created or is not a real directory, the winner file is missing or malformed, or the write fails. |

### Types

```
RECORD WinnerReport:                    # written by review-call.mjs, read once by code-review.mjs
  provider: String                      # winner.provider when a non-empty string, else "unknown" (never a display default)
  model: String                         # winner.model; must be a non-empty string, else no WinnerReport is written
  chain_index: Integer >= 0             # res.winnerIndex
  host_source: String                   # winner.hostSource when a non-empty string, else "unknown"

RECORD Phase2Attribution:               # the attribution record
  schema_version: 1
  faff_version: String                  # resolveFaffVersion().version from faff-version.js; "unknown" when unresolved
  status: "completed"                   # the only value this ticket writes
  diff_sha256: String                   # 64 lowercase hex; SHA-256 of the exact diff bytes sent to review-call.mjs
  provider: String                      # from WinnerReport.provider
  model: String                         # from WinnerReport.model
  chain_index: Integer >= 0             # from WinnerReport.chain_index; 0 means the primary answered
  host_source: String                   # from WinnerReport.host_source
  completed_at: String                  # ISO 8601 UTC, taken by code-review.mjs when it writes the record

  CONSTRAINT file name == diff_sha256 + ".json"
  CONSTRAINT no host URL, credential name or reply text is stored
```

The host URL is left out on purpose: a configured host can be a private local-model address (`.gitignore` lines 35-38 keep such values out of the repo). The header keeps its own display defaults (`"openai"`, `"config"`, lines 888-889); the record does not copy them.

### New `review-call.mjs` flag

`--winner-out FILE`. Opt-in. When present and the run ends in the findings-mode `EXIT.OK` branch (not `--expect contract`), `review-call.mjs` writes `WinnerReport` to FILE before it writes stdout. In every other ending it writes nothing to FILE. If the winner has no non-empty model, or the write fails, it prints `review-call: winner file not written: <reason>` on stderr, writes no file and carries on: stdout and the exit code are unchanged. `code-review.mjs` then finds no winner file, which is a record failure. Absent the flag, behaviour is byte-for-byte unchanged. The usage string at line 2552 gains the flag.

### Module `plugin/skills/faff/bin/lib/phase2-attribution.ts`

New TypeScript module with committed `.js` emit and a `build-manifest.json` entry; one `region:governance` banner; requires only Node built-ins and `./faff-version`. Exports:

```
INTERFACE phase2-attribution:
  attributionPath(runDir: String, diffSha256: String) -> String
      # <runDir>/phase2-attribution/<diffSha256>.json; throws when diffSha256 is not 64 lowercase hex
  buildAttribution(diffSha256, winner: WinnerReport, completedAt: Date) -> Phase2Attribution    # pure
  writeAttribution(runDir, record: Phase2Attribution) -> void
      # creates phase2-attribution/ (mode 0700) if absent; throws when that path exists and lstat says it is
      # not a real directory (a symlink or a plain file), or when the target name exists and is not a regular file;
      # writes a temp file (mode 0600, exclusive create, no-follow) in that folder and renames it over the target
```

### Interface FAFF-1564 can rely on

This is the one place the contract is stated.

- **Location.** `attributionPath(<run dir>, <diff_sha256>)`, that is `<run dir>/phase2-attribution/<diff_sha256>.json`, where run dir is the directory passed as `--run-dir` (never `FAFF_RUN_DIR`) after `realpath`, and `diff_sha256` is the lowercase hex SHA-256 of the bytes of the `--diff` file. For a build this is graft's `diff_hash` (`plugin/skills/faff-graft/review-input.sh` hashes the same bytes it publishes as `diff_file`), and the run directory is graft's `$run_dir`.
- **Fields.** Exactly those of `Phase2Attribution` above, as JSON with no other keys.
- **Sources.** `provider`, `model`, `chain_index`, `host_source` come from `review-call.mjs`'s winner element (itself mapped from the resolved config chain at `review-call.mjs` lines 2573-2597). `diff_sha256` is computed by `code-review.mjs` from the bytes it sends. `completed_at` and `faff_version` are taken by `code-review.mjs`. None comes from model output or session input. `provider` and `host_source` can be `"unknown"`; `model` is never empty.
- **What a reader must check.** Hash its own copy of the diff bytes and look up that name; never list the folder and trust a file. Accept the record only when it parses, `schema_version` is 1, `status` is `"completed"`, `diff_sha256` equals the requested hash and `model` is a non-empty string. Anything else, including no file, means "no completed second opinion is on record for these bytes".
- **What each ending leaves.**

| Final wrapper exit | Meaning | Record written by this run |
|---|---|---|
| 0 | second opinion completed (clean or with findings, primary or fallback) | yes, `status: "completed"` |
| 0 with a record failure | completed, record not written | no; stderr carries "attribution record not written: <reason>"; exit stays 0 |
| 2 with `--checkpoint-issue` and a `--run-dir` that does not resolve | today's behaviour: `realpathSync` (line 101) throws before dispatch and `review-spawn.mjs` line 54 returns 2 | no, and no review ran |
| 5, 12 | advisory skip, chain unreachable or rate-limited | no |
| 8 | deadline, including a wrapper hard kill | no |
| 9 | mandatory outage (L4) | no |
| 13 | no matching Phase-1 checkpoint | no |
| 2, 3, 4, 6, 7, 11 | needs-human classes | no |
| 1 or any other | fault | no |

- **Same diff reviewed again.** A later completed run replaces the record (last completed run wins). A later run that does not complete leaves any earlier record in place, because that earlier record is still a true statement about those bytes. A reader that needs "the most recent run completed" must compare `completed_at` with its own start time.
- **Trust level.** The record lives in a gitignored folder the session can write to. Nothing stops a later edit, and nothing stops a session from writing a well-formed record when no second opinion ran. No check reads it until FAFF-1564, and even then a copy into the anchored verdict is only as good as this source.
- **What the record does not prove.** A well-formed record means "a record for these bytes is present", not "faff proves a second opinion ran". It names the reviewer without anyone reading a scratch file by hand. It does not protect against a session that writes the file itself. Use it to report who reviewed and as FAFF-1564's source; do not use it alone to satisfy a check that requires evidence.

## 4. How

### Flow

Purpose: get the winner's identity out of `review-call.mjs` without reading stdout, and write the record only after the final exit is known.

```
PROCEDURE code_review_with_attribution(values):
  1. run_dir = values["--run-dir"] ?? none               # FAFF_RUN_DIR is not consulted here
  2. IF run_dir is none: behave exactly as today; STOP
  3. Plain path: run_dir = realpath(run_dir); if it does not resolve to a directory, note a record failure
     (reported at step 9c) and still run the review.
     Checkpoint path: unchanged; an unresolvable run_dir throws at line 101 and the run exits 2 before dispatch.
  4. diff = read --diff bytes once; hash = sha256(diff)
  5. Snapshot diff into a private temp file (the checkpoint path already does this, code-review.mjs lines 122-124)
     and dispatch on the snapshot, so the bytes hashed are the bytes sent
  6. winner_file = <the step 5 snapshot dir>/winner.json; performReview passes it to dispatchCodeReview, which adds
     --winner-out winner_file to the child argv (not in dispatchCodeReview's own temp dir, which its finally
     removes at line 186 before it returns)
  7. exit = the value dispatchCodeReview returns, which is already after runBounded and mandatoryRemap
     (code-review.mjs lines 182-184)
  8. IF exit != 0: write nothing; continue as today
  9. IF exit == 0:
     a. read winner_file; it must parse as WinnerReport with a non-empty model
     b. writeAttribution(run_dir, buildAttribution(hash, winner, now))
     c. ON a record failure: write "code-review: attribution record not written: <reason>" to stderr; exit stays 0
 10. Checkpoint path: the record step (9) runs before checkpoint("complete"); a record failure does not stop
     checkpoint("complete"), the attempt directory is kept and the findings are released as today
 11. performReview's finally removes the snapshot dir (with winner_file), as it removes `scratch` today (line 145)
```

Invariant, independent of where the code sits: a record is written only when the exit `dispatchCodeReview` returns is 0 and a valid winner file exists; any exit the wrapper or the remap produces other than 0, including a new one added later, writes nothing.

Steps 4 to 11 apply to both the checkpoint path and the plain path. On the checkpoint path performReview already creates `scratch` (line 122) and removes it in its finally (line 145); the plain path gains the same. In the plain path stdout is still inherited, so a record failure is reported after the findings have printed.

Design decisions in the flow:

- **How the winner reaches `code-review.mjs`.** Options: (a) capture stdout and parse the first preamble `## Adversarial findings` line; (b) a new opt-in `review-call.mjs` flag that writes the winner object to a private file.
  **Chosen:** (b), the `--winner-out` side file. Reason: `ensureHeader` (lines 915-922) makes the first preamble header canonical, so (a) would work today, but it ties the record to a display string, needs stdout captured in the interactive path, and has to split `provider/model` on a slash when model ids can themselves contain slashes. (b) uses the same object the header is built from, so the record and the header cannot disagree, and the model has no way to write to the file. This meets the ticket's "taken from its own header" through the helper's own knowledge, not by parsing the header text. A third option, a machine-readable trailer line, loses too: on stdout it travels in the same stream as model text, which `code-review.mjs` does not capture in the plain path; on stderr it shares a stream that already carries model-derived text (the `refuted: "<title>"` and `capped: "<title>"` lines at `review-call.mjs` lines 2793-2799) and is inherited, not captured, by `code-review.mjs`.
- **Capture stdout in the interactive path.** **Chosen:** no. With the side file, stdout is not needed; the interactive path keeps its current inherited stdout.
- **Write failure.** **Chosen:** warn on stderr and keep exit 0, in both `review-call.mjs` (winner file) and `code-review.mjs` (record). Reason, from the operator's answer of 30 December 2026: until FAFF-1564 no check reads the record, so stopping a completed review to protect it would park a build for a file nothing reads, and a reader already treats a missing record as "not on record". (ratified: human)
- **Run directory source.** **Chosen:** `--run-dir` only. Reason: the ticket says "given a run directory", and the slot skill forwards a supplied run directory as `--run-dir` (adversarial SKILL.md line 95). Falling back to `FAFF_RUN_DIR` would let a stale but existing value left in a shell by an earlier run file the record under another run's folder with no signal. The mandatory-review check keeps its own ambient fallback unchanged.
- **Same-diff re-review.** **Chosen:** last completed run replaces the record via temp file and rename; a run that does not complete leaves an earlier record alone. Reason: both records are true statements about the same bytes, and deleting a true record on an outage would make a reader think no review ever completed.
- **Snapshot in the plain path.** **Chosen:** snapshot the diff whenever a run directory is given, as the checkpoint path already does. Reason: otherwise a caller could replace the `--diff` file between hashing and `review-call.mjs` reading it, and the record would name bytes that were not reviewed.
- **Where the record lives.** **Chosen:** run level, `<run dir>/phase2-attribution/`, keyed by diff hash. Reason: in the plain path `code-review.mjs` is not told the issue (only `--checkpoint-issue` carries it, automated runs only), while the diff hash is known on both paths and equals graft's `diff_hash`; the checkpoint's `<run>/<issue>/phase2-XXXX/` folder is keyed by attempt, not diff, and is deleted unless complete.
- **Verdict schema and anchoring.** **Chosen:** neither the review verdict schemas nor the anchor change in this ticket; both are FAFF-1564's scope (ratified: human).
- **Reader function.** **Chosen:** none; the documented file shape and `attributionPath` are the interface (ratified: human).

### Edge cases

- Fallback: when `chain[0]` is not served and `chain[1]` answers, `chain_index` is 1 and `provider`/`model` are `chain[1]`'s. The primary-skip notice on stdout is unchanged.
- Model echoes a forged header (for example `## Adversarial findings` naming another provider/model): stdout header is replaced by `ensureHeader` as today; the record is unaffected because it never reads stdout.
- Wrapper hard kill after `review-call.mjs` wrote the winner file but before it exited: final exit is 8, so step 8 writes nothing; the winner file is discarded with the snapshot dir.
- Malformed winner file: `review-call.mjs` never writes one, but `code-review.mjs` checks anyway and treats it as a record failure (step 9c); the injected `runBounded` fake, which receives the `--winner-out` path in its arguments, is how a test reaches this branch.
- Empty reply on the checkpoint path: line 135 throws as today; no record.
- A chain element with no provider: the record carries `provider: "unknown"`, while the stdout header still shows its display default.
- Concurrent runs on the same diff in the same run directory: each rename is atomic; the last completed run wins.
- `phase2-attribution` already exists as a symlink or a plain file: `writeAttribution` throws, which is a record failure; nothing is written through the link. The check and the rename are not atomic, but the only actor with write access in that window is the session, which the trust level already allows to write the file itself.

**Anti-pattern:** reading provider or model from the review-verdict block the session returns, or from a CLI flag the session passes. Why: the ticket forbids session-supplied values, and those are exactly the values a confused or adversarial session controls.

**Anti-pattern:** writing a `status: "failed"` or `"skipped"` record for non-zero exits. Why: a hard kill of `code-review.mjs` itself still leaves nothing, so readers must handle absence anyway; a second "not completed" form adds a state readers can misread without adding a guarantee.

### Failure modes

- **The failure:** the winner object is not the backend that actually answered (for example a future change to `runReviewChain` sets `winner` before acceptance). **How you'd know:** the fallback test below records `chain_index` 0 while the stub saw the request at the fallback model. **What it means:** stop and fix the source of `winner`; the header would be wrong in the same way.
- **The failure:** graft's interactive path does not forward `--run-dir` to the helper. **How you'd know:** no `phase2-attribution/` folder in an interactive graft's run directory after a pass. **What it means:** a skill prose fix in graft or the adversarial skill; it does not change this design.

### Skill prose

No skill prose changes. The record is written by the helper with no session step. 0 lines added.

## Scenarios

> 2 holdout scenario(s) withheld from this view — evaluated code-blind against the running feature; full spec on the tracker.

```
Given a run directory and a single-backend chain whose backend replies "### observation: no findings"
When review-spawn.mjs code-review runs with --run-dir and exits 0
Then <run dir>/phase2-attribution/<sha256 of the diff bytes>.json exists
And its status is "completed", its provider and model are the configured backend's, its chain_index is 0 and its host_source is "config"
```

```
Given a run directory and a backend that replies with one "### major:" finding
When review-spawn.mjs code-review runs with --run-dir and exits 0
Then the attribution record exists with status "completed" and the configured provider and model
And stdout still carries the finding under the canonical header
```

```
Given a chain whose primary model is not served and whose fallback model answers
When review-spawn.mjs code-review runs with --run-dir and exits 0
Then the attribution record names the fallback's provider and model and chain_index 1
```

```
Given a chain element whose provider field is absent and whose model answers
When review-spawn.mjs code-review runs with --run-dir and exits 0
Then the attribution record's provider is "unknown", its model is the configured model and its host_source is "config"
```

```
Given a chain whose every backend refuses connections
When review-spawn.mjs code-review runs with --run-dir and exits 5 or 8
Then no file exists under <run dir>/phase2-attribution/
```

```
Given an L4 run ledger in the run directory and every backend unreachable
When review-spawn.mjs code-review runs with --run-dir and exits 9
Then no file exists under <run dir>/phase2-attribution/
```

```
Given a backend that never finishes its reply within the wrapper deadline and grace
When the wrapper hard-kills review-call.mjs and the helper exits 8
Then no file exists under <run dir>/phase2-attribution/
```

```
Given a run directory whose phase2-attribution path is a plain file
When review-spawn.mjs code-review runs with --run-dir and --handoff interactive and the backend answers
Then the helper exits 0 with the findings on stdout, prints "attribution record not written" on stderr, prints no faff-code-review handoff line, and no record exists
```

```
Given --run-dir naming a path that does not exist and no --checkpoint-issue
When review-spawn.mjs code-review runs and the backend answers
Then the helper exits 0 with the findings on stdout, prints "attribution record not written" on stderr, and creates nothing at that path
```

```
Given --checkpoint-issue and --run-dir naming a path that does not exist
When review-spawn.mjs code-review runs
Then the helper exits 2 before any backend call, as today
```

```
Given phase2-attribution in the run directory is a symlink to another folder
When review-spawn.mjs code-review runs with --run-dir and the backend answers
Then nothing is written in the symlink's target, the exit is 0 and "attribution record not written" is on stderr
```

```
Given an automated review with --checkpoint-issue, a valid Phase-1 checkpoint and a phase2-attribution path that is a plain file
When review-spawn.mjs code-review runs and the backend answers
Then review-progress records phase2 "complete" with its findings file, the attempt directory is kept, stdout carries the findings, the exit is 0 and "attribution record not written" is on stderr
```

```
Given a run directory and a backend that answers
When review-spawn.mjs code-review runs with --run-dir
Then its stdout, exit code and the wire request the stub receives are identical to a control run of review-call.mjs with the same chain, brief and diff bytes (the control-chain and control-brief pattern in test/impure/code-review-dispatch.test.mjs)
```

```
Given no --run-dir, and FAFF_RUN_DIR set to an existing directory
When review-spawn.mjs code-review runs and exits 0
Then no phase2-attribution folder is created in that directory or anywhere else
And stdout and exit code are identical to the same control run
```

```
Given a completed attribution record for a diff, written by a run whose primary answered
When a second run on the same diff and run directory completes through the fallback
Then the record now names the fallback's provider and model, chain_index 1 and a later completed_at
```

```
Given review-call.mjs run directly against the stub with --winner-out naming an existing directory
When the backend answers
Then stderr carries "winner file not written", stdout and the exit code equal a run without --winner-out, and nothing is written at that path
```

```
Given runCodeReview called with --run-dir and an injected runBounded fake that returns 0 and either writes nothing at the --winner-out path it receives, or writes text that is not a WinnerReport there
When the fake returns
Then "attribution record not written" is on stderr, no record exists and the exit is 0
```

```
Given a run directory, a backend that answers, and the stub's request hook rewriting the --diff file while the review is in flight (the duringReview hook in test/impure/code-review-dispatch.test.mjs)
When review-spawn.mjs code-review runs with --run-dir and exits 0
Then the stub received the original diff bytes and the record's diff_sha256 is the SHA-256 of the original bytes
```

```
Given an automated review with --checkpoint-issue whose backend returns an empty completion
When review-spawn.mjs code-review runs
Then the run ends as today (the throw at code-review.mjs line 135, exit 2 through review-spawn.mjs line 54) and no file exists under <run dir>/phase2-attribution/
```

## 6. Design decision rationale

- **How does the winner reach the writer?** Header parse (works because `ensureHeader` canonicalises the first preamble header, but couples to a display string, needs stdout capture, and is ambiguous on slashes) versus a side file from the same winner object. **Chosen:** side file, `--winner-out`; it cannot disagree with the header and needs no capture.
- **Which process writes the record?** `review-call.mjs` versus `code-review.mjs`. **Chosen:** `code-review.mjs`, in `performReview` after `dispatchCodeReview` returns; only there is the final exit known after the hard kill and mandatory remap, and `performReview` owns the run directory, the diff snapshot and the winner file. `review-call.mjs` stays a transport.
- **Does a non-completed run write anything?** **Chosen:** no; absence already has to be handled.
- **Is the host recorded?** **Chosen:** no; it can be a private address and the provider, model and chain index identify the reviewer.
- **Display defaults in the record?** **Chosen:** no; a missing provider or host source is recorded as `"unknown"`, so the record never states a value the configuration did not.

## 7. Assumptions

- **Assumes:** graft's interactive and automated paths run the helper with `--run-dir`. Check before starting: graft hands the slot skill its run directory (`plugin/skills/faff-graft/SKILL.md` line 290) and `plugin/skills/faffter-dark-adversarial-review/SKILL.md` line 95 says to forward a supplied `--run-dir`. If an interactive build shows no `phase2-attribution/` folder after a pass, that is the failure mode above.

## 8. Done

### From why

- [ ] A second opinion that exits 0 with a run directory leaves `<run dir>/phase2-attribution/<diff_sha256>.json`, whether or not it found anything.
- [ ] The recorded provider and model are those of the backend that answered, after any fallback.

### From what (types and interfaces)

- [ ] The record has exactly the fields of `Phase2Attribution`, with `status` "completed", 64-hex `diff_sha256` equal to the file name, and no host URL or reply text; a missing provider or host source is "unknown".
- [ ] `review-call.mjs --winner-out FILE` writes `WinnerReport` only in the findings-mode OK branch; a winner with no model or a failed write prints "winner file not written" and leaves stdout and exit unchanged; without the flag its stdout and exit codes are unchanged.
- [ ] `plugin/skills/faff/bin/lib/phase2-attribution.ts` exports `attributionPath`, `buildAttribution` and `writeAttribution`, has a committed `.js` emit and `build-manifest.json` entry, and `faff regions check` passes.

### From how (behaviour)

- [ ] The diff is hashed and snapshotted once whenever a run directory is given, and the snapshot is what `review-call.mjs` receives.
- [ ] Exits 1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12 and 13 write no record.
- [ ] A record failure prints "attribution record not written" on stderr, writes nothing through a symlink, and the helper exits 0 with stdout unchanged; on the checkpoint path `checkpoint("complete")` still runs and the attempt directory is kept.
- [ ] With `--checkpoint-issue`, an unresolvable `--run-dir` still exits 2 before dispatch, as today.
- [ ] Without `--run-dir` the helper writes no record, whatever `FAFF_RUN_DIR` holds, and its stdout and exit code are unchanged.
- [ ] A later completed run on the same diff replaces the record; a later run that does not complete leaves it.
- [ ] No skill prose is added.

### From how (edge cases)

- [ ] A model reply that carries a forged attribution header does not change the recorded provider or model.
- [ ] A wrapper hard kill (final exit 8) writes no record even when the winner file was already written.
- [ ] The winner file is still present when `performReview` reads it, and is removed by `performReview`'s finally; a test checks that a successful run leaves no winner file behind.

### Tests

- [ ] Tests in `test/` (the impure pattern in `test/impure/code-review-dispatch.test.mjs`, with its local HTTP stub) cover every scenario above, plus a rate-limited chain (exit 12), a needs-human configuration fault (exit 3, unset configuration), a stale checkpoint (exit 13), and exits 1, 4, 6, 7 and 11 through the injected `runBounded` fake, each asserting no file under `phase2-attribution/`; a `WinnerReport` with no host source is unit-tested to record "unknown". Unit tests cover `attributionPath`, `buildAttribution` and `writeAttribution`.
- [ ] The new tests run the helper with `FAFF_RUN_DIR` removed from the child environment unless a test sets it, so a developer's live run directory is never written.
- [ ] The existing `test/impure/code-review-dispatch.test.mjs`, `test/adversarial-call.test.mjs`, `test/code-review-handoff.test.mjs` and `test/review-spawn.test.mjs` pass unchanged.

### Integration smoke test

```
PROCEDURE smoke:
  1. Start the local stub provider serving model "available"; config chain [missing, available]
  2. Create a temp run directory; write a diff file; h = sha256(diff bytes)
  3. Run review-spawn.mjs code-review --base <ref> --diff <file> --run-dir <run>
  4. Expect exit 0
  5. Read attributionPath(<run>, h): status "completed", model "available", chain_index 1
```

## Files the build changes

- `plugin/skills/faffter-dark-adversarial-review/review-call.mjs`: parse `--winner-out`, write the winner file in the findings OK branch or warn, usage string (about 20 lines).
- `plugin/skills/faffter-dark-adversarial-review/code-review.mjs`: resolve the run directory, hash and snapshot the diff on both paths, pass `--winner-out`, write the record after a final exit 0, warn on a record failure (about 40 lines).
- `plugin/skills/faff/bin/lib/phase2-attribution.ts` and its `.js` emit (new, about 60 lines of source).
- `plugin/skills/faff/build-manifest.json`: new input and emit entries.
- `test/impure/code-review-attribution.test.mjs` (new) and a small unit test file for the module.

Size: about one day, most of it tests. No new command, so no `regions.js` command row or `lint-cli-coverage.js` entry.

## Methodology critique

Methodology: faffter-dark-methodology-agile-delivery

**Sizing: right-sized, no split or merge.** The spec covers one concern: the code review's second-opinion helper writes a record of which provider and model answered. The changes are a new opt-in `--winner-out` flag in `review-call.mjs` (about 15 lines), a record-writing step in `code-review.mjs` (about 40 lines), a new `phase2-attribution.ts` module (about 80 lines) and tests. That fits the one-day target. Option (b) of either open question would grow the ticket past a day and collide with the evidence-schema work in draft pull request 1705, so keeping both at (a) is the right cut. Nothing in the spec always ships with another ticket, so there is nothing to merge.

**Workstream fit: fits.** The ticket sits in "Agentic delivery is defensible under a strict quality system", and its outcome (a clean review names its reviewer) is that project's outcome. It adds no unrelated extras.

**Dependencies: the links are correct. Three minor points.**

1. FAFF-1561 (a change made outside a build is reviewed by the configured review skills) depends on this ticket's interface, and the "blocks" link exists. Its second-revision sketch does not mention `readAttribution`; when FAFF-1561 is re-prepared it should read through `readAttribution` rather than parse the file, so the two specs do not drift. Action: point FAFF-1561 at the section "Interface FAFF-1561 can rely on".
2. FAFF-1500 (a code review cannot pass with an open finding or a serious risk that only the builder accepted) and FAFF-1546 (the evidence schemas define Commissaire's decision record, draft pull request 1705) overlap at file level only: both edit `plugin/skills/faff/build-manifest.json`, which this ticket also edits. Neither touches `code-review.mjs`, `review-call.mjs` or `review-spawn.mjs`. Whichever merges second resolves a small manifest conflict. Not an ordering dependency.
3. Two pieces of later work have no ticket: attribution for the other `review-call.mjs` callers (spec-review lenses, build judge, evaluator), which have the same gap for a clean pass, and the follow-ups if either open question is answered (b). Action: after the open questions are answered, file one Backlog ticket for the other callers (related to this one, blocked by it); file the (b) follow-ups only if (b) is chosen.

**Risk: no spike needed. One behaviour change should be visible at promotion.** The approach reuses the winner object, the checkpoint path's snapshot pattern and the impure test harness with a local HTTP stub. But the plain path now falls back to `FAFF_RUN_DIR`, and a missing run directory or a failed record write now ends with exit 2 (needs-human) where today the run exits 0. So a stale or wrong `FAFF_RUN_DIR` can park an automated build's code review that passes today. It is internal code, not a prose or config-default change. The code that walks run directories (`effects.js`, `run-stop-reason.js`, `judge-trail.js`, `spec-review-reputation.js`) looks for specific files, so a new `phase2-attribution/` folder at the top of a run directory is not mistaken for an issue folder.

**Ticket text versus spec (minor).** The first "Done when" line says the values are "taken from its own header". The spec takes them from the winner object the header is built from. Action: reword that line to "taken from the helper's own record of which backend answered, not from the model's reply".

**Diagnosis and suggested action.** Right size, right project, blocker link in place. Before promotion: the human answers the two open questions; reword the first "Done when" line; point FAFF-1561 at the interface section; file a Backlog ticket for attribution on the other `review-call.mjs` callers; name the new exit-2 path in the promotion brief. None of these changes the scope or the order of work.

Notes added after the critique, 30 December 2026: FAFF-1561 was reframed and now reads nothing from this ticket, so dependency point 1 no longer applies; the open questions are answered (no schema change and no anchoring here, both FAFF-1564's scope, so the other half of point 3 needs no follow-up from this ticket); the `FAFF_RUN_DIR` fallback and the exit 2 on a record failure described under "Risk" were removed (record only for an explicit `--run-dir`, warn and keep exit 0), so the behaviour change the critique names no longer exists; `readAttribution` was dropped.

confidence: high
build-tier: complex
admissibility: admissible

```faff-contract:spec-readiness
{"confidence":"high","decisions":[{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"assumes"}],"self_review":[{"severity":"major","summary":"Cited line numbers were off: adversarial SKILL.md forward-run-dir line is 95 not 94, recordedPassSource starts at evidence.js 1429 not 1427, review-call OK branch starts at 2769","disposition":"fixed","disposition_rationale":"Rechecked each with grep in the prep tree and corrected the spec."},{"severity":"major","summary":"Write-failure scenario expected a faff-code-review handoff line without passing --handoff; codeReviewHandoff returns null without a mode (code-review.mjs line 60)","disposition":"fixed","disposition_rationale":"With exit 0 on a record failure the scenario now asserts that no handoff line is printed, which is what codeReviewHandoff returns for exit 0 (line 60)."},{"severity":"major","summary":"The FAFF_RUN_DIR fallback means tests run inside a live faff session could write records into the developer's real run directory","disposition":"fixed","disposition_rationale":"The record now uses --run-dir only; tests still remove FAFF_RUN_DIR because the mandatory-review check reads it."},{"severity":"minor","summary":"The ticket says values are taken from the helper's own header; the spec takes them from the winner object instead","disposition":"refuted","disposition_rationale":"attributionHeader (review-call.mjs lines 886-891) is formatted from that same object, so the values are identical; the spec states the difference and why parsing the text is worse."},{"severity":"major","summary":"Spec review round 1 (infosec): the interface could be read as proof of review although the session can write the record","disposition":"fixed","disposition_rationale":"Added the trust level and what the record does not prove; until FAFF-1564 no check reads it, and anchoring is FAFF-1564's scope."},{"severity":"minor","summary":"Spec review round 1 (architectural): exit 2 on a record failure parked a completed review; FAFF_RUN_DIR fallback could misfile; symlinked folder; scenario gaps","disposition":"fixed","disposition_rationale":"Operator answered warn and keep exit 0; fallback removed; lstat and no-follow refusal; scenarios and tests extended."},{"severity":"minor","summary":"Spec review round 2 (architectural): a reader function shipped with no caller","disposition":"fixed","disposition_rationale":"readAttribution dropped at the operator's answer; the reader checks are documented in the interface section."},{"severity":"minor","summary":"Spec review round 2 (QA): scenarios and a done item deferred their outcome to an open question","disposition":"fixed","disposition_rationale":"The answer is folded in; each scenario now states exit 0 and the stderr line."},{"severity":"minor","summary":"Spec review round 2 observations: checkpoint path fails earlier on a missing run dir; display default copied into the record; winner-file write failure mapped to exit 1; missing scenarios for a checkpoint-path record failure, a plain-path control run and an empty provider","disposition":"fixed","disposition_rationale":"Checkpoint path keeps today's exit 2 (code-review.mjs line 101, review-spawn.mjs line 54); provider and host source record the raw value or unknown; a winner-file failure warns and keeps the exit; three scenarios added."},{"severity":"major","summary":"Spec review round 3 (architectural): the winner file sat in dispatchCodeReview's temp dir, removed by its finally (code-review.mjs line 186) before the record step could read it","disposition":"fixed","disposition_rationale":"The winner file now lives in performReview's snapshot directory, removed in performReview's finally after the record step; the write invariant is stated independently of call structure."},{"severity":"minor","summary":"Spec review round 3 (QA): no scenario for a later completed run replacing the record; observations on winner-file failure, exits 1, 4, 6, 7, 11 and host_source","disposition":"fixed","disposition_rationale":"Added replacement and winner-file failure scenarios, host_source assertions and the remaining exits to the test list."},{"severity":"minor","summary":"Spec review round 4 (QA): the winner-file failure scenario could not be built, because the winner file path is in a random mkdtemp directory","disposition":"fixed","disposition_rationale":"Split into a direct review-call.mjs scenario with --winner-out naming a directory, and a runCodeReview scenario whose injected runBounded fake receives the --winner-out path and writes nothing or a malformed file; added the snapshot rewrite and empty-reply scenarios the observations named."}]}
```
