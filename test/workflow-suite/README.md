# SuperDomestique workflow verification suite

Run reusable checks against committed product revisions without using a real
project. Git pins, the assertion set, fixture code, logs and JSON/Markdown reports
are retained in one run directory. Existing checkouts and installed plugins are
not changed.

```sh
# Default: deterministic contract/integration checks and fixture scorer controls.
# No model calls or hosted tracker writes.
python3 test/workflow-suite/run.py

# List every available scenario and its level of evidence.
python3 test/workflow-suite/run.py --profile release --list

# Real installed-plugin full-pipeline workflows using a disposable tracker and forge.
python3 test/workflow-suite/run.py --profile live --model claude-opus-5-5

# Same pinned harness and assertions against both revisions; repeat live trials.
python3 test/workflow-suite/run.py --profile release --baseline 0.45.0 --repeat 3

# Select a bounded subset or several Claude Code model IDs.
python3 test/workflow-suite/run.py --scenario review-recovery --scenario run-reporting
python3 test/workflow-suite/run.py --profile live --model MODEL_A --model MODEL_B
```

The default candidate is this checkout's committed `HEAD`; uncommitted product
edits are excluded. `--ref BRANCH_OR_TAG` chooses another candidate. Release
numbers resolve locally as literal refs or `faff--vVERSION` tags. Fetch a missing
ref normally before invoking the suite. No automatic checkout, plugin upgrade or
working-branch mutation is needed.

`quick` selects deterministic checks. `live` selects installed sequential and
parallel beep-boop runs. `release` combines both. `--scenario` explicitly selects
named scenarios instead of a profile. `--repeat` repeats live trials; deterministic
checks run once per pin. Both arms receive the same committed harness test files,
not each version's own assertions. Missing target modules are incomplete. Later
live trials reverse the order of the two arms.

| Layer | Evidence | Limit |
|---|---|---|
| Contract/integration checks | Actual CLI operations and persisted state in test fixtures | Does not prove an agent follows skill prose |
| Fixture controls | Tracker/forge/scorer regression tests | Does not invoke the product through an agent |
| Installed workflows | Real namespaced skill invocation, delivered Git objects, tracker receipts, review/evidence and blocked work | Uses local integrations and Claude Code |
| Hosted smoke | Not implemented in this suite | Real auth/API differences remain untested |

The installed scenarios reuse `test/beep-boop-e2e`. They cover prep, graft, review,
PR creation, landing, dependency re-entry, same-run discovered scope and capped
claim overlap. They do not prove immediate slot refill or optimal wave membership.
`workflow.json` is the policy verdict. Some strict `score.json` assertions diagnose
alternative legal wave shapes, so its aggregate is retained without overriding
the workflow policy. Provider/process failure cannot count as a workflow pass.

A live trial uses the model subscription. It needs Python 3.9+, the repository's
Node contributor version, Git, npm, Claude Code and an exported
`CLAUDE_CODE_OAUTH_TOKEN` in the execution environment. A fresh private Claude
home installs the exact selected plugin. Run the command inside an authenticated
worker when the CLI is unavailable on the host. The runner never launches workers
or reads private environment files itself. Different Claude Code model IDs are
supported; other harnesses/providers are an explicit coverage gap.

Each live scenario has the existing two-hour model limit. `--timeout SECONDS`
bounds its process group, default 7500 seconds including setup. Timeout or
interruption stops the model child as well as the scenario driver. A paired live
run has four model invocations before repeats or additional models. Select a
single scenario for a smaller pilot.

Read the printed run directory's `REPORT.md` or `report.json`. `--output NEW_DIRECTORY` chooses a
persistent external location; an existing directory is refused. Defaults live in
`.local-verification/workflow-suite/runs/` under the main checkout, shared across
worktrees and gitignored. Removing a feature worktree does not remove them. Reports include exact product/harness
pins, selected scenarios, per-case timings and evidence paths. Installed runs also
retain provider-reported usage/turns and unique observed response IDs across parent
and workers when available. Observed responses are not claimed as a billing count.
Compare economics only for successful, equivalent workflow deliveries. Failure
cases and infrastructure gaps remain in the report.

Exit codes: 0 means all selected checks passed; 1 means an assertion failed;
2 means incomplete execution. A green quick run is not an installed-workflow or
hosted qualification. Missing, zero-test or skipped checks cannot turn green.

Coverage gaps are machine-readable in `scenarios.json` and printed in every
report. Next additions should prioritise standalone prep/re-prep and graft,
attended decisions, ambiguous external writes and crash/restart. Each reported bug
should contribute a minimal contract regression and, when it crosses an agent
boundary, an installed scenario with an independent outcome oracle.

Runner controls can be tested without model calls:

```sh
python3 -m unittest discover -s test/workflow-suite
```

Gitignored run outputs are durable locally but are not Git backups. Copy a complete
run directory elsewhere when it is a release record worth preserving.
