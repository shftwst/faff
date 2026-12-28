# FAFF-1500: A code review pass stands only when its findings are settled and its serious accepted risks were accepted by someone other than the builder

> Spec: faffter-dark-nlspec · 2026-12-27 · interactive · claude-code/unknown · faff 0.48.0 · confidence: high. Full spec on Linear FAFF-1500.

> Revised on 27 December 2026: the operator's answer on builder refutations (sections 2, 3 and 6) and the changes on `main` up to `0e864dbc9`.

> Revised again on 27 December 2026: the six fixes that spec review round 2 asked for, the operator's confirmation of the refutation answer (section 7), the AC checklist that three anchor scenarios need, and the line numbers and counts that [pull request 1671](https://github.com/shftwst/faff/pull/1671) (read the unattended declaration committed on the base branch) moved on `main`.

> Revised a third time on 27 December 2026, after spec review round 3: findings recorded below the reviewer's rating go to the follow-up named in section 2, other open pull requests with an unsettled finding or a serious accepted risk are merged or closed first, and this change's own review leaves neither.

This specification is for the build agent that changes how faff records and reads a code-review verdict, and for the people who review that change. It covers one rule about when a `pass` stands, the places that record and read a verdict, and one interim record of a risk accepted by a person. The evidence vocabulary that record needs is [FAFF-1510](https://linear.app/shftwst/issue/FAFF-1510) (add the review acceptance file and its stamp event to the evidence schemas), which merges first.

Line numbers are at `main` commit `2e7e90174` (27 December 2026, 21:28 UTC). Library paths are under `plugin/skills/faff/bin/lib/` unless given in full. Dates are UTC. The builder is the session that built the change, as the ticket defines it.

## 1. WHY: problem and principles

**How it works after this change.** One pure rule decides whether a review `pass` stands. It stands when every defect finding has a settled outcome (`fixed`, `refuted` or `accepted-risk`), and when every finding rated `major` or `critical`, or carrying no valid severity, that was settled as `accepted-risk` is covered by an acceptance that someone other than the builder recorded. The commands that write a verdict refuse a `pass` that carries an unsettled defect finding. The shared reader, `readReviewVerdict` (`merge-gate-floor.js`, line 407), returns `pass` only for a pass that stands and returns `needs-human` otherwise, so all six callers that compare its result with `pass` apply the rule, including the CI check that decides button merges. Until a Commissaire record of the decision exists, the acceptance is a self-declared record that a person writes with a terminal command.

**Problem.** Today every merge decision reads the verdict's `signal` alone (lines 421 to 424), and the publication mode that only `faff pr open` asks for checks the review contract but no outcome (lines 411 to 423), so a `pass` merges while a finding is still open, or while a major or critical finding has been closed as accepted risk by the builder alone. Of the 481 committed pass verdicts, 19 carry a major or critical finding closed as accepted risk, and none records who accepted it in a form a reader can check. After this change such a pass waits for a recorded acceptance, and a pass with an unsettled finding is refused.

**Design principles**

* **One rule, one reader.** Every merge decision already reads the verdict through `readReviewVerdict`, and the CI check and the already-merged re-check say they reuse "the SAME functions ... never a forked rule" (`governance-check.js`, lines 5 to 12; `merge-gate-floor.js`, lines 123 to 128). The rule lives in one pure function that the writers and the reader both call. No caller gets its own copy.
* **Fail closed on what the record cannot show.** A defect finding with no outcome, a finding with no severity or a severity outside the enum, and an acceptance that does not match the current verdict all count against the pass. The review contract's safe target is `needs-human`, never `pass` (`records/adr/0001-contract-as-code-foundations.md`, decision 3, line 51).
* **The interim acceptance says how little it proves.** The record says plainly that it is self-declared: it carries `authentication: "self-declared"`. The command checks only that standard input is a terminal, takes the name from the repository's git settings and signs nothing. The v5 technical design treats a name written into a record as producer identity declared without independent verification (`docs/rfc/rfc-superdomestique-runtime/v5/TECHNICAL-DESIGN-v5.md`, lines 499 and 501). [FAFF-1499](https://linear.app/shftwst/issue/FAFF-1499) (Commissaire records a decision by a producer other than the runner) replaces it later.
* **Committed anchors are never rewritten.** The CI evidence check fails a pull request that edits a committed anchor (`.github/actions/governance-check/action.yml`, line 78). Nothing here edits or re-grades the 482 committed verdicts.
* **Vocabulary before writers.** A new evidence file or event type lands in one pull request before a writer emits it in a second (`verification/evidence/README.md`, lines 52 to 55). The acceptance record's schema, its manifest entry and its stamp event type are therefore FAFF-1510, which merges first. This ticket writes and reads them and adds none.

**Reference context**

| System | Language | Relevance |
|---|---|---|
| `merge-gate-floor.js` `readReviewVerdict` (lines 407 to 425) | JavaScript | The shared reader every merge decision uses, with the publication mode that `faff pr open` asks for |
| `merge-gate.js` line 246, `merge-gate-local.js` line 247, `governance-check.js` line 143, `merge-gate-floor.js` line 138, `land.ts` line 242, `pr-open.ts` line 334 | JavaScript, TypeScript | The six callers that compare the reader's result with `pass` |
| `graft-settle-review.ts` (lines 49 to 72) | TypeScript | Validates, records and collates an ordinary review round |
| `evidence.js` `recordReviewRound` (lines 1330 to 1378), `writeCollatedReviewVerdict` (lines 1406 to 1424), `recordedPassSource` (lines 1426 to 1434), the shared collation `prepareCollatedReview` (lines 1436 to 1473), `writeTerminalReviewVerdict` (lines 1109 to 1130) | JavaScript | The round recorder, the collator, the replay that `faff pr open` checks a recorded pass against, the collation both share, and the manual recovery writer |
| `evidence-collate.js` `settle` (lines 246 to 256) | JavaScript | Gives each collated finding its final outcome |
| `review-vocab.js` (lines 16 and 17) | JavaScript | The outcome and severity enums, governance region |
| `human-only-acs.ts` | TypeScript | A governance-region pure reader that trusts an anchored file only when the latest stamp event hashes its bytes |
| `spec-review-admission.ts` (lines 11 to 14, 52 to 87) | TypeScript | The spec-side record of a person accepting a spec against its reviewers |
| `merge-gate-classify.js` `fenceHumanFlags` (lines 55 to 82) | JavaScript | The existing check that a human-only flag came from a real terminal |
| `corrective-integrity.js` `correctiveIntegrityDirs` (line 203) and `events.js` floor-file copy list (line 1939) | JavaScript | The evidence roster the custody stamp covers and the files the anchor carries |
| `build-judge-casefile.js` `admitBuildRollup` (lines 217 to 274) | JavaScript | The judge admission and the cases it resolved |
| `build-judge-evidence.js` `dispatchJudgeRulings` (lines 574 to 608) | JavaScript | Stores each judge ruling, inline in the judge ledger and as `ruling-<case_id>.json` |
| `plugin/skills/faff/contracts/evidence-v0.4/` and `verification/evidence/v0.4/` | JSON Schema | The current evidence bundle and its published copy, which FAFF-1510 extends |

**Scope.** The change sits between the code review and the merge: the review recorders, the build judge's ruling store, the shared verdict reader, the anchor and one new command. Reviewers, CI and Commissaire are otherwise unchanged.

## 2. OUT OF SCOPE

* **The evidence vocabulary.** The `review-acceptance` schema, its anchor-manifest entry, the `review-acceptance-stamp` event type and its governance-profile entries, in both evidence trees with a changelog entry, are FAFF-1510, which must merge first (section 7, assumptions). Extension point: `plugin/skills/faff/contracts/evidence-v0.4/`.
* **Authenticating who accepted a risk.** The interim record is self-declared. Authentication is FAFF-1499's decision evidence record; whether attended runs may merge on records no custody stamp covers is [FAFF-1508](https://linear.app/shftwst/issue/FAFF-1508) (decide whether an attended automated run may merge on review and acceptance records with no custody stamp). Extension point: the acceptance record's `authentication` field and its reader.
* **A hand-written pass with no findings.** It meets both rules. FAFF-1508 and the completed probe set [FAFF-566](https://linear.app/shftwst/issue/FAFF-566) (whether injected repository or tracker content can reach a merge) own that case. Extension point: `test/injection-probes.test.mjs`, lines 230 to 250.
* **Builder refutations at or above the threshold.** The operator kept this ticket to accepted risks on 27 December 2026 (section 6). A builder can still close a serious finding as `refuted` on its own word, and the pass then stands; 55 findings rated major or critical in committed pass verdicts are settled that way, in 30 verdicts. [FAFF-1514](https://linear.app/shftwst/issue/FAFF-1514) (an independent reviewer re-judges a major or critical finding that the builder settles as refuted or records below the reviewer's rating) is the follow-up. Today only the rebuttal re-evaluation entry point does that, for automated criticals (`plugin/skills/faffter-dark-adversarial-review/SKILL.md`, line 155). Extension point: the pure standing rule.
* **A serious finding the builder records below the reviewer's rating.** The operator kept this out on 27 December 2026 (section 6). The builder writes each finding's severity when it records a round (`evidence.js`, line 1301), and the collation keeps a finding's highest recorded severity (`evidence-collate.js`, lines 260 and 271), so re-rating the same finding lower in a later round changes nothing. A finding recorded below the reviewer's rating in every round it appears in, most simply one first raised in the round that passes, keeps the builder's rating: as `observation` it may stay open, as `minor` it may be settled `accepted-risk`, and the pass stands with no acceptance. It needs no written reason, but neither does a refutation (`contract-defs-review.js`, lines 127 to 131). Nothing keeps the reviewer's ratings out of the builder's reach: only an automated build keeps its second-opinion findings, in the issue directory it writes, which the anchor does not carry (`faffter-dark-adversarial-review/SKILL.md`, line 112, and `code-review.mjs` beside it, lines 108 to 115; `events.js`, line 1939). FAFF-1514 covers it. Extension point: the pure standing rule.
* **A configurable threshold.** The operator set one fixed severity, `major`, for this ticket. Extension point: the threshold constant in the pure standing rule.
* **Contract conformance of a pass at the merge reader.** 27 committed pass verdicts are non-conformant to the review contract (missing location or action, a severity outside the enum) and still read as `pass` at the merge decision. [Pull request 1613](https://github.com/shftwst/faff/pull/1613) (verify the final review or judge decision before `faff pr open` publishes), merged on 27 December 2026, checks the final review against the contract at publication only, through the reader's publication mode (`merge-gate-floor.js`, lines 411 to 423); the default mode reads those 27 as `pass` today. Extension point: `readReviewVerdict`.
* **Binding the review to the merged diff.** [FAFF-1358](https://linear.app/shftwst/issue/FAFF-1358) (a pull request merges only if its review covered the diff being merged). The acceptance binds to the verdict's bytes, so a reviewed-diff digest added there is covered automatically.
* **The git-only gate's read order.** [FAFF-1488](https://linear.app/shftwst/issue/FAFF-1488) (the git-only gate reads its records after running the repository's checks). The acceptance record is read at the same late point and needs the same treatment there. Extension point: `merge-gate-local.js`, lines 237 to 259.
* **The landing loop's GitHub approval alternative.** `faff land` treats a GitHub `APPROVED` review decision as a review pass for its own loop (`land.ts`, line 302). It does not merge, so this ticket leaves it alone.
* **The fixture cap.** The helper caps fixture-only findings at `critical` only (`plugin/skills/faffter-dark-adversarial-review/review-call.mjs`, line 1043), and that set must equal the escalation set (`faffter-dark-adversarial-review/SKILL.md`, line 139). At the `major` threshold a fixture-only `major` is not capped, so it needs either a refutation that cites the fixture rule (`plugin/skills/faff/references/review.md`, line 34) or an acceptance. Widening the cap to `major` would widen the escalation set with it, because the two must stay equal; that is separate work, needed only if such findings prove common. Extension point: `FIXTURE_CAP_SEVERITIES`.

## 3. WHAT: vocabulary, types and interfaces

**Vocabulary**

| Term | Meaning |
|---|---|
| Defect finding | A finding whose severity is not `observation`. A missing severity, or one outside `critical`, `major`, `minor`, `observation`, counts as a defect |
| Settled outcome | `fixed`, `refuted` or `accepted-risk` |
| Unsettled finding | A defect finding whose outcome is `open`, `null` or absent |
| Threshold | The fixed set of severities, `{ critical, major }`, at and above which an accepted risk needs someone other than the builder. The operator set it (section 6) |
| Acceptance | A record, written by `faff review-acceptance record` with a terminal on standard input, that names accepted-risk findings of one exact verdict and says it is self-declared |
| Standing pass | A `pass` verdict with no unsettled finding and no accepted risk at or above the threshold left uncovered by a valid acceptance |

**The standing rule.** A pure function in a new TypeScript module in the governance region, so that the governance-region writers in `evidence.js` and the factory-region reader can both require it (`review-vocab.js`, lines 4 to 7, states the direction rule). It requires only governance and shared modules.

```
ENUM BlockReason:
  unsettled              # defect finding with outcome open, null or absent
  needs-acceptance       # accepted-risk at or above the threshold, no acceptance covers it
  stale-acceptance       # an acceptance exists but does not match this verdict

RECORD Blocking:
  finding_id: string | null    # null only for a legacy verdict whose findings carry no id
  severity: string | null      # as recorded
  title: string | null
  reason: BlockReason

RECORD Standing:
  signal: string               # the verdict's own signal, unchanged
  standing: boolean            # true only when signal == "pass" and blocking is empty
  blocking: List<Blocking>     # in verdict order

ENUM AcceptanceRead:
  absent                 # no file, or a file the reader does not trust
  stale                  # a trusted file for a different verdict
  valid(accepted ids)    # a trusted file for this verdict

FUNCTION review_standing(verdict, acceptance: AcceptanceRead) -> Standing   # pure, total, never throws
```

The threshold is the frozen set `{ critical, major }`, exported by the same module. It is a constant, not configuration.

**The acceptance record.** A new anchored file, `<run-dir>/<ISSUE>/review-acceptance.json`. Its closed schema and its anchor-manifest entry come from FAFF-1510; this change writes and reads the record and adds no schema. The fields:

```
RECORD ReviewAcceptance:
  schema_version: 1
  issue: string                     # the issue the run directory names
  decision: "accept-risk"
  subject:
    kind: "review-verdict"
    sha256: hex64                   # digest of the exact review-verdict.json bytes accepted
  accepted: List<AcceptedFinding>   # non-empty, unique finding_id
  threshold: List<Severity>         # the threshold set in force when recorded: ["critical", "major"]
  decided_by: string                # "Name <email>" from the repository's git user.name and user.email
  role: "operator"
  authentication: "self-declared"   # the name is read from git settings and verified by nothing; no signature
  reason: string                    # non-empty, one line, known secrets redacted
  decision_ref: string | null       # optional pointer, such as a tracker comment link; known secrets
                                    # redacted, and a URL kept without its query string
  recorded_at: ISO-8601 timestamp
  faff_version: string              # stamped by the writer, as other evidence documents are

RECORD AcceptedFinding:
  finding_id: string                # must name a finding in the subject verdict
  severity: string | null           # copied from the verdict; null or out-of-enum counts as at the threshold
  title: string | null              # copied from the verdict
```

These fields carry what FAFF-1499 asks its record to carry: what was decided, the subject's digest, the role and how the decider was identified, which here is not at all, as `authentication: "self-declared"` says. A later adapter maps them field for field.

**The stamp event.** FAFF-1510 adds the event type `review-acceptance-stamp`, with a closed `data` schema `{ issue, sha256 }`, where `sha256` is the digest of the exact bytes of `review-acceptance.json`, and its entries in the governance profile's event types and issue-scoped types, as `human-only-acs-stamp` has (`governance-profile.js`, lines 141 and 152). This change appends the event and adds no event type.

**The command.** `faff review-acceptance`, a new TypeScript command with its tests in `test/`. It goes in the factory region, where `AGENTS.md` places new commands, and may require governance modules, never the reverse.

| Subcommand | Use | Writes |
|---|---|---|
| `record --run-dir DIR --issue ID --finding ID [--finding ID ...] --reason TEXT [--decision-ref REF] [--json]` | A person accepts named risks of the current verdict | `review-acceptance.json` and one stamp event |
| `status --run-dir DIR --issue ID [--json]` | Report whether the recorded pass stands and what blocks it | Nothing |

`record` exits 0 on a written record, 1 on a refusal about the input (named finding absent, not `accepted-risk`, below the threshold, verdict missing or not `pass`, empty reason), and 2 when standard input is not a TTY, the path guard refuses the run directory or issue, the git identity is unset, the record fails its schema, or a write fails. `status --json` prints the `Standing` record with the issue added and exits 0 whether or not the pass stands; it exits 2 when the verdict cannot be read. Without `--json`, `status` prints each blocking finding's id, severity, title and recorded rationale, each passed through `sanitiseDisplay` (`evidence.js`, line 644) because the builder's verdict supplies them, and shows a missing id or severity as the blocker text below does; the `--json` record keeps the exact ids, which `record` matches.

**The reader.** `readReviewVerdict(runDir, issue, options)` keeps its return values (`pass`, `fail`, `needs-human`, `unavailable`, `missing`), every existing two-argument call and the `forPublication` option that `faff pr open` passes (pull request 1613). In both modes, for a `pass` it reads the acceptance from the issue directory and the stamp from the run's `events.jsonl`, which the anchor also carries, and returns `pass` only when `review_standing` reports a standing pass, else `needs-human`. The rule reads the stored `review-verdict.json`, the bytes an acceptance binds to. In the publication mode it runs after the checks pull request 1613 added (lines 411 to 423), including for a verified judge admission, which today returns `pass` at line 417 before any later check. The issue id for the stamp match is a new option in the same options object, which only the CI check's anchor leg passes, because that leg passes `"."` as the issue directory (section 4). A sibling reader returns the `Standing` record so callers can name the blocking findings.

**The blocker text.** Every caller that prints merge blockers (both merge gates, the already-merged re-check, the CI check and `faff pr open`) adds one line per blocking finding, in the form `review finding <id> (<severity>): <reason in words>`. A finding with no id shows `(no id)` followed by its title in place of `<id>`, and one with no severity shows `no severity`. The floor's own line stays as it is (`contract-defs-floor.js`, line 113). Finding ids and severities come from a file the builder or the pull request supplies, so every caller passes each line through `sanitiseDisplay` (`evidence.js`, line 644), which turns control characters into spaces, and the CI check also escapes table pipes in its job summary, as it already does for other anchor text (`governance-check.js`, lines 674 and 684). Graft's stop and park comment at Step 9 show each finding as `status` prints it; the record command at the stop keeps the exact ids (section 4).

**Design decisions.** Each closed choice below is argued in section 6.

* **Chosen:** observations are outside the open-finding rule. The contract defines `observation` as "a non-defect note (also the adversarial pass's clean-review token and its auto-refutation downgrade)" (`contract-defs-describe.js`, line 115), and the reviewer must emit `### observation: no findings` when it finds nothing (`faffter-dark-adversarial-review/SKILL.md`, line 49).
* **Chosen:** a defect finding with no outcome counts as open. The contract defines `open` as "undecided at verdict-emit time" (`contract-defs-describe.js`, line 116), and the kernel says to coerce malformed verdicts "to human judgement, never silently to `pass`" (`plugin/skills/faff/references/kernel.md`, line 264).
* **Chosen:** a finding with no severity, or a severity outside the enum, is treated as at the threshold when settled as `accepted-risk`, and as a defect for the open-finding rule. Same fail-closed rule.
* **Chosen:** the rule applies to findings from both the standard and the adversarial pass. The ticket's rules say "a finding"; all 28 serious accepted risks on record happen to be adversarial.
* **Chosen:** a non-standing pass reads as `needs-human`. It is the contract's safe target (decision record 0001, decision 3), already a member of the floor's enum (`contract-defs-floor.js`, line 21), and not excusable by the narrow review-outage accept (`merge-gate-classify.js`, lines 99 to 102). The blanket human override at the merge gate, fenced to a real terminal, still overrides it as it overrides every blocker (`merge-gate-classify.js`, lines 46 to 61). The `integrity-floor` contract is unchanged.
* **Chosen:** the rule applies at all six callers through the shared reader. See section 6.
* **Chosen:** no grandfathering marker. See section 6.
* **Chosen:** on a judge admission, each finding the build judge overturned is collated as `refuted`, and the build judge never counts as accepting a risk. See section 6.
* **Chosen:** the writers apply the open-finding rule before they record; the accepted-risk rule is reported by `status` and enforced by the reader. See section 6.
* **Chosen:** the acceptance binds to the digest of the exact verdict bytes, and only the latest stamp counts. See section 6.
* **Chosen:** the acceptance record joins the anchor's floor-file copy list (`events.js`, line 1939), as `human-only-acs.json` did in [FAFF-1476](https://linear.app/shftwst/issue/FAFF-1476) (mint the human-only criteria file at `faff pr open`); the custody roster (`correctiveIntegrityDirs`, `corrective-integrity.js`, line 203), as that file did in [FAFF-1478](https://linear.app/shftwst/issue/FAFF-1478) (add the human-only criteria file to the custody and return-by-digest rosters); and the recovery copy list (`bundle-recover.js`, line 415). It stays out of the lane return-by-digest roster (`EVIDENCE_FILES`, `evidence.js`, line 1570): an acceptance is only recorded in an interactive run, which has no dispatch cut, because an automated build that stopped for one is finished interactively (section 6).
* **Chosen:** a fixture-capped finding is settled `accepted-risk` with the cap evidence as its rationale, replacing "Retain them with disposition `open`" (`faffter-dark-adversarial-review/SKILL.md`, line 57). A capped finding is `minor`, below the threshold, and the review rule for fixture data says such a defect "is never a finding against the PR above `minor`" and that nobody should ask for it to be fixed (`plugin/skills/faff/references/review.md`, line 34).
* **Chosen:** the semantics of a standing pass are stated in the kernel's review-verdict section, because the gateway prose is normative for contract semantics and the schema only for shape (decision record 0001, decision 4, line 60).
* **Chosen:** build on `main` as it stands. Pull request 1613 has merged, so keep its publication check and apply the standing rule in every mode of the reader.
* **Chosen:** an automated build never records an acceptance. When the only thing that blocks its recorded pass is a missing or stale acceptance, it parks `needs-human` before any pull request is opened, and the operator finishes it interactively in a new run (section 6).
* **Chosen:** the threshold is `major`, so the constant is `{ critical, major }`. See section 6. (ratified: human)
* **Chosen:** until FAFF-1499's record exists, someone other than the builder is a person who runs `faff review-acceptance record` at a terminal, and the anchored record it writes says plainly that it is self-declared. See section 6. (ratified: human)
* **Chosen:** an automated build that stopped for an acceptance is finished interactively, in a new run. See section 6. (ratified: human)
* **Chosen:** the evidence vocabulary is its own ticket, FAFF-1510, which merges first; both rules and all of their prose stay in this ticket. See section 6. (ratified: human)
* **Chosen:** builder refutations at or above the threshold stay outside this ticket, and FAFF-1514 has the independent reviewer re-judge them. See section 6. The operator's answer: "as recommended". (ratified: human)
* **Chosen:** a serious finding the builder records below the reviewer's rating stays outside this ticket; FAFF-1514 covers it. See section 6. The operator first chose it by reopening the review after being shown the recommendation (section 7), then answered: "keep severity gap out, FAFF-1514 covers it". (ratified: human)

The operator settled the last six: the first four on 25 December 2026 and the scope of builder refutations and of lowered ratings on 27 December 2026. Section 7 quotes what was shown and answered.

## 4. HOW: behaviour

### The standing rule

The rule turns one verdict and at most one acceptance into a standing result.

```
PROCEDURE review_standing(verdict, acceptance):
  1. signal := verdict.signal
  2. IF signal != "pass": RETURN { signal, standing: false, blocking: [] }
  3. blocking := []
  4. FOR each finding f in verdict.findings, in order:
     a. defect := f.severity != "observation"          # null or out-of-enum counts as defect
     b. IF defect AND f.disposition IN { "open", null, absent }:
          append { f, reason: unsettled }
     c. IF f.disposition == "accepted-risk" AND at_or_above_threshold(f.severity):   # critical, major, null or out-of-enum
          IF acceptance is absent:                         append { f, reason: needs-acceptance }
          ELSE IF acceptance is stale:                     append { f, reason: stale-acceptance }
          ELSE IF f.finding_id NOT IN acceptance.accepted: append { f, reason: needs-acceptance }
  5. RETURN { signal, standing: blocking is empty, blocking }
```

### Reading an acceptance

The reader trusts an acceptance only when the file is the one the command wrote for this verdict.

```
PROCEDURE read_acceptance(issue_dir, issue, verdict_bytes, events_bytes) -> AcceptanceRead:
  1. No file -> absent
  2. Unreadable, not UTF-8, invalid against FAFF-1510's schema, or naming another issue -> absent
  3. The latest review-acceptance-stamp event for the issue does not hash the file bytes -> absent
  4. subject.sha256 != sha256(verdict_bytes) -> stale
  5. Any accepted finding_id absent from the verdict, or not accepted-risk there -> absent
  6. ELSE valid(accepted finding ids)
```

A stale acceptance gives the reason `stale-acceptance`, so the operator learns that the verdict changed after they accepted. Every other untrusted file reads as no acceptance at all.

### Recording an acceptance

`record` is the only sanctioned writer of the acceptance, and it refuses unless standard input is a terminal.

```
PROCEDURE record_acceptance(run_dir, issue, findings, reason, decision_ref):
  1. IF process.stdin.isTTY != true: exit 2 "run this command yourself in a real terminal"
  2. Check run_dir and issue with the evidence writers' path guard (guardWriterPaths,
     evidence.js, line 744); IF it refuses: exit 2
  3. Resolve decided_by from git user.name and user.email; IF either is unset: exit 2
  4. Read review-verdict.json bytes; IF missing or signal != "pass": exit 1
  5. FOR each named finding: IF absent, not accepted-risk, or below the threshold: exit 1 naming it
  6. IF reason is empty after trimming: exit 1
  7. Under the per-issue lock faff graft settle-review takes (graft-settle-review.ts, line 61):
     a. Re-read the verdict; IF its digest changed since step 4: exit 1 "verdict changed"
     b. Build the record with authentication "self-declared", redact known secrets from
        reason and decision_ref as the spec admission does (spec-review-admission.ts,
        line 67), drop any query string from a URL decision_ref, and check the record
        against FAFF-1510's schema; IF it fails: exit 2
     c. Write review-acceptance.json atomically, replacing any earlier record for the issue
     d. Append the review-acceptance-stamp event with the file's digest
  8. Print the record, or its JSON
```

A call names every finding it accepts. If the stamp append fails after the file is written, the command exits 2 and the reader treats the file as absent, because no stamp hashes it.

Nothing stops another process writing the file and appending a matching stamp: `faff events append` accepts any event type in the profile (`events.js`, lines 1231 to 1257), as it does for the human-only stamp today, and a process can open a pseudo-terminal, for example with `script`. The terminal check stops an agent that runs the command by mistake, not one set on forging it, which is why the record says it is self-declared (section 2).

### Writing a verdict

The writers refuse a `pass` that carries an unsettled finding before anything is recorded, so the builder can settle the finding and send the same round again.

* `faff graft settle-review` and `faff evidence record-review-round`: for a `pass` input, collate the earlier recorded rounds with the input as the collator would, and run the open-finding half of the rule over the result before the round is written. Only the final round can leave a finding unsettled, because `settle` gives every earlier-round finding a settled outcome on a pass (`evidence-collate.js`, lines 246 to 256). The collated view matters for severity: a collated finding keeps the highest severity of all its rounds (lines 260 and 271) and the final round's outcome (line 248), so a finding raised as `major` and re-rated `observation` while still `open` is a defect to the reader and must be refused here too. Refuse with exit 1 and one refusal per unsettled finding whose message starts `unsettled finding`, which the writer prints as `<command>: refused: unsettled finding ...` (`evidence.js`, lines 1505 to 1507), so graft can tell this refusal from a malformed input. Nothing is recorded on such a refusal, so the builder settles the findings and sends the settled verdict with the same round number. The command's help text, which today says "Retry the same round unchanged." (`graft-settle-review.ts`, line 26), says so, and keeps the unchanged retry for exits 2 and 3 (`plugin/skills/faff-graft/SKILL.md`, line 327).
* `faff build-review-round record`: for a `pass` return, run the same check before it writes its dialogue round file (`build-review-round.ts`, line 324). That file is written before the evidence round, and a resend with different content is refused once it exists (lines 287 to 290), so a check only in the round recorder would leave a dialogue round that a settled resend cannot replace.
* `faff evidence write review-verdict` in its default mode and with `--terminal-only`: refuse a collated or supplied `pass` that has an unsettled finding. Where the writer collates, make this refusal after `prepareCollatedReview` returns, not inside it, so that `recordedPassSource` (`evidence.js`, lines 1429 to 1434) stays a replay of the collation and `faff pr open` names the blocking findings instead of reading `missing` (`merge-gate-floor.js`, line 416).
* `--park`: unchanged. A park writes `needs-human` or `unavailable`, not `pass`.
* `--judge-admitted`: before the check above, collate each finding whose id matches a case the judge resolved as `OVERTURN` as `refuted`, with the ruling's rationale as `refutation` (`null` when the rationale is empty, which an `OVERTURN` allows) and `build judge OVERTURN, case <case_id>` as `disposition_rationale`. The case-to-finding mapping is the judge ledger's `finding_id` for each case in `admit-result.json`'s `resolved` list. A finding that matches no resolved case keeps its recorded outcome. Make this change in the shared collation, `prepareCollatedReview` (`evidence.js`, lines 1436 to 1473). `faff pr open` replays that collation through `recordedPassSource` (lines 1429 to 1434), and the reader returns `missing` for a recorded pass the replay does not reproduce (`merge-gate-floor.js`, line 416), so a change made only in the writer would refuse every judge-admitted pass at publication. The replay passes no secret values (`evidence.js`, line 1431), so the build judge redacts each ruling against the configured secret values before it stores it, inline in its ledger and in `ruling-<case_id>.json` (`build-judge-evidence.js`, lines 593 to 601), as the round recorder redacts a round (`evidence.js`, line 1336). The collation also redacts the copied ruling text with the secret values it is given, as it does the rounds (`evidence.js`, line 1438). That changes nothing in a ruling stored redacted, so the writer and the replay copy the same bytes and the replay needs no secret values; a ruling that still holds a configured secret value, such as one stored before this change, makes them differ, and `faff pr open` reads `missing` instead of publishing the value.

The accepted-risk half is not a writer refusal, because the acceptance legitimately comes after the verdict is written. `status` reports it, and the reader enforces it.

### Graft Step 9

Graft settles every defect finding before it sends a pass, then asks `status` whether the pass stands.

```
PROCEDURE graft_settle_and_check(run_dir, issue, mode):
  1. Settle each defect finding as fixed, refuted or accepted-risk, with the existing rationale rules
  2. Pipe the verdict to faff graft settle-review
     a. Exit 1 naming unsettled findings: settle them and send the settled verdict with
        the same round number, once
     b. A second refusal, or any other exit 1: the existing needs-human park
  3. On a recorded terminal pass: run faff review-acceptance status --json
     a. standing: continue to Step 9b
     b. blocked only by needs-acceptance or stale-acceptance, interactive: show each blocking
        finding (id, severity, title, rationale) as status prints it without --json, and the
        exact record command, built from the ids in status --json; stop for the operator;
        never run record itself; on the operator's word, run status again
     c. blocked only by needs-acceptance or stale-acceptance, automated: park needs-human
        before opening a pull request; the park comment names each finding as status, run
        before any park write, prints it without --json and tells the operator to re-run
        graft interactively (/faff-graft <ISSUE>)
     d. any unsettled finding: the existing needs-human park
  4. The operator finishes a build parked at 3c by re-running graft interactively. Graft mints
     a new run, reuses the parked build's checkout and runs again from Step 5, so the gates,
     the acceptance check and the review run again; if the risk is accepted again, it reaches 3b
```

The record command at step 3b keeps the exact ids from `status --json`, because `record` matches ids exactly and `sanitiseDisplay` rewrites the `::` in a recorded id (`finding-id.js`, lines 45 and 46). Graft puts each id in single quotes and writes any single quote inside it as `'\''`, because ids hold spaces and quotes: 54 of the 577 finding ids in the committed verdicts hold an apostrophe and 4 a double quote.

Re-running graft is the existing recovery for a parked build (`plugin/skills/faff/references/kernel.md`, line 177). Graft mints a new run whenever it is invoked interactively at the top level (`plugin/skills/faff-graft/SKILL.md`, line 100), and `faff worktree ensure` reuses the issue's checkout on re-entry and resumes at Step 5 (line 126; `plugin/skills/faff/references/build.md`, line 32). `faff pr open` refuses a non-standing pass through the reader, so a skipped step 3 still cannot open a pull request (`plugin/skills/faff-graft/SKILL.md`, line 372). A fix chosen instead of an acceptance also needs a new run, because `faff graft settle-review` refuses a further round once a verdict exists (`evidence.js`, lines 1345 to 1347). Because an automated build is finished interactively, an acceptance is only recorded in an attended run, and attended graft takes no custody stamp (`plugin/skills/faff-graft/references/landing.md`, line 35). Whether such runs may merge on records no stamp covers is FAFF-1508's question.

### Where the rule is enforced

| Caller | Reads | Result of a non-standing pass |
|---|---|---|
| `faff merge-gate` (`merge-gate.js`, line 246) | The run directory | `refuse`, with a blocker line per finding |
| `faff merge-gate --local` (`merge-gate-local.js`, line 247) | The run directory | `refuse`, with a blocker line per finding |
| `faff governance-check` (`governance-check.js`, line 143) | The committed anchor of the pull request | The merge floor leg fails, naming each finding |
| Already-merged re-check (`merge-gate-floor.js`, line 138) | The run directory | `refuse`, no merge record written |
| `faff land` (`land.ts`, line 242) | The run directory | Does not report `ready`, unless GitHub reports `APPROVED` (unchanged, line 302) |
| `faff pr open` (`pr-open.ts`, line 334) | The run directory, in the reader's publication mode | `refused` with cause `review-not-pass` and a blocker line per finding |

The CI check decides every merge on this repository: the `Main` ruleset on `main` requires the `governance-check` status check, lists no bypass actors and requires a branch to be up to date with `main` before it merges (read 27 December 2026). A pull request opened before the change is therefore graded by the new reader once it is brought up to date, because the check runs the faff binary from the pull request's checkout (`.github/actions/governance-check/action.yml`, lines 101 to 124). For a committed anchor the check evaluates the issue directory as `"."` (`governance-check.js`, line 317). It already resolves the anchored issue's id from the anchor's `chain-head.json` and passes it to the human-only reader (lines 282 to 287 and 317); it passes the same id to the standing reader, so the stamp match works.

### Edge cases

* **A verdict with no finding ids.** Legacy verdicts carry no `finding_id`. An accepted risk at or above the threshold in such a verdict cannot be covered and blocks. No new writer produces such a verdict.
* **Re-collation after an acceptance.** A re-collation through `faff evidence write review-verdict`, or one under a plugin release that stamps a different `faff_version`, changes the verdict bytes. The acceptance goes stale and the operator records it again.
* **An acceptance with nothing to accept.** `record` refuses a finding below the threshold. It names no default set.
* **An automated run that is still live.** `record` does not check for a run in flight, because it writes into a run directory by design; the spec admission, which records outside any run, refuses while one is in flight (`spec-review-admission.ts`, line 53). The terminal check is the gate. A dispatched lane has no terminal in normal operation, though a process can open a pseudo-terminal (section 4, recording an acceptance).
* **The operator fixes instead.** At step 3b the operator may ask for a fix rather than an acceptance. The recorded pass cannot take a further round in the same run (`evidence.js`, lines 1345 to 1347), so the fix is reviewed in a new graft run, and an acceptance recorded in the earlier run does not carry over.
* **The parked build's checkout is gone.** If the operator re-runs graft where the parked build's worktree does not exist, for example after an automated run in a container, `faff worktree ensure` refuses a fresh worktree while the branch exists on the remote (`worktree-ensure.ts`, lines 520 to 523), as it does for any parked build today. The operator restores the checkout before re-running graft.
* **Two acceptances in a row.** The second replaces the first and appends a new stamp. Copying the first file's bytes back fails the latest-stamp check.
* **Dialogue rounds.** `faff build-review-round record` persists each dialogue round through the same round recorder (`build-review-round.ts`, lines 251 to 260), but only after it has written its own round file (line 324). It therefore applies the unsettled-finding check itself before that write (section 4, writing a verdict); otherwise a refused dialogue `pass` would leave a round that a settled resend cannot replace (lines 287 to 290). Its findings are settled before it is sent, as graft already requires (`plugin/skills/faff-graft/references/review-exceptions.md`, line 7).
* **Unmatched judge cases.** A dialogue can reword a finding's title, so a judge ledger id may not match the collated id. The unmatched finding keeps its recorded outcome, and the pass does not stand until it is settled: a fail-closed park, not a silent pass.
* **A judge-admitted pass written before this change.** It still records each finding the build judge overturned as unsettled, so it does not stand, and the publication replay, which now collates those findings as `refuted`, no longer reproduces it, so `faff pr open` reads it as `missing` (`merge-gate-floor.js`, line 416). The remedy is not an acceptance: running `faff evidence write review-verdict --judge-admitted` again in the same run rewrites the verdict with the new collation (`evidence.js`, line 1423), while the judge's `admit-result.json`, which lines 1380 to 1389 check, and its ledger are still in the issue directory. Without them the writer refuses, and the build parks `needs-human`, as for any other refusal at `faff pr open` (`plugin/skills/faff-graft/SKILL.md`, line 379). A ruling in that ledger that holds a configured secret value leaves the rewritten pass reading `missing` (section 4, writing a verdict).

### Delivery constraints

* The schema, the manifest entry and the stamp event type are FAFF-1510 and merge first, in their own pull request. This ticket's pull request adds no evidence schema, manifest entry or event type.
* This ticket's pull request carries the behaviour change and its skill prose, and merges only after the eval sweep. The eval case for the builder's choice of outcome is registered before the sweep runs, so the sweep exercises it.
* Before this change merges, the operator merges or closes every other open pull request with a committed anchor that carries an unsettled finding or a serious accepted risk: a finding rated `major` or `critical`, or with no valid severity, settled as `accepted-risk` (section 6). Once this change merges, the operator updates the installed faff before graft opens another pull request. The builder names both steps in the pull request description and touches no other pull request.
* The review of this ticket's pull request ends with no serious accepted risk and no unsettled finding: the builder fixes instead of accepting, and settles each fixture-capped finding as `accepted-risk` with the cap evidence (section 3), where the installed review skill keeps it `open`. A judge-admitted pass would not meet this, because the installed faff leaves each overturned finding `open` (section 4, edge cases). Graft opens that pull request with the installed faff (`plugin/skills/faff-graft/SKILL.md`, line 219), which predates this change and so cannot anchor an acceptance (`events.js`, line 1939), while the required check grades the anchor with the pull request's own binary (section 4, where the rule is enforced).
* [Pull request 1490](https://github.com/shftwst/faff/pull/1490) (budget the close-out's foreground checks and bracket owner liveness), [pull request 1605](https://github.com/shftwst/faff/pull/1605) (count resolved review findings from their final outcomes, with accepted risk counted as resolved) and pull request 1613 merged on 25 and 27 December 2026, and the line numbers here include them. Before it starts, and again before it opens its pull request, the builder checks that the reader's publication mode from pull request 1613 is as described here (`merge-gate-floor.js`, lines 411 to 423, with the judge-admission return at line 417), and that no later change has moved the cited code; if one has, it re-reads the cited lines before editing. Before it opens its pull request, it also checks that:
  * the standing rule applies in both modes of the reader, including to a verified judge admission;
  * the publication replay reproduces a judge-admitted pass written by the new collation (section 4, writing a verdict);
  * the new refusals print none of the `--json` summary that pull requests 1490 and 1605 added to the verdict writers, which `faff graft settle-review` also prints on success, as refusals do today (`test/evidence-review-rounds.test.mjs`, lines 690 to 703), and `resolved_count` still counts `fixed`, `refuted` and `accepted-risk` (`evidence.js`, lines 1048 to 1052).

### Failure modes

* **The failure:** builders move serious risks from `accepted-risk` to `refuted` to avoid the acceptance step. **How you'd know:** the share of major and critical findings settled as `refuted` in new anchors rises against the 55 refuted and 28 accepted on record today; the eval case for the builder's choice of outcome (section 8) fails. **What it means:** builders are using the gap the operator left open for this ticket (section 6); FAFF-1514 closes it.
* **The failure:** builders record serious findings below the reviewer's rating to avoid the acceptance step. **How you'd know:** not from the refuted share above or the eval case, which grades the outcome; only from the reviewer's own findings, of which an automated build keeps only the second-opinion ones, where it can change them (section 2). **What it means:** builders are using the second gap the operator left open (section 6); FAFF-1514 covers it.
* **The failure:** automated runs park often enough that unattended work stalls. **How you'd know:** since 1 October 2026, 8 of 36 automated pass verdicts carried a major accepted risk and 0 a critical one, so at the `major` threshold about one automated build in five may stop for a person and be reviewed again when it is finished. **What it means:** proceed if the operator accepts the stops; otherwise the operator revisits the threshold in a later change.
* **The failure:** the acceptance is read as proof of who decided. **How you'd know:** a reviewer or auditor cites `decided_by` as authenticated. **What it means:** the record's `authentication: "self-declared"` and the docs say otherwise; FAFF-1499 is the fix.

### Anti-patterns

* **Anti-pattern:** a second copy of the rule inside a caller, or the rule applied only in the reader's `forPublication` branch, which only `pr open` uses. Why: the CI check and the merge gates would disagree, and the CI check decides button merges.
* **Anti-pattern:** graft running `faff review-acceptance record` itself, or writing `review-acceptance.json` by hand. Why: the builder would be accepting its own risk, which is the case this ticket closes.
* **Anti-pattern:** a version or date marker in the verdict that exempts old verdicts. Why: the builder writes the verdict, so the marker would be the builder's own word, and the ticket requires the refusal "even when it did not come through the commands that record a verdict".

## 5. Scenarios

> 2 holdout scenario(s) withheld from this view — evaluated code-blind against the running feature; full spec on the tracker.

```
Given a review round with signal pass and one minor standard finding with disposition open
When graft pipes it to faff graft settle-review
Then the command exits 1 naming that finding
And no review round file and no review-verdict.json are written
```

```
Given a pass with one major finding whose disposition is open
When faff build-review-round record receives it as a dialogue pass return
And faff evidence write review-verdict --terminal-only receives it where no review round is recorded
And faff evidence write review-verdict runs where that pass is already on disk as the last review round
Then each command exits 1 with a refusal message that starts unsettled finding and names that finding
And none of them writes a dialogue round file, a review round file or review-verdict.json
```

```
Given a recorded fail round that raised a finding as major
When faff evidence record-review-round receives a pass round that re-rates the same finding as observation and leaves it open
Then the command exits 1 with a refusal message that starts unsettled finding and names that finding
And no second round file is written
```

```
Given a hand-written, schema-valid review-verdict.json with signal pass and a major finding whose disposition is null
And an AC checklist (ac-checklist.json) with every criterion verified
When faff events anchor mints the issue's anchor and faff governance-check grades it
Then the merge floor leg fails
And the reason names the finding as having no settled outcome
```

```
Given a recorded pass whose only finding is a major adversarial finding settled as accepted-risk
And an AC checklist (ac-checklist.json) with every criterion verified
And no review-acceptance.json in the issue directory
When faff governance-check grades the pull request's anchor
Then the merge floor leg fails
And the reason names the finding as accepted risk with no acceptance by someone other than the builder
```

```
Given the same recorded pass and AC checklist
When the operator runs faff review-acceptance record naming that finding with a reason, from a real terminal
And faff events anchor mints the issue's anchor
Then faff governance-check passes the merge floor leg for that anchor
And the anchored review-acceptance.json carries authentication "self-declared"
```

```
Given a recorded pass whose only finding is a minor finding settled as accepted-risk
And an AC checklist (ac-checklist.json) with every criterion verified
When faff events anchor mints the issue's anchor and faff governance-check grades it
Then the merge floor leg passes
```

```
Given a valid acceptance of a critical accepted risk
When faff evidence record-review-round records a later pass round and faff evidence write review-verdict collates the verdict again
Then faff review-acceptance status reports that finding as stale-acceptance
And standing is false
```

```
Given recorded review rounds whose last round carries one critical finding with disposition open
And a judge ledger and admit-result.json that resolve that finding's case as OVERTURN
When faff evidence write review-verdict --judge-admitted runs
Then the collated finding is refuted with the case reference as its rationale
And faff review-acceptance status reports standing true
```

```
Given an automated graft whose recorded pass carries a major finding settled as accepted-risk
When graft reaches the end of Step 9
Then the build parks needs-human before any pull request is opened
And the park comment names the finding and tells the operator to re-run graft interactively
```

## 6. Design decision rationale

**Where does the rule live, and which callers count as the merge decision?**

* A shared pure function called by the writers and the reader. Every caller inherits it.
* A check only in the two merge gates. The CI check, which GitHub requires on `main` with no bypass, would keep passing the same verdict, and button merges would never see the refusal.
* A check only at `faff pr open`, as pull request 1613 does for conformance. The merge gates and the CI check would disagree with publication.

**Chosen:** the shared function behind `readReviewVerdict`, so all six callers apply it. The CI check and the already-merged re-check both state that they reuse the merge gate's own readers and never fork a rule (`governance-check.js`, lines 5 to 12 and 128 to 134; `merge-gate-floor.js`, lines 123 to 128).

**How are verdicts already on `main` treated?**

* No marker: the rule applies to every verdict the reader reads.
* A marker in the verdict, such as a schema or plugin version, that exempts older verdicts.
* An exemption for pull requests merged before the change, keyed on the forge's merge time, in the already-merged re-check only.

**Chosen:** no marker and no exemption. A marker sits in a file the builder writes, so it would let a hand-written verdict exempt itself, against the ticket's fifth acceptance criterion. The CI check grades only the anchors a pull request adds (`.github/actions/governance-check/action.yml`, lines 192 to 228), and editing a committed anchor already fails it (line 78), so the 482 committed verdicts keep their place on `main` and are not re-graded. The visible effects are an in-flight build that reaches `pr open` or the merge gate after the upgrade, which must settle or accept its findings or, for a judge-admitted pass, write its verdict again (section 4, edge cases), and a re-run of the merge gate on an already-merged pull request, which reports `refuse` and writes no merge record; nothing that has merged changes. A pull request opened before the change is the exception: its committed anchor holds no acceptance and may hold an unsettled finding, which `faff pr open` does not check today; the CI check grades it by the new rule once the branch is up to date, and re-running graft only adds a second anchor, while the check needs every anchor to pass (`governance-check.js`, line 861). So before this change merges, merge or close any other open pull request whose evidence carries an unsettled finding or a serious accepted risk (section 4). At the `major` threshold, 28 committed pass verdicts would not stand if re-read: 20 with an accepted risk at or above it, counting the 1 with no severity, and 8 with a defect finding that has no outcome, 7 of them from before October 2026. Pull request 1613 kept default-mode reads unchanged for its contract check, to leave historical landing reads intact (`merge-gate-floor.js`, lines 411 and 412); this rule cannot, because the CI check and the merge gates read in the default mode.

**Does the open-finding rule cover observations?**

* Every finding, observations included.
* Defect findings only.

**Chosen:** defect findings only. The contract defines an observation as a non-defect note and as the clean-review token, so an open observation leaves nothing undecided (`contract-defs-describe.js`, line 115). Covering it would refuse every clean adversarial pass whose `### observation: no findings` arrives without an outcome. Of the 6 open findings in committed passes, all are observations and 4 only say the reviewer found nothing.

**Is a finding with no outcome open?**

* Yes, for defect findings.
* No: only an explicit `open` blocks.

**Chosen:** yes. An absent outcome is undecided, and the contract and kernel coerce what the record cannot show to human judgement, never to `pass` (`contract-defs-describe.js`, line 116; `kernel.md`, line 264; decision record 0001, decision 3).

**How does the open-finding rule treat a judge-admitted pass, and can the build judge accept a risk?**

* Collate each overturned finding as `refuted`, with the ruling as evidence.
* Exempt every open finding in a verdict marked `admitted_by: "build-judge"`.
* Refuse judge-admitted passes that still carry the overturned finding as `open`.

**Chosen:** collate overturned findings as `refuted`; the judge never accepts a risk. The judge's `OVERTURN` means "the finding is not a material defect", which is the contract's meaning of `refuted`, and a product or policy question goes to a person as `PRODUCT_BOUNDARY` (`faff contract build-judge-verdict --describe`). [FAFF-996](https://linear.app/shftwst/issue/FAFF-996) (automated adjudication of a disputed build-review critical, Done) accepted that an overturned false positive proceeds "to PR/merge with no human touch", so refusing those passes would undo shipped work. An exemption keyed on `admitted_by` would also wave through unrelated open findings. The anchor does not carry the judge's files (`events.js`, line 1939), so the outcome has to be in the verdict itself. The test that asserts the overturned finding stays `open` changes (`test/evidence-review-rounds.test.mjs`, lines 152 to 178).

**Where does each rule hold at recording time?**

* Refuse an unsettled finding in the writers; report a missing acceptance through `status`; enforce both in the reader.
* Have the writers turn a pass that needs acceptance into `needs-human`, and rewrite it after acceptance.

**Chosen:** the first. An unsettled finding is always in the final round's input, so the writer can refuse before recording, judged on the collated view of all rounds (section 4), and the builder can resend the same round, because a refusal there happens before anything is recorded (`graft-settle-review.ts`, lines 49 to 52). Rewriting a `needs-human` verdict to `pass` after an acceptance would fight the pinned-round writer, which refuses to overwrite with different evidence (`evidence.js`, lines 1411 to 1422).

**What does the acceptance bind to?**

* The digest of the exact verdict bytes, with the latest stamp event as proof the command wrote it.
* Each accepted finding's identity fields only.

**Chosen:** the verdict digest and the latest stamp. It is the strictest binding, any later round makes the acceptance stale, and it follows the two precedents: the spec admission binds to the spec and review-history digests (`spec-review-admission.ts`, lines 11 to 14), and the human-only reader trusts its file only when the latest stamp hashes it (`human-only-acs.ts`, lines 36 to 58 and 83 to 84). The cost is a second acceptance after any re-collation.

**Which severity is the threshold at and above which an accepted risk needs someone other than the builder?**

* `critical`: the constant is `{ critical }`, the set the automated escalation rule and the fixture cap use (`faffter-dark-adversarial-review/SKILL.md`, lines 137 and 139). Since 1 October 2026, the first month in which committed verdicts carry outcomes, 3 of 114 interactive pass verdicts (2 with a critical accepted risk, 1 with an accepted risk that has no severity) and 0 of 36 automated ones would have needed an acceptance. Of the 481 committed pass verdicts, 11 would not stand if re-read. All 26 major accepted risks stay the builder's call.
* `major`: the constant is `{ critical, major }`. Since 1 October 2026, 12 of 114 interactive and 8 of 36 automated pass verdicts would have needed an acceptance, about one automated build in five. Of the 481 committed pass verdicts, 28 would not stand if re-read.

**Chosen:** `major`, so the constant is `{ critical, major }`. The rule exists so that a serious risk is not decided by the builder alone, and 26 of the 28 serious accepted risks on record are major; rationales on 5 major findings, in 3 verdicts, already say in free text that the operator decided, and nothing checks that text. The escalation rule chose `critical` in July 2026 so that unattended runs would not park constantly on majors from the second-opinion model ([FAFF-297](https://linear.app/shftwst/issue/FAFF-297) (make a critical second-opinion finding park a lights-out run, Done), its spec at `records/specs/2026-07-03-FAFF-297-lights-out-adversarial-review-promote-advisory-merge-gating-design.md`, line 17). That rule fires on the reviewer's raw severity whatever the builder decided; this one applies only after the builder has agreed the finding is valid, which is what `accepted-risk` means (`contract-defs-describe.js`, line 116). The cost is that about one automated build in five stops for a person and is reviewed again when it is finished. (ratified: human)

**Until FAFF-1499's record exists, who counts as someone other than the builder, and where is the acceptance recorded?**

* A terminal command and an anchored file, as sections 3 and 4 specify. The record says plainly that it is self-declared. Automated runs never accept.
* The builder records the person's answer, as the spec admission record does ([pull request 1469](https://github.com/shftwst/faff/pull/1469), keep a person's spec acceptance beside the spec review history; `spec-review-admission.ts`, lines 52 to 87). It is the first option with no terminal check. The record then shows only that the builder says a person agreed, which is what 13 free-text rationales on record already say, and nothing stops a builder writing it unasked.
* Accept at the merge gate with a terminal-only flag recorded in `merge-gate-override.json`, as [FAFF-912](https://linear.app/shftwst/issue/FAFF-912) (a narrow operator accept of a review outage at the merge gate, Done) did. The required `governance-check` reads only the committed anchor, so it would keep failing the same verdict, and a GitHub-button merge never runs the merge gate ([FAFF-1441](https://linear.app/shftwst/issue/FAFF-1441), keep the GitHub button while recording the merge, Backlog). It works for the git-only gate only.
* Count a GitHub approving review by an account other than the pull request's author. The CI check would need a network read, and it makes none by design (`governance-check.js`, line 20); the review cannot name the findings it accepts; and the `Main` ruleset requires no approving review today. faff's pull requests here are opened and merged under the operator's own account, because no separate runner identity is configured, so a second account would have to approve ([FAFF-1213](https://linear.app/shftwst/issue/FAFF-1213), give the runner a GitHub identity separate from the human's, Done; [FAFF-1218](https://linear.app/shftwst/issue/FAFF-1218), require human approval for any merge that changes the Commissaire trust file, Todo).

**Chosen:** a person runs `faff review-acceptance record` at a terminal, and the anchored record it writes says plainly that it is self-declared. Of the two options the required CI check can read, it is the one that checks a person ran it, with the real-terminal check faff already uses for human-only merge-gate flags ([FAFF-375](https://linear.app/shftwst/issue/FAFF-375), fence human-only merge-gate flags to a real terminal); that check guards against an agent running the command by mistake, not against a determined one (section 4). The record reuses the spec admission record's fields and the stamped human-only file's reader, and its fields match what FAFF-1499 will record. FAFF-1499 records the operator's decision of 24 December 2026 that decision evidence is built in Commissaire and not in faff first, so this file stays one narrow record kind, like the spec admission record that FAFF-1499's first adapter maps. FAFF-1508 asks whether its own decision rests on this answer. (ratified: human)

**How does an automated build that stopped for an acceptance finish?**

* Interactively, in a new run. The automated build parks `needs-human` with the standard park, and its park comment tells the operator to re-run graft interactively, the existing recovery for a parked build (`kernel.md`, line 177). Graft mints a new run, reuses the parked build's checkout and resumes at Step 5 (section 4, graft Step 9), so the gates, the acceptance check and the review run again; if the risk is accepted again, it stops at step 3b for the operator. No new machinery. Cost: a second review for each such build, which may raise different findings.
* Resume in the parked run's directory. A new resume cause would point the next graft at the parked run, which would adopt that directory, record no new round for the same reviewed diff and go to Step 9b, with the park keeping the recorded pass. It needs a new hold cause in the resume store, which today carries only a review outage or a pending dialogue and refuses once a verdict exists (`resume-store.js`, lines 21 and 250); a new resume point in `faff worktree ensure`; orchestrator support for building into a run whose ledger already records the issue as parked and which a drain may have closed; and the acceptance in the lane return-by-digest roster. About one to two more days of build; no second review.

**Chosen:** interactively, in a new run. It needs no new machinery, keeps every acceptance in an attended run where a person is present, and matches the rule that automated runs never accept. Copying the parked run's files across would not help, because the reader trusts an acceptance only when the latest stamp in the run's own event log hashes it. (ratified: human)

**Does the evidence vocabulary ship in this ticket or in its own?**

* In this ticket. The vocabulary must merge in its own earlier pull request (`verification/evidence/README.md`, lines 52 to 55), and graft opens one pull request per ticket: each build has its own checkout (`plugin/skills/faff/references/build.md`, line 30) and Step 9b opens its pull request (`plugin/skills/faff-graft/SKILL.md`, line 357). The build would either stall at that rule or break it.
* In its own small ticket that merges first, with both rules and all of their prose kept here.

**Chosen:** its own ticket, FAFF-1510, which merges first. Both rules and their prose stay in this ticket, because they share the reader and the writers, and each behaviour change costs a full eval sweep. (ratified: human)

**Should the rule also cover a major or critical finding that the builder settles as refuted?**

* Keep this ticket to accepted risks and file a follow-up in which the independent reviewer re-judges serious refutations. The gap stays open until the follow-up is built.
* Treat a serious refutation like an accepted risk in this ticket. Since 1 October 2026, 13 of 36 automated and 24 of 114 interactive pass verdicts carried a serious accepted risk or a serious refutation, so about one automated build in three would stop for a person instead of one in five, and a person would rule on findings the builder has already argued against in writing: all 55 serious refutations on record carry a written refutation or rationale.
* Have the reviewer re-judge each serious refutation in this ticket. Today only an automated build's second-opinion critical goes back to the reviewer with the builder's rebuttal, through the build-review dialogue (`plugin/skills/faff-graft/references/review-exceptions.md`, line 5; `faffter-dark-adversarial-review/SKILL.md`, line 155), so interactive builds would need new dialogue machinery, which deserves its own design.

**Chosen:** keep this ticket to accepted risks; FAFF-1514 has the independent reviewer re-judge major and critical refutations. Until it is built, a builder can settle a serious finding as refuted on its own word and the pass stands, as it does today. On record that is 55 findings in 30 of the 481 committed pass verdicts: 39 in interactive builds, 9 of them critical, and 16 in automated builds, none critical; an automated build already escalates a second-opinion critical whatever the builder decides (`faffter-dark-adversarial-review/SKILL.md`, line 137). The operator answered "as recommended" on 27 December 2026. (ratified: human)

**Should the rule also cover a serious finding the builder records below the reviewer's rating?**

* Keep it out, as for refutations: name the gap (section 2) and widen FAFF-1514 to cover it.
* Close it here, which needs a record of the reviewer's ratings that the builder cannot edit; none exists (section 2).

**Chosen:** keep it out; FAFF-1514 covers it. Until then the standing rule trusts the severity the builder records. The operator first chose it by reopening the review after being shown this option (section 7), then answered: "keep severity gap out, FAFF-1514 covers it". (ratified: human)

## 7. Open questions and assumptions

**Open questions:** none. The operator settled the questions below: the first four on 25 December 2026, the fifth on 27 December 2026 in the words shown, and the sixth and seventh that evening, the sixth first by action; sections 4 and 6 record each decision.

**Decisions settled by the operator**

1. Asked: "Threshold: major (recommended) or critical? With major, about one automated build in five would stop for a person. With critical, 26 of the 28 serious accepted risks on record stay as they are." Answer: "as recommended, so the threshold is major."
2. Asked: "Who counts as someone other than the builder, until FAFF-1499 exists? I recommend a command a person runs at a terminal, writing an anchored record that says plainly it is self-declared." Answer: "as recommended. This is the brief's first option for its second question." That option is the terminal command and anchored file in section 6.
3. Asked: "How does an automated build that stopped for an acceptance finish? I recommend interactively, in a new run. That costs a second review but needs no new machinery." Answer: "as recommended. This is the brief's first option for its third question." That option is finishing interactively in a new run, in section 6.
4. Asked: "Split the schema change into its own small ticket first? The methodology check recommends it, and so do I." Answer: "as recommended." The split is FAFF-1510.
5. Asked: "Should the rule also cover findings the builder refutes? This is the reviewer's one major objection. Today a builder can close a major or critical finding as "refuted" instead of "accepted risk", and the pass then stands with nobody else involved. On record there are 55 serious refutations against 28 serious accepted risks." Three options were shown with their effects. First: "Keep this ticket to accepted risks, record that as your choice, and file a follow-up in which the independent reviewer re-judges serious refutations (recommended)", effect "The gap stays open until the follow-up is built". Second: "Treat a serious refutation like an accepted risk in this ticket", effect "About one automated build in three stops for a person, instead of one in five, and a person rules on findings that evidence already disproves". Third: "Have the reviewer re-judge each serious refutation in this ticket", effect "Needs new dialogue machinery for interactive builds, which deserves its own design". Answer: "as recommended, so the first option." The follow-up is FAFF-1514.

   Note of 27 December 2026, after spec review round 2. Asked: "Does your answer on refuted findings stand? One effect I showed you was overstated. I wrote that treating refutations like accepted risks would make a person rule on findings "that evidence already disproves". The records do not show that: all 55 serious refutations rest on the builder's own written reasons, nothing checks them, and two say the reviewer withdrew the finding. I recommend keeping your answer: the other costs still hold, and FAFF-1514 now carries the re-judging." Answer: "as recommended, so the answer stands."

6. Shown after spec review round 3, in a table of its objections: "Major, new. The builder records each finding's severity itself, so it can record a reviewer's major finding as an observation and the pass stands with no acceptance", checked as true, with the recommendation "Keep it out of this ticket, as you did for refuted findings: name the gap in the spec and widen FAFF-1514 to cover it. Closing it here needs a record of the reviewer's own ratings that the builder cannot edit, and none exists today". The first of three ways to continue was "1. I make the changes for rows 1 and 3, a fresh agent checks them, I repost, you reopen the window, and round 4 runs. If round 4 still does not approve, you admit the spec with the rejections kept on record. I recommend this." The operator wrote no answer and reopened the review window at 21:41 UTC, the action that option names, so this spec records the recommendation as the operator's choice. That option also brought in section 4's merge-or-close step.

7. Asked at about 22:52 UTC: "Should the "merge or close first" step also cover pull requests whose passing review still has an unsettled finding? The agreed sentence covers only a serious accepted risk. A pull request opened before the change can also carry a finding left open, and it would fail its required check the same way afterwards. I recommend yes: it is the same step with a few more words. No open pull request is affected today." And: "How should this change's own pull request avoid that failure? The installed faff that opens it predates the rule, so its evidence cannot hold an acceptance, while its required check runs the new rule. I recommend one added constraint: its own review must end with no serious accepted risk and no unsettled finding, so the builder fixes instead of accepting. The alternative is a manual step that re-creates the evidence with the branch's own faff." The operator was also asked to give the item 6 choice in words and whether FAFF-1514's title may be widened to "...settles as refuted or records below the reviewer's rating", and told that the objection behind the merge-or-close step, as first shown, overstated one fact: an untested manual way to get an acceptance into an open pull request's evidence probably exists, and the agreed sentence does not depend on it. Answer: "all as recommended, keep severity gap out, FAFF-1514 covers it". Section 4 carries both recommendations, and sections 3 and 6 quote the operator's words.

The operator also holds, in the ticket, that this change makes a shipped floor stricter and so merges only after the full eval sweep (section 8).

**Assumptions**

* **Assumes:** FAFF-1510 has merged to `main` before this build starts. This build relies on it for, in both `plugin/skills/faff/contracts/evidence-v0.4/` and `verification/evidence/v0.4/`: the closed `review-acceptance` schema with the fields in section 3; the anchor-manifest entry for `review-acceptance.json`; the `review-acceptance-stamp` event type with `data` `{ issue, sha256 }`, in the event schema and accepted by the line validator; its two governance-profile entries; and the dated changelog entry. Without the manifest entry, an anchor that carries the file fails `faff evidence validate` (`evidence.js`, line 604). Check before building: FAFF-1510 is Done, and `faff evidence validate` passes an anchor that holds a `review-acceptance.json` built from FAFF-1510's valid example. If it has not merged, or its schema differs from section 3, stop before building and revise this spec.

Pull requests 1605 and 1613 merged on 27 December 2026, after pull request 1490 on 25 December 2026. The line numbers here include all three, and section 4's delivery constraints say what the builder checks.

## 8. Definition of done

### From WHY

- [ ] A `pass` with an unsettled defect finding is refused by `faff merge-gate`, `faff merge-gate --local`, `faff governance-check` and `faff pr open`
- [ ] A `pass` with an accepted risk rated `major` or `critical`, or with no valid severity, and no valid acceptance is refused by the same four commands
- [ ] The same verdict is accepted by the same four commands once a valid acceptance covers every such finding
- [ ] An accepted risk rated `minor` or `observation` does not block any of them
- [ ] A hand-written `review-verdict.json` that breaks either rule is refused by the same four commands
- [ ] No anchor committed before the change is edited or removed
- [ ] needs-human: approval: the operator runs the full eval sweep against the baseline (`eval/README.md`) on the final branch, after the eval case for the builder's choice of outcome is registered, and accepts the result before the change merges

### From WHAT

- [ ] The standing rule is one pure TypeScript module in the governance region, and its exported threshold constant is `{ critical, major }`
- [ ] This ticket's pull request adds no evidence schema, manifest entry or event type, and the `review-acceptance.json` and stamp event it writes validate against what FAFF-1510 merged
- [ ] `faff review-acceptance record` and `status` exist with the flags and exit codes in section 3, registered in the factory region with no selftest, and `lint-cli-coverage` names their test file
- [ ] `faff review-acceptance record` writes `authentication: "self-declared"` in every record
- [ ] `faff review-acceptance status` without `--json` prints each blocking finding's id, severity, title and rationale through `sanitiseDisplay`, and `status --json` keeps the exact ids
- [ ] `readReviewVerdict` keeps its return values, its two-argument calls and its `forPublication` option, and returns `needs-human` for a non-standing pass in both modes, including a verified judge admission in the publication mode
- [ ] Each blocking finding appears as its own blocker line in the output of both merge gates, the already-merged re-check, the CI check and `faff pr open`, in the form section 3 gives, including `(no id)` and `no severity`, and every one of them sanitises those lines before it prints them
- [ ] `review-acceptance.json` is in `correctiveIntegrityDirs`, the anchor's floor-file copy list and the recovery copy list in `bundle-recover.js`

### From HOW

- [ ] `faff graft settle-review` and `faff evidence record-review-round` refuse a `pass` with an unsettled defect finding before writing a round, judged on the findings as they would be collated, with one refusal per finding whose message starts `unsettled finding`
- [ ] A finding raised as `major` in one round and re-rated `observation` while still `open` in the final `pass` round is refused by those writers
- [ ] `faff graft settle-review --help` says that after an unsettled-finding refusal the settled verdict is sent with the same round number, and that exits 2 and 3 are retried unchanged
- [ ] `faff build-review-round record` refuses a `pass` return with an unsettled defect finding before it writes its dialogue round file
- [ ] `faff evidence write review-verdict` refuses an unsettled `pass` in its default and `--terminal-only` modes
- [ ] `--judge-admitted` collates each finding of a resolved `OVERTURN` case as `refuted` with the case reference, and keeps the recorded outcome of an unmatched finding
- [ ] A judge-admitted pass that stands, written by the new collation, reads as `pass` at `faff pr open`, because `recordedPassSource` reproduces it
- [ ] The build judge stores each ruling redacted against the configured secret values, in its ledger and in `ruling-<case_id>.json`, and a judge-admitted pass whose ruling held such a value still reads as `pass` at `faff pr open`, while one whose stored ruling still holds such a value reads as `missing` there and its `review-verdict.json` does not hold the value
- [ ] The new refusals print no `--json` summary, and `resolved_count` still counts `fixed`, `refuted` and `accepted-risk`
- [ ] `record` refuses without a TTY, without a git identity, for a finding that is absent, not `accepted-risk` or below the threshold, and for an empty reason
- [ ] `record` redacts known secrets from `reason` and `decision_ref`, and stores a URL `decision_ref` without its query string
- [ ] An acceptance whose subject digest differs from the current verdict reports `stale-acceptance`
- [ ] An acceptance not hashed by the latest stamp event for the issue counts as absent
- [ ] The CI check's anchor leg resolves the anchored issue for the stamp match
- [ ] Graft Step 9 settles unsettled findings once after a refusal, stops for the operator in interactive mode, showing each blocking finding as `status` prints it without `--json` and a record command with the exact ids, each single-quoted for the shell, and parks `needs-human` before any pull request in automated mode
- [ ] An automated build blocked only by a missing or stale acceptance parks `needs-human` before any pull request, and its park comment names each finding as `status`, run before any park write, prints it without `--json` and tells the operator to re-run graft interactively
- [ ] Graft's Step 9 text says that the interactive re-run reviews the change again in a new run and stops for the operator when the risk is accepted again
- [ ] The kernel's review-verdict section states when a pass stands
- [ ] `faff contract review-verdict --describe` no longer says the merge floor branches only on `signal`, and its `open` and `accepted-risk` meanings mention the standing rule
- [ ] The adversarial review skill, the default `review` slot since [pull request 1585](https://github.com/shftwst/faff/pull/1585) (use factory skills for unconfigured delivery slots), settles fixture-capped findings as `accepted-risk`, and neither it nor `faffter-noon-review` says that outcomes never gate or that a pass may carry open outcomes
- [ ] A grader kind for the builder's choice of outcome is registered with at least one eval case and its seam-registry row, on the adversarial review skill's `judgement_seam`
- [ ] `docs/guide/cli.md` documents `faff review-acceptance` and says its record is self-declared, and the remedy table in `docs/guide/governance-check.md` (line 133) gains a row for a pass that does not stand

### From HOW (edge cases)

- [ ] A legacy verdict whose findings carry no `finding_id` blocks on an accepted risk at or above the threshold
- [ ] A second `record` replaces the first, and restoring the first file's bytes leaves the acceptance absent
- [ ] A failed stamp append after the file write exits 2 and leaves the acceptance absent
- [ ] A judge-admitted pass written before the change stands once `faff evidence write review-verdict --judge-admitted` runs again with the judge's `admit-result.json` and ledger in place, and that run refuses without them

### Tests

- [ ] `test/` covers every scenario in section 5 that the CLI can run, under `node --test`
- [ ] `test/evidence-review-rounds.test.mjs` lines 152 to 178 give the overturned finding a resolved judge case and assert that it is `refuted`, that the `--json` summary counts it as resolved and that the reader returns `pass`
- [ ] Existing tests that write a `pass` with an unsettled defect finding, or that expect the reader to return `pass` for a verdict with an unsettled defect finding or with an accepted risk at or above the threshold and no acceptance, settle the finding, record an acceptance or lower the severity, with a note of why. On `main` these include tests that pull requests 1605 and 1613 added (`test/evidence-review-rounds.test.mjs`, lines 561 to 579, 637 to 675 and 718 to 760)

### Integration smoke test

```
1. Make a run directory with genesis events, an issue directory and a passing AC checklist
2. Record round 1 as pass with one major finding settled accepted-risk
3. faff review-acceptance status --json                       -> standing false, needs-acceptance
4. From a real terminal: faff review-acceptance record --finding <id> --reason "..."
5. faff review-acceptance status --json                       -> standing true
6. faff events anchor into a temporary anchors root
7. faff governance-check --anchor-dir <anchor> --json          -> merge floor leg passes
8. Copy the anchor, edit the reason in the copy's review-acceptance.json and run step 7 on the copy
                                                               -> merge floor leg fails, the finding
                                                                  reported as needs-acceptance
```

## Rule inventory

The builder replaces these rows with the exact deleted text once the prose is written; `faff rule-inventory check` reads the final table.

| Prose rule | Command behaviour | Covering test | Disposition |
|---|---|---|---|
| `Retain them with disposition open; a cap is not a refutation.` | Capped fixture findings are settled `accepted-risk` with the cap evidence | | changed: an open finding now blocks a pass |
| `Interactive findings are advisory; unattended criticals follow Autonomous-run escalation despite implementor dismissal.` | Escalation of a critical stays automated-only | | changed: the settlement and acceptance rules apply in both modes |
| `Optional contract enrichment does not independently gate the verdict; signal does.` | The standing rule reads outcomes | | changed: outcomes decide whether a pass stands |
| `Resolutions may remain open at emit.` | A pass reaches the recorder with a settled outcome for every defect finding | | changed: an open defect finding refuses the pass |
| `Best-known at emit, usually open` | The builder settles each defect finding before a pass is sent | | changed: a pass carries no open defect finding |
| `Invalid enrichment enums are soft data-quality violations (exit 1), never signal overrides or merge blocks.` | An out-of-enum severity counts as a defect and as at the threshold | | changed: fail closed at the reader |
| `Enrichment is audit data, not a gate.` | The standing rule | | changed: outcomes gate |
| `Only the signal governs the merge floor.` | The standing rule | | changed: the reader returns needs-human for a non-standing pass |
| `Exit 1 → log malformed input and write --park needs-human.` | `settle-review` names unsettled findings | | changed: settle and resend the same round once before parking |

## Already shipped against this surface

None of these delivers the rule; the premise holds.

* [FAFF-1146](https://linear.app/shftwst/issue/FAFF-1146) (give each review finding a severity, refutation, disposition and model, Done 28 September 2026) added the outcomes as enrichment that never gates. This ticket gives them a gate effect.
* [FAFF-1268](https://linear.app/shftwst/issue/FAFF-1268) (record every code-review round and collate it into the verdict, Done 16 October 2026) added round recording and the `settle` rule this ticket relies on.
* [FAFF-1277](https://linear.app/shftwst/issue/FAFF-1277) (graft's verdict files carry the v0.3 shape, Done 14 October 2026) made the contract read a null field as absent.
* FAFF-996 (Done 20 September 2026) built the build judge and its admission.
* FAFF-912 (Done 28 August 2026) and FAFF-375 (Done 7 July 2026) built the terminal-only merge-gate accepts.
* FAFF-1476 and FAFF-1478 built the stamped, anchored human-only criteria file this record copies.
* [Pull request 1650](https://github.com/shftwst/faff/pull/1650) (route a settled review once) and [pull request 1660](https://github.com/shftwst/faff/pull/1660) (validate ordinary review rounds before recording, adding `faff graft settle-review`) merged on 24 December 2026; the contract check there does not look at outcomes.
* Pull request 1613 (27 December 2026) checks the review contract and the recorded rounds at `faff pr open` only, and reads no outcome. Pull requests 1490 and 1605 (25 and 27 December 2026) added the verdict writers' `--json` summary and its count of settled findings, which gates nothing.

## Methodology critique

Methodology: faffter-dark-methodology-agile-delivery

* **Right-sized tickets.** The split is done. FAFF-1510 carries the evidence vocabulary, about half a day to a day, and blocks FAFF-1500. FAFF-1500 keeps both rules and their prose, about three to five days, above the one-to-three-day guide. Its two rules share the reader, the writers and one eval sweep, and they always ship together, so a further split would add a second sweep and no earlier value. Keeping builder refutations and lowered ratings out, as the operator chose, leaves that size unchanged; both are separate work in FAFF-1514. No further split.
* **Surface dependencies.** FAFF-1510 blocks FAFF-1500 in the tracker, so automation cannot pull FAFF-1500 before its schema exists. Pull requests 1490, 1605 and 1613 have merged, so nothing waits on them; the delivery constraints in section 4 list what the build checks against them. FAFF-1488 (the git-only gate reads its records after running the repository's checks; Backlog) edits the same lines of `merge-gate-local.js`. FAFF-1508 (whether attended automated runs may merge on unstamped records) and FAFF-1499 (Commissaire's decision evidence record) are related and do not block. FAFF-1500 blocks FAFF-1514 in the tracker, because that ticket extends the standing rule this ticket adds.
* **Risk-aware sequencing.** The operator accepted that, until FAFF-1514 is built, a builder can relabel a serious risk as refuted, or record it below the reviewer's rating, and the pass stands. No eval case grades the builder's choice of outcome today: the review skills' seams that the registry marks covered are `verdict-revert`, `refutation-code`, `adr-drift` and `prdr-yagni`, and none of them grades that choice (`eval/seam-registry.json`). The eval case in section 8 is the step that would show relabelling as refuted, and the spec requires it to be registered before the sweep runs; it grades the outcome, so it misses a lowered rating.
* **Workstream fit.** FAFF-1500 and FAFF-1510 sit in project-less Backlog, the default landing for new work under this lens, and the blocker link orders them. FAFF-1499, FAFF-1508 and FAFF-1514 share their outcome, a serious risk in governed work decided by someone other than its builder and recorded where a reader can check it, but none of them orders FAFF-1500: the ticket does not wait for FAFF-1499, FAFF-1508 asks a separate question, and the operator kept refutations and lowered ratings out of this ticket. No issue for this ticket. If the operator wants the five held together, the rehoming pass can propose one project named for that outcome.

confidence: high
build-tier: complex
admissibility: admissible

```faff-contract:spec-readiness
{"confidence":"high","decisions":[{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"assumes"}],"self_review":[{"severity":"major","disposition":"fixed","disposition_rationale":"Park rewrite superseded."},{"severity":"major","disposition":"fixed","disposition_rationale":"Resume staleness superseded."},{"severity":"major","disposition":"fixed","disposition_rationale":"DONE bars old-anchor edits."},{"severity":"major","disposition":"fixed","disposition_rationale":"Offline anchor scenarios."},{"severity":"major","disposition":"fixed","disposition_rationale":"Four writers named."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Re-check text added."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Issue id from chain-head."},{"severity":"minor","disposition":"fixed","disposition_rationale":"settle-review lock named."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Docs added to DONE."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Operator count reworded."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Pointer is not a Punt."},{"severity":"minor","disposition":"fixed","disposition_rationale":"AcceptanceRead in both."},{"severity":"blocker","disposition":"fixed","disposition_rationale":"New-run re-review; automation never accepts."},{"severity":"major","disposition":"fixed","disposition_rationale":"Collated severity judged."},{"severity":"major","disposition":"fixed","disposition_rationale":"Dialogue recorder checks first."},{"severity":"minor","disposition":"fixed","disposition_rationale":"No-severity risk counted."},{"severity":"minor","disposition":"fixed","disposition_rationale":"No stamp when attended."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Rosters fixed."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Forgery stated; fix-instead case fixed."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Acceptor facts fixed."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Branch, ids, rows added."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Citations fixed."},{"severity":"major","disposition":"fixed","disposition_rationale":"Severity is string | null."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Refusal prefix corrected."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Missing checkout covered."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Path guard, schema added."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Stamp source stated."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Cap equals escalation set."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Moved lines fixed."},{"severity":"major","disposition":"fixed","disposition_rationale":"1613: option, both modes."},{"severity":"major","disposition":"fixed","disposition_rationale":"Judge change shared."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Tests DONE updated."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Merged work became checks."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Default skill named."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Covered seams named."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Counts rechecked."},{"severity":"blocker","disposition":"fixed","disposition_rationale":"Blocker direction fixed."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Start checks split."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Unaffected tests left out of DONE."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Refusal after collation."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Redaction must replay."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Default reads explained."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Lines moved by 1671 fixed."},{"severity":"minor","disposition":"fixed","disposition_rationale":"1671 totals updated."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Checklists added."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Scenarios split."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Sanitised; ids kept."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Rulings redacted."},{"severity":"major","disposition":"fixed","disposition_rationale":"Lowered ratings left to FAFF-1514."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Round 3: merge or close older anchors first."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Self-check: three wording fixes and a citation."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Revision note names no bare ID."},{"severity":"minor","disposition":"fixed","disposition_rationale":"FAFF-1514 described as widened."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Step names the operator."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Pointer names the recommendation."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Operator's words at both tags."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Same-finding wording."},{"severity":"major","disposition":"fixed","disposition_rationale":"Step covers unsettled findings."},{"severity":"major","disposition":"fixed","disposition_rationale":"Own pull request's review constrained."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Constraint names this ticket's pull request."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Answer quoted exactly."},{"severity":"major","disposition":"fixed","disposition_rationale":"Installed faff updated after the merge."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Judge-admitted pass named in the constraint."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Pointer names the subsection."}]}
```
