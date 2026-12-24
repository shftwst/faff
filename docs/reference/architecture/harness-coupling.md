# Agent environment integration points

A harness loads the [skills](../../guide/skills.md), starts workers and
supplies tools and permissions. The CLI and the skills are shared across
harnesses. The [capability matrix](../../guide/harness-support.md) lists
the workflows demonstrated with each one.

## Disposition vocabulary

| Term | What a port needs |
|---|---|
| `portable` | Reuse the file format or CLI as it stands. |
| `adapter` | Map a tool, setting, credential or invocation to the new environment. |
| `down-stack` | Enforce the rule in the runner, repository or CI. Keep local hooks for early feedback. |
| `drop` | Remove the dependency on a harness feature. Carry the instruction in skill prose or a CLI command. |

## The seams

Paths under `bin/lib` refer to the [bundled CLI](../../../plugin/skills/faff/bin/lib/).
The [harness register](../../../plugin/skills/faff/bin/lib/harness.js) uses the
bold row names for `faff harness check`. Passing that check establishes
that the registered references resolve. Test each workflow separately.

| Integration point | Disposition | What to inspect |
|---|---|---|
| **Skills + frontmatter** | `portable` | The [skill files](../../../plugin/skills/) follow the Agent Skills format. Check discovery and installation separately. |
| **Deterministic CLI** | `portable` | The shipped Node.js commands run independently. Transcript accounting in `budget.js` and hook installation in `hooks-ensure.js` depend on the host. |
| **Stop hooks** | `down-stack` | [Claude Code hooks](../../guide/cli.md#claude-code-hooks) check records during a session. Configure [required CI checks](../../guide/governance-check.md) for the evidence a protected branch should require. |
| **PreToolUse fences** | `down-stack` | `merge-fence.js` and `background-fence.js` catch local actions. Review permissions, protected branch rules and required checks independently. |
| **Subagent dispatch** | `adapter` | The Claude Agent tool launches a worker. `engine.js` and `engine-codex.js` support specific requests through `faff engine call`. |
| **Permission / appetite relationship** | `down-stack` | The runner controls filesystem and network access. `container-check.js` probes the environment. Appetite sets policy within the available permissions. |
| **WorktreeCreate hook** | `drop` | `faff worktree ensure` invokes [the setup script](../../../plugin/skills/faff-graft/setup-worktree.sh) directly. |
| **Model / effort lanes** | `adapter` | `backends.js` resolves named backend records. Check the selected model, endpoint and credential source for each role. |
| **Concurrent build fan-out** | `adapter` | [Each launcher](#concurrent-build-fan-out) supplies worktrees. The [parallel skill](../../../plugin/skills/faffter-dark-concurrency-parallel/SKILL.md) assigns independent worktrees and verifies evidence before merge. |
| **Headless session entry** | `adapter` | Check the [session requirements](#headless-session-entry). The [runner](../../guide/self-hosted-rig.md) and [evaluation driver](../../../eval/cli-driver.mjs) start sessions with different permissions. |
| **Tracker MCP access** | `adapter` | The [tracker rules](../../../plugin/skills/faff/references/tracker.md) resolve the configured connector, including deferred tools, or Git-only operation. |
| **Skill-to-skill chaining handoff** | `drop` | For [handoffs](#skill-to-skill-chaining-handoff), the [shared kernel](../../../plugin/skills/faff/references/kernel.md) describes sibling skill invocation. |
| **Session context file** | `adapter` | [AGENTS.md](../../../AGENTS.md) holds contributor guidance. [CLAUDE.md](../../../CLAUDE.md) points to it. Verify which file a new harness loads. |
| **Turn-continuation / next-step-offer posture** | `drop` | The kernel and [park rules](../../../plugin/skills/faff/references/park.md) say when to offer an interactive next step and how to report a blocked automated ticket. |

### Concurrent build fan-out

A parallel build needs a writable worktree and a way to return the ticket,
outcome, pull request and supporting evidence. A worker that publishes a
branch also needs permission to push. The launcher determines which
credentials it passes on. Repository access and model access are separate
decisions.

A new launcher must preserve `concurrency_max`, serialise conflicting
changes and return enough evidence for the dispatcher to check the merge.
A successful read-only `codex exec` call demonstrates only the worker call.
See the [observed CLI behaviour](codex-cli-observed.md) for the version
tested.

### Headless session entry

An automated session needs the intended checkout, a persistent run directory
and a reliable exit status. The [job handoff](../../guide/self-hosted-rig.md#capture-the-run-directory)
connects the finished session to its ledger. A successful session exit
does not establish a successful merge.

The evaluation driver creates a separate `CLAUDE_CONFIG_DIR` for each
repetition. Its `forwardCredentials` function copies the OAuth file with
mode `0600` for the frontier run only. Keep repetitions isolated and withhold
provider credentials when the endpoint belongs to another provider.

### Skill-to-skill chaining handoff

A handoff transfers the current task to a sibling skill in the same
conversation. Where a Skill tool is unavailable, the agent can read the
sibling instructions and continue in context. Starting a separate worker
for a contract or a build has its own access and evidence requirements.

## How to extend

Add one row for each new integration point before implementing it.
Name the responsible file or check, select a disposition and record the
workflows demonstrated in the capability matrix.
