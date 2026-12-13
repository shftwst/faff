# Choose work for automation

Start with one change whose result you can test and undo. Agree on the
person who will read the run report and the person who can answer a
question about scope. They can be the same person.

## Select a ticket

Use a recent change as a comparison. If you cannot describe the expected
result or the recovery step, keep the ticket interactive.

| Check | A candidate for automation | Keep interactive |
|---|---|---|
| Scope | Disable CSV export for an empty table. | Decide which customers can export personal data. |
| Verification | An existing test can check both empty and non-empty exports. | Only a customer can tell you which format is right. |
| Recovery | Revert the change and rerun the test. | A failed migration could lose data. |
| Authority | The runner may edit and merge the relevant code. | A named approver must decide before release. |

## Give permission in the tracker

1. Check the acceptance criteria, dependencies and rollback step on the
   ticket. Run an [interactive change](walkthroughs.md) first if the checks
   are new.
2. [Check the runner and the limits](unattended.md#check-before-giving-permission).
   Confirm who controls the next launch. A scheduled job can pick up work
   as soon as you label it.
3. Find the `automate` label in `faff labels`. The default is `faff-automate`.
   Apply it in the tracker to the selected ticket. Its dependencies need
   their own permission.
4. [Launch one ticket](unattended.md#authorize-and-launch) using its ID and
   an attempt limit. Even a named backlog ticket needs the label.
   Keep `--no-converge` for the trial so work discovered and filed during
   the run waits for a later opt-in.

The label makes the ticket eligible. A blocker or an unresolved decision can
still keep it out of the build queue. A larger budget, a higher appetite
and a different review skill all leave eligibility unchanged.

## Decide what to automate next

[Check the results](inspect-a-run.md) before adding more tickets. Match
the changes to the acceptance checks. Count skipped reviews, failed checks
and decisions that came back to people. If several tickets stop for the
same reason, fix the missing instruction or test first.

Remove the label to exclude a ticket from future pickup. If work has already
started, check the active run and any open pull request separately. Changing
a label cannot undo an action the runner has taken.
