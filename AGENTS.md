# faff contributor guidance

Use `faff config` to read the repository's settings in `.faff/config.yaml` and the
optional `.faff/config.local.yaml` overlay. Contributor instructions do not set
runtime defaults.

## Product names

- Use **faff** for the product, plugin and CLI. **Commissaire** is its governance subsystem.
- faff works across agent harnesses. Use shared skill names for common tasks. Label harness-specific commands, hooks and automation examples.
- Write for the operator running the factory. Explain who selected the work, which checks ran, where to find the evidence and who handles a stop.
- Call the two ways of working **interactive** and **automated**. Describe lights-out as an automated preview with extra requirements. Keep exact level codes where a command, schema or run record needs them.
- Preserve the original names in historical records, ticket wording and captured output.
- Read [Names and language](docs/concept/positioning-and-language.md) before changing product copy. Use the [glossary](docs/reference/GLOSSARY.md) for technical terms.

## Development feedback

Work in the target Git worktree. Read its `AGENTS.md` if you started in a
parent directory. Review `git status --short` and the changes, including
new files. Never send untrusted code or secrets to a shared engine.

```sh
uname -s
./scripts/unit-dagger.mjs --status
node plugin/skills/faff/bin/faff gates discover --json
```

- **Inside Linux**, stay in the current box. Keep the supplied
  `DAGGER_ENGINE`. A box with a mounted socket reports
  `Dagger Unix socket (environment)`. Check `docker info` for the
  separate daemon needed by live tests. Never mount the host Docker
  socket or forward SSH keys to make tests pass.
- **On macOS**, use the approved engine for edit feedback. To run the
  Linux gates, [launch a container from the Mac](CONTRIBUTING.md#launch-the-linux-gates-from-macos)
  with `CODEX_BOX_EXEC=1` or `CLAUDE_BOX_EXEC=1`. Native gate selection
  can leave one UNIT command covering both Linux suites. Report any
  `os-mismatch` exclusions.
- **For a [scratch graft on macOS](CONTRIBUTING.md#verify-a-graft-in-a-scratch-build)**,
  use the approved profile for the verification command only. Keep the
  original worktree and run directory together. Leave other checkouts
  and the code-blind evaluator outside the box.
- **Check the target** before a full run. `--status` reads settings only.
  A fresh clone can report `host Node (default)`. `Dagger local image`
  can mean AMD64 emulation on Apple Silicon. If the target differs from
  the approved setup, ask the operator before selecting another engine.

For [edit feedback](CONTRIBUTING.md#tests-affected-by-an-edit), preview
`./scripts/unit-dagger.mjs --affected --quick --list`. Check the base,
selected files and any full fallback. Drop `--list` to run. Omit `--quick`
for broader coverage. Pass explicit test paths for missed dependencies.

Before a PR, `faff graft verify-build` runs the gate in graft. Outside graft,
run `FAFF_REQUIRE_DOCKER=1 node plugin/skills/faff/bin/faff gates run --resume --json`
in the chosen environment. Resume only on `incomplete` (exit 3). Report
[timeouts](CONTRIBUTING.md#reading-a-unit-timeout), failures, deferred
checks and skips. Run one live integration suite per Docker host. Focused
tests leave the full gate outstanding. GitHub checks remain required.

## Skill-authoring standard

Every skill prompt (`SKILL.md`) is written **lean, deduplicated, skimmable**. The full standard — principles plus the machine-checkable lint rules `faff validate-adapters` enforces — lives in **[`docs/reference/skill-authoring.md`](docs/reference/skill-authoring.md)**. Read it before editing or adding a `SKILL.md`.

In short:

- **Lean** — say it once, cut what the runtime reader doesn't need.
- **Deduplicated** — shared prose has one home (the gateway, `faff/SKILL.md`); reference it, never copy.
- **Skimmable** — bullets and tables over walls of prose.
- **No changelog in the prompt** — state the rule forward; war-stories and transcript breadcrumbs go in git history / ADRs / `design/`.

The lintable subset (line caps, paragraph length, stray markers, duplicated blocks) is gated in CI via `faff validate-adapters`; the rest is review judgement.

## Tests live in `test/`, not in `--selftest`

New code adds no `--selftest` block. Its tests go in `test/` and run under `node --test`. A new command with no selftest is registered as `REGION_SELFTEST_ARGV[cmd] = null` in `regions.js`, with a `TEST_FILE_COVERAGE` entry in `lint-cli-coverage.js` naming the test file that exercises it, or `lint-cli-coverage` fails.

When a change touches a module that still has a selftest, move the cases it touches into `test/` rather than adding to the block. Retiring the remaining blocks is FAFF-1419.

There is one exception until FAFF-1419 lands: a command in the `governance` region keeps a runnable selftest, because `regions selftest` fails a governance member registered as `null` (the provable-boundary claim). Place new commands in the `factory` region unless they belong in governance.

## End-to-end harness stays current

A change to what a `faff` command does, prints or refuses updates `e2e/` in the same pull request. [`e2e/README.md`](e2e/README.md) describes the harness.

- **Journeys.** Find the journeys that drive the command under `e2e/domain/journey/journeys/`. Update each expectation the change moves. Add a journey for new behaviour an operator relies on.
- **Waiting marks.** A journey marked as waiting on a ticket reports `now-holds` and fails CI once it holds. The pull request that fixes the ticket removes the mark. If the fix differs from what the journey expects, rewrite the journey to the decided behaviour.
- **Fakes.** When faff makes a new tracker or `gh` call, teach the fake to answer it.
- **Check.** Run `bash e2e/check.sh` and `node e2e/run.ts journeys`.

## Commit sign-off

Every commit carries a `Signed-off-by` trailer with the operator's git identity. It certifies the [Developer Certificate of Origin](https://developercertificate.org) and is required on PRs by the `dco` check. Once `scripts/link-skills.sh` has set `core.hooksPath` to `.githooks/`, the tracked `prepare-commit-msg` hook adds the trailer from `git config user.name`/`user.email` on every commit, so a forgotten `-s` no longer fails the check; `git commit -s` adds the same trailer by hand. The identity is the operator's own; a machine identity such as `faff-runner` is never used for the sign-off.

## TypeScript source and the committed emit

New `plugin/skills/faff/bin/lib/` modules are written in TypeScript (ADDENDUM-1 decision 1 (b)). That includes every command that moves skill prose into code. A small edit to an existing JavaScript module stays JavaScript. Converting a whole module is its own ticket (FAFF-1432), and `faff regions check` fails a new `.js` module with no `.ts` source. Existing modules are listed in `plugin/skills/faff/legacy-js-modules.json`, and converting one removes its entry.

Some `plugin/skills/faff/bin/lib/` modules are TypeScript (starting with `producer-auth.ts` and `commissaire.ts`). The governed artifact is still the committed `.js` emit beside each `.ts` (ADR-0132, layout d): every install path, test, selftest, region lint, and the import-independence guard read the committed `.js`, never the authored `.ts`. The shipped artifact stays dependency-free — `typescript` and `@types/node` are build-time-only devDependencies under `plugin/skills/faff/package.json`, fully erased from the emit, and `plugin/skills/faff/node_modules/` is gitignored.

After editing a `.ts` source, rebuild and commit the emit:

```
cd plugin/skills/faff && npm install && npm run build
```

Commit the regenerated `.js` alongside the `.ts`. The build also writes `build-manifest.json`, which git ignores. `faff regions check` fails (exit 2) when a `.ts` under `bin/lib/` has no committed `.js` sibling.

- **Contributor floor (running the source directly):** Node 22.18 or later, where unflagged TypeScript type stripping landed on the 22.x line. The build and `node bin/lib/producer-auth.ts` need it.
- **Adopter floor (running the committed emit):** Node 20 or later, unchanged. Adopters never build; they run the shipped `.js`.
