# Work through one change interactively

Suppose someone clicks **Export CSV** on an empty table and gets a file
with just the column names. You will turn the request into a ticket, check
the plan and review the change before deciding whether to merge.

Use a [configured project](setup.md) with a testable feature and a tracker
where you can create a ticket. If your project has no CSV export, pick a
similar small change with two observable cases. This exercise creates real
work. Leave the automation label off.

## 1. Give the change a boundary

In your agent session, ask to use [`faff-jot`](skills.md#invoke-a-skill).
If you use Codex, start each step yourself. With the Claude Code plugin,
you can use [slash commands](skills.md#slash-commands).

Describe the problem and what should stay the same.

> When a filter matches no rows, disable Export CSV. When it matches at
> least one row, keep the button enabled and include the column names in
> the downloaded file.

Read the proposed ticket. Look for **both cases** before agreeing to
create it. The second one protects an existing behaviour. Use the ticket
ID from your tracker in place of `APP-42` below.

## 2. Check the specification

If your agent already offered to prepare the ticket and you agreed,
continue in that session. Otherwise, ask for the next skill by name.

> Use faff-prep to prepare APP-42. Show me the acceptance checks before
> starting a build.

Open the specification attached to the ticket. Find the steps that a
reviewer can repeat. For this example the checks should be specific enough
to fill in the last column.

| Starting state | Action | Expected result |
|---|---|---|
| No matching rows | Inspect Export CSV | The button is disabled. |
| One matching row | Download the file | It contains the header and that row. |

If the plan changes the file format or omits a case, correct it before
building. You can stop here and give the spec to another developer.

## 3. Inspect the implementation

Ask the agent to start the build and pause before editing.

> Use faff-graft for APP-42. Show me the worktree path and branch before
> you change any files. Wait for my confirmation.

Check that the path belongs to the ticket's separate worktree and that
the feature branch is active. This check matters when you
[hand work between skills](harness-support.md#codex-handoffs). If the path
points at your main checkout, stop and correct it before continuing.

When you confirm, faff commits the spec on the feature branch and works
on the change. Compare any decisions with the two rows in the table.

At review, find the test for the empty table and the test for a populated
one. Compare the verdict with the [review you configured](skills.md#review-behaviour).
If you requested a second opinion, check the provider and model in the
adversarial findings heading. If a check is missing or a review was
skipped, leave the change open until you understand the gap.

## 4. Make the merge decision

Open the pull request and match the reviewed diff to the current commit.
Try the two cases yourself. You can decline the merge and leave a comment
describing what still needs work.

If you choose to merge, confirm the merge on the hosting service and check
the ticket status. A release is a separate step with the default shipping
skill.

You made the scope and merge decisions on one change. Next, decide
[which decisions to delegate](adopting-by-change-class.md) and see
[how automated delivery differs](../concept/levels.md).
