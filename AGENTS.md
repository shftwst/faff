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

Place new commands in the `factory` region unless they belong in governance. A governance command follows the same rule: it is registered `null`, and its `TEST_FILE_COVERAGE` entry names `test/governance/<command>.test.mjs`, which holds its cases and loads only governance and shared-infra modules. `regions selftest --region governance` runs each named file as its own `node --test` process from the checkout root, with `test/hermetic-env.mjs` and the sweep's probe `test/helpers/regions-selftest-probe.cjs` preloaded, and with `NODE_OPTIONS` and `NODE_TEST_CONTEXT` removed from its environment. The checkout's entrypoints are `plugin/skills/faff/bin/faff`, which starts the command named by its first argument, and `plugin/skills/faff/bin/commissaire`, which starts the `commissaire` command. A file's side is its own process, with its worker threads, and every process it starts other than an entrypoint, such as `sh`, a helper script or a copy of the CLI. What an entrypoint process starts belongs to that command. The sweep fails the command unless all of these hold:

- The entry names `test/governance/<command>.test.mjs`, and every file it names is under `test/governance/`.
- Every named file exists, as do the preload and the probe.
- Each file's run exits 0 within 600 seconds.
- The probe recorded each file's own process, and that process ran with the hermetic preload.
- Each file passed at least one test it defines. The runner's entry for a file that defined no test, or exited before its tests ran, does not count.
- Each file's side started `bin/faff` with the command as its first argument, and at least one of those starts exited 0.
- No file's side started a command whose region in `REGION_MAP` is `factory`, through either entrypoint. The governance command may still start one itself.
- No process on a file's side, worker threads included, loaded a module from any `bin/lib` folder, this checkout's or a copy's, whose own banner, or that of this checkout's `bin/lib` module with the same file name, says `region:factory`, or for which neither can be read.

The sweep does not check what the tests assert. It cannot see:

- a start or a module load in a process whose environment a non-Node program wipes, such as `env -i`;
- code run without a module load, such as through `vm`, or an ES module (`.mjs`) under `bin/lib`;
- a module whose path has no `bin/lib` folder in it, such as a copy of the CLI laid out without one;
- factory code in a module that neither its own banner nor this checkout's module of the same name marks as factory, such as a governance module edited in a copy;
- a process the file starts and does not wait for.

It trusts any record that a file writes into the probe's directory itself. A `process.exit(0)` that a timer calls after one test passed ends the run with exit 0, and the tests still pending are not reported.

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
