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

Work in the target checkout. Review `git status --short` and the changes,
including new files. Never send untrusted code or secrets to a shared engine.

- Run `./scripts/unit-dagger.mjs --status` before testing. Check the target
  against the operator's choice. Never opt a branch into a shared engine
  without approval.
- `Dagger local image` uses the configured container runtime. Check where
  it runs before comparing times. On macOS, one UNIT can cover both Linux
  suites. See [how to read a timeout](CONTRIBUTING.md#reading-a-unit-timeout)
  before retrying. Run one live integration suite per Docker host.
- For edit feedback, preview `./scripts/unit-dagger.mjs --affected --quick --list`
  and check the base, selected tests and any fallback to the full suite. Drop
  `--list` to run. Omit `--quick` to include broader checks. Report failures
  and skips. Run explicit paths for dependencies the
  [selector](CONTRIBUTING.md#tests-affected-by-an-edit) cannot see.
- Before a PR, use the normal faff gates. `faff gates discover --json` lists
  that script as UNIT. `faff graft verify-build` already runs the full gate.
  Outside graft, run `faff gates run --resume --json` and repeat on exit 3.
  Focused feedback alone cannot satisfy this step.
- If the status line reads `host Node (default)`, nobody has selected an
  engine in this clone. A full gate then runs the whole host suite as one
  unit, and `faff graft verify-build` can report that unit as over its call
  budget with no test failing. Do not rerun it unchanged, and do not pick an
  engine yourself. Ask the operator which engine to use. A clone you made
  yourself starts with no selection, even when the operator's own checkout
  has one.

The [runner](CONTRIBUTING.md#optional-linux-checks) checks the environment,
branch and clone in that order. Host Node is the default. Report the target
and any skipped Docker tests. Keep GitHub checks and governance in place.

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

## Commit sign-off

Every commit carries a `Signed-off-by` trailer with the operator's git identity. It certifies the [Developer Certificate of Origin](https://developercertificate.org) and is required on PRs by the `dco` check. Once `scripts/link-skills.sh` has set `core.hooksPath` to `.githooks/`, the tracked `prepare-commit-msg` hook adds the trailer from `git config user.name`/`user.email` on every commit, so a forgotten `-s` no longer fails the check; `git commit -s` adds the same trailer by hand. The identity is the operator's own; a machine identity such as `faff-runner` is never used for the sign-off.

## TypeScript source and the committed emit

New `plugin/skills/faff/bin/lib/` modules are written in TypeScript (ADDENDUM-1 decision 1 (b)). That includes every command that moves skill prose into code. A small edit to an existing JavaScript module stays JavaScript. Converting a whole module is its own ticket (FAFF-1432), and `faff regions check` fails a new `.js` module with no `.ts` source. Existing modules are listed in `plugin/skills/faff/legacy-js-modules.json`, and converting one removes its entry.

Some `plugin/skills/faff/bin/lib/` modules are TypeScript (starting with `producer-auth.ts` and `commissaire.ts`). The governed artifact is still the committed `.js` emit beside each `.ts` (ADR-0132, layout d): every install path, test, selftest, region lint, and the import-independence guard read the committed `.js`, never the authored `.ts`. The shipped artifact stays dependency-free — `typescript` and `@types/node` are build-time-only devDependencies under `plugin/skills/faff/package.json`, fully erased from the emit, and `plugin/skills/faff/node_modules/` is gitignored.

After editing a `.ts` source, rebuild and commit the emit:

```
cd plugin/skills/faff && npm install && npm run build
```

Commit the regenerated `.js` and `build-manifest.json` alongside the `.ts`. `faff regions check` fails (exit 2) when a `.ts` under `bin/lib/` has no committed `.js` sibling.

- **Contributor floor (running the source directly):** Node 22.18 or later, where unflagged TypeScript type stripping landed on the 22.x line. The build and `node bin/lib/producer-auth.ts` need it.
- **Adopter floor (running the committed emit):** Node 20 or later, unchanged. Adopters never build; they run the shipped `.js`.
