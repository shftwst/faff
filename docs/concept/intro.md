# Understanding faff

How much software delivery can you delegate while keeping control of
what ships? These pages explain how faff divides decisions between
people, agents and the code that checks their work.

| Question | Read |
|---|---|
| Can the factory revise its plan? | [Who can change the plan](what-is-faff.md#who-can-change-the-plan) |
| How does a ticket become a change? | [How the factory works](what-is-faff.md) |
| When does the agent wait for me? | [Interactive and automated work](levels.md) |
| Which decisions do I own? | [Accountability for a change](governing-principles.md) |
| How does faff enforce permission? | [Who can approve a change?](execution-and-governance.md) |
| Why did a job finish with tickets open? | [Two recorded runs](../guide/run-outcomes.md) |
| Can a builder see the independent tests? | [Agent lanes](../guide/architecture.md) |
| What do published runs prove? | [Evidence and its limits](evidence.md) |

## The ideas behind faff

The [ShiftWest engineering papers](https://shftwst.dev/thinking/) explore
the design problems behind the factory.

- [When Nobody Is Watching](https://shftwst.dev/thinking/when-nobody-is-watching/) looks at the decisions a person makes while supervising an agent.
- [Who Gets to Move the Goalposts?](https://shftwst.dev/thinking/who-gets-to-move-the-goalposts/) asks how an agent can adapt a plan while the product goal stays fixed.
- [Review the Work Without Watching the Worker](https://shftwst.dev/thinking/review-the-work-without-watching-the-worker/) explains what a new reviewer needs when a task changes hands.
- [Evidence That Can Say No](https://shftwst.dev/thinking/evidence-that-can-say-no/) examines when a check can actually stop an action.

For procedures and command details, use the [documentation index](../guide/intro.md).
