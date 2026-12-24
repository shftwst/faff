# faff documentation

Choose which changes the factory can deliver on its own and which need
your approval. [Check what your agent harness supports](harness-support.md)
before you schedule a run. After a session ends, you can
[pick up work from a checkpoint](../concept/what-is-faff.md#how-a-later-run-picks-up-the-work)
or [trace a decision in Git](../concept/governing-principles.md#what-survives-the-session).

**New here?** [Inspect a recorded run](first-run.md) without connecting a
tracker. **Setting up a project?** [Prepare the factory](setup.md).
**A job just finished?** [Review the results](inspect-a-run.md).

## Tutorials

| Try it | What you will learn |
|---|---|
| [Inspect a recorded factory run](first-run.md) | Find out why two accepted tickets still need a decision. |
| [Work through one change interactively](walkthroughs.md) | Turn an idea into acceptance checks and follow a change to review. |
| [See Commissaire deny and grant an action](commissaire-tutorial.md) | Inspect a signed decision using a temporary file. |

## How-to guides

| Goal | Guide |
|---|---|
| Install the skills and connect the tracker and reviewer | [Set up the factory](setup.md) |
| Decide which changes to delegate | [Choose eligible work](adopting-by-change-class.md) |
| Limit a queue, set a budget or use the lights-out preview | [Run the factory](unattended.md) |
| Run on your own machine on a schedule | [Set up a self-hosted runner](self-hosted-rig.md) |
| Check merges, hand off a parked ticket or recover a missing outcome | [Review an automated run](inspect-a-run.md) |
| Require evidence on GitHub pull requests | [Add a governance check](governance-check.md) |
| Verify signatures and identify the signer | [Verify run evidence](verify-run-evidence.md) |
| Replace a factory skill | [Change a skill](change-a-skill.md) |
| Protect an action in your own script | [Use Commissaire outside the factory](commissaire-reuse.md) |
| Keep signing keys outside a Fly runner | [Deploy a separate governor](governor-on-fly.md) |

## Reference

- [Configuration](configuration.md) covers values, defaults and file precedence.
- [Skills](skills.md) lists the jobs you can request and the skills each stage runs.
- [CLI](cli.md) lists shell commands, inputs and results.
- [Agent harnesses](harness-support.md) covers installation, handoffs and automation in Codex and Claude Code.
- [Glossary](../reference/GLOSSARY.md) defines terms used in reports.
- [Names and language](../concept/positioning-and-language.md) gives contributors the writing conventions.

## Explanation

Browse [all explanations](../concept/intro.md) or start with [how the factory works](../concept/what-is-faff.md). Then explore
[interactive and automated work](../concept/levels.md),
[who is accountable](../concept/governing-principles.md) and
[why a finished run can still need you](run-outcomes.md).

For the implementation, read about [the factory and Commissaire](../concept/execution-and-governance.md),
[what each worker can see](architecture.md) and
[the limits of the published evidence](../concept/evidence.md).
