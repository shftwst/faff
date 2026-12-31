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

With Docker running, `dagger --engine=image:// call ci check` uses an
independent local engine. All commands default to Linux AMD64. On Apple
Silicon, choose native Linux ARM64 to avoid emulation and its effect on
timing-sensitive tests.

```sh
dagger --engine=image:// call ci --platform=linux/arm64 check --serial
```

The same checks run on both platforms. Each architecture has its own npm
cache. A native result only covers ARM64. Run the default checks for AMD64
verification. Always select a fallback explicitly.

| Command after `dagger call ci` | Purpose |
| --- | --- |
| `validate` | Adapter, documentation, governance, region, inventory and evaluation checks against the snapshot |
| `unit --shard=3` | One of four Node 20 shards against the committed JavaScript |
| `test-file --path=test/faff-1051-diff-kind.test.mjs` | A single Node 20 file with full TAP output. Requires a passing test. |
| `feedback --paths=test/ci-feedback.test.mjs,test/faff-1051-diff-kind.test.mjs` | Check types and the committed emit, then report selected tests on Node 20 and 24 |
| `report --shard=3 export --path=/tmp/shard3` | TAP and raw V8 coverage from a successful Node 20 shard |
| `typecheck` | Node 24 compiler check without emitting |
| `verify-emit` | Delete declared outputs and manifest, run the existing npm build, verify the result |
| `compiler-tests` | Check that the compiler-dependent tests run and none skip |
| `source-tests` | Node 24 suite using rebuilt output and the installed compiler |
| `check` | Start Node 20 with validation, typecheck and emit checks, then start Node 24 once those checks pass |
| `check --serial` | Run the same Linux checks one at a time with three test workers per shard |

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
commands use a fixed four-way split with three workers per shard. They have
separate cache entries and produce separate reports.

For a smaller Docker VM, use `dagger call ci check --serial`. It checks
types, rebuilds, validates and runs each diagnostic shard in order,
first on Node 20 and then on Node 24. It stops on the first failure.
Each runtime must finish all four shards before it reports combined
totals. Rerunning on unchanged inputs can reuse successful shards. Use
`report --shard=N` with the same runtime and freshness ID for each shard.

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
  Both runtimes share one pinned public ancestor for provenance tests.
  If the fetch fails, the module waits two seconds and retries once.
  It verifies the commit before sharing the history. Each runtime creates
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

**Check for preserved timestamps.** Dagger 1.0.0
[compares file size and modification time](https://github.com/dagger/dagger/blob/v1.0.0/engine/filesync/diff.go#L173-L184)
when deciding which files to upload. A same-size edit with its old
timestamp can leave the engine reading old bytes, even with `--fresh`.
If a tool preserved timestamps, use a new checkout path containing the
edits or update the affected files' modification times before retrying.
Use the operator's content-checked input snapshot when available.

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
Do not connect an unreviewed branch to a shared engine. While editing, pass
one or more comma-separated test paths. Each file must have at least one
passing test across the two versions. A compiler-dependent test can skip
on Node 20. Check the per-version totals to see what ran.

```sh
dagger call ci feedback --paths=test/check-no-boundary-cast.test.mjs
dagger call ci check
```

The focused command starts type checking alongside the tests. For up to
six files it runs three at a time with independent cache entries. Larger
sets share a container with up to 12 workers per runtime. Both modes
check the TAP report for each file and report in sorted order. Each file runs
on both runtimes, using the committed output on Node 20 and a clean
rebuild on Node 24. It omits the rest of the suite, compiler floor and
repository checks. If generated files differ, follow the build steps in
[AGENTS.md](../AGENTS.md) and review the diff. Rerun after any edits made
during a check. Report the command, failures,
skips and any cached results you rely on. If the connection drops, retry
with the same inputs or run the conventional checks in
[CONTRIBUTING.md](../CONTRIBUTING.md#run-the-checks). Keep the regular
governance and merge steps in place.

### Inside a sandboxed harness

An agent harness that runs in its own container, such as a sandboxed coding
agent, usually has no Docker and no engine of its own. Before a full gate,
run `./scripts/unit-dagger.mjs --status` and compare it with this list.

| What the session needs | Where it comes from |
|---|---|
| The `dagger` CLI at the version above, on `PATH` | The sandbox image. The runner exits 127 when it is missing. |
| An engine the operator selected | `DAGGER_ENGINE` in the session's environment, or `dagger.engine` in the clone's Git config. The operator sets it; the repository never names an endpoint. |
| A route to that engine from inside the sandbox | A protected socket the operator mounts and names as `unix://<absolute path>`, or a trusted endpoint. `image://` starts an engine through Docker, which most sandboxes do not have. |
| Reviewed inputs | `git status --short` in the worktree, as above |

A clone the agent creates has no selection, so its status line reads
`host Node (default)`. Worktrees of one clone share that clone's
`dagger.engine`; a fresh clone does not inherit it. A branch setting stays
with the branch it was made on.

When no engine is selected or none can be reached, say so to the operator.
The choices are theirs: select an engine, accept the slower host run, or
restore file-by-file unit commands with `gates.exclude` as
[CONTRIBUTING.md](../CONTRIBUTING.md#optional-linux-checks) describes. Never
guess an endpoint, mount the Docker socket into a sandbox, or point an
unreviewed branch at a shared engine to get past a slow run.

Review the copied docs link check when validate.yml changes. Docker is
deliberately unreachable from the Linux unit jobs. Use
`dagger -vvvv call ci check` to inspect cache markers locally. Keep verbose
traces private.
