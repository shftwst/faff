# Agent lanes

Each **lane** has a specific job and produces a record of its work. The
orchestrator selects eligible tickets. Its dispatcher assigns independent
builds to separate worktrees, verifies the evidence each builder returns
and takes responsibility for merging the changes.

```text
Operator sets scope and limits
       |
       v
Orchestrator selects eligible tickets
       |
       +--> Build A in its own worktree --> review --> PR ready
       +--> Build B in its own worktree --> review --> PR ready
       |
       v
Dispatcher verifies each return, updates the branch and checks CI
       |
       v
Merge one change at a time, or record what stopped it
```

This is the [automated path](unattended.md) with the [parallel build
skill](setup.md#select-the-factory-skills) on GitHub. When two specs name the same files, the dispatcher schedules
their builds in sequence. In an interactive build, you decide whether to
merge.

## Who can see what

| Role | Working inputs | Responsibility |
|---|---|---|
| Operator | Tracker, repository policy, review findings and run records | Set scope and limits. Resolve decisions the factory parks. |
| Orchestrator | Queue, dependencies, specs and returned results | Record which tickets were admitted and how each ended. |
| Builder | The builder's view of the spec and a writable worktree | Produce a diff, tests and evidence for each acceptance criterion. |
| Reviewer | Spec, diff, test results and checklist | Report findings and check how they were resolved. |
| Evaluator, when used | Full spec and a running feature | Exercise the feature and record what happened. |

The table describes the intended inputs. Separate worktrees keep edits apart.
An agent sharing a host and credentials can have wider access than its role
needs.

## Why a ready PR can stay open

For example, `APP-42` asks to disable CSV export when a filter matches no rows
and keep the header for non-empty exports.

The builder reports `pr-ready` and returns a digest of each evidence
file. The dispatcher compares those digests with the files on disk and
checks again before merging. A mismatch can park this ticket while
independent builds continue.

The digests establish that the files agree with the builder's report.
Whether the tests cover both behaviours is a separate review question.
A test for empty data alone cannot establish that existing exports still
include the header.

If another change merged first, the dispatcher updates the branch and
waits for CI on the new head. The merge gate checks the acceptance
checklist, review, CI and any additional requirements that apply to the
run. A failure here can leave the PR open even if the builder passed
every test earlier.

The [run outcome](run-outcomes.md) records what the dispatcher could
finish. To check the decision for a particular ticket,
[trace a shipped ticket](inspect-a-run.md#trace-a-shipped-ticket) or
[verify the evidence](verify-run-evidence.md).

## How much does a holdout prove?

A holdout is a scenario kept out of the builder's copy of the spec. The
evaluator gets the full spec and exercises the running feature. It reports
what it tried, what it expected and what it observed.
`faff dod classify` separates checks on the running system from integration
checks and criteria delegated to the acceptance checklist. A `meets-spec`
verdict covers only the criteria the evaluator judged.

| Evidence | What you can conclude |
|---|---|
| Inline evaluation with `code_blind: true` | The evaluator says it used only the intended inputs. The default shared environment can still expose the repository. |
| An evaluator boundary in `lane-boundary.json` | The run declares the intended isolation. A build boundary by itself says nothing about evaluator isolation. |
| A separate evaluator container with a passing preflight and `spawner_attested: true` | The launcher checked isolation and recorded what it withheld from the evaluator. This path requires a host that supplies the isolated launch. |

Read the merge result's `holdout_posture` alongside the verdict. A fresh
verdict with the required evaluator isolation makes the check `strict` and
requires `meets-spec`. Missing capability or isolation can produce
`pass-through`, which places no holdout condition on the merge. A broken
boundary or stale evidence can block it. Investigate `holdout_missing` and
`holdout_fault` before relying on that run.

For the difference between a recorded check and a signed decision enforced
before an action, see [Commissaire](../concept/execution-and-governance.md).
