# Interactive and automated work

The choice is when a person makes the next decision. You can use both
modes in the same project and change your choice from ticket to ticket.
For the codes in a saved ledger, see the [CLI reference](../guide/cli.md#running-it-by-hand).

| Decision | Interactive | Automated |
|---|---|---|
| Which work starts? | You name a ticket. | You opt tickets in. The runner considers eligible work within the requested scope. |
| Who answers questions? | You can clarify the request as the agent works. | The factory uses the spec and policy. It can park unresolved questions. |
| Who decides to merge? | You inspect the result and decide. | The factory can merge when its checks and repository rules allow it. |
| When do you review the result? | During the session. | After the run, or sooner if an alert calls for a decision. |

## Interactive

A new export policy needs someone to decide which customers may download
a file. Working interactively keeps that conversation with the owner.
You can stop after planning or specification, write the change yourself
or [continue with an agent](../guide/walkthroughs.md).

## Automated

Once the policy is settled, a tested adjustment to the empty state might
be ready for [an automated run](../guide/unattended.md). Even a single
ticket can be an automated run. The operator chooses eligibility, the
runner's permissions and the stopping point in advance.

The same [factory settings](../guide/configuration.md#factory-settings)
apply in both modes. Turning on parallel builds changes how the factory
schedules work. It gives the factory no extra permission to take a ticket.

### Lights-out preview

Lights-out is an automated run with additional requirements for operation
without scheduled supervision. It checks containment, review, evaluation
and budgets before work begins. The [preview guide](../guide/unattended.md#lights-out-preview)
lists the restrictions and recovery steps.

A successful preflight covers the starting conditions. It cannot establish
that a full run will stay isolated, make the right decisions or deliver a
correct change. [Published evidence](evidence.md) still leaves those
questions open.

## Why a mode belongs to the work

Risk changes with the decision. A small change to access rules may need
a human judgement every time. A larger set of predictable corrections can
be a better candidate for a bounded run. The team can delegate those
corrections while keeping access decisions interactive.

See [choose work for automation](../guide/adopting-by-change-class.md)
for the practical checks.
