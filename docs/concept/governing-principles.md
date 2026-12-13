# Accountability for a change

An automated job says it shipped the CSV fix. A customer reports that the
column headers are missing from every export. Which decision went wrong?

A useful record lets the team distinguish a missing requirement, a missed
test, a stale review and a release of the wrong revision. Each calls for a
different correction.

## Make the decision traceable

| Decision | Who owns it | Evidence to compare |
|---|---|---|
| What should stay true? | Requester or product owner | Ticket history and the examples in the approved scope |
| May the factory act? | Operator and repository administrator | Automation label, runner identity, budget and branch rules |
| Did the patch meet the requirement? | Reviewer and person accepting the change | Specification, checklist, test results and review findings |
| Which revision merged? | Person responsible for delivery | Signed decisions where required, reviewed commit and merge on the host |
| What reached customers? | Release owner | Deployment record, running version and observed behaviour |

One person can fill several roles. A team should still be able to tell
which decision that person made. If a check was skipped or an exception
granted, the reason matters as much as the final status.

## What survives the session

The specification on the feature branch captures what the builder saw.
A factory pull request also carries an **anchor**, a snapshot of the
evidence under `.faff/anchors/<run-id>/<issue>/`. The run ID connects
that snapshot to the private run records. A maintainer can follow the
decision even if the ticket has changed since the build.

A review can pass with a known risk. For example, a reviewer questioned
whether a test checked every error message from `faff events append`.
The records below belong to the same commit in faff's own repository.

| Record | What it tells you |
|---|---|
| [Specification](https://github.com/shftwst/faff/blob/484a362ffe2f69330fcd8c1f6c0f2ce670fd052a/records/specs/2026-10-21-FAFF-1354-a-suppressed-capture-names-the-event-type-kernel-and-rule-that-refused-it-design.md#L288) | The command should report each violation on its own line. |
| [Acceptance checklist](https://github.com/shftwst/faff/blob/484a362ffe2f69330fcd8c1f6c0f2ce670fd052a/.faff/anchors/run-20261028-013513-graft-FAFF-1354/FAFF-1354/ac-checklist.json#L34-L49) | The builder reported a pass and named the tests it ran. |
| [Review finding](https://github.com/shftwst/faff/blob/484a362ffe2f69330fcd8c1f6c0f2ce670fd052a/.faff/anchors/run-20261028-013513-graft-FAFF-1354/FAFF-1354/review-verdict.json#L40-L71) | The record names the review model and shows the finding changing from `fixed` to `accepted-risk`. The rationale cites separate tests for the wording. |
| [Merged test](https://github.com/shftwst/faff/blob/484a362ffe2f69330fcd8c1f6c0f2ce670fd052a/test/faff-1354-suppressed-capture.test.mjs#L86-L97) | The test counts distinct lines and checks the exact wording of the first one. |

If a later change breaks the wording of a different line, the maintainer
knows which assumption to revisit. The review record explains the decision
even though the final verdict simply says `pass`.

The snapshot predates the merge. In a governed run, use the run ID to
[check the grant for the target branch](../guide/verify-run-evidence.md#check-the-completed-run)
and compare the runner's account with the pull request and Git history.

## Decide what a check can settle

Code can reject a review record with no verdict. It can compare commit
identifiers and check that a grant covers the intended branch. Judging
whether a test exercises the real customer problem takes more context.

A test that counts rows might pass even if the download has no header.
Keeping the original request, expected output and test together gives a
reviewer a way to find that gap. [Commissaire](execution-and-governance.md)
checks the conditions attached to specific actions. Its signature cannot
tell a missing requirement from an intentional omission.

## Leave a useful exception

A parked ticket should tell its next owner which decision would let work
continue. For the export example, a question about whether to include the
header gives the product owner something to answer. A generic failure
message sends the next person back through the logs.

A stopped run can be the right outcome. When two tickets have no budget
left, a record of the stop lets the operator decide whether to spend more
or defer them. [The recorded runs](../guide/run-outcomes.md) show how this
differs from a missing outcome.
