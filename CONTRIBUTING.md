# Contributing

Contributions to SuperDomestique happen in this repository, which keeps the
technical name `faff` for its CLI, paths, plugin, and commands. See the
[README](README.md) for what the project is.

## Development setup

Clone the repository. The root is intentionally dependency-free, so there is
nothing to install (`website/` has its own `package.json` for the documentation
site only). You need **Node 20 or later**, which is what CI uses. Link the
skills and the `faff` CLI with [`scripts/link-skills.sh`](scripts/link-skills.sh):
`--global` for a machine-wide link, no flag for a repository-local one;
`--status` lists the links and `--unlink` removes them. The same script points
this clone's `core.hooksPath` at [`.githooks/`](.githooks), which installs a
`prepare-commit-msg` hook that adds the DCO sign-off for you (see below).

## Tests and lints

CI runs these, and you can run them locally from the repository root:

```sh
node --import ./test/hermetic-env.mjs --test         # the test suite (canonical invocation)
node plugin/skills/faff/bin/faff validate-adapters   # SKILL.md lint
node plugin/skills/faff/bin/faff lint-refs           # ban tracker refs in skill prose
node plugin/skills/faff/bin/faff lint-cli-doc        # CLI-doc coverage
```

The `--import ./test/hermetic-env.mjs` preload is the **canonical way to run the
suite** (FAFF-785). It scrubs faff-owned `FAFF_*`/`CLAUDE_*` variables from the
environment before any test loads, so a checkout that is itself a live faff repo
— an operator shell full of `FAFF_*` and a populated `.faff/runs/` history —
produces the same green result as clean CI. A bare `node --test` still works on a
clean checkout; the preload is what makes a *dirty* one match it. The one
exception, `FAFF_REQUIRE_DOCKER`, survives the scrub so docker-gated cases keep
failing loud rather than silently skipping (FAFF-274).

Run the suite without a path argument: a `test/` argument fails on Node 22 and
later. The suite should pass on macOS and Linux with Node 20 or later, in any
time zone. For a faster local run, split it the way CI does by adding
`--test-shard=N/4` for each N from 1 to 4. Keep TypeScript fixtures in
`testdata/typescript/`, not under `test/`: on Node 22.18 and later the default
test glob would run them as tests.

## Pull requests

- **Conventional Commit PR title.** The repository squash-merges with the PR
  title as the `main` commit subject, and release-please parses it, so a
  non-conforming title never triggers a release.
- **Sign off every commit**, adding a `Signed-off-by` trailer that certifies the
  [Developer Certificate of Origin v1.1](https://developercertificate.org). Once
  you have run `scripts/link-skills.sh`, the `prepare-commit-msg` hook adds the
  trailer automatically; `git commit -s` does the same by hand. A CI check
  requires it on commits made after the check landed.
- **CI must pass**, and **never hand-bump versions** (release-please owns them).

## Dependency updates

[Renovate configuration](renovate.json) covers the plugin build tooling and
website npm manifests/lockfiles, external actions in `.github/workflows/` and
`.github/actions/`, and `operations/fly/governor/Dockerfile`. Test fixtures and
historical evidence under `test/`, `testdata/` and `verification/` are excluded.
The current composite actions contain shell steps only, so their manifests have
no external action versions to extract. Their paths remain included for future
external references. Add new production sources to `includePaths` when introducing them.

Routine updates run Mondays between 00:00 and 06:00 UTC, with at most five open
PRs and two new PRs per hour. Non-major plugin, website and Actions changes have
separate groups; major upgrades and the governor image remain separately
reviewable, subject to coordinated package-family groups from the recommended
preset. Weekly npm lockfile maintenance uses the same window. Security updates
retain Renovate's exceptional scheduling/limit behaviour.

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
Renovate release); this is separate tooling, not a change to SuperDomestique's
runtime requirements. From the repository root:

```sh
npm exec --yes --package=node@24.22.3 --package=renovate@45.25.2 -- renovate-config-validator --strict renovate.json
RENOVATE_CONFIG_FILE="$PWD/renovate.json" LOG_LEVEL=debug LOG_FORMAT=json \
  npm exec --yes --package=node@24.22.3 --package=renovate@45.25.2 -- renovate --platform=local --dry-run=extract --print-config=true
```

The extraction-only run reads local dependency sources without resolving upgrades
or writing remote branches/PRs. Inspect its `Extracted dependencies` and resolved
configuration records. Local validation/discovery does not prove hosted App
activation or that an update PR has been opened.

## Reports, decisions, and authoring

- **Reports.** There is no public issue tracker. Open a pull request to propose
  a change; report a security issue through [SECURITY.md](SECURITY.md).
- **Decisions** live in `records/adr/` and `records/specs/`. `FAFF-XX` history
  references point to a private tracker; the public reasoning is in those records.
- **Authoring standards** are in [`AGENTS.md`](AGENTS.md) (auto-loaded) and, for
  skill edits, [`docs/reference/skill-authoring.md`](docs/reference/skill-authoring.md).

## Licence

Contributions are accepted inbound = outbound under Apache-2.0, attested per
commit by the DCO sign-off above. See the [Licence](README.md#licence) section
for the project's licence commitment.
