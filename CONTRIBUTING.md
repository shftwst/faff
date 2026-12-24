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
split the work as CI does, add `--test-shard=N/4` for N from 1 to 4.
Put TypeScript fixtures in `testdata/typescript/` so Node's default
discovery skips them.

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
