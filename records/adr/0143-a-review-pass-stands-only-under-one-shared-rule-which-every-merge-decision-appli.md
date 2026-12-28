# ADR 0143 — A review pass stands only under one shared rule, which every merge decision applies

- **Status:** Accepted
- **Provenance:** human
- **Date:** 2026-12-28
- **Issue:** FAFF-1500
- **Acceptance:** Implementation merge

## Context

FAFF-1500 (a code review cannot pass with an open finding or a serious risk that only the builder accepted) needs a rule for when a review pass stands. The builder is the session that built the change.

Each review finding carries a severity (`critical`, `major`, `minor` or `observation`) and an outcome in its `disposition` field (`fixed`, `refuted`, `accepted-risk` or `open`). No merge decision reads the outcome. Each reads the verdict's `signal`, and `faff pr open` also checks the review contract. A `pass` therefore merges while a finding is still open, or while a `major` or `critical` finding has been closed as an accepted risk by the builder alone. As of 27 December 2026, 19 of the 481 committed pass verdicts carry such a serious accepted risk, and none records who accepted it in a form a reader can check.

Three facts decide where the rule can live:

- Every merge decision reads the verdict through one function, `readReviewVerdict`, and six callers compare its result with `pass`. The CI check (`faff governance-check`) and the already-merged re-check say they reuse the merge gate's own readers and never fork a rule.
- The CI check decides every merge on this repository, merges made with the GitHub button included: the `Main` ruleset requires it and lists no bypass actors (read 27 December 2026).
- FAFF-1500 requires the refusal to hold even for a verdict written by hand, so the commands that record a verdict cannot be the only place it is enforced.

ADR-0001 sets `needs-human`, never `pass`, as the review verdict's safe target for input the contract cannot map. ADR-0042 lets factory code require governance modules and forbids the reverse. This record settles where the rule for a standing pass lives, what it counts and which callers apply it.

## Decision

A review pass stands only under one shared rule, which every merge decision applies. The standing rule is a pure function in a new TypeScript module. The review writers and `readReviewVerdict` both call it, and no caller keeps its own copy. The module sits in the governance region, which ADR-0042 lets the factory-region reader require, and requires only governance and shared modules.

A defect finding is any finding whose severity is not `observation`; a missing or unrecognised severity counts as a defect. A serious accepted risk is a defect finding settled `accepted-risk` with severity `critical` or `major`, or with no valid severity. An acceptance is a record, made by someone other than the builder, that names accepted risks in one exact verdict. A `pass` stands unless one of these blocks it:

| What blocks a pass | Reported as |
|---|---|
| A defect finding whose outcome is `open`, null or absent | `unsettled` |
| A serious accepted risk that no valid acceptance names | `needs-acceptance` |
| A serious accepted risk whose acceptance is for a different verdict | `stale-acceptance` |

The first row is the open-finding half of the rule, and the other two rows are the accepted-risk half.

The threshold for a serious risk is the fixed set `{ critical, major }`, a constant and not configuration. The operator chose `major` as the lowest serious severity on 25 December 2026: 26 of the 28 serious accepted risks on record are `major`, and a threshold of `critical` alone would leave all 26 with the builder.

An acceptance is valid when it names the finding and binds to the digest of the exact verdict bytes, so a later change to the verdict makes the acceptance stale. ADR-0144 decides who counts as someone other than the builder and how the record is written. FAFF-1510 (add the review acceptance file and its stamp event to the evidence schemas) ships the record's schema and stamp event type first.

A defect finding with no outcome counts as open: the contract defines `open` as undecided, and the kernel coerces malformed verdicts to human judgement, never to `pass`. Observations stay outside the open-finding half. The contract defines an observation as a non-defect note and as the clean-review token, so covering observations would refuse every clean adversarial pass whose `### observation: no findings` arrives without an outcome. The rule covers findings from the standard and the adversarial review pass alike.

`readReviewVerdict` keeps its return values, its two-argument calls and its `forPublication` option, which only `faff pr open` passes. With or without that option, a pass that does not stand reads as `needs-human`, including a verified judge admission when `forPublication` is set. `needs-human` is the safe target from ADR-0001. The narrow review-outage accept excuses only `unavailable`, so it does not excuse a pass that does not stand. The blanket human override, which only a person at a real terminal can use, still overrides every blocker.

All six callers apply the rule through the reader:

| Caller | A pass that does not stand |
|---|---|
| `faff merge-gate` | Refuses |
| `faff merge-gate --local` | Refuses |
| `faff governance-check`, the CI check | Fails the merge floor leg |
| The already-merged re-check | Refuses and writes no merge record |
| `faff land` | Does not count the verdict as a review pass; a GitHub `APPROVED` review still counts, as before |
| `faff pr open` | Refuses with cause `review-not-pass` |

Every caller except `faff land` prints one blocker line per blocking finding, passed through `sanitiseDisplay` because the builder or the pull request supplies the finding text.

The writers apply the open-finding half before they record. `faff graft settle-review`, `faff evidence record-review-round`, `faff build-review-round record` and `faff evidence write review-verdict` refuse a `pass` that carries an unsettled defect finding, judged on the findings as the collator would merge them across rounds. A refusal records nothing, so the builder settles the finding and sends the settled verdict again. The accepted-risk half is not a writer refusal, because the acceptance legitimately comes after the verdict is written: `faff review-acceptance status` reports it, and the reader enforces it.

On a judge-admitted pass, each finding the build judge overturned is collated as `refuted`, with the ruling as its evidence, and the build judge never counts as accepting a risk: an overturn means the finding is not a material defect, and a product or policy question goes to a person. Refusing such a pass would undo FAFF-996 (automated adjudication of a disputed build-review critical), and exempting every open finding in a judge-admitted verdict would let unrelated open findings through.

The rule has no version marker and no exemption for older verdicts, because the builder writes the verdict and a hand-written one could carry the marker. The rule applies to every verdict the reader reads, and committed anchors are not rewritten.

Rejected:

- A check only in the two merge gates. The CI check, which GitHub requires on `main` with no bypass, would keep passing the same verdict, and merges made with the GitHub button would never see the refusal.
- A check only at `faff pr open`, which already checks the review contract before it publishes. The merge gates and the CI check would disagree with publication.

## Consequences

- Any later reader or writer of a review verdict goes through the shared reader and the standing rule. A second copy of the rule in a caller, or the rule applied only when `forPublication` is set, would make the CI check and the merge gates disagree, and the CI check decides merges made with the GitHub button.
- An automated build never records an acceptance. When a missing or stale acceptance is the only thing blocking its recorded pass, it parks `needs-human` before any pull request opens, and the operator finishes it by re-running graft interactively. The re-run starts a new run, reuses the checkout and runs the gates and the review again, so each stop costs a second review that may raise different findings. Since 1 October 2026, 8 of 36 automated pass verdicts carried a `major` accepted risk, so about one automated build in five stops. The operator chose the threshold with that cost shown, and revisiting it is a later change.
- In an interactive run, graft shows each blocking finding and the exact `faff review-acceptance record` command, then stops for the operator. Graft never runs that command, because the builder would then accept its own risk.
- Committed anchors are not edited or re-graded. As of 27 December 2026, 28 of the 481 committed pass verdicts would not stand if re-read: 20 with a serious accepted risk and 8 with a defect finding that has no outcome. Those verdicts stay on `main`, and a re-run of the merge gate on an already-merged pull request reports `refuse` and writes no merge record.
- An open pull request whose anchor carries an unsettled finding or an uncovered serious accepted risk fails the required check once its branch is up to date with `main`, because the check runs the faff binary from the pull request's checkout. The operator merges or closes such pull requests before this change merges, and updates the installed faff after it merges and before graft opens another pull request.
- The kernel's review-verdict section states when a pass stands (ADR-0001 puts contract semantics in gateway prose), and the `open` and `accepted-risk` entries in `faff contract review-verdict --describe` mention the rule (ADR-0087, still Proposed, names that output as the home for what contract values mean). The contract text that says the merge floor branches only on `signal`, and the review skill text that says outcomes never gate, change in the same pull request. A fixture-capped finding is settled `accepted-risk` with the cap evidence instead of staying `open`; it is `minor`, below the threshold, so it needs no acceptance.
- The rule has three limits:
  - The rule trusts the severity and outcome the builder records. A builder can still settle a serious finding as `refuted` on its own word, or record it below the reviewer's rating, and the pass stands: 55 findings rated `major` or `critical` in 30 committed pass verdicts are settled `refuted`. FAFF-1514 (an independent reviewer re-judges a major or critical finding that the builder settles as refuted or records below the reviewer's rating) covers both. A rising share of serious findings settled `refuted` in new anchors would show builders using the gap.
  - The rule reads what the records say, not who wrote them. The acceptance is self-declared (ADR-0144), and a hand-written pass with no findings meets the rule. An attended run also takes no custody stamp; FAFF-1508 (decide whether an attended automated run may merge on review and acceptance records with no custody stamp) asks whether it may merge.
  - FAFF-1488 (the git-only gate reads its records after running the repository's checks) edits the same lines of `merge-gate-local.js`, and the acceptance read needs the same treatment there.
- The FAFF-1500 spec in `records/specs/` lists the other cases the change leaves open, each with its ticket.
