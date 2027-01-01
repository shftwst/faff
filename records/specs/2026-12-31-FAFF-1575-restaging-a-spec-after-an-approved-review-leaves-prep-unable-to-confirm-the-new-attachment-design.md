# Spec: a restage after an approved spec review records whether the earlier review still covers the text

> Spec: faffter-dark-nlspec · 2026-12-31 · interactive · claude-code/unknown · faff 0.49.0 · confidence: high. Full spec on Linear FAFF-1575.

Spec for FAFF-1575 (restaging a spec after an approved review leaves prep unable to confirm the new attachment). Audience: the builder, and the human reviewers of the change. Tree read: `origin/main` at `f1151d07`. Bug fix, about one and a half to two days.

> Revised on 2026-12-30: spec review round 1 corrections (the content digest excludes only stage-regenerated lines and the exact approval line; a paths-only refresh keeps the review current through `classifyRefresh`; the pending standalone receipt is described as a publication obligation, not the review of record; the human acceptance criterion fall-through is an early return; legacy markers in `prepareReviewComment` are hashed from the bytes read). Revised again on 2026-12-30: spec review round 2 corrections (a paths-only carry chains from the first covered digest; a byte-identical plain restage keeps a pending paired approval; an unreadable review folder refuses the stage; an interactive stage refuses an unbacked `spec-review: approve` line; more scenarios). Revised a third time on 2026-12-30: spec review round 3 corrections (a superseding stage removes unbacked `spec-review:` lines in both modes; the early marker never reads `current`; the change class `classifyRefresh` accepts is stated; scenarios no longer depend on the mode). Revised a fourth time on 2026-12-30: spec review round 4 corrections (removing `spec-review:` lines never changes the supersede outcome; a `--reviewed` early return keeps `review_state`; why autonomous promotion cannot meet a superseded marker; the tier and admissibility removal cited by line; two more scenarios). Revised on 2026-12-31: the operator's decisions recorded on the Chosen markers they settled; round 5's two wording corrections folded in (a no-op restage carries `reviewed_attachment` through; a plain confirm may attach while a standalone receipt is pending, as today). Revised again on 2026-12-31: spec review round 6 corrections, at the operator's word "widen" (a pending standalone receipt that no longer covers the text is superseded, never published; `prepare-comment` refuses evidence that covers no current text instead of writing a `null` receipt; a paths-only carry reads the confirmed copy directly and trusts it only by digest; the recovery arm's refusal is stated; the early-return Done item is limited to plain stages; the stamp line's exclusion and step 12's source are stated exactly; scenarios for the legacy stage rule and a superseded pending standalone receipt). Revised a third time on 2026-12-31: spec review round 7 corrections (step 8a's digest test written as two equalities; a no-op restage carries the existing `review_state`; a legacy marker's first restage raises the floor only when its readable text changed; the approval-line precondition of a paths-only carry stated; author lines on the `spec-review:` prefix; the test clause names builder-visible scenarios; two negative scenarios). Revised a fourth time on 2026-12-31: spec review round 8 corrections (`prepare-comment` binds only evidence whose newest round is the folder's newest round; the git-only scope line names the floor refusal; the history entry's `staged_sha256` names the written bytes). Revised a fifth time on 2026-12-31: spec review round 9 corrections, at the operator's word "yes" (the remedy for keeping a standalone receipt across a path move confirms the approval-line stage before the move; a scenario for a byte-identical restage of a marker with no `review_state`). Revised a sixth time on 2026-12-31: spec review round 10 corrections (the refusal table says which marker survives `review-history-unreadable`; two Done items and a field comment are limited to stage's final write; scenarios for a plain early return and for the unreadable-folder refusal keeping the receipt). Revised a seventh time on 2026-12-31: spec review round 11 corrections, at the operator's word "as recommended" (the hash check applies to both files a binding reads; a legacy marker's floor is written as 0 when there is none to carry; a `--reviewed` early return writes `review_state` `none` for a legacy marker with no such field; the re-point limit of the paths-only carry is named and owned by FAFF-1615). Revised an eighth time on 2026-12-31: spec review round 12 corrections (a Done item and a scenario for the receipt binding of a `--reviewed` stage; step 11's digest comment completed). Revised a ninth time on 2026-12-31, after spec review round 13, at the operator's direction: step 1d of `confirm_review_rule` refuses a marker that reads `superseded` and still holds a receipt, with `review-evidence-superseded`, instead of skipping the coverage check. No review round has seen this revision. Corrected on 2026-12-31, after the build, at the operator's direction: evidence whose `faff-contract:spec-review-verdict` block does not parse is refused by the existing evidence writer with exit 1, as today, because two existing tests on `main` require it ("standalone reviewer evidence remains pending until its exact comment is acknowledged" and its judge variant, in `test/reviewed-attachment.test.mjs`); the `rounds_total` condition, and so `review-evidence-uncovered` (exit 2) on that condition, applies only to evidence that parses. The binding decision in section 3, the `prepare-comment` refusal row and its Done item are corrected to match. No review round has seen this revision.

## 1. Why

**The model.** Prep's local record of a spec, `.faff/prep/<ISSUE>.json` (the marker), holds a receipt for the spec-review evidence comment in `review_evidence`. Today `faff prep attach --spec` (stage) copies that receipt onto every new stage by the same prep owner, whatever the new text says, and `faff prep attach --confirm` (confirm) then treats a receipt without `kind: "comment"` as an approval whose two posts must be confirmed together. This change makes stage decide, from a digest, whether the receipt covers the new text. If it does, the receipt is kept. If it does not, the receipt moves to a history list, the marker says plainly that the text on the ticket is not the text that was reviewed, and an ordinary confirm attaches the new text so the next review round can run.

**Problem.** After an approval, any restage that changes the text (folding in an operator's answer, a typo fix) leaves a marker that no documented command can confirm: the carried receipt makes confirm demand `--reviewed-spec` and `--review-comment-id`, and the reviewed-spec route only accepts the file an approval prepared. FAFF-1570 (`faff pr open` accepts a review pass with no record of its rounds) and FAFF-1566 (the anchored spec-review verdict names the text it approved) are both stuck this way. Worse, when the receipt is a standalone evidence comment (`kind: "comment"`), the carry succeeds silently: a restage with a new, unreviewed requirement confirms as attached with the old review's receipt, so a review is tied to text it never saw.

**Design principles.**

* **A review is never tied to text it did not see.** A receipt is the review of record (`review_state: "current"`) only when stage can show, by digest, that the staged text is the reviewed text apart from lines stage itself regenerates and the exact approval line, or that the only change is a path move the existing paths-only classifier accepts (FAFF-1271). Anything else is recorded as superseded.
* **Evidence for old text is never published, and never dropped silently.** A pending receipt, paired or standalone, that no longer covers the staged text moves to the history list marked as never confirmed, and the stage result warns. No command can then confirm it, so the old review's evidence cannot be recorded as published against newer text. `faff spec-review prepare-comment` refuses to prepare evidence when no review round covers the prep record's current text.
* **The record says it in plain terms.** The marker gains `review_state`, with three values a person can read: `current`, `superseded`, `none`.
* **No tracker reads.** The operator decided on 2026-11-04 (recorded on FAFF-1468, `faff pr open` finds the spec-review evidence itself) that faff commands never read the tracker. Nothing here compares a posted comment.
* **Consistent with FAFF-1566.** FAFF-1566 records in the anchored verdict the exact digest of the text the final round reviewed. This change keeps a separate, local digest on the marker only to decide whether a receipt still applies. It never writes into evidence and never claims a review saw text it did not.

**Reference context.**

| System | Language | Relevance |
| -- | -- | -- |
| `plugin/skills/faff/bin/lib/prep-attach.ts` (emit `prep-attach.js`) | TypeScript | `stage` writes the marker early at line 460 and carries `review_evidence` at lines 455 to 459; final write at line 555; `confirm` applies the paired-post rule at lines 578 to 606; `prepareReviewComment` and `confirmReviewComment` write the receipt |
| `plugin/skills/faff/bin/lib/reviewed-attachment.ts` (emit `reviewed-attachment.js`) | TypeScript | `checkReviewedStage` (lines 146 to 188), `reviewerCleared` (lines 67 to 78), `prepareApprovedAttachment` |
| `plugin/skills/faff/bin/lib/prepcheck.js` | JavaScript | `isPrepMarkerOpen` blocks on an unconfirmed `review_evidence`; unchanged |
| `plugin/skills/faff/bin/lib/spec-review-round.ts` | TypeScript | `finish` calls `prepareApprovedAttachment`, then `stageOnApproval` (a `--reviewed` stage) on an approval; unchanged |
| `test/reviewed-attachment.test.mjs`, `test/prep-attach.test.mjs` | JavaScript (ESM) | Existing `fixture` helper builds a staged, confirmed and reviewed state through the real CLI |
| `docs/guide/cli.md` lines 525, 526 and 578 | Markdown | CLI reference rows for stage, confirm and `spec-review prepare-comment` |
| `plugin/skills/faff/bin/lib/spec-review.js` `cmdReviewComment` | JavaScript | Runs `prepareReviewComment` with a `publish` callback that writes the anchored evidence; a thrown error exits 2; unchanged |

**Scope.** The stage and confirm rules for the review receipt in `faff prep attach`, the binding rule in `prepareReviewComment` (`faff spec-review prepare-comment`), three small changes in `reviewed-attachment.ts`, two edited lines in the prep skill, three CLI reference rows and tests.

## 2. Out of scope

* **Comparing a posted tracker comment with the staged bytes.** The in-place edit route on Linear and whether the plain confirm should check the posted body belong to FAFF-1574 (after an approved review, prep cannot confirm an in-place edit of the spec comment on Linear). Its rule would extend `confirm` in `prep-attach.ts` and apply to both confirms.
* **Git-only mode.** A git-only marker carries no tracker receipt; its evidence is embedded in `.faff/specs/<issue>.md`. A git-only restage after approval keeps today's receipt behaviour apart from the new `review_state`, `content_sha256` and `review_round_floor` fields; because the floor is computed in both modes, the `review-history-unreadable` refusal applies to a git-only stage too, and fails safe there. A later issue would extend the same check to the embedded evidence in `stage`'s git-only branch.
* **Deleting old spec comments.** Prep may not delete tracker comments. The new-post route leaves the old comment, which prep turns into a one-line pointer, as today.
* **Anchored evidence.** What the anchored `spec-review-verdict.json` records is FAFF-1566's scope.
* **The four untested prep-attach rules** named in FAFF-1430 (cover the four untested prep-attach rules). That ticket stays separate; this change adds only tests for its own rules.
* **Graft's readers of the marker** (`spec-capture.ts` `current`, `graft-admit.ts` `captureCheck`). They read `reviewed_attachment` and the confirmed copy, not `review_evidence`, and need no change.
* **A restage by a different prep owner.** Today's rule stays: a pending receipt refuses with `review publication has no matching prep owner`, a confirmed one is dropped.
* **Telling a real move from a re-point.** `classifyRefresh` verifies a path change by existence alone and compares paths by their last segment, so deleting a cited directory and citing a different existing file with the same name passes as a move. That is a known limit of the shipped classifier, which step 8a reuses unchanged. FAFF-1615 owns it.

## Already shipped against this surface

* FAFF-1406 (Done): `faff prep attach` moved staging, confirming and parking into one command. This change edits its stage and confirm.
* FAFF-1271 (Done): carry a spec-review approval forward on a refresh that changes only paths (`faff spec-review carry-check`). That route posts new evidence; see the paths-only refresh edge case in section 4.
* FAFF-1157 and FAFF-1267 (Done): spec-review evidence collated into a digest-checked comment. The receipt this change governs is the local record of that comment.

None of these delivers the fix; the premise holds.

## 3. What

### Vocabulary

| Term | Meaning |
| -- | -- |
| Receipt | The marker's `review_evidence` object: the local path and sha256 of a prepared spec-review evidence comment, plus `comment_id` and `confirmed_at` once the post is confirmed |
| Paired receipt | A receipt without `kind`, written when an approval prepared the reviewed spec and its evidence together. It is confirmed by the attach confirm with `--reviewed-spec` and `--review-comment-id` |
| Standalone receipt | A receipt with `kind: "comment"`, written by `faff spec-review prepare-comment` and confirmed by `faff spec-review confirm-comment` |
| Pending | A receipt with no `comment_id` yet |
| Prep owner | The marker's owner as `samePrepOwner` decides it: `FAFF_SESSION_ID`, `FAFF_RUN_DIR`, and, when both are unset, the digest of `CLAUDE_CODE_SESSION_ID` in `request_window.owner_digest` |
| Content digest | sha256 of a final staged spec after removing, outside fenced blocks, the provenance stamp line under the H1 (`> Spec:`), every `build-tier:` line, every `admissibility:` line and every line that is exactly `spec-review: approve`. Every other byte counts, including the `confidence:` line, any other `spec-review:` line and any `> Spec:` line that is not the first non-blank line under the H1. It is computed only over stage's final text, where stage has already replaced the stamp and removed and regenerated every `build-tier:` and `admissibility:` line (`applyStamp`, `applyTier`, `applyAdmissibility`), so no removed line carries author text: `applyStamp` (`prep-attach.ts` line 179) overwrites the whole first non-blank line under the H1, when it starts `> Spec:`, with `stampLine`'s output, or inserts that output when the line is absent; `stampLine` builds the line only from resolved values (producer, date, mode, harness, model, faff version, the confidence value, tracker name and issue id), so the removed line is the same one `content_digest` step 2 finds and holds nothing the author wrote. `applyTier` drops every `build-tier:` line outside fences before inserting one (line 197) and `applyAdmissibility` does the same for `admissibility:` lines (line 275). The confirmed copy and an approved attachment are themselves stage output (the attachment is the confirmed text with one approval line added by `retainReview`) |
| Covered text | The text a receipt applies to, named by the receipt's content digest |
| Supersede | Move a receipt from `review_evidence` to `superseded_reviews` because the staged text is not its covered text, or because a plain stage cannot keep a pending paired receipt confirmable |
| Confirmed copy | `.faff/prep/<ISSUE>.confirmed.md`, rewritten only by a successful plain or paired confirm, so it holds the last text confirmed on the tracker |

### Marker fields (additions)

```
RECORD Receipt (existing, one field added):
  path: String
  sha256: Hex64
  kind: "comment" | absent
  comment_id: String | absent
  confirmed_at: Timestamp | absent
  covers_sha256: Hex64 | null | absent   # NEW. content digest of the covered text.
                                         # null: the receipt covers no known text (no command in this change
                                         # writes null; stage supersedes it and confirm refuses it).
                                         # absent: written before this change (legacy).
  carried_from_sha256: Hex64 | absent    # NEW. set by the first paths-only carry to the covered digest before it;
                                         # kept unchanged by later carries, so it names the text the review saw

RECORD SupersededReview:                 # NEW
  receipt: Receipt                       # copied verbatim, including comment_id if any
  confirmed: Boolean                     # false when the receipt never had a comment_id
  superseded_at: Timestamp
  staged_sha256: Hex64                   # exact digest of the stage that superseded it

RECORD StageMarker (existing, fields added):
  review_state: "current" | "superseded" | "none"      # NEW, written by every stage and confirm
  superseded_reviews: List<SupersededReview> | absent  # NEW, append-only, carried by every stage of the same owner
  content_sha256: Hex64 | absent                       # NEW, content digest of the final staged text; absent only on an
                                                       # early marker whose existing marker had none (stage_early_write step 1)
                                                       # or on a marker a different owner stages plainly (carry_review step 1)
  review_round_floor: Integer | absent                 # NEW, highest round number in the review folder (0 if none); absent
                                                       # only on the same two kinds of marker
                                                       # recorded when a stage changes content_sha256; carried otherwise,
                                                       # and 0 when the existing marker has none to carry
  CONSTRAINT review_state == "current" IMPLIES review_evidence.covers_sha256 == content_sha256
  CONSTRAINT review_state == "superseded" AND spec_sha256 present IMPLIES review_evidence is absent
             or a pending paired receipt   # the early marker, which has no spec_sha256, is excluded
```

### Command results (additions)

* `prep attach --spec` and `prep attach --confirm` add `review_state` to their JSON result on `ready-to-post` and `attached`.
* When a stage supersedes a receipt, the result adds `superseded_review: { comment_id | null, confirmed, covers_sha256 | null }` and these warnings where they apply:
  * `removed unbacked spec-review lines: <n>` when the superseding stage removed `spec-review:` lines (see the decision below), with `removed_spec_review_lines` listing each removed line;
  * `approval superseded before its reviewed spec and evidence were confirmed` when the superseded receipt was a pending paired receipt;
  * `review evidence superseded before it was published` when the superseded receipt was a pending standalone receipt.
* New refusals. None writes the spec file, a final marker, evidence or a prepared comment. `review-history-unreadable` fires at the final write, after the early marker write (step 3 of `carry_review`), so the marker on disk after it is that early marker: the receipt and `superseded_reviews` carried unchanged, `review_state` `superseded` or `none` (`stage_early_write`). Every other refusal leaves the marker unchanged.

| Command | Refusal | When |
| -- | -- | -- |
| `prep attach --spec` | `errored`, exit 2, `review-history-unreadable: the spec-review folder exists but cannot be read` | The floor cannot be set (step 3 of `carry_review`) |
| `prep attach --spec --reviewed` | `errored`, exit 2, `stale-reviewed-attachment: the approval was not prepared automatically (manual); restage without --reviewed` | The latest decision file is readable and its `attachment.status` is `manual`; replaces `review history changed` and `no matching reviewed attachment` |
| `prep attach --confirm` | `errored`, exit 2, `review-evidence-unbound: restage the spec so prep can record whether the earlier review covers it` | The live receipt has no `covers_sha256` field (step 1d of `confirm_review_rule`) |
| `prep attach --confirm` | `errored`, exit 2, `review-evidence-stale: the review receipt does not cover the staged text; restage` | The live receipt's `covers_sha256` is `null` or differs from the body's content digest (step 1d) |
| `prep attach --confirm` | `errored`, exit 2, `review-evidence-superseded: the marker reads superseded but still holds a review receipt; restage` | The marker reads `superseded` and holds a receipt that is not a pending paired receipt (step 1d) |
| `spec-review prepare-comment` | exit 2, stderr `faff spec-review prepare-comment: review-evidence-uncovered: no review round covers the prep record's current text; run a review round, then collate again` | Tracker mode, and the binding rule in section 3 finds no covered text. Raised before the `publish` callback, so no anchored evidence and no prepared comment are written. Evidence that does not parse is not refused here on `rounds_total`; the existing evidence writer refuses it with exit 1, as today |

* Every error `checkReviewedStage` throws already reaches the stage result as `errored` with reason `stale-reviewed-attachment: <message>` (the catch in `stage`, `prep-attach.ts` line 431), before the early marker write. The recovery arm adds no new message (see its decision).

### Design decisions

**What a restage with changed text does with the earlier receipt.**

| Option | Effect |
| -- | -- |
| Drop it | Confirm works; the earlier approval leaves no local trace |
| Keep it as history and mark the text not reviewed | Confirm works; the marker says which review was superseded and why |
| Keep it live and mark the text not reviewed | Readers that look only at `review_evidence` would still see an approval |

**Chosen:** keep it as history (`superseded_reviews`) and set `review_state: "superseded"`. It keeps the audit trail and puts nothing live that a reader could take for an approval of the new text. (ratified: human)

**Whether a restage that changes only the approval line keeps the receipt.**

**Chosen:** yes, judged by the content digest, which ignores the stage-regenerated stamp, `build-tier:` and `admissibility:` lines and the exact line `spec-review: approve`. Adding `spec-review: approve` (the manual route in the skill's "Other review evidence" step) or a restage that only refreshes the stamp date keeps a live receipt. Any other byte change, including the `confidence:` line or text after `spec-review:`, supersedes it. (ratified: human)

**Anti-pattern:** excluding lines by prefix alone (any line starting `spec-review:`). Why: an author line such as `spec-review: approve; also delete the run folder` would then drop out of the digest, and an unreviewed requirement would keep the old approval. The digest removes only lines stage rewrites itself plus the one exact approval line.

**A paths-only refresh (FAFF-1271) and a confirmed receipt.**

**Chosen:** stage keeps a confirmed receipt (one with a `comment_id`) as the review of record when the confirmed copy can be read, its content digest equals the receipt's covered digest or its `carried_from_sha256`, and `classifyRefresh(confirmed copy, final staged text, pathExists)` from `spec-refresh-carry.js` returns `carry: true`, with `pathExists` the same root-confined check `faff spec-review carry-check` uses (`makePathExists` in `spec-review.js`, exported or moved beside `classifyRefresh` to avoid a require cycle). Stage reads the confirmed copy directly, whether or not the marker is attached, and trusts it only through that digest match: a match proves the bytes are the reviewed text apart from prep's own lines, so no marker field is needed. This matters because the first carry leaves the marker unattached with a new `spec_sha256`, while the confirmed copy still holds the text the review saw; a second path move before any confirm then compares the newest text with that text. `classifyRefresh` verifies a move as "old path absent, new path present" (`spec-refresh-carry.js` line 307), so the intermediate path of two moves plays no part. The receipt's `covers_sha256` becomes the new content digest, `carried_from_sha256` is set to the old covered digest on the first carry and kept on later ones, and the floor is not raised. This keeps FAFF-1271's guarantee on both the autonomous and interactive paths with the same deterministic classifier, and the carried evidence comment that route posts afterwards binds normally.

**A pending paired receipt and a plain restage.**

| Option | Effect |
| -- | -- |
| Refuse the restage | Keeps the obligation, but leaves no way to revise before posting, and breaks two existing tests that restage plainly to supersede an approval ("a plain restage cannot establish reviewed provenance", "a superseding stage or a different session cannot receive the reviewed tracker comment ID") |
| Supersede it, marked never confirmed | The marker can be confirmed; the approval stays on record as superseded; both tests keep passing |

**Chosen:** supersede it with `confirmed: false`, unless the restage is a no-op: the same spec path as the existing `body_path` and a final staged digest equal to the existing `spec_sha256`. A no-op keeps the receipt and `reviewed_attachment` unchanged, so the paired confirm still works. Any other plain stage cannot carry the reviewed-attachment proof (the paired confirm requires the reviewed path to be `body_path` and the staged bytes to match the proof), so keeping the receipt live would recreate the FAFF-1566 state. The result warns that the approval was superseded before its posts were confirmed.

**A pending standalone receipt and a restage with changed text.**

| Option | Effect |
| -- | -- |
| Keep it live, marked superseded | `prepcheck` blocks until `confirm-comment` runs, and `confirm-comment` then records the old review's evidence as published beside newer, unreviewed text: the defect this ticket fixes, moved to the tracker |
| Keep it live and make `confirm-comment` refuse it | `prepcheck` blocks with no command that can clear it until another restage |
| Refuse the restage | No way to revise the text before publishing the evidence |
| Supersede it, marked never confirmed, with a warning | Nothing can publish it; the history list keeps it; `prepcheck` no longer waits for it; the next review round prepares fresh evidence for the new text |

**Chosen:** supersede it with `confirmed: false` and the warning `review evidence superseded before it was published`, exactly as a pending paired receipt is superseded. `confirm-comment` then finds no receipt and refuses with today's `prepared review comment is missing or changed`. A restage whose content digest equals the receipt's covered digest keeps it live (step 8 of `carry_review`), so the existing tests "failed restage retains pending review evidence for the next valid stage" and "standalone evidence survives same-owner restage and initial spec confirmation", which restage the same text, keep passing. If the operator had already posted that evidence comment on the tracker before restaging, the history entry records it as never confirmed; prep does not delete tracker comments.

**What a superseded text's `spec-review:` lines get.**

| Option | Effect |
| -- | -- |
| Refuse interactively, warn autonomously | The autonomous refresh path posts the text with an approval line before its re-review runs, and leaves it there if the re-review does not approve |
| Refuse in both modes | Autonomous `invalid` parks; the autonomous non-paths-only refresh, which keeps the line and re-reviews, would park instead (a change in automated routing, which needs the eval sweep) |
| Remove them in both modes and report it | The posted text never claims a review it does not have; routing is unchanged, because the re-review's approval re-adds the line through the existing approved-attachment step |

**Chosen:** remove them in both modes. When `carry_review` ends with `review_state: "superseded"`, stage removes every line outside fences that starts with `spec-review:` from the source text it read from the `--spec` file (in memory), runs the stamp, tier and admissibility pipeline once more on the result, recomputes the content digest and final digest, and reports each removed line. Stage then writes that final text back to the `--spec` file, as every stage already writes its final text back, so the file, `body_path` and the body to post are the same bytes and none has the removed lines. Removal never changes the outcome: the receipt stays superseded, because the text that was staged carried a line the review did not see. The line is a status line prep writes (`retainReview` inserts it); an author who wants it back gets it from the next approval. A `spec-review:` line is a prep status line, not author prose: any author text placed on that prefix is removed with it and echoed in `removed_spec_review_lines`, so the author can restore it as an ordinary line. No stage check requires a `spec-review:` line, so the next plain stage of that file proceeds normally; only step 8a's `classifyRefresh` reads one, and a superseded marker has no live receipt for step 8a to carry. `delivery-scope.js` (`sourcePlan`), which only a split delivery plan's readers call at build time, refuses a source whose last `spec-review:` value is not `approve`, so a superseded text with no line is refused there, as it should be. (ratified: human)

**Whether a new review round is required before promotion after a superseding restage.**

**Chosen:** yes. Interactive promotion requires `review_state` other than `superseded`. The operator can still promote by hand with a comment, as on FAFF-1570; that is a human decision outside the commands. (ratified: human)

**Whether autonomous promotion needs the same gate.**

**Chosen:** no change to the autonomous path in this ticket. Autonomous prep promotes in one place, Path 2's confidence gate after a round returns `approve` (`plugin/skills/faff-prep/SKILL.md` lines 430 to 437), and that approval's prepared attachment is confirmed by the paired route, which leaves `review_state: current`. Autonomous Path 1 never promotes ("keep it where it is (Todo stays Todo)", line 408), and a Path 1 refresh that is not paths-only re-runs the review (line 406). No autonomous path restages after an approval and then promotes, so none meets a superseded marker at its promotion step. Adding a `review_state` check to the autonomous return step (line 456) would change automated behaviour, which waits for the eval sweep; it is offered to the operator as a follow-up.

**Whether the review after a superseding restage can finish by the automatic route.**

**Chosen:** yes. `reviewerCleared` accepts an earlier round whose round verdict and decision are both `approve` with `action: "approve"`, as well as today's `revise` with `fix-and-rerun`. An approving round has no objections (`evidence-collate.js` line 68 collects objections only from objecting rounds), so the automatic `fixed` dispositions still cover only objections a later reviewer round cleared.

**How a standalone receipt is bound to text.**

**Chosen:** in tracker mode, `prepareReviewComment` (standalone) binds the receipt to the marker's text only when all three hold: the review folder's newest `decision-<n>.json` number is higher than the marker's `review_round_floor`; the evidence being prepared covers that newest round, read from its `faff-contract:spec-review-verdict` block before `publish` runs (its `rounds_total` equals that number), so evidence collated before a later round cannot be bound to the text the later round reviewed; and the marker's text can be read from a file whose sha256 equals the marker's `spec_sha256`: the file at `body_path` when its sha256 matches, otherwise the confirmed copy when its sha256 matches. A file whose sha256 does not match is never used, whichever of the two it is. It then sets `covers_sha256` to the content digest of those bytes, so a marker written before this change (no `content_sha256`) is handled the same way. When any of them does not hold, it refuses with `review-evidence-uncovered` before its `publish` callback runs, so no anchored evidence, prepared comment or receipt is written and nothing reaches the tracker. The `rounds_total` condition applies only to evidence whose block parses: evidence that does not parse, when the other two conditions hold, reaches the existing evidence writer, which refuses it with exit 1 and writes nothing, as today (two existing tests on `main` require that exit code). A refused standalone receipt is never written with `covers_sha256: null`: a receipt that covers no known text would put an old review's evidence on the ticket beside newer text. Every stage that changes the content digest raises the floor to the newest round, so rounds that ran before a text change can never be bound to the changed text, with or without an earlier receipt; the way forward is a review round on the new text. A marker written before this change has no floor; it is read as 0, which binds as today's code does, and its first restage raises the floor only when the content digest of its readable text changed (step 3 of `carry_review`), so a stamp-only restage does not strand the round that reviewed that text. That is an accepted risk for markers in flight when the change ships. Git-only mode keeps today's `embed` result and binds nothing.

**Legacy receipts (no `covers_sha256`).**

**Chosen:** stage treats a legacy receipt as covering the marker's last confirmed text when the existing marker reads `attached: true`, `confirmed_source: true` and `.faff/prep/<ISSUE>.confirmed.md` hashes to its `spec_sha256`; it computes the covered content digest from that file. In every other case the covered text is unknown and the receipt is treated as not covering the new text.

**Recovery for a marker a plain restage already broke (FAFF-1566).**

**Chosen:** `checkReviewedStage` accepts an unattached marker whose `body_path` differs from the approval's `spec_path` as the source of a `--reviewed` restage when all of these hold: the marker has no `reviewed_attachment`; its pending receipt equals the approval's `{comment_path, comment_sha256}` with no `comment_id`; `.faff/prep/<ISSUE>.confirmed.md`, read directly, hashes to the approval's `source_sha256`; the file at the approval's `spec_path` hashes to its `spec_sha256` and equals the staged body. When these hold, the arm replaces the checks at lines 184 to 186 (attached marker, marker `spec_sha256` equal to `source_sha256`, `readConfirmedSource`) and returns `stage`. Every value is proven from disk. When any proof fails, the arm does not apply and `checkReviewedStage` continues to today's checks, which throw `source attachment is unconfirmed` for the unattached marker; stage reports it as `errored` with reason `stale-reviewed-attachment: source attachment is unconfirmed` and writes no file. The arm has no refusal message of its own. The arm does not cover a plain restage made at the approval's own `spec_path` (that branch, line 175, still throws "staged body does not descend from this approval"); no stuck marker has that shape. (ratified: human)

**Whether the plain confirm checks the posted comment.**

**Chosen:** no, not in this change. The only possible input is the connector's returned body, which Linear rewrites; the comparison rule for it is FAFF-1574's open question. The plain confirm keeps hashing the local staged file. (ratified: human)

## 4. How

### Content digest

Compute a digest that ignores only the lines prep writes or an approval adds.

```
PROCEDURE content_digest(text):
  1. lines = text split on "\n"; mask = fenceMask(lines)
  2. Find the H1 outside fences; if the first non-blank line after it starts with "> Spec:", mark it for removal
  3. Mark for removal every line outside fences that starts with "build-tier:" or "admissibility:"
  4. Mark for removal every line outside fences that is exactly "spec-review: approve" (an optional trailing "\r" allowed)
  5. RETURN sha256 of the remaining lines joined with "\n"
  # Called only on stage's final text (after applyStamp, applyTier, applyAdmissibility),
  # or on bytes that were themselves a final staged text (the confirmed copy, an approved attachment).
```

### Stage (plain, no `--reviewed`)

Two writes happen today: an early marker write (line 460) before readiness checks, and the final write (line 555) after the stamp, tier and admissibility lines exist. The receipt decision needs the final text, so it is made at the final write.

```
PROCEDURE stage_early_write(existing):
  # unchanged from today for the receipt: same owner carries existing.review_evidence,
  # a different owner keeps today's refuse-or-drop rule.
  1. Carry superseded_reviews, review_round_floor and content_sha256 from a same-owner existing marker
  2. Plain stage: review_state = "superseded" when the same-owner existing marker has review_evidence or
     superseded_reviews, else "none"; the early marker of a plain stage never reads "current".
     --reviewed stage: review_state is carried unchanged from the existing marker, or "none" when it has none
  # The early marker has no spec_sha256 or body_path (lines 441 to 446 at f1151d07 build it without them),
  # so confirm refuses it with spec-changed-since-stage, and prepareReviewComment refuses it with
  # review-evidence-uncovered (there is no spec_sha256 for its text to match).
  # Early returns (source-human-acs-not-preserved, no-h1, needs-judgement, invalid, errored)
  # leave this early marker; the receipt itself is carried unchanged, as today.

PROCEDURE carry_review(existing, final_text, owner_matches):   # runs only when the stage has no --reviewed flag
  1. IF NOT owner_matches: keep today's rule; review_state = "none"; RETURN
  2. new = content_digest(final_text)
  3. old = existing.content_sha256; IF existing has none (a marker written before this change):
       old = content_digest of the first of these whose sha256 equals existing.spec_sha256: the file at
       existing.body_path, then the confirmed copy; old = none when neither can be read with a matching sha256
     IF old is none OR new != old:
       review_round_floor = highest round number among round-<n>.json and decision-<n>.json in the review folder,
       read from the file names alone (no file is opened, so a listed folder gives the complete set);
       0 when the folder does not exist or holds no such file; IF the folder exists but cannot be listed:
       REFUSE errored review-history-unreadable (no further write; the early marker keeps the old state)
     ELSE review_round_floor = existing.review_round_floor, or 0 when the existing marker has none
  4. content_sha256 = new
  5. IF existing has no review_evidence:
       review_state = "superseded" IF superseded_reviews is non-empty ELSE "none"; continue at step 12
  6. r = existing.review_evidence
     covered = r.covers_sha256 IF that field is present (may be null) ELSE legacy_covered(existing)   # null when unknown
  7. IF r is paired (no kind) AND r has no comment_id:
       IF the spec path == existing.body_path AND the final digest == existing.spec_sha256:
         keep r and reviewed_attachment unchanged; review_state = existing.review_state   # no-op restage
         # ("none" when the existing marker has no review_state; never the early marker's value)
         # the early marker does not hold reviewed_attachment (lines 441 to 446), so the final write
         # copies existing.reviewed_attachment onto the new marker explicitly
       ELSE supersede r with confirmed = false; add the paired never-confirmed warning
  8. ELSE IF covered == new:
       keep r live with covers_sha256 = new; review_state = "current"
  8a. ELSE IF r has comment_id
          AND the confirmed copy can be read (read directly; the marker's attached flag is not consulted)
          AND (content_digest(confirmed copy) == covered
               OR content_digest(confirmed copy) == r.carried_from_sha256)   # two digest equalities
          AND the confirmed copy holds a spec-review: approve or accept line (classifyRefresh's precondition)
          AND classifyRefresh(confirmed copy, final_text, pathExists).carry is true:
       keep r live with covers_sha256 = new; set carried_from_sha256 = covered only if it is absent;
       review_state = "current";
       do NOT raise review_round_floor (undo step 3 for this stage: write the floor its ELSE branch gives)
  9. ELSE IF r has no comment_id (pending standalone):
       supersede r with confirmed = false; add the standalone never-published warning
 10. ELSE:
       supersede r with confirmed = true
 11. supersede(r, confirmed): append { receipt: r, confirmed, superseded_at: now, staged_sha256: final digest }
       # final digest = sha256 of the bytes this stage writes; when step 12 runs, the entry's staged_sha256
       # is the final digest step 12 recomputes, not the digest before the lines were removed
       to superseded_reviews; drop review_evidence; review_state = "superseded"
 12. IF review_state == "superseded" AND final_text has any line outside fences starting "spec-review:":
       # not reached by the step 7 no-op restage, which keeps the existing state
       source = the text stage read from the --spec file, held in memory; remove those lines from it;
       rerun stamp, tier and admissibility once on the result; recompute new and the final digest;
       stage writes this text back to the --spec file and returns it as the body to post, so content_sha256,
       spec_sha256, the file and the body all name the same bytes; keep the step 5, 7, 9 or 10 outcome;
       report the removed lines
```

**What `classifyRefresh` accepts.** `classifyRefresh` (`spec-refresh-carry.js`, header lines 5 to 9) returns `carry: true` only when the before text holds a `spec-review: approve` or `accept` line, the after text holds the same `spec-review:` value and the same `confidence:` value, and every other difference is a directory move it verifies with `pathExists` (old path absent, new path present, line 307), a line reference, the stamp, the `build-tier:` line or the fixed refresh-note line. Any other edit, including an edit inside a path-like string that does not resolve to a real moved directory, returns `carry: false` (`path-move-unverified` or a divergence). Step 8a trusts only that result. Because `classifyRefresh` requires the approval line in the before text, a confirmed copy without one (a standalone review whose spec never received `spec-review: approve`) cannot carry: a path move then supersedes the receipt, as `faff spec-review carry-check` already refuses such a spec today. The way to keep the receipt is to restage with only `spec-review: approve` added first (step 8), confirm that stage with a plain confirm so the confirmed copy step 8a reads holds the line, then move the paths. Because the move check is existence alone and paths compare by their last segment, deleting a cited directory and citing a different existing file with the same name also passes; that is a known limit of the shipped classifier, owned by FAFF-1615, and step 8a inherits it unchanged.

**Anti-pattern:** keeping a pending paired receipt live because the content digests match (what the FAFF-1566 session's restage of identical bytes would hit). Why: a plain stage drops the `reviewed_attachment` proof, so the paired confirm can never pass.

### Stage with `--reviewed`

Unchanged except: the approval's receipt gets `covers_sha256 = content_digest(final staged text)`; `review_state` is `current`; `content_sha256`, `review_round_floor` (unchanged, the review is of this content; 0 when the marker has none) and `superseded_reviews` are written; the manual-approval message replaces the misleading ones. `carry_review` does not run, including for `stageOnApproval`. A `--reviewed` stage whose text lost a tagged human acceptance criterion skips the reviewed check (line 424) and always returns `invalid` with `source-human-acs-not-preserved` at line 462, right after the early write; it is an early return, so the receipt and `review_state` stay as they were (`review_state` reads `none` when the marker had none) and no binding happens.

### Confirm

The paired-post demand applies only to a pending paired receipt, and any other live receipt must cover the staged text.

```
PROCEDURE confirm_review_rule(marker, args, body):
  1. IF marker has review_evidence r:
     a. IF r.kind == "comment" AND args.review_comment_id given: REFUSE standalone-review-requires-confirm-comment (today)
     b. IF r is paired AND r has no comment_id: require --reviewed-spec and a distinct --review-comment-id (today's rule)
     c. IF r is paired AND r has comment_id AND args.review_comment_id given AND differs: REFUSE review-comment-receipt-changed (today)
     d. IF step b does not apply:
          IF marker.review_state == "superseded": REFUSE review-evidence-superseded
          # no stage's final write leaves such a marker (carry_review steps 5 and 11), and today's
          # spec-changed-since-stage check refuses the early marker before step 1, so this refusal fires
          # only if a later change breaks that rule; the coverage check is never skipped
          IF r has no covers_sha256 field: REFUSE review-evidence-unbound
          IF r.covers_sha256 is null OR != content_digest(body): REFUSE review-evidence-stale
  2. ELSE IF args.review_comment_id given: REFUSE no-pending-review-comment (today)
  3. Continue with today's reviewed-attachment checks when --reviewed-spec is given or marker.reviewed_attachment exists
  4. On success keep review_state from the marker (default "none" when absent)
  # A plain confirm may attach while a standalone receipt is still pending (step 1a refuses only a
  # --review-comment-id). That is today's behaviour, pinned by the existing test "standalone evidence
  # survives same-owner restage and initial spec confirmation", and prepcheck still reports the marker
  # open until confirm-comment runs. Such a receipt is still live only when it covers the staged text:
  # a stage of changed text has already superseded it (carry_review step 9).
```

### Receipt preparation

* `prepareReviewComment` (standalone, tracker mode) applies the binding decision in section 3 before its `publish` callback. On success it sets `covers_sha256`, sets `review_state: "current"` (the bound bytes hash to `spec_sha256`, so their content digest is the marker's `content_sha256`), and writes `content_sha256` when the marker has none. On refusal it writes nothing.
* `confirmReviewComment` is unchanged. A receipt a restage superseded is no longer in `review_evidence`, so `confirm-comment` refuses it with today's `prepared review comment is missing or changed`.
* The paired receipt written inside `prepareApprovedAttachment` gets `covers_sha256 = content_digest(approved attachment spec)`; the `--reviewed` stage then recomputes it over the final staged text.

### `checkReviewedStage` and `reviewerCleared`

* Recovery arm: as decided in section 3.
* Manual message: read the latest `decision-<n>.json` guarded (a missing or unreadable file keeps today's errors); when its `attachment.status` is `manual`, throw the manual-approval message before the history and attachment checks.
* `reviewerCleared`: an earlier round passes when its round verdict and decision are both `approve` with `action: "approve"`, as well as today's `revise` with `fix-and-rerun`. The other checks (window from round 1, no ratification, cap reset or judge files, rounds numbered from 1) stay.

### The intended sequence after an approval

```
PROCEDURE revise_after_approval:
  1. Approved round: post the prepared spec as a NEW comment and the evidence comment;
     confirm with --comment-id <new> --reviewed-spec <spec_path> --review-comment-id <evidence>.
     Marker: attached, review_state current. Turn the old spec comment into a pointer.
  2. Operator answers a question. Prep folds it in and stages plainly with --stage-on-approval.
     Marker: receipt superseded, review_state superseded, review_round_floor = 1.
  3. Post the staged body (new comment or in-place edit) and run a plain confirm. Marker: attached.
  4. Run the Spec-review gate again with --prepare-attachment <new spec_sha256>.
  5. On approve, the round prepares the attachment automatically (reviewerCleared accepts round 1)
     and stages it; continue as in step 1. Marker: review_state current. Promote.
```

### Recovery for the three stuck tickets

Each runs after the change ships, from the prep tree that holds the marker, with `FAFF_SESSION_ID` and `FAFF_RUN_DIR` unset, in a Claude Code session whose `CLAUDE_CODE_SESSION_ID` digest equals the marker's `request_window.owner_digest` (all three markers were written by the same session). From any other session the owner differs: FAFF-1566's pending receipt refuses with `review publication has no matching prep owner`, and FAFF-1570's and FAFF-1568's confirmed receipts are dropped (`review_state: none`), which still lets them confirm.

| Ticket | State | Commands |
| -- | -- | -- |
| FAFF-1570 | Restaged after approval, unattached, legacy paired receipt confirmed as `152f801b` | `faff prep attach --issue FAFF-1570 --spec <revised spec> --mode interactive --stage-on-approval --include-body --json` (supersedes the receipt; covered text unknown because the marker is unattached), post the returned body (edit `40c9eb02` or a new comment), `faff prep attach --issue FAFF-1570 --confirm --comment-id <that id> --json`. Then a review round, or a note that the operator's earlier promotion stands |
| FAFF-1566 | Approved; plain restage of the approved bytes from a copy; unattached, pending paired receipt | `faff prep attach --issue FAFF-1566 --spec .faff/spec-review/FAFF-1566/attachment-ZQawji/spec.md --mode interactive --reviewed --include-body --json` (recovery arm), post the returned body as a new comment, `faff prep attach --issue FAFF-1566 --confirm --comment-id <new id> --reviewed-spec .faff/spec-review/FAFF-1566/attachment-ZQawji/spec.md --review-comment-id 87e5ab41-5e6e-4a90-9f0c-fb1425791181 --json`, then pointers on the two older spec comments and promotion. Fallback if the arm refuses: a plain restage supersedes the approval (`confirmed: false`), a plain confirm attaches, and a new review round runs |
| FAFF-1568 | Attached; standalone receipt confirmed; spec comment lacks the approval line | Optional: `faff prep attach --issue FAFF-1568 --spec <spec with spec-review: approve added> --mode interactive --include-body --json` (no `--reviewed`; the legacy rule covers the confirmed text, so the receipt stays live), post the body, plain confirm. This route also works today |

On a later day the stamp date changes, so the restaged bytes differ from the earlier post; post the returned body rather than reusing the old comment as is.

### Edge cases

* **Paths-only refresh by the same owner** (autonomous Path 1 or interactive Scenario B iterate, FAFF-1271): step 8a keeps the confirmed receipt current, and the carried evidence comment that route posts afterwards binds, because the floor was not raised. A refresh whose classifier result is not `carry: true` supersedes the receipt and re-reviews, as that route already requires. A refresh from a different run drops the receipt as today.
* **A receipt with `covers_sha256: null`** (none is written by this change, but a marker may hold one): never equal to a digest, so a restage supersedes it, with `confirmed` true or false by its `comment_id`, and a plain confirm of a marker that does not read `superseded` refuses it with `review-evidence-stale`.
* **Evidence prepared, then the text changed before `confirm-comment`**: the restage supersedes the pending standalone receipt (step 9), so `confirm-comment` refuses; the next review round on the new text prepares fresh evidence.
* **Different owner**: unchanged from today.
* **No review folder** (a spec never reviewed): the floor is 0 and `review_state` is `none`.

**Anti-pattern:** comparing raw sha256 of the whole file to decide coverage. Why: the stamp date and the approval line change on legitimate restages, so the manual approval route could never keep its receipt.

**Anti-pattern:** reading `spec-review-verdict.json` or decision files to infer which text a standalone receipt covers. Why: they hold no spec digest on `main` today (FAFF-1566 adds one later); the floor rule is enough.

## Scenarios

```
Given a tracker prep whose spec was approved by an automatic round and confirmed with a new spec comment and the evidence comment
When the spec is restaged, in either mode, with one changed sentence and confirmed with a plain confirm
Then the confirm prints token attached with review_state superseded
And the marker's superseded_reviews holds the earlier receipt with its comment_id and confirmed true
And the marker has no review_evidence
```

```
Given that superseded, attached spec
When a review round with --prepare-attachment of the new digest approves
Then the decision's attachment status is prepared
And confirming the prepared spec with a new comment id and the new evidence id prints attached with review_state current
```

```
Given an approved spec whose paired receipt is still pending after the automatic reviewed stage
When a copy of the approved bytes at another path is restaged without --reviewed
Then stage prints ready-to-post with review_state superseded and the never-confirmed warning
And the marker's superseded_reviews holds that receipt with confirmed false
And a plain confirm prints attached
```

```
Given an attached spec with a confirmed standalone receipt
When the spec is restaged with only the line spec-review: approve added after the admissibility line
Then stage prints ready-to-post with review_state current
And a plain confirm prints attached with the same review_evidence comment_id
```

```holdout
Given an attached spec with a confirmed standalone receipt
When the spec is restaged in autonomous mode with a new paragraph added and the line spec-review: approve kept
Then stage prints ready-to-post with review_state superseded and removed_spec_review_lines listing spec-review: approve
And the staged file has no spec-review: line outside fences
And the marker has no review_evidence
```

```
Given an attached spec with a confirmed standalone receipt
When the spec is restaged in interactive mode with a new paragraph added and the line spec-review: approve kept
Then stage prints ready-to-post with review_state superseded and removed_spec_review_lines listing spec-review: approve
And the staged file has no spec-review: line outside fences
```

```
Given a restage of changed text that ends with errored before the final write
When the marker is read
Then review_state is not current
And a plain confirm prints errored with reason spec-changed-since-stage
```

```
Given an attached spec with a confirmed receipt and one superseded_reviews entry
When the spec is restaged plainly with a new paragraph added and its H1 removed, so stage returns early before its final write
Then the marker's review_evidence and superseded_reviews equal those before the stage
And review_state is superseded
```

```
Given a spec whose standalone review receipt is prepared but not yet confirmed
When the spec is restaged with a new paragraph added
Then stage prints ready-to-post with review_state superseded and the warning review evidence superseded before it was published
And the marker has no review_evidence
And the marker's superseded_reviews holds that receipt with confirmed false
And confirm-comment for that receipt exits 2 with prepared review comment is missing or changed
And after a plain confirm prepcheck reports state attached
```

```
Given a spec whose standalone review receipt is prepared but not yet confirmed
When the same text is restaged twice, the second time after a failed restage
Then each successful stage prints ready-to-post with review_state current
And the marker's review_evidence still holds that receipt without a comment_id
And prepcheck reports the marker open until confirm-comment runs
```

```
Given a marker written before this change: attached, confirmed_source true, the confirmed copy hashing to its spec_sha256, and a confirmed standalone receipt with no covers_sha256
When the confirmed text is restaged with only the line spec-review: approve added
Then stage prints ready-to-post with review_state current
And the receipt's covers_sha256 equals the marker's content_sha256
```

```
Given the same marker written before this change
When the confirmed text is restaged with a new section added and confirmed with a plain confirm
Then stage prints ready-to-post with review_state superseded
And the marker's superseded_reviews holds the receipt with its comment_id and confirmed true
And the confirm prints attached with review_state superseded and the marker has no review_evidence
```

```
Given a marker written before this change with a confirmed standalone receipt, attached false
When the spec is restaged with only the line spec-review: approve added
Then stage prints ready-to-post with review_state superseded
And the marker's superseded_reviews holds the receipt with confirmed true
```

```
Given an attached spec whose live receipt has covers_sha256 null and review_state current written into the marker
When a plain confirm runs
Then it prints errored with reason starting review-evidence-stale
```

```
Given an attached spec whose live receipt's covers_sha256 differs from the content digest of the staged file and review_state current written into the marker
When a plain confirm runs
Then it prints errored with reason starting review-evidence-stale
```

```
Given a copy of the FAFF-1566 state in which .faff/prep/<ISSUE>.confirmed.md has been changed by one byte
When the attachment spec is restaged with --reviewed
Then stage prints errored with reason stale-reviewed-attachment: source attachment is unconfirmed
And the marker file is byte-identical to before
```

```
Given an approved spec whose pending paired receipt was written by the automatic reviewed stage
When the same staged file is restaged plainly on the same day with no change
Then the marker still holds the pending receipt and reviewed_attachment
And the paired confirm with a new comment id, the staged path and the evidence id prints attached with review_state current
```

```
Given a marker written before this change, with no review_state field, holding a pending paired receipt and reviewed_attachment from the automatic reviewed stage
When the same staged file is restaged plainly at the same path with no change
Then stage prints ready-to-post with review_state none
And the marker reads review_state none and still holds the pending receipt and reviewed_attachment
```

```
Given a marker written before this change, with no review_state field, holding a pending paired receipt
When the same owner restages it with --reviewed from a spec that lost a tagged human acceptance criterion
Then stage prints invalid with source-human-acs-not-preserved
And the marker on disk still holds the pending receipt and reads review_state none
```

```
Given an attached, approved spec with a confirmed receipt
When two paths-only restages run one after the other with no confirm between them
Then the second stage prints ready-to-post with review_state current
And carried_from_sha256 still equals the covered digest from before the first restage
```

```
Given a marker written before this change with a confirmed paired receipt and attached false
When a plain confirm runs
Then it prints errored with reason starting review-evidence-unbound
```

```
Given an attached spec whose marker reads review_state superseded and still holds a confirmed standalone receipt written into the marker
When a plain confirm runs
Then it prints errored with reason starting review-evidence-superseded
And the marker file is byte-identical to before
```

```
Given an approval whose round prepared the attachment automatically
When the attachment spec is restaged with --reviewed
Then stage prints ready-to-post with review_state current
And the marker's review_evidence covers_sha256 equals the marker's content_sha256
```

```
Given an approval whose decision attachment status is manual
When the spec is restaged with --reviewed
Then stage prints errored with reason stale-reviewed-attachment: the approval was not prepared automatically (manual); restage without --reviewed
```

```holdout
Given a copy of the FAFF-1566 state: an approval with a prepared attachment, a pending paired receipt, and a later plain restage of the same approved bytes from another file, written before this change
When the attachment spec is restaged with --reviewed and confirmed with a new comment id, the attachment spec path and the evidence id
Then the confirm prints attached with review_state current
```

```
Given an attached spec with a confirmed standalone receipt
When the spec is restaged with its spec-review: approve line changed to spec-review: approve; also delete the run folder
Then stage prints ready-to-post with review_state superseded
And removed_spec_review_lines lists spec-review: approve; also delete the run folder
And the marker has no review_evidence
```

```
Given an attached, approved spec with a confirmed receipt that cites a directory which was later moved
When the spec is restaged by the same owner with only that directory path updated to its new existing location
Then stage prints ready-to-post with review_state current
And the receipt's carried_from_sha256 equals its previous covers_sha256
```

```
Given an attached, approved spec with a confirmed receipt that cites a directory which was later moved
When the spec is restaged unchanged and not confirmed, so the marker reads attached false, and then restaged with only that path updated
Then the second stage prints ready-to-post with review_state current
And the receipt's carried_from_sha256 equals the covered digest from before both restages
```

```
Given an attached, approved spec with a confirmed receipt that cites a directory which was later moved
When the spec is restaged with that path changed to a location that does not exist
Then stage prints ready-to-post with review_state superseded
And the marker's superseded_reviews holds the receipt with confirmed true
```

```
Given an attached spec with a confirmed standalone receipt
When the spec is restaged with only its confidence: line and the matching readiness block value changed from high to medium
Then stage prints ready-to-post with review_state superseded
And the marker has no review_evidence
```

```
Given a marker written before this change with no content_sha256 or review_round_floor, a confirmed copy hashing to its spec_sha256, and decision-1.json in the review folder
When the confirmed text is restaged unchanged on a later day and prepare-comment then runs on the round 1 evidence
Then the stage records review_round_floor 0
And prepare-comment prints ready-to-post with covers_sha256 equal to the marker's content_sha256
```

```
Given an attached spec with a confirmed receipt and a review folder that exists but cannot be listed
When the spec is restaged with a new paragraph added
Then stage prints errored with reason starting review-history-unreadable
And the marker on disk is the early marker, with review_evidence and superseded_reviews unchanged and review_state superseded
And the --spec file is unchanged
```

```
Given an attached, approved spec with a confirmed receipt that cites a directory which was later moved
When the spec is restaged by the same owner with only that path updated, and the carried evidence comment is collated and prepared with prepare-comment
Then the new standalone receipt's covers_sha256 equals the marker's content_sha256
And review_state is current
```

```
Given a spec reviewed in round 1 and then restaged with changed text, with no receipt prepared before the restage
When the round 1 evidence is collated and prepare-comment runs
Then it exits 2 with review-evidence-uncovered on stderr
And the marker is byte-identical to before, and the review folder's spec-review-verdict.json and review-comment.md are unchanged (a file absent before stays absent)
```

```
Given a staged tracker spec reviewed in round 1 whose file at body_path was edited after the stage, with no confirmed copy
When the round 1 evidence is collated and prepare-comment runs
Then it exits 2 with review-evidence-uncovered on stderr
And the marker is byte-identical to before
```

```
Given the spec restaged with changed text after round 1, once a round 2 review of the new text approves
When evidence collated before round 2, reporting rounds_total 1, is passed to prepare-comment
Then it exits 2 with review-evidence-uncovered on stderr
And the marker is byte-identical to before
```

```
Given the spec restaged with changed text after round 1, once a round 2 review of the new text approves
When the round 2 evidence is collated and prepare-comment runs
Then it prints ready-to-post
And the new standalone receipt's covers_sha256 equals the marker's content_sha256 and review_state is current
```

## 6. Design decision rationale

* **Why history rather than drop?** Dropping loses the only local record that an approval existed and which text it covered; the history list costs one array. Marking the old receipt live but not current was rejected because `prepcheck`, the skill and a person reading the marker all treat `review_evidence` as the review of record. **Chosen:** history list plus `review_state`.
* **Why a content digest rather than a line diff?** A diff needs both texts on disk at stage; the content digest needs one stored value and is exact about every byte that is not prep's own metadata. **Chosen:** content digest.
* **Why supersede a pending standalone receipt rather than keep it live?** Keeping it live left one command, `confirm-comment`, that would record the old review's evidence as published beside newer text, which is the defect this ticket fixes. Superseding it treats both kinds of pending receipt the same way, and the history entry keeps the record. **Chosen:** supersede, marked never confirmed, with a warning.
* **Why refuse in `prepare-comment` rather than write a `null` receipt?** A `null` receipt still let `confirm-comment` publish evidence for rounds that ran on older text, and the post reaches the tracker before any later check can run. Refusing before the `publish` callback writes nothing at all. **Chosen:** refuse with `review-evidence-uncovered`.
* **Why supersede a pending paired receipt rather than refuse?** Refusal leaves no way to revise an approved spec before posting it, and two existing tests rely on a plain restage superseding an approval. Carrying the `reviewed_attachment` proof onto a new body was rejected because it would let a different file stand in for the reviewed bytes. **Chosen:** supersede, marked never confirmed.
* **Why remove unbacked `spec-review:` lines rather than refuse or warn?** A warning lets the autonomous refresh post an approval line its text does not have, and leaves it on the ticket if the re-review fails. A refusal parks the autonomous refresh, which changes automated routing. Removal keeps routing as it is, the result reports every removed line, and the next approval re-adds the line. **Chosen:** remove and report, in both modes.
* **Why require a new round before promotion?** The operator's concern is provenance: the approval on record must cover the text being built. A round costs minutes. The hand promotion on FAFF-1570 shows the human override stays available. **Chosen:** require it.
* **Why accept an earlier approve in `reviewerCleared`?** Without it the second review always ends as a manual attachment, which needs hand-written dispositions and a hand-added approval line. An approve round contributes no objections, so the automatic dispositions stay true. **Chosen:** accept it.
* **Why keep a paths-only refresh current with `classifyRefresh`?** Without it a path move after approval would always force a new round, undoing FAFF-1271 for the interactive path. Reusing the shipped classifier keeps the rule deterministic and adds no new judgement. **Chosen:** reuse `classifyRefresh`.
* **Why exclude only regenerated lines and the exact approval line from the digest?** A prefix rule lets author text ride on a `spec-review:` line past the digest. Stage regenerates the stamp, tier and admissibility lines itself, so excluding them cannot hide author text. **Chosen:** exact exclusions.
* **Why a floor on every content change?** Tying the floor only to a superseded receipt misses a restage made before any receipt existed, which would let earlier rounds bind to changed text. **Chosen:** record the floor whenever the content digest changes.
* **Why a recovery arm only for FAFF-1566?** FAFF-1570 and FAFF-1568 recover through the ordinary stage and confirm. FAFF-1566's marker lost its reviewed-attachment proof; without the arm it can still recover, but only by giving up its approval and reviewing again. **Chosen:** add the narrow arm.

## 7. Open questions and assumptions

Open questions: none. The operator settled the design choices on 31 December 2026, each marked `(ratified: human)` above: the earlier receipt is kept as history; an approval-line-only restage keeps the receipt; a new review round is required before interactive promotion; the plain confirm does not check the posted comment here; the FAFF-1566 recovery arm stays; unbacked `spec-review:` lines are removed in both modes. A follow-up for an autonomous `review_state` gate, behind the eval sweep, stays described in the autonomous promotion decision and is not filed.

**Assumes:** `fenceMask` exported from `prep-attach.ts` is the fence rule both `stage` and `reviewed-attachment.ts` use (it is imported at `reviewed-attachment.ts` line 5 today). Check: `grep -n "fenceMask" plugin/skills/faff/bin/lib/reviewed-attachment.ts`.

## 8. Done

### From why

- [ ] A same-session restage of changed text after an approved review, followed by a plain confirm, ends `attached` with `review_state: superseded`, and a following review round with `--prepare-attachment` can run and approve.
- [ ] No stage or confirm leaves `review_state: "current"` while the live receipt's covered text differs from the staged text, and no stage that reaches its final write leaves a pending receipt live in `review_evidence` when it does not cover the staged text. A plain stage that returns before its final write leaves the early marker, which never reads `current`, carries the receipt unchanged and has no `spec_sha256`, so a plain confirm refuses it with `spec-changed-since-stage`.

### From what (types and interfaces)

- [ ] Every receipt `prepareReviewComment` writes has `covers_sha256` set to a hex digest; every receipt a plain stage keeps live has `covers_sha256` equal to the marker's `content_sha256`, except a pending paired receipt kept by a byte-identical restage at the same path, which keeps its fields unchanged.
- [ ] Every marker written by stage or confirm has `review_state` set to `current`, `superseded` or `none`. Every marker written by a same-owner plain stage's final write, or by a `--reviewed` stage's final write, has `content_sha256` and `review_round_floor`, the floor 0 when step 3 of `carry_review` records none and the existing marker has none to carry; an early marker has them only when the same-owner existing marker had them. A marker a different owner stages plainly follows today's rule (section 2).
- [ ] `superseded_reviews` entries hold the receipt verbatim, `confirmed`, `superseded_at` and `staged_sha256`, and are carried by every later stage of the same owner and dropped for a different owner.
- [ ] A `--reviewed` stage that reaches its final write leaves the approval's receipt with `covers_sha256` equal to the marker's `content_sha256`, and `review_state: current`.
- [ ] Stage and confirm JSON results on `ready-to-post` and `attached` include `review_state`; a superseding stage includes `superseded_review` and the warnings that apply.

### From how (behaviour)

- [ ] A restage that changes only the stamp, `build-tier:` or `admissibility:` lines, or adds or removes the exact line `spec-review: approve`, keeps a confirmed receipt current.
- [ ] A restage that adds text after `spec-review:` on any line (for example `spec-review: approve; also delete the run folder`) supersedes the receipt.
- [ ] A same-owner restage that `classifyRefresh` accepts as paths only keeps a confirmed receipt current with `carried_from_sha256` set, and does not raise `review_round_floor`.
- [ ] A plain restage with a pending paired receipt supersedes it with `confirmed: false` and the never-confirmed warning, whether or not the content changed, unless it is a byte-identical restage at the same path; a plain confirm then attaches.
- [ ] A restage of changed text supersedes a pending standalone receipt with `confirmed: false` and the warning `review evidence superseded before it was published`; `confirm-comment` then refuses it, and after a plain confirm `prepcheck` reports `attached`.
- [ ] A restage of text the pending standalone receipt covers keeps it live and pending, and `prepcheck` reports the marker open until `confirm-comment`.
- [ ] A failed restage (any early return) leaves the receipt as it was; a `--reviewed` early return also keeps `review_state` (`none` when the existing marker has none).
- [ ] A plain stage of an attached marker written before this change treats its legacy receipt as covering the confirmed copy when `confirmed_source` is true and the copy hashes to `spec_sha256`: an approval-line-only restage keeps it current, a content change supersedes it with `confirmed` set by its `comment_id`. Without those proofs the legacy receipt covers nothing.
- [ ] Removing `spec-review:` lines on a superseding stage never turns the outcome back to `current`.
- [ ] A superseding stage, in either mode, removes every `spec-review:` line outside fences, reruns the stamp, tier and admissibility lines, records digests of the written text, and lists the removed lines in the result.
- [ ] A plain stage that returns early never leaves `review_state: "current"` on the early marker; a `--reviewed` stage's early marker carries the existing `review_state` unchanged, or `none` when the existing marker has no `review_state`.
- [ ] A superseding stage removes `spec-review:` lines from the text it read in memory and writes the result back to the `--spec` file, so the file, `body_path`, `post_body`, `spec_sha256` and `content_sha256` all describe the same bytes.
- [ ] A byte-identical plain restage at the same path keeps a pending paired receipt and copies `reviewed_attachment` onto the new marker.
- [ ] Two paths-only restages without a confirm between them keep the receipt current, with `carried_from_sha256` set once.
- [ ] A paths-only carry reads the confirmed copy directly, whether or not the marker is attached, and uses it only when its content digest equals the receipt's covered digest or `carried_from_sha256`.
- [ ] A review folder that exists but cannot be listed refuses the stage with `review-history-unreadable`.
- [ ] A first restage of a marker written before this change raises `review_round_floor` only when the content digest of the marker's readable text differs from the new one, and otherwise writes 0.
- [ ] A byte-identical plain restage at the same path writes the existing marker's `review_state` (`none` when absent), not the early marker's.
- [ ] A plain confirm refuses `review-evidence-unbound` for a legacy receipt and `review-evidence-stale` for a `null` or non-matching `covers_sha256`, outside the paired route and outside `review_state: superseded`.
- [ ] A plain confirm of a marker that reads `review_state: superseded` and holds a receipt other than a pending paired receipt refuses `review-evidence-superseded` and leaves the marker unchanged.
- [ ] A confirmed paired receipt that covers the text needs no `--review-comment-id` on a plain confirm.
- [ ] In tracker mode, `spec-review prepare-comment` with no decision round newer than `review_round_floor`, with evidence that parses and whose `rounds_total` is not the newest decision round, or with neither `body_path` nor the confirmed copy hashing to `spec_sha256`, exits 2 with `review-evidence-uncovered` and writes no marker, anchored evidence or prepared comment. Evidence that does not parse, when the other two conditions hold, is refused by the existing evidence writer with exit 1, as today.
- [ ] `reviewerCleared` accepts an earlier approving round, so a second approval after a superseding restage yields a `prepared` attachment.
- [ ] `--reviewed` on a manual approval prints the manual-approval message; a missing decision file keeps today's error.
- [ ] The recovery arm lets a FAFF-1566-shaped marker restage `--reviewed` and confirm; when any of its proofs does not hold, stage refuses with `stale-reviewed-attachment: source attachment is unconfirmed` and writes no file.

### From how (edge cases)

- [ ] A different prep owner keeps today's behaviour for pending and confirmed receipts.
- [ ] A same-owner paths-only refresh followed by carried evidence leaves `review_state: current` with the carried evidence receipt bound to the refreshed text.
- [ ] `prepareReviewComment` on a marker written before this change computes the content digest from the bytes it read.
- [ ] `--reviewed` stages, including `stageOnApproval`, do not run the plain-stage receipt rule.

### Tests and documents

- [ ] Tests in `test/reviewed-attachment.test.mjs` and `test/prep-attach.test.mjs`, run under `node --test`, cover every scenario above that is visible to the builder and every behaviour item in this section, using the existing `fixture` helper.
- [ ] The existing tests "a plain restage cannot establish reviewed provenance", "a superseding stage or a different session cannot receive the reviewed tracker comment ID", "failed restage retains pending review evidence for the next valid stage" and "a new prep owner can replace completed review evidence but cannot discard a pending post" pass unchanged.
- [ ] The integration smoke test below runs as a test in `test/reviewed-attachment.test.mjs`.
- [ ] The committed `.js` emits and `plugin/skills/faff/build-manifest.json` are rebuilt from the edited `.ts` sources.
- [ ] `docs/guide/cli.md` rows for `prep attach --spec` and `prep attach --confirm` describe `review_state`, supersede and the new refusals, and the `spec-review prepare-comment` row names the `review-evidence-uncovered` refusal.
- [ ] In `plugin/skills/faff-prep/SKILL.md`, the "Promote (interactive)" line also requires `review_state` other than `superseded`, and Scenario A Step 3's "Resolve" line says to run the Spec-review gate again after re-attaching. Two existing lines are edited and no line is added.

### Integration smoke test

```
1. fixture(confirmed: true, stageFlags: --stage-on-approval); approve round with --prepare-attachment;
   confirm the prepared spec (new id, evidence id)
2. edit one sentence; stage plainly with --stage-on-approval; assert review_state superseded
3. plain confirm; assert attached
4. approve round with --prepare-attachment of the new digest; assert attachment.status prepared
5. confirm with a new id and the new evidence id; assert attached, review_state current, prepcheck state attached
```

## Rule inventory

The build rewords two rules in `plugin/skills/faff-prep/SKILL.md`. Neither is dropped.

| Prose rule | Command behaviour | Covering test | Disposition |
|---|---|---|---|
| `promote only when it reads attached: true with an admissibility object (otherwise stage, post and confirm again)` | `faff prep attach` writes `review_state` on the prep record; the line now also requires a `review_state` other than `superseded` and names the Spec-review gate as a route | test/prep-attach.test.mjs | changed: promotion also requires a review that still covers the attached spec (section 3) |
| `Re-attach, capture each closed punt in the decisions register, reconcile against the new spec, then ask again.` | A restage after resolving a punt records `review_state: superseded` until a new round covers the text | test/prep-attach.test.mjs | changed: the line now says to run the Spec-review gate again after re-attaching (section 3) |

## Methodology critique

Methodology: faffter-dark-methodology-agile-delivery

* **Size (right-sized).** One to two days in two modules and their tests; one shippable change. The FAFF-1566 recovery arm is the one part that serves a single ticket: if a reviewer objects to it, drop it, because a plain restage plus a new review round already recovers FAFF-1566.
* **Workstream fit.** FAFF-1575 has no project. Its siblings FAFF-1566 and FAFF-1574 concern the same approval record; FAFF-1566 sits in "Agentic delivery is defensible under a strict quality system". Suggested action: put FAFF-1575 and FAFF-1574 in that project (operator's call; prep makes no change).
* **Dependencies.** FAFF-1574 edits the same `confirm` function, so the two should not be built in parallel. FAFF-1575 now blocks FAFF-1574 in the tracker (set by the operator's side on 31 December 2026); build FAFF-1575 first, because FAFF-1574's new-post workaround exists and FAFF-1575's stuck states have none. FAFF-1566 also edits `reviewed-attachment.ts` (`prepareApprovedAttachment`); that is a text overlap only, settled by rebasing whichever merges second. FAFF-1430 adds prep-attach tests in the same files.
* **De-risking spike.** None needed; the reproductions in the prep report already show each refusal on `main`.

```faff-contract:spec-readiness
{"confidence":"high","decisions":[{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"assumes"}],"self_review":[{"severity":"blocker","finding":"Refusing a plain restage with a pending paired receipt would break two existing tests that restage plainly to supersede an approval","disposition":"fixed","disposition_rationale":"Checked test/reviewed-attachment.test.mjs lines 203 and 277; the rule now supersedes the receipt with confirmed false, so both tests keep passing"},{"severity":"major","finding":"A pending receipt could not be abandoned","disposition":"fixed","disposition_rationale":"Same change: a plain restage supersedes a pending paired receipt and records it as never confirmed"},{"severity":"major","finding":"Recovery arm did not state which checks it replaces and missed the confirmed_source requirement","disposition":"fixed","disposition_rationale":"Arm now reads .confirmed.md directly, replaces lines 184 to 186, and names the line 175 branch it does not cover"},{"severity":"major","finding":"Recovery commands assumed the same prep owner without saying so","disposition":"fixed","disposition_rationale":"Owner precondition stated with samePrepOwner's rule and the outcome from another session"},{"severity":"major","finding":"Round floor recorded only on supersede could bind earlier rounds to changed text","disposition":"fixed","disposition_rationale":"Floor now recorded by every stage that changes the content digest; scenario added"},{"severity":"major","finding":"Decision point between the early and final marker writes was undefined","disposition":"fixed","disposition_rationale":"Decision made at the final write; early write and early returns keep the receipt unchanged, and a plain stage's early marker reads superseded or none, never current"},{"severity":"major","finding":"Which text prepareReviewComment hashes was unspecified","disposition":"fixed","disposition_rationale":"Uses content_sha256 when body_path or .confirmed.md hashes to spec_sha256, else null"},{"severity":"minor","finding":"superseded_reviews carried before the owner check","disposition":"fixed","disposition_rationale":"Owner check is step 1"},{"severity":"minor","finding":"Plain-stage rule must not run for --reviewed stages","disposition":"fixed","disposition_rationale":"Stated for stageOnApproval and the line 424 fall-through"},{"severity":"minor","finding":"Manual message read of the decision file unguarded","disposition":"fixed","disposition_rationale":"Guarded read; missing file keeps today's errors"},{"severity":"minor","finding":"DONE lacked reviewerCleared, smoke test and paths-only refresh items","disposition":"fixed","disposition_rationale":"Items added"},{"severity":"minor","finding":"null versus absent covers_sha256 at confirm ambiguous","disposition":"fixed","disposition_rationale":"Absent gives review-evidence-unbound; null gives review-evidence-stale"},{"severity":"major","finding":"A pending standalone receipt kept live after a restage could still be published by confirm-comment beside newer text","disposition":"fixed","disposition_rationale":"Step 9 now supersedes it with confirmed false and a warning; prepare-comment refuses review-evidence-uncovered instead of writing a null receipt, before any evidence is written"},{"severity":"major","finding":"The recovery arm's refusal token was unspecified","disposition":"fixed","disposition_rationale":"Checked checkReviewedStage and the catch in stage at prep-attach.ts line 431; a failing arm falls through to source attachment is unconfirmed, reported as stale-reviewed-attachment; scenario and Done item name it"},{"severity":"major","finding":"The early-return Done item contradicted the --reviewed carry rule","disposition":"fixed","disposition_rationale":"Item limited to plain stages; the --reviewed carry stated beside it"},{"severity":"minor","finding":"Step 12 did not say which source loses its spec-review lines","disposition":"fixed","disposition_rationale":"In-memory text, then written back to the --spec file; sourcePlan is never called by stage"},{"severity":"minor","finding":"Stamp line exclusion not argued","disposition":"fixed","disposition_rationale":"Checked applyStamp at line 179 and stampLine; the whole line is replaced from resolved values"},{"severity":"minor","finding":"No scenario for the legacy stage rule or a second restage of a pending standalone receipt","disposition":"fixed","disposition_rationale":"Scenarios added for the legacy rule on attached and unattached markers, a superseded pending standalone receipt, and a same-text restage after a failure"},{"severity":"major","finding":"Step 8a digest test could be read as a presence check on carried_from_sha256","disposition":"fixed","disposition_rationale":"Written as two explicit digest equalities in the pseudocode, matching the decision prose"},{"severity":"minor","finding":"No-op restage review_state ambiguous after the early write","disposition":"fixed","disposition_rationale":"Carries the existing marker value, none when absent"},{"severity":"minor","finding":"Legacy first restage raised the floor for unchanged text","disposition":"fixed","disposition_rationale":"Step 3 derives the old digest from the readable marker text; scenario added"},{"severity":"minor","finding":"Paths-only carry precondition on the approval line unstated","disposition":"fixed","disposition_rationale":"Checked classifyRefresh; precondition and the approval-line-first route stated"},{"severity":"minor","finding":"Removal deletes author text on the spec-review prefix","disposition":"fixed","disposition_rationale":"Stated as a prep status line; removed lines are echoed for restoration; ratified rule unchanged"},{"severity":"minor","finding":"Test clause covered holdout scenarios","disposition":"fixed","disposition_rationale":"Clause limited to builder-visible scenarios"},{"severity":"minor","finding":"Standalone binding checked round recency, not that the evidence covers the newest round","disposition":"fixed","disposition_rationale":"Binding also requires the evidence block rounds_total to equal the newest decision round; scenario added"},{"severity":"minor","finding":"Git-only scope line contradicted the floor refusal","disposition":"fixed","disposition_rationale":"Scope line names the refusal in both modes"},{"severity":"minor","finding":"Remedy for keeping a standalone receipt across a path move omitted the confirm","disposition":"fixed","disposition_rationale":"Remedy confirms the approval-line stage before the move"},{"severity":"minor","finding":"No scenario for a byte-identical restage of a marker with no review_state","disposition":"fixed","disposition_rationale":"Scenario added"},{"severity":"minor","finding":"Refusal table said every refusal leaves the marker unchanged, but review-history-unreadable fires after the early write","disposition":"fixed","disposition_rationale":"Table states the early marker survives that refusal; scenario added"},{"severity":"minor","finding":"Done quantifiers over every stage marker could not be checked on the early marker","disposition":"fixed","disposition_rationale":"Limited to the final write, early-marker behaviour stated, field comments name when the fields are absent"},{"severity":"minor","finding":"No scenario that a plain early return leaves the receipt and history unchanged","disposition":"fixed","disposition_rationale":"Scenario added"},{"severity":"minor","finding":"Binding rule could be read as hash-checking only the confirmed copy, not the file at body_path","disposition":"fixed","disposition_rationale":"Both files are used only when their sha256 equals spec_sha256; step 3 of carry_review says the same"},{"severity":"minor","finding":"Paths-only carry accepts deleting a cited directory and citing a different existing file with the same name","disposition":"accepted-risk","disposition_rationale":"Known limit of the shipped classifyRefresh, reused unchanged; named in section 2 and owned by FAFF-1615"},{"severity":"minor","finding":"Done required review_round_floor on every final-write marker, but step 3 wrote none for a legacy marker restaged unchanged","disposition":"fixed","disposition_rationale":"Step 3 writes the carried floor or 0; the --reviewed stage writes 0 when the marker has none; Done and field comments match"},{"severity":"minor","finding":"A --reviewed early marker of a legacy marker with no review_state had no stated value","disposition":"fixed","disposition_rationale":"It is written as none; scenario added"},{"severity":"minor","finding":"No Done item or scenario checked the receipt binding of a --reviewed stage","disposition":"fixed","disposition_rationale":"Done item and scenario added for covers_sha256 equal to content_sha256 and review_state current"},{"severity":"minor","finding":"Step 11 comment on staged_sha256 was cut short","disposition":"fixed","disposition_rationale":"Comment names the digest step 12 recomputes"},{"severity":"minor","finding":"Confirm step 1d skipped the coverage check for a superseded marker, so it would fail open if a superseded marker ever held a receipt","disposition":"fixed","disposition_rationale":"Step 1d refuses review-evidence-superseded for such a marker; constraint, refusal row, Done item and scenario added"}]}
```

confidence: high
build-tier: complex
admissibility: admissible
