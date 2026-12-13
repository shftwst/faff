# Who can approve a change?

Suppose the factory disables CSV export when a filter matches no rows.
The pull request passes CI. Who decided that behaviour was right, and who
allowed that revision to merge?

Those are separate decisions. A person owns the requirement. A reviewer
checks the change. **Commissaire**, the governance subsystem in faff, records
what the runner requested and signs decisions about specific actions.
For protected actions, the command that performs the action checks the decision.

## Who answers for what

| Question | Accountable party | Where to look |
|---|---|---|
| Should the factory work on this issue? | The person who sets scope and eligibility | Tracker history, automation label and agreed specification |
| Does the change meet the requirement? | The reviewer and the person accepting the result | Acceptance checklist, tests, review findings and any separate evaluation |
| Which actions may this runner take? | The operator who grants credentials and sets policy | Repository settings, run admission and signed decisions |
| What actually happened? | The operator who checks the result | Run ledger, pull request history, merge record and target branch |
| Can a blocked change proceed? | The person resolving the open question | Recorded decision on the issue and evidence from the next attempt |

In **interactive** work you answer questions during the build. In
**automated** work you set the scope in advance and deal with exceptions.
A person still owns the decision to widen that scope.

## From permission to action

A governed run admits a producer, usually the factory runner, under a named
contract revision. For example, the runner needs permission to merge into
`main`. Permission to open the pull request covers a different action.

```text
Runner        declares the action and target, then asks for a decision
Commissaire   signs a grant or denial and records the reason
faff          checks the grant and other conditions before acting
Runner        records what happened
Operator      compares the record with the repository
```

| Action | What enforces the decision in a governed run |
|---|---|
| Open a pull request | `faff pr-create` checks the grant for the base branch. |
| Merge | `faff merge-gate` checks a merge grant for the target branch, acceptance and review evidence, and the applicable test and integrity checks. |
| Delete the source branch during merge | The gate also checks a separate `branch-delete` grant for that branch. |

The runner can record other actions, including pushes and tracker updates.
Recording them does not prevent them. Credentials that allow a direct write
outside faff can bypass its commands. Repository administrators decide who
can bypass branch rules and which [checks GitHub requires](../guide/governance-check.md).

## What the evidence establishes

- **A passing review** means the reviewer reported a pass. Code can reject
  a missing or invalid verdict. Check the test for a non-empty export to
  see whether the reviewer overlooked a missing CSV header.
- **A verified signature** ties a decision to a key. By default the runner
  holds that key and could sign its own account of events. A separate governor
  can hold it instead. [Check the signer](../guide/verify-run-evidence.md#check-the-signer)
  against the repository's approved keys before relying on that separation.
- **A matching log** shows that the recorded history agrees with the saved
  hashes. Compare the log with Git history to find unrecorded merges.
- **A signed `conformed_to_contract` conclusion** covers the recorded actions
  for that work unit. An issue can conform to its contract and still need a
  human decision.

A pull request carries a snapshot taken before the merge. To establish which
revision shipped, [verify the run and compare it with the forge](../guide/verify-run-evidence.md).

## Where the code draws the line

The governance code provides [contract validation](https://github.com/shftwst/faff/blob/main/plugin/skills/faff/bin/lib/contract-engine.js)
and checks budgets, events and decisions. The factory supplies [delivery
rules](https://github.com/shftwst/faff/blob/main/plugin/skills/faff/bin/lib/contract-defs.js),
including what makes a review acceptable.
[`faff regions check`](https://github.com/shftwst/faff/blob/main/plugin/skills/faff/bin/lib/regions.js)
rejects imports from the governance code back into the factory.
Process isolation depends on how the governor is deployed.

See the [evidence index](evidence.md) for recorded runs and the
[standalone integration](../guide/commissaire-reuse.md) for an example outside faff.
