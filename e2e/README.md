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
| `domain/workflow-suite/` | the workflow suite: the catalogue and its parser, profiles, the plan of cases, reading a test run, the verdicts, and the report with its two renderings |
| `domain/session/` | what an agent's session reported, in terms no one harness owns: the entries of its stream, the response timeline, and the usage and request figures worked out from them |
| `domain/installed-run/` | the installed run's own rules: the launch plan, the session's environment, the guarded run and its Stop hook counts, the records the driver writes, and the rules for sweeping secrets |
| `domain/decision-models/` | the decision-model study: cases, blinded packets and the answer key, the seeded order, what a model is sent and how its answer is read, the run file, the comparison and its statistics, an arm's identity, and the rules of the history check |
| `domain/wire/`, `domain/time/`, `domain/command-line/` | what the fakes share: the document and timestamp forms they write, and reading flags from arguments |
| `application/ports/` | what the application offers (score a run, call the tracker, answer a `gh` command, build a fixture) and what it needs (run folder, state store, git, tests, clock, ids, processes) |
| `application/use-cases/` | one class for each thing offered: it gathers through the ports, then asks the pure rules |
| `adapters/inbound/` | the `score` and `fixture` commands, the tracker as an MCP server on standard input and output, and the forge as the `gh` command line |
| `adapters/outbound/` | the Node implementations of the ports, and in-memory ones for tests |
| `run.ts`, `fake-tracker.ts`, `fake-gh.ts` | the composition roots: the harness's own commands, and the two fakes, which faff starts as programs of their own |
| `decision-models.ts`, `chat-adapter.ts` | the composition of the decision-model study's commands, which `run.ts` dispatches to, and the chat adapter, which the study starts as a program of its own |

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

Run faff's unattended run once, as installed, and score what it left:

```
node e2e/run.ts installed-run {sequential,parallel} [--snapshot <repository>] [--ref <commit or tag>] [--output <new folder>] [--model <model>] [--review-model <model>] [--judge-model <model>] [--run-metrics] [--guarded-run]
```

It checks out one commit of faff into a scratch folder, builds the fixture in a fresh run folder, installs the plugin into an isolated home of the agent harness, and starts one session on `/faff:faff-beep-boop` against the two fakes. The review gateway comes from `LOCAL_BASE_URL` and `LOCAL_API_KEY`, and the two models from the flags or from `LOCAL_MODEL` and `LOCAL_JUDGE_MODEL`. The run folder then holds `invocation.json` (how the session was started and how it ended), `responses.jsonl` (one line for each response, written as it was seen), `session.json` (the tools called, the end of the closing message and the usage figures; a stream line that is not a JSON object is listed there and stops nothing), and `score.json` with `workflow.json` (the driver's own scoring). `--guarded-run` reserves the run's folder name and installs the run owner's three Stop checks, and `invocation.json` then carries counts of the Stop hook events, which the scorer judges.

Before the folder is kept, every file outside a git folder is swept for the harness's credential and the gateway key, and the history of the working copy and of its origin is searched for them. The exit code is the verdict's, as for `score`, or 4 when the run could not be made, or 5 when the folder is not safe to keep: a secret is in git history, or the search could not be run. Delete the folder then.

The agent harness is a port (`application/ports/outbound/agent-harness.ts`). Claude Code is the one adapter (`adapters/outbound/claude-code/`); its flags, its settings and its stream format stay in that folder. A session reads the harness's settings from the isolated home only, so it does not load hooks that `faff run open` writes into the project's settings.

Work out the response and usage figures of stored runs:

```
node e2e/run.ts analyse <run folder> [<run folder> ...]
```

Run the workflow suite, which says which of the workflow contracts in `test/workflow-suite/scenarios.json` hold for a committed revision:

```
node e2e/run.ts workflow-suite [--profile {quick,live,release}] [--ref <revision>] [--baseline <revision>] [--output <new folder>]
```

It snapshots the checkout's committed HEAD for the test files and each revision under test into a fresh run folder, runs each scenario's test files there, and writes `report.json` and `REPORT.md`. Uncommitted changes are never what runs; the report names the commit tested and counts the changed paths left out. A scenario is `pass`, `fail` or `incomplete` (no test ran, a test was skipped, a file was missing, or the command did not finish). The exit code is 0 when every selected scenario passed, 1 when one failed and 2 when the run was incomplete or could not begin. `--help` lists the other options. The quick profile needs no model. The two installed scenarios start the installed-run driver, which is a setting in `run.ts` and is still the Python one.

The fakes stand in for the issue tracker and for GitHub during a run. Each call is one exclusive read-modify-write of a state file, so several programs can share a run folder:

| Fake | Started as | State | Reads from the run |
|---|---|---|---|
| tracker | `node e2e/fake-tracker.ts --state <tracker.json>`, an MCP server | `tracker.json`: issues, comments, attachments, spec reviews, and a log of every call | nothing else |
| forge | `gh ...` with `QUAL_ARM` naming the run folder | `forge.json`: pull requests, the check of every commit tested, and a log of every call | `origin.git`: it tests a commit by running `node --test` on a checkout, and merges by moving the refs |

The text a tool or a `gh` command gives back keeps the layout of the Python fakes, so stored runs stay comparable. The scorer reads the two state files after the run; `adapters/outbound/node/state-files.test.ts` holds the two sides to one layout.

`ported/` is the file-for-file translation of the Python harnesses under `test/beep-boop-e2e/`, `test/workflow-suite/` and `verification/decision-models/`, kept behaviour for behaviour as a working reference and type-checked under the looser `tsconfig.ported.json`. Each part is removed when it has been rebuilt in the layout above. Rebuilt so far: the installed-run scorer (`ported/beep-boop/wave-score.ts`, `wave-outcome.ts`), and the fake tracker, the fake forge and the fixture (`wave-tracker.ts`, `wave-forge.ts`, `delivery-fixture.ts`, with the parts of `delivery-tracker.ts`, `delivery-forge.ts` and `waves.ts` they use), and the installed-run driver with its response metrics (`waves.ts`, `wave-stop.ts`, `response-timeline.ts`, `request-metrics.ts`, `analyze-responses.ts`). The ported files stay until the run driver that still imports them is rebuilt.

Compare two models on review findings. The cases and the study's own README are in `verification/decision-models/`:

```
node e2e/run.ts decision-models prepare <case file>... --out <new folder> [--seed <seed>]
node e2e/run.ts decision-models run --packets <packets.json> --out <run file> --provider {jev,opus,openrouter-decisions,external} --model <model> [--command <JSON argv>] [--adapter-revision <text>] [--timeout <seconds>] [--retry-failed]
node e2e/run.ts decision-models compare --key <key.json> --a <run file> --b <run file> [--split {calibration,holdout,all}] [--threshold <0 to 1>]
node e2e/run.ts decision-models verify-history [--repo <checkout>]
```

`prepare` writes `packets.json` and `key.json` byte for byte as the Python harness did for the same cases and seed, so stored studies stay comparable. `run` collects one arm into a run file, saving before and after each packet; it reads `TYPESAFE_API_KEY`, `OPENROUTER_API_KEY` or `CLAUDE_CODE_OAUTH_TOKEN` for the provider chosen, and for `external` starts the adapter program named by `--command` once for each packet. `e2e/chat-adapter.ts --endpoint <url>` is such a program for a Chat Completions endpoint (key in `DECISION_CHAT_API_KEY`, optional). The exit code is 0 when done, 1 when the work was refused or failed, and 2 for wrong arguments.

A run file belongs to one arm. The arm's identity covers the harness's own source and what an adapter program runs (the rule is written in `domain/decision-models/arm.ts`), so a run file started by the Python harness is not resumed here: `run` says so and leaves the file as it is. `compare` still reads such a file. Reports write a whole-valued rate as `1` or `0`, where Python wrote `1.0` or `0.0`; the numbers are equal.

Type-check and run the tests (uses the compiler installed for the plugin):

```
(cd plugin/skills/faff && npm ci) && bash e2e/check.sh
```

TypeScript lives here and not under `test/`, where `test/no-typescript-under-test.test.mjs` refuses it.
