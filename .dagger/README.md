# Optional Linux checks for faff contributors

This workspace is for faff contributors who want to run the Linux checks on an
engine they trust. GitHub Actions remains authoritative. No change to adopter
repositories, skills, evidence, GitHub permissions or required checks is needed.

## Run from the checkout root

Use Dagger CLI and Engine 1.0.0 with the locked TypeScript SDK 1.10.0.
For a private remote engine, select the existing protected socket in your
shell. Use `dagger engine --help` for selectors and verify the endpoint in the operator runbook.
Keep addresses, credentials and routing outside this repository.

```sh
export DAGGER_ENGINE="unix://${PRIVATE_ENGINE_SOCKET:?set an absolute socket path}"
dagger call ci check
```

With Docker running, `env -u DAGGER_ENGINE dagger call ci check` selects the
normal local runtime in a shell without other engine overrides. The test
images request Linux AMD64, so ARM hosts need emulation. A local engine has
its own cache. Never silently fall back when validating a remote deployment.

| Command after `dagger call ci` | Purpose |
| --- | --- |
| `validate` | Adapter, documentation, governance, region, inventory and evaluation checks against the snapshot |
| `unit --shard=3` | One of four Node 20 shards against the committed JavaScript |
| `test-file --path=test/faff-1051-diff-kind.test.mjs` | A single Node 20 test file |
| `report --shard=3 export --path=/tmp/shard3` | TAP and raw V8 coverage from a successful Node 20 shard |
| `typecheck` | Node 24 compiler check without emitting |
| `verify-emit` | Delete declared outputs and manifest, run the existing npm build, verify the result |
| `compiler-tests` | Check that the compiler-dependent tests run and none skip |
| `source-tests` | Node 24 suite using rebuilt output and the installed compiler |
| `check` | Start Node 20 with validation, typecheck and emit checks, then start Node 24 once those checks pass |

The full check uses Node's pathless discovery with 16 test workers per
version. Each version schedules its own files as workers become free.
Node 20 reads the committed JavaScript. Node 24 waits for the build checks
and compiler floor. The aggregate waits for both branches and fails if
either fails. The engine limits apply across concurrent clients.

Use `dagger call ci report export --path=/tmp/node20` for full TAP and V8
coverage, or `dagger call ci report --node=24 export --path=/tmp/node24`
for rebuilt-output TAP. Pass the same `--fresh` ID as the original call to
retrieve that computation, provided its inputs and cache are unchanged.
The full result is cached per Node version. A failing suite retries the
whole version. The optional `--shard=1` through `--shard=4` diagnostic
commands still use the GitHub partition with three workers. They have
separate cache entries and produce separate reports.

After changing the module interface, run
`dagger generate --module typescript-sdk -y` and review the generated changes.
The project's existing npm scripts own compilation. The module has separate
tooling dependencies, including prerelease SDK support packages.

## Trust, inputs and freshness

- Only use a private persistent engine with trusted code and clients. A client
  can submit arbitrary computations and read shared data. Review tracked and
  untracked inputs, including configuration and fixtures, before connecting.
  File filters cannot identify every secret. Keep keys and local configuration
  outside input directories. The pilot sends no Git credentials or Docker socket.
- The module imports selected working files, including uncommitted edits.
  It fetches a pinned public ancestor for provenance tests, then creates
  a deterministic snapshot in the container. Update the pinned revision
  when new fixtures depend on later history. This snapshot cannot prove
  ancestry, signatures, event identity or review of a proposed GitHub commit.
- Package manifests select the npm install layer. Its mutable npm download
  cache is separate from cached command results. Compiler inputs include
  the plugin's bin, scripts, tsconfig and manifest. Tests and validation
  also read docs, fixtures and repository configuration.

## Which results can be reused?

Use the default run for trusted development feedback. Use a unique ID
to rerun the Linux checks when investigating a failure or checking for
flaky behaviour. GitHub evaluates the real event on isolated runners for
merge and release decisions.

```sh
dagger call ci check
dagger call ci check --fresh="$(uuidgen)"
```

The same flag works on individual checks. A repeated ID can hit the
cache. Use a new, non-secret ID each time. A fresh run still shares
engine state, network access and mutable package downloads. It cannot
supply independent evidence.

| Work | Trusted development | With a unique `--fresh` | Authoritative execution |
| --- | --- | --- | --- |
| Image setup, public history, npm installation | Reuse | Reuse | GitHub sets up its own runner |
| TypeScript check and clean emit comparison | Reuse | Rerun both | GitHub `typecheck` |
| Node 20 committed output, Node 24 rebuilt output and compiler floor | Reuse | Rerun both suites and floor | GitHub `unit` and `typecheck` |
| Snapshot lint, docs links, config, records, inventory and selftests | Reuse | Rerun | GitHub `validate` |
| Base comparisons, prose label, PR evidence, DCO and PR title | Omitted | Omitted | Evaluate each GitHub event against its actual base, head and metadata |
| macOS, rootless Docker and coverage aggregation | Omitted | Omitted | Use the native jobs and coverage artifacts for that run |
| Publication, approvals and release verification | Omitted | Omitted | Use the approved commit and release workflows |

## Agent sessions

Use the operator's explicit engine selection in the current worktree.
Check `git status --short`, including untracked files, before sending inputs.
Do not connect an unreviewed branch to a shared engine. Run a focused test
while editing, then run the Linux check. Report the command, failures,
skips and any cached results you rely on. If the connection drops, retry
with the same inputs or run the conventional checks in
[CONTRIBUTING.md](../CONTRIBUTING.md#run-the-checks). Keep the regular
governance and merge steps in place.

Review the copied docs link check when validate.yml changes. Docker is
deliberately unreachable from the Linux unit jobs. Use
`dagger -vvvv call ci check` to inspect cache markers locally. Keep verbose
traces private.
