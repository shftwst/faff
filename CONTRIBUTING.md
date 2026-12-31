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
`faff gates discover --json` finds it by name. The shipped plugin and
adopter workflows need no Dagger setup. GitHub runs its own checks.

#### Start in the target worktree

Use the checkout's CLI so that a different installed version cannot change
discovery. Review tracked and untracked inputs before sending code to an
engine. Install the compiler tools once per checkout, and again when the
lockfile changes.

```sh
git status --short
uname -s
./scripts/unit-dagger.mjs --status
node plugin/skills/faff/bin/faff gates discover --json
npm ci --ignore-scripts --no-audit --no-fund --prefix plugin/skills/faff
```

Discovery lists candidate commands. The run records which ones executed.
For the inner loop, [preview affected tests](#tests-affected-by-an-edit).
Run a known file directly with `./scripts/unit-dagger.mjs test/ci-feedback.test.mjs`.
Use the same commands inside Linux or directly on macOS.

| Where the harness runs | Where to run the full checks |
| --- | --- |
| Inside a Linux box | Stay inside it. Keep its selected engine. Use `docker info` to verify the separate daemon for live integration tests. |
| On the Mac | Use the approved Mac engine for UNIT and the Mac's Docker runtime for live tests. Use the [Linux launch](#launch-the-linux-gates-from-macos) when you need Linux gate discovery. |

Outside graft, run the following **once** in the chosen environment.

```sh
FAFF_REQUIRE_DOCKER=1 node plugin/skills/faff/bin/faff gates run --resume --json
```

In graft, follow `faff graft verify-build` for the active run. A standalone
test or a second ladder cannot replace its recorded result. Check the
returned rungs, skipped steps and exit code. Resume an incomplete run in
the same worktree and environment. See [timeouts](#reading-a-unit-timeout).

#### Launch the Linux gates from macOS

For an active graft, [verify the existing build](#verify-a-graft-in-a-scratch-build).
The standalone example below runs the gates outside graft.

This example uses an existing [agent-box](https://github.com/shftwst/agent-box)
installation with an operator-approved Dagger socket. Start the guest
using the operator's instructions first. The box runs the command without
starting another model. The project setup runs on the Mac and the box
can use your usual harness state. Use only trusted projects.

Run in the configured launch directory. For a standalone checkout leave
`target=.`. For a linked worktree under this directory, set
`target=.worktrees/my-branch` instead. The launch directory must already
contain both the worktree and its Git metadata at the same paths. Never
mount your home directory, host Docker socket or SSH keys to fix a
missing path.

```sh
target=.
CODEX_BOX_EXEC=1 codex-box --no-ssh --engine rootless -- bash -euc '
  cd -P -- "$1"
  git rev-parse --verify HEAD >&2
  ./scripts/unit-dagger.mjs --status >&2
  case ${DAGGER_ENGINE:-} in
    unix://*) test -S "${DAGGER_ENGINE#unix://}" ;;
    *) echo "Expected the configured Dagger socket" >&2; exit 1 ;;
  esac
  docker info >/dev/null
  npm ci --ignore-scripts --no-audit --no-fund --prefix plugin/skills/faff >&2
  node plugin/skills/faff/bin/faff gates discover --json >&2
  export FAFF_REQUIRE_DOCKER=1
  exec node plugin/skills/faff/bin/faff gates run --resume --json
' faff-linux "$target"
```

For Claude Code replace `CODEX_BOX_EXEC=1 codex-box` with
`CLAUDE_BOX_EXEC=1 claude-box`. Keep the rest of the command. If already
inside the box, use the [in-session commands](#start-in-the-target-worktree).
If the socket is missing, check the launch directory and the operator's
setup. For a Linux suite alone on a Mac with Docker and Dagger, an
independent `dagger --engine=image:// call ci check` runs the module.
It omits local gate discovery and the live integration tests. On Apple
Silicon [check the architecture](.dagger/README.md#run-from-the-checkout-root)
before comparing timings.

#### Verify a graft in a scratch build

Keep each build in its own directory. An ordinary box reads project
settings from its launch directory. If `--status` reports
`Dagger local image (clone)`, the runner selected the clone's `image://`
setting. The guest profile supplies a socket for this command only.
Never copy another project's env files, move branches into the main
checkout or mount a broader directory to get past this check.

For a Mac harness, use a **command-only** box with an approved
[clean home profile](https://github.com/shftwst/agent-box#clean-home).
Only the child command gets a temporary home. The parent agent keeps its
login and history. Confirm the launcher supports `--clean-home` first.
The profile runs on the Mac, so use only an operator-supplied file outside
the build. It must supply the Linux CLI and the isolated guest socket.

Use the current graft's `wt`, `repo_root`, `run_dir` and `issue`. Set
`build_dir` to the dedicated parent containing the worktree, Git metadata,
controlling clone and run. Set `check_profile` to the approved absolute
profile path. The example uses the controlling clone's CLI for the
bundled gates. Pass the captured spec by path only.

```sh
(
  set -eu
  wt=$(cd -P -- "${wt:?}" && pwd -P)
  repo=$(cd -P -- "${repo_root:?}" && pwd -P)
  run=$(cd -P -- "${run_dir:?}" && pwd -P)
  cd -P -- "${build_dir:?}"
  for dir in "$wt" "$repo" "$run"; do
    case "$dir/" in
      "$PWD/"*) ;;
      *) echo "Outside the build directory" >&2; exit 1 ;;
    esac
  done
  CLAUDE_BOX_EXEC=1 claude-box --no-ssh --engine rootless \
    --clean-home="${check_profile:?}" -- bash -euc '
      cd -P -- "$1"
      repo=$2 run=$3 issue=$4
      spec="$repo/.faff/graft/$issue/captured-spec.md"
      test -r "$spec" || { echo "Missing captured spec" >&2; exit 1; }
      test -r "$run/run-ledger.json" || { echo "Missing run ledger" >&2; exit 1; }
      git rev-parse --verify HEAD >&2
      ./scripts/unit-dagger.mjs --status >&2
      case ${DAGGER_ENGINE:-} in
        unix://*) test -S "${DAGGER_ENGINE#unix://}" ;;
        *) echo "Expected the guest socket" >&2; exit 1 ;;
      esac
      docker info >/dev/null
      npm ci --ignore-scripts --no-audit --no-fund --prefix plugin/skills/faff >&2
      export FAFF_REQUIRE_DOCKER=1
      exec node "$repo/plugin/skills/faff/bin/faff" graft verify-build \
        --worktree "$PWD" --spec "$spec" --run-dir "$run" --issue "$issue"
    ' faff-verify "$wt" "$repo" "$run" "${issue:?}"
)
```

For Codex replace `CLAUDE_BOX_EXEC=1 claude-box` with
`CODEX_BOX_EXEC=1 codex-box`. Preserve any delivery arguments from the
active attempt. Follow the graft's resume and stop rules. If any path
falls outside the authorised build directory, stop and report the missing
input. Never substitute another run or an independent gate result.

Use this only for trusted builds. The box can read and write the whole
build directory and can use the guest cache. Keep code-blind evaluation
in its separate environment without access to either.

#### Select an engine

Without an engine selection the runner uses the existing host suite,
including the configured pool and serial tests. A new clone does not
inherit another clone's settings. Preserve an existing approved selection.
For a private socket supplied by the operator, see the
[Linux contributor guide](.dagger/README.md). To deliberately use a
local engine with Dagger 1.0.0 and Docker, scope the choice to a command.

```sh
DAGGER_ENGINE=image:// ./scripts/unit-dagger.mjs test/ci-feedback.test.mjs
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

#### Reading a UNIT timeout

On macOS, gate selection can skip Linux workflow steps with `os-mismatch`.
The repository runner still counts as one UNIT. With Dagger selected, that
one command runs the full Linux checks, including validation, the compiler,
the rebuilt output and both Node suites. The host runs the Docker tests in
parallel. Check each result. A host pass alone leaves the Linux result open.

Check `./scripts/unit-dagger.mjs --status` in the same worktree and shell.
`Dagger local image` uses the configured container runtime. The runner asks
for `linux/amd64`, so an ARM64 engine may use emulation. A Unix socket can
also lead to a remote machine. Verify where it leads with the operator.
The status command reads settings only.

`exceeds-call-budget` means the whole command outlasted a call. A retry
starts that command again. Only resume a gate that returned `incomplete`
(exit 3). For `needs-human`, report the target, completed checks and the
missing result. Keep the gate open.

For file-by-file resume on a
slower host, add `./scripts/unit-dagger.mjs` to `gates.exclude` in your
local faff configuration, retaining any existing exclusions. This restores
the workflow-derived unit commands for `gates run`. Discovery still lists
the script. GitHub checks remain unchanged.

### Tests affected by an edit

In a trusted checkout, preview the selection before sending code to an engine.

```sh
./scripts/unit-dagger.mjs --status
./scripts/unit-dagger.mjs --affected --quick --list
./scripts/unit-dagger.mjs --affected --quick
./scripts/unit-dagger.mjs --affected
```

The preview works offline and shows one path from a change to each selected
test. The default base is the common ancestor of HEAD and the local
`origin/main`. Fetch first if that ref is stale. Use `--base=HEAD` for
uncommitted changes or `--base=<ref>` for another branch. Both modes
include staged, unstaged and nonignored untracked files. The working bytes
take precedence. With no changes the preview reports `none` and execution
exits nonzero.

| Mode | What runs |
| --- | --- |
| `--affected --quick` | Tests with a specific dependency on the edit, including transitive imports. The runner reports how many broader tests it deferred. It keeps broad checks for an edit with no narrower match. |
| `--affected` | All known consumers, including repository scans, indirect CLI calls and tests with computed inputs. |
| Full fallback | The normal UNIT runner, including host integration checks. Allow for Docker and the full suite. |

For a test-only edit, `--quick` runs the edited files. The normal selection
also includes the CLI coverage test if it reads an edited test. Without
the compiler it includes that reader for every test-only edit.
For source analysis install the existing
build tools once per checkout with
`npm ci --ignore-scripts --prefix plugin/skills/faff`. The selector reads
the working files with the TypeScript parser. It follows imports, re-exports,
literal `require` calls and CLI handlers, including branches that did not run.
It joins the CLI registry to `TEST_FILE_COVERAGE` and links TypeScript edits
to the committed JavaScript. Rebuild changed TypeScript before testing.

The selector reads each source file on every call. It can reuse parsing
work for identical bytes in this worktree. The Node major version, exact
TypeScript version, file inventory, CLI registry and selection rules must
match. The runner selects tests again on every call. The private file at
`git rev-parse --git-path faff-affected-syntax` is disposable. Pass
`--fresh` to bypass it and request fresh verification from Dagger.

The [input rules](scripts/affected-inputs.mjs) cover non-import dependencies
such as copied fixtures, skill references and directory scans. Update them
and add a regression test when introducing a new dynamic input. The
[graph](scripts/affected-graph.mjs) can select extra tests for a literal path
or command name. It can miss paths assembled by arbitrary code.

Missing build tools for source analysis, unsupported inputs, parse failures,
new non-test files, deletions, renames, shared configuration, live integration
tests and selections over 128 files use the full runner. Check the reason
in the preview. To run specific tests, pass their paths to the script.

`DAGGER_ENGINE= ./scripts/unit-dagger.mjs --affected --quick` uses the installed
Node version. Focused host tests get a temporary home to avoid personal Git
settings. They can miss stale generated output and Linux differences. A
temporary home does not isolate untrusted code. Full host checks keep the
normal environment. With Dagger selected, both Linux runtimes, the compiler
and the rebuilt output are checked.

Use these results while editing. Before a PR run
`faff gates run --resume --json` and repeat on exit 3. The full gate and
GitHub checks always run independently of this selection.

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
