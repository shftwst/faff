# How the factory works

When you work alongside an agent, you can catch a change of scope, question
a test or stop a merge. An automated run needs a way to handle each of
those decisions while you're away.

In faff, people set the product goals and decide how much work to
delegate. Each stage produces a result that another agent or a person can
check before taking the next step.

| Stage | What the next person can inspect |
|---|---|
| Product planning | Which goals the plan covers and why a decision changed |
| Tracker ticket | What should change and who can decide |
| Specification | Examples and checks for the finished change |
| Build in a worktree | Code and tests on a branch |
| Review and checks | Findings tied to the proposed change |
| Delivery decision | Permission to merge or the reason work stopped |
| Run record | Outcome, reason and follow-up |

## Who can change the plan

You can start with an existing backlog. For work that starts with a
product requirements document (PRD), faff keeps the goals you set
separate from the decisions about how to reach them.

Each product requirements decision record (PRDR) describes one part of
the plan and defines what would count as done. In an ordinary run, agents
can propose a decision and a person accepts it. The [lights-out preview](levels.md#lights-out-preview)
allows the factory to revise its own decisions between increments, subject
to [checks on scope and authority](https://github.com/shftwst/faff/blob/main/records/adr/0022-prdr-two-gate-admission-authority-loop-proposes-human-ratifies-by-level-immutabi.md).
Replacing a person's decision still requires a person. A builder cannot
approve a replacement for the decision governing its current work.

When a plan changes, faff links the old decision to its replacement.
The [coverage check](../guide/cli.md#product-and-design-decisions) asks
whether the revised plan still accounts for every product goal.
[Completion](https://github.com/shftwst/faff/blob/main/records/adr/0024-prd-product-done-is-coverage-and-completion-with-completion-delegated-to-the-eva.md)
also requires a verified result for each active decision. A plan can
cover every goal before anyone writes a line of code.

## Where your agents run

Your [agent harness](../guide/harness-support.md) loads faff's skills
and gives the agent access to tools. Codex and Claude Code can use the
same specification and the same project settings. The harness determines
how the next skill starts, what the agent can change and which hooks run.

For example, you can ask the agent to prepare the export ticket in one
session and build from the saved spec in another. Check the branch and
worktree at the handoff. The [run record](../guide/inspect-a-run.md) and
the pull request let a reviewer check the result outside either session.

## The tracker sets the scope

The automation label gives the factory permission to consider a backlog
ticket. [Newly filed work](../guide/unattended.md#decide-what-may-run)
can also qualify during the run that discovered it. Dependencies,
the specification and the budget determine whether a build can start.
A person can keep sensitive changes interactive on the same board.

Suppose a ticket asks to disable CSV export when a table is empty. The
specification describes two cases. With no rows, the button stays
disabled. With one row, the file still has a header.
A reviewer can now catch a patch that drops the header even if the new test
for an empty table passes.

## Several builds can share a queue

The factory can work on independent tickets in parallel. Each builder has
a separate checkout. Tickets that touch the same files can change one
another's assumptions, so the factory orders them. The merge decision faces
the current base branch, which may have changed while a build ran.

The [agent lanes](../guide/architecture.md) divide the work. A
[skill](../guide/skills.md) describes how to do a job. A contract defines
the result the next step can read. That lets a project replace a reviewer
while keeping a consistent way to report blocking findings.

## How a later run picks up the work

The [build and review checkpoints](../guide/cli.md#claims-and-progress)
identify the branch, the diff and the review stages that finished.
A later run can compare the current diff with the saved one before it
reuses a review. A change to the code can invalidate that review even
when the ticket and branch names are the same.

## Delivery ends in an outcome

A change that meets the checks can merge. If a decision needs a person, the
factory can park that ticket and continue with others. If a run reaches its
budget, some tickets may never get a build attempt.

The tracker tells you what people want now. The ledger tells you what one
run recorded at the time. The repository tells you what merged. All three
matter when [a finished run still needs attention](../guide/run-outcomes.md).
