# faff end-to-end harnesses

TypeScript harnesses that run faff as an operator would and score what it did. Node 22.18 or later runs the `.ts` files directly; there is no build step and no dependency.

The code is laid out to [ADR 0143](../records/adr/0143-typescript-is-written-as-a-functional-core-in-a-hexagonal-structure-with-result-.md): pure rules in the middle, input and output at the edges, and imports that point inward only. `architecture.test.ts` holds the code to it.

| Folder | Holds |
|---|---|
| `kernel/` | `Result`, `Maybe` and `Defect` |
| `domain/scenario/` | the seeded scenario as data: tickets, their roles, their behaviours, the repository and configuration a fixture starts from |
| `domain/evidence/` | the types a check reads, and parsers from run records to those types |
| `domain/scoring/` | the checks and the rules they share |
| `domain/tracker/` | the fake tracker as a state and one pure transition for each tool |
| `domain/forge/` | the fake forge as a state and one pure transition for each `gh` command |
| `domain/wire/`, `domain/time/`, `domain/command-line/` | what the fakes share: the document and timestamp forms they write, and reading flags from arguments |
| `application/ports/` | what the application offers (score a run, call the tracker, answer a `gh` command, build a fixture) and what it needs (run folder, state store, git, tests, clock, ids, processes) |
| `application/use-cases/` | one class for each thing offered: it gathers through the ports, then asks the pure rules |
| `adapters/inbound/` | the `score` and `fixture` commands, the tracker as an MCP server on standard input and output, and the forge as the `gh` command line |
| `adapters/outbound/` | the Node implementations of the ports, and in-memory ones for tests |
| `run.ts`, `fake-tracker.ts`, `fake-gh.ts` | the composition roots: the harness's own commands, and the two fakes, which faff starts as programs of their own |

A `testing/` folder inside a layer holds helpers that only tests use.

Score the saved records of a finished installed run:

```
node e2e/run.ts score {sequential,parallel} <run folder>
```

The report is JSON. Each check is a gate or an observation, and has one of three outcomes: `passed`, `failed` (faff did not do what the scenario expects) or `unscorable` (the evidence needed is missing or malformed). Only gates decide the verdict. The exit code is 0 for passed, 1 for failed, 3 for unscorable, 2 for wrong arguments and 4 for a run folder that cannot be read.

Build the fixture an installed run starts from, in a fresh run folder:

```
node e2e/run.ts fixture {sequential,parallel} <run folder> --faff <faff program> --review-host <url> --review-model <model> --judge-model <model>
```

It seeds the Timer Kit repository and its bare origin, writes the starting `tracker.json` and `forge.json`, and prints, as JSON, the seed commit and the environment a run needs. The run's PATH starts with the fixture's `bin/` folder, which holds two launchers: `gh`, the fake forge, and `faff`, the command line under test. `mcp.json` tells an agent harness how to start the fake tracker.

The fakes stand in for the issue tracker and for GitHub during a run. Each call is one exclusive read-modify-write of a state file, so several programs can share a run folder:

| Fake | Started as | State | Reads from the run |
|---|---|---|---|
| tracker | `node e2e/fake-tracker.ts --state <tracker.json>`, an MCP server | `tracker.json`: issues, comments, attachments, spec reviews, and a log of every call | nothing else |
| forge | `gh ...` with `QUAL_ARM` naming the run folder | `forge.json`: pull requests, the check of every commit tested, and a log of every call | `origin.git`: it tests a commit by running `node --test` on a checkout, and merges by moving the refs |

The text a tool or a `gh` command gives back keeps the layout of the Python fakes, so stored runs stay comparable. The scorer reads the two state files after the run; `adapters/outbound/node/state-files.test.ts` holds the two sides to one layout.

`ported/` is the file-for-file translation of the Python harnesses under `test/beep-boop-e2e/`, `test/workflow-suite/` and `verification/decision-models/`, kept behaviour for behaviour as a working reference and type-checked under the looser `tsconfig.ported.json`. Each part is removed when it has been rebuilt in the layout above. Rebuilt so far: the installed-run scorer (`ported/beep-boop/wave-score.ts`, `wave-outcome.ts`), and the fake tracker, the fake forge and the fixture (`wave-tracker.ts`, `wave-forge.ts`, `delivery-fixture.ts`, with the parts of `delivery-tracker.ts`, `delivery-forge.ts` and `waves.ts` they use). The ported files stay until the run driver that still imports them is rebuilt.

Type-check and run the tests (uses the compiler installed for the plugin):

```
(cd plugin/skills/faff && npm ci) && bash e2e/check.sh
```

TypeScript lives here and not under `test/`, where `test/no-typescript-under-test.test.mjs` refuses it.
