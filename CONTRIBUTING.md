# Contribute to faff

Start with [the factory](README.md) and the [contributor rules](AGENTS.md).
Propose changes by pull request. The project has no public issue tracker.
[Report vulnerabilities privately](SECURITY.md).

## Set up a checkout

Use Git and Node.js 22.18 or later for development. People running the
shipped JavaScript need Node.js 20 or later. There is no root package
installation.

Choose the directory your harness reads. Preview the changes before applying
them. The following example [links the skills](docs/guide/setup.md#link-the-skills)
for Codex and Claude Code from the main checkout.

```sh
bash scripts/link-skills.sh --global --dry-run
bash scripts/link-skills.sh --global
bash scripts/link-skills.sh --global --status
```

With `--global` the script uses the main checkout even from a linked
worktree. [Configure the target directories](docs/guide/configuration.md#skill-directories)
to change where it installs. Omit `--global` on all three commands for
worktree-local skills in `.claude/skills`. Both forms link `faff` and
`commissaire` in `~/.local/bin` and activate [the tracked Git hooks](.githooks/).
Use `--unlink` with the same scope to remove the links.

## Make the change

| Change | What to include |
|---|---|
| CLI behaviour | Tests under `test/` and the corresponding [CLI entry](docs/guide/cli.md). Register new commands in the region and test coverage maps. |
| TypeScript | The source, regenerated JavaScript beside it and `build-manifest.json`. New library modules use TypeScript. |
| Skills | Read the [skill standard](docs/reference/skill-authoring.md) first. Keep shared instructions in the gateway. |
| Documentation | Pick a [Diátaxis type](docs/concept/positioning-and-language.md#documentation-types), link the page in the [index](docs/guide/intro.md) and add it to [the sidebar](website/sidebars.js). |

For a TypeScript edit, build the files that installations actually use.

```sh
(cd plugin/skills/faff && npm ci && npm run build)
```

For documentation, build the site and follow the changed links. Start the
preview with `npm --prefix website run serve`.

```sh
(cd website && npm ci && npm run build)
```

## Run the checks

Run from the repository root. Use a fresh checkout for the full suite
if your working directory also contains other checkouts.

```sh
node --import ./test/hermetic-env.mjs --test
node plugin/skills/faff/bin/faff validate-adapters
node plugin/skills/faff/bin/faff lint-refs
node plugin/skills/faff/bin/faff lint-cli-doc
node plugin/skills/faff/bin/faff lint-cli-coverage
node plugin/skills/faff/bin/faff regions check
```

The test preload removes ambient `FAFF_*` and `CLAUDE_*` variables before
loading tests. It keeps `FAFF_REQUIRE_DOCKER` so jobs that require Docker
fail if it is unavailable. Leave the path off for the whole suite. To
reproduce a CI shard, add `--test-shard=N/8` for Node 20 or
`--test-shard=N/6` for the rebuilt Node 24 suite, starting at N=1.
Each Node 20 coverage artifact contains a line summary and a
`raw-N.tar.zst` archive of the original V8 dumps.
Put TypeScript fixtures in `testdata/typescript/` so Node's default
discovery skips them.

The `validate-macos` job runs the same Git, filesystem and Bash tests on
Intel macOS 26 for pull requests and Apple Silicon for pushes to main.
It uses three workers. The Linux suite covers the driver fixture that
needs earlier commits.

### Optional Linux checks

The faff repository declares [an executable UNIT runner](scripts/unit-dagger.mjs).
`faff gates discover --json` finds it by name. GitHub still runs its own
checks. The shipped plugin and adopter workflows need no Dagger setup.

Without an engine selection, the runner uses the existing host suite, including
the configured pool and serial tests. To use Dagger, review the checkout
and untracked inputs first. With Dagger 1.0.0 and Docker installed, opt into
an independent local engine in this shell, or select a trusted endpoint
as described in the [Linux contributor guide](.dagger/README.md).

```sh
export DAGGER_ENGINE=image://
./scripts/unit-dagger.mjs --status
./scripts/unit-dagger.mjs test/ci-feedback.test.mjs
node plugin/skills/faff/bin/faff gates discover --json
node plugin/skills/faff/bin/faff gates run --resume --json
```

Use `--status` to see the selected target and the setting that chose it.
This reads local settings without printing the endpoint or connecting.
The first setting present wins, including an empty value for host Node.

| Scope | Setting |
|---|---|
| Current shell or command | `DAGGER_ENGINE` |
| Current local branch | `branch.<name>.daggerEngine` in the clone's Git config |
| Every worktree in a dedicated trusted clone | `dagger.engine` in the clone's Git config |

To retain an approved engine on just the current branch, run the following
from its worktree. Switching branches or detaching HEAD leaves that setting
behind. Review the inputs again if the branch changes hands.

```sh
branch=$(git branch --show-current)
git config --local "branch.${branch:?switch to a local branch}.daggerEngine" "${DAGGER_ENGINE:?select an approved engine first}"
unset DAGGER_ENGINE
./scripts/unit-dagger.mjs --status
```

Remove the setting with `git config --local --unset "branch.$branch.daggerEngine"`
in the same shell.
To use an independent engine across a trusted clone, run
`git config --local dagger.engine image://`. Use
`DAGGER_ENGINE= faff gates run --resume --json` for a host-only run.
Keep shared engines away from untrusted branches. Never commit a private
endpoint or store credentials in Git config.

With an engine selected, test paths run focused feedback on Node 20 and
24. Without paths, the runner calls `dagger call ci check` once for the
Linux suite and runs the fresh host integration tests in parallel. Both
must pass. The two PostgreSQL cases share a port and run sequentially.
Run only one copy of the live integration suite per Docker host. Set
`FAFF_REQUIRE_DOCKER=1` to fail if Docker is unavailable. The runner
stages tracked and nonignored new files in a temporary directory, filters
common secrets and refuses a pass if the inputs change during the run.
Pass `--fresh` to the script to rerun verification. If a selected engine fails, fix the
problem or explicitly deselect it before retrying. A failed run never
silently retries against a different target.

The gate runs the script as one unit. For file-by-file resume on a
slower host, add `./scripts/unit-dagger.mjs` to `gates.exclude` in your
local faff configuration, retaining any existing exclusions. This restores
the workflow-derived unit commands for `gates run`. Discovery still lists
the script. GitHub checks remain unchanged.

### Tests affected by an edit

For repeated edits on a trusted branch, learn the test inputs once on a
clean checkout of the base with Dagger selected. The first call runs both
Linux suites with tracing and can take several minutes. The engine can
reuse that result for other clients. The local map is keyed by the base
Git tree, so another checkout on the same machine can use it. A repeated
call for that tree reads the local map without contacting the engine.
Remove the matching `~/.cache/faff-dagger/test-inputs-<tree>.json` to
download it again.

```sh
./scripts/unit-dagger.mjs --status
./scripts/unit-dagger.mjs --learn
```

In the working checkout, review all inputs and the selected target again.

```sh
./scripts/unit-dagger.mjs --affected --list
./scripts/unit-dagger.mjs --affected
```

The preview works offline. It compares the current files with the common
ancestor of HEAD and the local `origin/main` ref. Fetch first if that ref
is stale. Use `--base=HEAD` for uncommitted edits only, or `--base=<ref>`
to compare with another branch. Both commands include staged, unstaged
and nonignored untracked files. The working bytes take precedence.
An unchanged tree runs nothing and the execution command exits nonzero.

The map joins file reads and modules loaded by tests and their Node
children on both runtimes. It includes indirect imports. A changed test
selects itself even without a map. For TypeScript edits the runner also
looks up consumers of the committed JavaScript. Unknown inputs, deletions,
shared configuration, live integration tests and selections above 80 files
use the full runner. The preview explains which mode it chose.

For a quick check with the installed Node version, use
`DAGGER_ENGINE= ./scripts/unit-dagger.mjs --affected`. A focused host run
uses a temporary home so Git fixtures avoid personal signing settings.
It checks the working files on this machine. Select Dagger to check both
Linux runtimes, the compiler and the rebuilt output. A temporary home
does not isolate untrusted code. Full host checks retain the normal
environment for Docker and other integrations.

This is feedback for editing. Dynamic paths, branches the last run missed,
non-Node processes and platform differences can escape observation.
Use an explicit test path for a suspected dependency. A focused result
never replaces `faff gates run --resume --json` or GitHub validation.

## Dependency updates

[Renovate configuration](renovate.json) covers the plugin build tooling and
website npm manifests/lockfiles, external actions in `.github/workflows/` and
`.github/actions/`, and `operations/fly/governor/Dockerfile`. Test fixtures and
historical evidence under `test/`, `testdata/` and `verification/` are excluded.
The current composite actions contain shell steps only, so their manifests have
no external action versions to extract. Their paths remain included for future
external references. Add new production sources to `includePaths` when introducing them.

Renovate opens and [updates routine branches](https://docs.renovatebot.com/configuration-options/#updatenotscheduled)
on Mondays between 00:00 and 06:00 UTC, with at most five open PRs and
two new PRs per hour. If a routine PR falls behind `main` outside that
window, bring it up to date before merging and wait for fresh checks.
[Vulnerability fixes](https://docs.renovatebot.com/configuration-options/#vulnerabilityalerts)
can open and update at any time.

Non-major plugin, website and Actions changes have
separate groups; major upgrades and the governor image remain separately
reviewable, subject to coordinated package-family groups from the recommended
preset. Weekly npm lockfile maintenance uses the same window.

Every update requires human review, the normal CI checks and a human merge.
Repository settings explicitly disable automerge, platform automerge and automatic
approval, including in a final rule applied after preset rules.

An authorised repository administrator must [install or configure the Renovate
GitHub App](https://docs.renovatebot.com/getting-started/installing-onboarding/)
and grant access to `shftwst/faff`, including the permissions requested for
repository contents, pull requests and workflow updates. See the official
[permissions reference](https://docs.renovatebot.com/security-and-permissions/).
Merging this configuration does not itself install or authorise the App.

Validate with Renovate 45.25.2 on Node 24.22.3 (or a runtime supported by that
Renovate release); run these build-time tools from the repository root:

```sh
npm exec --yes --package=node@24.22.3 --package=renovate@45.25.2 -- renovate-config-validator --strict renovate.json
RENOVATE_CONFIG_FILE="$PWD/renovate.json" LOG_LEVEL=debug LOG_FORMAT=json \
  npm exec --yes --package=node@24.22.3 --package=renovate@45.25.2 -- renovate --platform=local --dry-run=extract --print-config=true
```

The extraction-only run reads local dependency sources without resolving upgrades
or writing remote branches/PRs. Inspect its `Extracted dependencies` and resolved
configuration records. Local validation/discovery does not prove hosted App
activation or that an update PR has been opened.

## Open a pull request

1. Explain what changes for an operator, how you checked it and any
   remaining limits. Link [decisions](records/adr/) or
   [specifications](records/specs/) readers can access.
2. Sign off each commit with your own Git identity. `git commit -s` and
   the tracked `prepare-commit-msg` hook add the `Signed-off-by` trailer.
   It certifies the [Developer Certificate of Origin v1.1](https://developercertificate.org).
3. Give the pull request a Conventional Commit title. The squash commit
   takes that title and release-please uses it to determine releases.
   Leave version changes to release-please.
4. Check that CI passes, including the `dco` check.

## Licence

Contributions use the same [Apache-2.0 licence](LICENSE) as the project.
See [the licence commitment](records/adr/0105-adopt-a-dco-for-contributions-and-commit-to-remaining-apache-2-0.md).
