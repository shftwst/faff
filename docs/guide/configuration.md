# Configuration reference

Run `faff config get KEY` in the checkout that will do the work. It shows
the effective value, including a built-in default when one exists.

[Set up the factory](setup.md) covers first use. [Change a skill](change-a-skill.md)
covers overrides. The [example file](https://github.com/shftwst/faff/blob/main/.faff/config.example.yaml)
includes review providers, budgets, notifications and model routing.

## Which value wins

| Source | Purpose |
|---|---|
| `.faff/config.local.yaml` | Personal settings on this machine. A matching key normally overrides the shared file. |
| `.faff/config.yaml` | Shared project settings committed to Git. |
| Built-in defaults | Used for keys missing from both files. |

The older root files `.faffrc.yaml` and `.faffrc.local.yaml` are compatibility
fallbacks. Use the paths under `.faff/` for new projects. Agent instruction
files supply no configuration.

Some controls read the shared file directly. In particular,
`autonomous.unattended` in a local overlay cannot grant Sentry permission
to abort a job. See [automatic stops](unattended.md#when-nobody-is-watching).

The merge gate reads `autonomous.unattended` from the base branch, the branch
being merged into. For an automated (L3) run with no custody stamp, the gate
refuses the merge when the base branch commits `autonomous.unattended: true`,
whatever a local file says. A local `true` still counts. The gate keeps the
setting against local config only when the declaration is committed on the base
branch. A declaration added in a local file or at job time can still be undone
by a local file.

| Command | Result |
|---|---|
| `faff config path` | Path to the configuration faff found. |
| `faff config defaults` | Built-in values, independent of the checkout. |
| `faff config get slots.review` | Effective review skill, including overrides. |
| `faff config dump` | Merged file contents without defaults. May contain private values. |
| `faff config resolved` | Run banner with selected settings, paths and overrides. |
| `faff config check` | Parse errors, suspicious values, Git tracking and conflicts. |

`config set` and `config unset` edit shared settings unless passed `--local`.
Use `--dry-run` to preview an edit. Edit lists such as `adversarial.refs`
in YAML, with one entry per line. A local override stays on the machine
that wrote it.

## Skill directories

The [linked installer](setup.md#link-the-skills) reads `install.skill_targets`
from the **faff checkout** when you use `--global`. By default it links
skills into `~/.agents/skills` and `~/.claude/skills`. A list of directories
replaces both defaults. For example, to link skills only for tools that
read `~/.agents/skills`, add this to the checkout's `.faff/config.local.yaml`.

```yaml
install:
  skill_targets:
    - ~/.agents/skills
```

Use absolute paths or paths beginning with `~/`. If the list has no usable
entries, the installer uses both defaults. Check the paths with
`bash scripts/link-skills.sh --global --dry-run` before applying changes.
Changing the list leaves existing links in earlier directories in place.

## Factory settings

The [factory setup](setup.md#select-the-factory-skills) selects these
five skills for both interactive and automated work. Run
`faff config defaults` to see which ones your installation uses when
a slot is unset. The [skills reference](skills.md#alternative-skills)
lists alternatives for each slot.

| Key | Factory skill | Effect |
|---|---|---|
| `slots.methodology` | `faffter-dark-methodology-agile-delivery` | Order work by value, risk and dependencies. |
| `slots.spec` | `faffter-dark-nlspec` | Record decisions, scenarios and completion criteria. |
| `slots.spec_review` | `faffter-dark-spec-review` | Challenge the spec from several perspectives when a review service is available. |
| `slots.review` | `faffter-dark-adversarial-review` | Follow a passing standard code review with a second opinion. |
| `slots.concurrency` | `faffter-dark-concurrency-parallel` | Build independent changes in separate worktrees. |

**Existing projects.** A pinned skill stays pinned. An unset key follows
the installed version's default. Check both files before upgrading an
automated job. To retain your earlier choices, [set the skills explicitly](change-a-skill.md).
To follow a default again, remove the override for that key.

Review services and credentials have no built-in destination. Without a
configured service, spec selection can return `single-pass` and code review
can return `needs-human`. [Choose a reviewer](setup.md#choose-a-reviewer)
before starting an automated build.

## Review services

A skill chooses the checks to run. A **backend** tells faff where a
model request can go. The [setup example](setup.md#choose-a-reviewer)
uses one named backend for every review.

| Key | Meaning |
|---|---|
| `backends.NAME` | A service definition with `provider`, `host` and `model`. `api_key_env` names the environment variable holding a key. |
| `adversarial.refs` | Shared list of backend names, tried in order. The architecture decision check uses this list. |
| `adversarial.spec_review.refs` and `adversarial.code_review.refs` | Separate lists for the specification and the diff. |
| `adversarial.spec_judge.refs` and `adversarial.build_judge.refs` | Separate lists for judging disputed findings. |
| `adversarial.prdr_review.refs` | Optional list for challenges to product requirement decisions. |
| `adversarial.timeout` | Time in seconds for one attempt. A role can have its own `timeout`. |
| `adversarial.deadline` | Time limit in seconds for the review across attempts. |

A non-empty list of names for a role takes precedence. An empty list
falls back to the shared settings. An unknown backend name is an error.
Older projects can also have inline `adversarial.backends` or a host and
fallbacks under `adversarial`. Check the [resolved destinations](cli.md#check-which-model-will-run)
on each runner. A fallback can receive the same data as the first service.

## Limits and records

| Key | Default | Meaning |
|---|---|---|
| `concurrency_max` | `4` | Maximum independent builds at once. Overlapping changes run in sequence. |
| `convergence.enabled` | `true` | Consider follow-up work in later waves. `--no-converge` limits the current invocation. |
| `budget.max_attempts` | Unset | Build attempts, including failures. `--max` overrides it. |
| `budget.until` | Unset | Local time on the runner, `HH:MM`. `--until` overrides it. |
| `budget.tokens` | Unset | Token limit. Check `tokens_source` for estimates. |
| `budget.cost` | Unset | Cost limit using model prices. Estimated usage can leave cost unknown or only partly measured. |
| `budget.at_ceiling` | `stop` for ordinary runs, `escalate` for lights-out | Other policies are `narrow` and `park-until-window-reset` with a [token window](self-hosted-rig.md#set-limits-before-scheduling). |
| `intake_gate` | `warn` | Warn about missing intake provenance. Alternatives are `block` and `off`. |
| `gates.fallback` | `fail-closed` | Missing local checks stop delivery. |
| `gates.partial` | `warn` | Warn on partial coverage. `needs-human` asks for a decision. |
| `post_merge.check` | `on` | Recheck automated deliveries after merge. Interactive work skips this step. |
| `logging` | `full` | Keep detailed logs. `essential` still produces run records. |
| `capture.decision_kernel` | Off unless set to `"on"` | [Record decision inputs and actions](inspect-a-run.md#inspect-a-decision) when available. |
| `bundle_store` | `local` | Store recovery bundles locally. `git-remote` publishes to the Git remote. |

See [set a stopping point](unattended.md#set-a-stopping-point) for attempt,
time and spend limits. Treat `.faff/runs/` as private. It can contain signing
keys. [Verify and retain the evidence](verify-run-evidence.md#keep-a-copy)
you need.

## Appetite

`appetite` controls which judgement calls faff can make within the work you
authorized. It cannot opt in a ticket or waive a required review.

| Value | Example of how faff handles tracker structure it created |
|---|---|
| `low` | Report a proposed change without writing it. |
| `medium` | Make unambiguous changes such as assigning a default destination. |
| `high` (default) | Reorder clear dependencies and propose a scope reduction for approval. |
| `full` | Manage project structure and add follow-up scope. |

## Tracker

A shared configuration for a Linear team using GitHub can be as short as
the following. Replace the team key and repository.

```yaml
tracking:
  tracker: linear
  team_key: APP
  repo: org/repo
```

| Key under `tracking` | Purpose |
|---|---|
| `tracker` | Tracker type, such as `linear`, `github` or `jira`. Access depends on the connected tools. |
| `team_key` | Team for a single-team project. For multiple teams use `teams` and `default_team`. |
| `repo` | Repository slug. See the [lights-out restrictions](unattended.md#lights-out-preview) before using this with the preview. |
| `label_prefix` | Prefix for control labels. Defaults to `faff`. |
| `comment_max_chars` | Most characters the tracker accepts in one comment. Unset, it is 100,000 for `linear` and unknown for other trackers. A review evidence comment over it, less a margin of 1,000, is posted in numbered parts. |
| `control_labels.automate` | Custom name for the human-controlled opt-in label. `faff labels` lists the effective names. |

**Linear with GitHub.** A workspace rule that moves linked tickets to
In Progress when a pull request opens can also affect tickets mentioned
in the body. Disabling that rule affects hand-written pull requests too.
Check the workspace rule when investigating an unexpected status change.
Linking and closing on merge are separate settings.

## Record locations

Paths are relative to the repository root. These keys sit under `tracking`.

| Key | Default | Contents |
|---|---|---|
| `spec_docs_path` | `docs/specs/` | Specifications |
| `prd_docs_path` | `docs/prd/` | Product requirements |
| `prdr_docs_path` | `docs/prdr/` | Product requirement decisions |
| `adr_docs_path` | `docs/adr/` | Architecture decisions |
| `adr_superseded_docs_path` | Same as `adr_docs_path` | Superseded decisions. A different directory moves them on supersession. |
| `spike_docs_path` | `docs/spikes/` | Investigations |
| `templates_path` | `.faff/templates/` | Project templates |

`faff config adr-superseded-docs-path` prints the resolved location.
Validation and numbering include both decision directories when they differ.
