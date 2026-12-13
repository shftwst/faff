# Set up the factory

Use this guide to connect a Git repository, a tracker and a reviewer. By the
end you should be able to name the project, the account that can push changes
and the service that will receive each review. No tickets need to be marked
for automation during setup.

## Install the skills

Use Git and Node.js 20 or later on macOS, Linux or WSL2. For GitHub, install
the GitHub CLI (`gh`) and sign in with the account that will run the job.

Pick one installation below. Check [what your harness can run](harness-support.md)
before planning an automated job.

### Link the skills

Use this path for Codex, Claude Code or another harness that reads Agent
Skills. Keep the faff checkout where the links can reach it. If you already
have a checkout, start at its root and skip the first two commands.

```sh
git clone https://github.com/shftwst/faff.git
cd faff
bash scripts/link-skills.sh --global --dry-run
```

Check the proposed locations. By default, the installer links each skill
into both `~/.agents/skills` and `~/.claude/skills`. It also links `faff`
and `commissaire` in `~/.local/bin` and enables Git hooks in the faff
checkout. To change the skill directories, set
[`install.skill_targets`](configuration.md#skill-directories) in that
checkout and repeat the preview.

```sh
bash scripts/link-skills.sh --global
bash scripts/link-skills.sh --global --status
export PATH="$HOME/.local/bin:$PATH"
faff version
```

Check the links for `faff-onboard` and `faff-prep`. Make sure the agent's
shell can also find `faff`. The `export` above applies to this shell and
programs started from it. [Connect the project](#connect-the-project) in
the repository you want to work on.

### Claude Code marketplace

In Claude Code, run each line separately.

```text
/plugin marketplace add shftwst/faff
/plugin install faff@faff
```

Start a new session. Type `/faff:` and check that `faff-onboard` appears.
See [running the CLI](cli.md#running-it-by-hand) if `command -v faff`
prints nothing in your shell.

## Connect the project

Open the project root in a new agent session. Connect the tracker in
**that harness**. A connection in another harness does not carry over.

Ask your agent to use the [`faff-onboard` skill](skills.md#invoke-a-skill).
For example, in Codex you can ask "Use faff-onboard to set up this
repository." With the Claude Code marketplace plugin, enter
`/faff:faff-onboard`.

1. Choose a shared setup for the factory. Choose local setup for a personal
   trial, or pass `--local` to make that choice up front.
2. Check the proposed tracker, team and Git remote. With several teams,
   confirm where new tickets should go. If you expected a tracker and see
   Git-only mode, connect the tracker before saving.
3. Check the proposed template mappings and the file preview. Confirm the
   settings you want to write.

| Setup | Configuration | Ignored files | Claude Code hooks |
|---|---|---|---|
| Shared | `.faff/config.yaml` | `.faff/.gitignore` | `.claude/settings.json` |
| Local | `.faff/config.local.yaml` | `.git/info/exclude` | `.claude/settings.local.json` |

Onboarding preserves an existing configuration. For changes,
[find the active files](configuration.md#which-value-wins). If you decline
setup when another interactive skill offers it, faff still creates a
minimal shared config and sets up ignores and hooks. Use `faff-onboard`
later to finish. An automated job never makes this offer.

**Check which rules apply.** Onboarding can write the Claude Code settings
above from any harness. Only a harness that reads those settings will run
[those hooks](cli.md#claude-code-hooks). In Claude Code, check the setup
summary for skipped hooks. In other harnesses, check the worktree and
review results yourself. Use [required CI checks](governance-check.md)
for evidence the repository should require before merge.

Ask your agent to use `faff-wtf` to show the queue. Confirm that you
recognise the tickets and the team. Leave the automation label off for now.

## Select the factory skills

Check `faff config defaults` for the skills shipped with your installation.
If they match the choices below and you have no overrides, continue to
[choose a reviewer](#choose-a-reviewer).

To pin parallel builds and independent review across versions, merge
these entries into `slots` in the project's `.faff/config.yaml`. Use
`.faff/config.local.yaml` for a private trial.

```yaml
slots:
  methodology: faffter-dark-methodology-agile-delivery
  spec: faffter-dark-nlspec
  spec_review: faffter-dark-spec-review
  review: faffter-dark-adversarial-review
  concurrency: faffter-dark-concurrency-parallel
```

Check `faff config get slots.review` and `faff config get slots.concurrency`
in the runner's checkout. A local override takes precedence over shared
settings. To keep [single-pass reviews or sequential builds](skills.md#alternative-skills),
set those slots explicitly.

## Choose a reviewer

The factory requests a second opinion on code. Pick a review model from a
different family than the builder where possible. Approve **every** service
in the fallback list to receive the specifications and diffs it will review.

For an OpenAI-compatible service running locally, add the following two
top-level sections to the configuration. Replace `your-served-model` with
the exact model ID served at the address. Use the address reachable from
the actual job. Inside a container, `127.0.0.1` refers to that container.

```yaml
backends:
  reviewer:
    provider: openai
    model: your-served-model
    host: http://127.0.0.1:11434/v1
adversarial:
  refs:
    - reviewer
```

If the service requires a key, put `api_key_env: REVIEW_API_KEY` beside
`model`. Supply the value through the runner's environment. Keep credentials
out of configuration files, commits and job logs. If those sections already
exist, edit them in place. The [example configuration](https://github.com/shftwst/faff/blob/main/.faff/config.example.yaml)
shows separate lists for each kind of review.

Check the four lists from the job environment. The first two review the
spec and the code. The last two judge disputed findings and can send
evidence to different services.

```sh
faff adversarial-backends --consumer spec_review
faff adversarial-backends --consumer code_review
faff adversarial-backends --consumer spec_judge
faff adversarial-backends --consumer build_judge
```

With the shared list above, all four commands should exit `0` and show
the intended reviewer first. Exit `3` means no chain was configured.
For exit `2`, correct the invalid configuration. These commands resolve settings without sending a request.
Check the first real review for a response from the intended service.
An outage can leave a recorded skip and still allow an ordinary merge.
[Check for skipped reviews](inspect-a-run.md#trace-a-shipped-ticket)
even when the run finishes cleanly.

When the factory reviews architecture or product decisions, also check
the [shared and decision-specific lists](configuration.md#review-services).

```sh
faff adversarial-backends
faff adversarial-backends --consumer prdr_review
```

### Work without a second reviewer

For an interactive trial without a review service, explicitly choose
single-pass spec and code review. These commands write personal overrides.
Review any existing values before replacing them.

```sh
faff config set slots.spec_review faffter-noon-spec-review --local
faff config set slots.review faffter-noon-review --local
```

Both review stages now have one pass. The lights-out preview requires
adversarial review at both stages. Remove the overrides with
`faff config unset slots.spec_review --local` and
`faff config unset slots.review --local` when your reviewer is ready.

## Check the runner

Run these checks from the repository root. Read warnings as well as the
exit status.

```sh
faff config check
faff config get slots.review
faff validate-adapters --configured
faff tracker probe --json
faff gates discover
```

- Check the tracker and the selected review skill. Resolve any missing
  skills. If tests are missing from discovery, fix that before delegating.
- Inspect the shared changes with `git status --short`. Commit the intended
  configuration, ignores and hooks so a fresh checkout can use them.
  A private trial stays local. Repeat the checks in the runner's checkout.
- For automated GitHub delivery, [check authentication, branch rules and
  containment](unattended.md#run-one-ticket) before you mark a ticket.

Next, [choose one ticket](adopting-by-change-class.md) or
[work through the example interactively](walkthroughs.md).
