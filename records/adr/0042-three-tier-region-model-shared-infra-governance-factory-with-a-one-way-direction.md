# ADR 0042 — Three-tier region model: shared-infra / governance / factory with a one-way direction invariant

- **Status:** Accepted
- **Date:** 2026-07-04
- **Issue:** FAFF-359

## Context

The faff CLI is a single flat 12k-line namespace in which the extractable audit/governance subcommands (runcheck, heartbeat, events, effects, budget, sentry, audit, the contract-validation engine) are interleaved with factory-specific workflow code, and shared helpers live in whichever section first needed them (latestRunDir inside runcheck yet consumed by config's appetite resolution; schemaCheck inside contract yet called by run-done and prdr). The extraction topology (design/extraction-topology.md) requires the governance layer's extractability to be a provable property, gated on a future second consumer — but nothing in the codebase states or enforces which code could leave the repo. A naive governance/factory two-way split is impossible: both sides genuinely share infrastructure, and forbidding factory→governance calls would force helper duplication.

## Decision

The CLI is partitioned into three machine-tagged regions plus an exempt dispatch shell, with a one-way direction invariant enforced by lint:

- **shared-infra** — generic helpers (root/ledger/config-subset parsing); imports nothing from either region.
- **governance** — the flight-recorder + interlock subcommands and the contract-validation engine; may import shared-infra only. Never references factory identifiers.
- **factory** — faff's delivery-workflow code, including the contract definitions; may import shared-infra and governance (the future package-consumer relationship, kept legal by design).
- **dispatch shell** — the COMMANDS registry, USAGE, and main(): exempt, since it references everything by construction.

The boundary is semantic, not positional: sections are tagged in place; only mis-homed helpers move. Membership is declared once in an in-code region map consumed by both the direction lint and the per-region selftest runner. Persisted formats keep their current field names (the unit/issue rename is glossary-level until a versioned schema change at physical extraction).

## Consequences

- Physical extraction of the governance layer becomes a mechanical move (regions are already dependency-clean), and the region map is the future package manifest.
- Every new CLI section must declare a region (untagged sections fail the lint loudly), and a governance member without a selftest is a fatal finding — the boundary stays provable, not aspirational.
- Factory code may continue calling governance helpers freely; the reverse is build-broken. Contributors lose the freedom to reach from governance code into factory conveniences — intentional friction.
- The registry single-source-of-truth decision is composed with, not forked: the region map keys off COMMANDS names; lint-cli-doc's bijection is unchanged.
- Cross-region self-spawns (sentry→budget, hook probes) remain invisible to the lint by design — they are process boundaries, the exact seams extraction preserves; the lint's claim is scoped to in-file identifier references.
- Accepted cost: the tag+lint machinery is bespoke to the single-file constraint; if the file is ever modularised, the lint retires in favour of real module imports.

## Amendment (FAFF-1419, 2026-12-25)

FAFF-1419 moves the in-module selftests into `test/`, so a governance command may now have no selftest. The fatal finding in the Consequences above becomes a governance member with neither a selftest nor declared test files that prove it. A command registered `null` in `REGION_SELFTEST_ARGV` names its files in the `TEST_FILE_COVERAGE` entry of `lint-cli-coverage.js`. Its cases go in `test/governance/<command>.test.mjs`, which loads only governance and shared-infra modules and starts no factory command. `regions selftest --region governance` proves the command from what each file's run shows, not from the file's text. Each file runs as its own `node --test` process from the checkout root, with the unit suite's hermetic preload (`test/hermetic-env.mjs`) and the sweep's probe (`test/helpers/regions-selftest-probe.cjs`) preloaded, and with `NODE_OPTIONS` and `NODE_TEST_CONTEXT` removed from its environment. The checkout has two entrypoints: `bin/faff` starts the command named by its first argument, and `bin/commissaire` starts the `commissaire` command. A file's side is its own process, with its worker threads, and every process it starts other than an entrypoint, such as `sh`, a helper script or a copy of the CLI; what an entrypoint process starts belongs to that command. The command fails unless:

- its entry names `test/governance/<command>.test.mjs`, and every file it names is under `test/governance/`;
- each declared file, the preload and the probe exist, and each file's run exits 0 within 600 seconds;
- the probe recorded each file's own process, and that process ran with the hermetic preload;
- at least one test each file defines passed; the runner's entry for a file that defined no test, or exited before its tests ran, does not count;
- each file's side started `bin/faff` with the command as its first argument, and at least one of those starts exited 0;
- no file's side started a command whose region is `factory`, through either entrypoint;
- no process on a file's side, worker threads included, loaded a module from any `bin/lib` folder, this checkout's or a copy's, whose own banner, or that of this checkout's `bin/lib` module with the same file name, says `region:factory`, or for which neither can be read.

A declared file keeps a pass or fail line per command, a start of the command through the entrypoint that exited 0, and a file's side in which the probe saw no factory module load and no factory command start. It loses the direction lint over the check's own code, because `test/` is outside `regions check`. The sweep does not check what the tests assert. The probe cannot see a process whose environment a non-Node program wipes, such as one started through `env -i`, code run without a module load, such as through `vm`, an ES module (`.mjs`) under `bin/lib`, or a process the file starts and does not wait for. The module rule reads only modules whose path has a `bin/lib` folder in it, and it trusts banners: factory code in a module that neither its own banner nor this checkout's module of the same name marks as factory, such as a governance module edited in a copy, passes. The sweep trusts any record that a file writes into the probe's directory itself. A `process.exit(0)` that a timer calls after one test passed ends the run with exit 0, and the tests still pending are not reported. A governance command may still start a factory command itself: that is a process boundary, as above. CI keeps its `regions selftest --region governance` step as the per-command proof.
