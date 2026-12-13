# Agent harnesses

faff works across agent harnesses. A harness loads the skills, connects
tools such as your tracker and controls what the agent can do. The project
keeps its [configuration](configuration.md), skill names and run records
when you change harnesses.

## Capability matrix

| Task | Codex | Claude Code |
|---|---|---|
| Install the skills | [Link the skills](setup.md#link-the-skills) into `~/.agents/skills`. | Use [the same installer](setup.md#link-the-skills) or the [marketplace plugin](setup.md#claude-code-marketplace). |
| Work on a ticket interactively | [Demonstrated through merge](https://github.com/shftwst/faff/pull/510) with a person starting each step. | [Work through a change](walkthroughs.md) with prompts between steps. |
| Inspect the queue | Connect the tracker in Codex and ask for `faff-wtf`. | Connect the tracker in Claude Code and invoke `faff-wtf`. |
| Check a run | Use the [CLI](cli.md#review-a-run) with the run directory. | The same CLI works. [Session hooks](cli.md#claude-code-hooks) can also check the records. |
| Run an automated queue | No verified end-to-end runner in this repository. | The [one-ticket guide](unattended.md#run-one-ticket) and [scheduled job](self-hosted-rig.md) use this harness. |
| Run the lights-out preview | No verified launch path. | [Preview](unattended.md#lights-out-preview) with additional checks and [limits on the evidence](../concept/evidence.md). |

Other tools that read Agent Skills can use the [linked files](setup.md#link-the-skills).
[Skill discovery](https://github.com/shftwst/faff/pull/501) is only the
first step. Check tracker access, worktree isolation, review and handoffs
in that harness before relying on them. There is no verified pi.dev
workflow in this repository.

## Codex handoffs

The [recorded interactive run](https://github.com/shftwst/faff/pull/510)
reached merge. The operator started each handoff and some work escaped the
intended worktree. In an [interactive session](walkthroughs.md), confirm
the ticket, branch and working directory before edits. Check the review
result before approving a merge. The recorded run also encountered
provider restrictions during review.

Running Codex as a **worker** is a separate use. The
[Codex engine](https://github.com/shftwst/faff/blob/main/plugin/skills/faff/bin/lib/engine-codex.js)
can start a short-lived, read-only `codex exec` process outside the project
for selected tasks. That process cannot write the implementation.
[Concurrent review calls](https://github.com/shftwst/faff/pull/579) cover
one stage of the factory.

## Harness and model on a record

Run the following in the agent's shell to see what faff can identify.

```sh
faff harness identify --json
```

| Field | Meaning |
|---|---|
| `harness` | `provenance.harness` if set, otherwise the harness inferred from environment variables. With no signal the fallback is `claude-code`. |
| `model` | The worker model when available, otherwise `provenance.model`, `FAFF_HARNESS_MODEL` or `unknown`. |
| `source` | The strongest source for either field. A declared model can coexist with a fallback harness. |

A result of `claude-code/unknown (default)` in the plain-text output
means the command used its fallback. Check the session or job log before
attributing work to a particular harness or model.

See the [CLI observations](https://github.com/shftwst/faff/blob/main/docs/reference/architecture/codex-cli-observed.md)
for the version tested and the [integration inventory](https://github.com/shftwst/faff/blob/main/docs/reference/architecture/harness-coupling.md)
for the specific tools and permissions a harness supplies.
