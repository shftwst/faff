# Skills and slots

A **skill** is an instruction set for a specific job. A **slot** names the
skill faff calls for one step, such as reviewing a diff. The table of
[factory settings](#factory-settings) lists the skills used in this guide.
See [change a skill](change-a-skill.md) to replace one.

## Invoke a skill

Use the skill name in your agent session. For example, ask "Use faff-prep
to write a specification for APP-42." Here `APP-42` is a ticket to disable
CSV export when a filter returns no rows. Supply your own ticket ID.

| Job | Skill | What to look for |
|---|---|---|
| Set up a repository | `faff-onboard` | Confirm the tracker, team and repository before saving. |
| Run eligible work | `faff-beep-boop` | The [automated run](unattended.md) can merge changes. Check the runner before authorising work. |
| Review the queue | `faff-wtf` | Read the reasons for parked work and the next available tickets. |
| Specify one ticket | `faff-prep` | Check the attached spec for decisions and testable acceptance criteria. |
| Build one ticket interactively | `faff-graft` | Review the evidence before deciding whether to merge. |
| Capture a request | `faff-jot` | Confirm the proposed tickets before creation. |
| Order the backlog | `faff-tidy` | Check duplicates, dependencies and proposed status changes. |
| Break down a project | `faff-plot` | Confirm the proposed work and its dependencies. |
| Review the roadmap | `faff-map` | Check that the work adds up to the intended outcome. |

In Codex, select the linked skill or request it by name. Start the next
step yourself if the agent stops after a handoff. [Harness support](harness-support.md)
covers the difference between interactive handoffs and automated runs.

### Slash commands

Claude Code adds a prefix according to how you installed the skills.

| Installation | Prepare the example ticket | Build it interactively |
|---|---|---|
| Marketplace plugin | `/faff:faff-prep APP-42` | `/faff:faff-graft APP-42` |
| Linked skills | `/faff-prep APP-42` | `/faff-graft APP-42` |

See [one automated ticket](unattended.md#run-one-ticket) or
[an interactive build](walkthroughs.md).

## Factory settings

[Select the factory skills](setup.md#select-the-factory-skills) for
parallel delivery and independent review. Check the effective values
in the repository where the job will run.

```sh
faff config get slots.review
faff config get slots.concurrency
faff config get concurrency_max
```

| Slot | Factory skill | What it controls |
|---|---|---|
| `methodology` | `faffter-dark-methodology-agile-delivery` | Orders work by value, risk and dependencies. |
| `spec` | `faffter-dark-nlspec` | Writes a detailed specification with decisions, scenarios and completion criteria. |
| `spec_review` | `faffter-dark-spec-review` | Challenges the proposed approach from the selected architecture, security, delivery and testing perspectives. |
| `concurrency` | `faffter-dark-concurrency-parallel` | Builds independent changes in separate worktrees, up to `concurrency_max` (default 4). Changes that overlap run in sequence. |
| `review` | `faffter-dark-adversarial-review` | Runs the standard review first. A pass triggers a second opinion on the diff. |
| `ship` | `faffter-noon-ship` | Merges through `faff merge-gate`. With this skill, `shipped` means merged. Deployment is separate. |

## Review behaviour

The following checks use both adversarial review skills. The configured
providers determine
which models can receive the spec or diff. See
[choose a reviewer](setup.md#choose-a-reviewer) for setup and
[configuration](configuration.md) for the file format.

```sh
faff adversarial-backends --consumer spec_review
faff adversarial-backends --consumer code_review
faff adversarial-backends --consumer spec_judge
faff adversarial-backends --consumer build_judge
faff spec-review-lenses --tags public-api
```

The first four commands list the reviewers and judges without calling
the models. Exit `3` means no chain was configured. The last command
shows how faff would review a public API change. Decision records can
use [other review services](configuration.md#review-services).

- **Spec review** uses separate challenges when faff resolves a provider.
  Otherwise the selector returns `single-pass`. The lights-out preview
  requires a configured chain.
- **Code review** returns `needs-human` if the second opinion has no configured
  provider. A configured provider outage can leave a recorded skip on an
  ordinary run. Where the second opinion is mandatory, an outage can produce
  `unavailable` and a bounded retry. Check the review findings on the ticket
  before counting a second opinion.

## Other slots

| Slot | Default skill | Job |
|---|---|---|
| `intake` | `faffter-noon-intake` | Collect the request and constraints for new work. |
| `prd` | `faffter-noon-prd` | Check whether a product requirements document has verifiable stopping conditions. |
| `architecture` | `faffter-noon-architecture` | Propose a design for a new runnable component. |
| `adr` | `faffter-noon-adr` | Write up a settled architecture decision. |
| `env` | `faffter-noon-env-compose` | Start and health-check a test environment with Docker Compose. |
| `transport` | `faffter-noon-transport-private-network` | Resolve how the evaluator reaches that environment. |
| `env-code-interface` | `faffter-noon-env-code-interface` | Expose a code component through the Node bridge. |
| `evaluator` | `faffter-noon-evaluate` | Exercise the running feature against the full spec. See [agent lanes](architecture.md). |
| `routing_adaptor` | `faffidavit-routing` | Assign a routing verdict using the spec, blockers and park history. |
| `rendering_adaptor` | `faffidavit-rendering` | Format reports for people. Formatting has no effect on admission. |

## Alternative skills

Pin these skills to use a shorter specification, single-pass reviews
or one build at a time. Run `faff config defaults` before removing a pin
to see which skill will take its place if no other override applies.

| Behaviour | Slot | Skill |
|---|---|---|
| Priority and dependency ordering | `methodology` | `faffter-noon-methodology-thematic` |
| A shorter spec | `spec` | `faffter-noon-spec` |
| One spec-review pass | `spec_review` | `faffter-noon-spec-review` |
| Standard code review alone | `review` | `faffter-noon-review` |
| One build at a time | `concurrency` | `faffter-noon-concurrency-sequential` |

The lights-out preview requires both adversarial reviewers. See
[change a skill](change-a-skill.md) for selecting an alternative or
[adding a reviewer](change-a-skill.md#bring-your-own-reviewer).
