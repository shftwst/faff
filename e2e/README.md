# faff end-to-end harnesses

TypeScript harnesses that run faff as an operator would and score what it did. Node 22.18 or later runs the `.ts` files directly; there is no build step and no dependency.

There are three harnesses and two fakes:

| Part | What it does |
|---|---|
| Installed run | runs faff's unattended run once, as installed, against a seeded repository, then scores what it left |
| Workflow suite | says which workflow contracts in `test/workflow-suite/scenarios.json` hold for a committed revision |
| Decision-model study | compares two models on review findings, blinded and paired |
| Fake tracker, fake forge | stand in for the issue tracker and for GitHub during an installed run |

## Layout

The code is laid out to [ADR 0143](../records/adr/0143-typescript-is-written-as-a-functional-core-in-a-hexagonal-structure-with-result-.md): pure rules in the middle, input and output at the edges, and imports that point inward only. `architecture.test.ts` holds the code to it.

| Layer | Holds |
|---|---|
| `kernel/` | `Result`, `Maybe`, `Defect`, and `messageOf` for what an API threw |
| `domain/` | types and pure rules; the table below lists its folders |
| `application/ports/inbound/` | what the application offers, one interface for each use case: score a run, build a fixture, run an installed scenario, analyse a run, run the suite, call the tracker, answer a `gh` command, and the study's prepare, run, compare and history check |
| `application/ports/outbound/` | what the application needs: processes, run folders, state files, git, an agent harness, decision models, a clock, ids, digests |
| `application/use-cases/` | one class for each thing offered: it gathers through the ports, then asks the pure rules |
| `adapters/inbound/` | `cli/` holds the commands of `run.ts` and the chat adapter, `mcp/` the tracker as an MCP server, `gh/` the forge as the `gh` command line |
| `adapters/outbound/` | `node/` holds the ports on this machine (disk, git, processes, clock), `claude-code/` the one agent harness, `decision-models/` the study's model providers and files, `memory/` the in-memory ports tests use |
| top of `e2e/` | the programs and their composition, described under "Programs" |

A `testing/` folder inside a layer holds helpers that only tests use.

| Folder in `domain/` | Holds |
|---|---|
| `json/` | JSON for every harness: the `Document` type, reading unread JSON into typed values (`parse.ts`, `shapes.ts`), and writing a document as text in each layout a harness keeps (`json-text.ts`) |
| `scenario/` | the seeded scenario as data: tickets, their roles, their behaviours, the repository and configuration a fixture starts from |
| `evidence/` | the types a check reads, and parsers from run records to those types |
| `scoring/` | the checks and the rules they share |
| `tracker/`, `forge/` | each fake as a state and one pure transition for each tool or `gh` command |
| `session/` | what an agent's session reported: the entries of its stream, the response timeline, and the usage and request figures |
| `installed-run/` | the installed run's own rules: the launch plan, the session's environment, the guarded run, the records the driver writes, and the rules for sweeping secrets |
| `workflow-suite/` | the catalogue and its parser, profiles, the plan of cases, reading a test run, judging an installed run from its records, and the report |
| `decision-models/` | cases, blinded packets and the answer key, the seeded order, what a model is sent and how its answer is read, the run file, the comparison, an arm's identity, and the history check |
| `time/`, `command-line/` | the timestamp the fakes write, and reading flags from arguments |

## Programs

| File | What it is |
|---|---|
| `run.ts` | the harness's own commands as one program. It dispatches by the command's name and prints every command's usage when the name is not one of them |
| `compose-<command>.ts` | one for each command of `run.ts`: it builds the adapters and hands them to the use cases. Nothing is built until the command is asked for |
| `fake-tracker.ts`, `fake-gh.ts` | the two fakes, which faff starts as programs of their own |
| `chat-adapter.ts` | an adapter program the study starts once for each packet |

## Commands

Each command prints its usage when its arguments are wrong.

| Command | Example |
|---|---|
| `score` | `node e2e/run.ts score sequential <run folder>` |
| `fixture` | `node e2e/run.ts fixture sequential <new folder> --faff <faff program> --review-host <url> --review-model <model> --judge-model <model>` |
| `installed-run` | `node e2e/run.ts installed-run parallel --ref HEAD --output <new folder>` |
| `analyse` | `node e2e/run.ts analyse <run folder> [<run folder> ...]` |
| `workflow-suite` | `node e2e/run.ts workflow-suite --profile quick` |
| `decision-models` | `node e2e/run.ts decision-models compare --key <key.json> --a <run file> --b <run file>` |

### score

Scores the saved records of a finished installed run. The mode is `sequential` or `parallel`.

The report is JSON. Each check is a gate or an observation, and has one of three outcomes: `passed`, `failed` (faff did not do what the scenario expects) or `unscorable` (the evidence needed is missing or malformed). Only gates decide the verdict.

| Exit code | Meaning |
|---|---|
| 0 | passed |
| 1 | failed |
| 2 | wrong arguments |
| 3 | unscorable |
| 4 | the run folder cannot be read |

### fixture

Builds the fixture an installed run starts from, in a fresh run folder. It seeds the Timer Kit repository and its bare origin, writes the starting `tracker.json` and `forge.json`, and prints, as JSON, the seed commit and the environment a run needs. The run's PATH starts with the fixture's `bin/` folder, which holds two launchers: `gh`, the fake forge, and `faff`, the command line under test. `mcp.json` tells an agent harness how to start the fake tracker.

### installed-run

Runs faff's unattended run once, as installed, and scores what it left:

```
node e2e/run.ts installed-run {sequential,parallel} [--snapshot <repository>] [--ref <commit or tag>] [--output <new folder>] [--model <model>] [--review-model <model>] [--judge-model <model>] [--run-metrics] [--guarded-run]
```

It checks out one commit of faff into a scratch folder, builds the fixture in a fresh run folder, installs the plugin into an isolated home of the agent harness, and starts one session on `/faff:faff-beep-boop` against the two fakes. The review gateway comes from `LOCAL_BASE_URL` and `LOCAL_API_KEY`, and the two models from the flags or from `LOCAL_MODEL` and `LOCAL_JUDGE_MODEL`. `jq` must be installed: the fake forge answers `gh --jq` with it.

The run folder then holds:

| File | Holds |
|---|---|
| `invocation.json` | how the session was started and how it ended |
| `responses.jsonl` | one line for each response, written as it was seen |
| `session.json` | the tools called, the end of the closing message and the usage figures. A stream line that is not a JSON object is listed there and stops nothing |
| `score.json` | every check with what it found |
| `workflow.json` | the gates alone, with `verdict` (`passed`, `failed` or `unscorable`) beside the older `pass` |

`--guarded-run` reserves the run's folder name and installs the run owner's three Stop checks. `invocation.json` then carries counts of the Stop hook events, which the scorer judges.

Before the folder is kept, every file outside a git folder is swept for the harness's credential and the gateway key, and the history of the working copy and of its origin is searched for them. The exit code is the verdict's, as for `score`, or 4 when the run could not be made, or 5 when the folder is not safe to keep: a secret is in git history, or the search could not be run. Delete the folder then.

The agent harness is a port (`application/ports/outbound/agent-harness.ts`). Claude Code is the one adapter (`adapters/outbound/claude-code/`); its flags, its settings and its stream format stay in that folder. A session reads the harness's settings from the isolated home only, so it does not load hooks that `faff run open` writes into the project's settings.

### analyse

Works out the response and usage figures of stored runs and prints them as JSON keyed by each folder's name. A folder that cannot be analysed is named on standard error, and the others are still printed.

### workflow-suite

```
node e2e/run.ts workflow-suite [--profile {quick,live,release}] [--ref <revision>] [--baseline <revision>] [--output <new folder>]
```

It snapshots the checkout's committed HEAD (the harness snapshot, which the test files and the driver are taken from) and each revision under test into a fresh run folder, runs each scenario there, and writes `report.json` and `REPORT.md`. Uncommitted changes are never what runs; the report names the commit tested and counts the changed paths left out. `--help` lists the other options. The quick profile needs no model.

A scenario is `pass`, `fail` or `incomplete` (no test ran, a test was skipped, a file was missing, or the command did not finish). The exit code is 0 when every selected scenario passed, 1 when one failed and 2 when the run was incomplete or could not begin.

An installed scenario starts the `installed-run` command above from the harness snapshot (`node e2e/run.ts installed-run <mode> --snapshot <arm> --ref HEAD --model <model> --output <case folder>/artifacts`) and judges the run from `invocation.json`, `workflow.json` and `score.json`:

| What the driver left | The scenario is |
|---|---|
| the scorer's verdict is `passed`, every gate is true and the driver exited 0 | `pass` |
| the verdict is `failed` | `fail` |
| the verdict is `unscorable` | `incomplete`: the evidence was missing, so the run says nothing about faff |
| a record is missing or malformed, the session did not install or end, or the driver found the folder unsafe to keep | `incomplete` |

The driver is a setting. `FAFF_E2E_INSTALLED_DRIVER=python` starts the Python driver in the harness snapshot (`test/beep-boop-e2e/waves.py`), for a harness commit that holds only that one.

### decision-models

Compares two models on review findings. The cases and the study's own README are in `verification/decision-models/`:

```
node e2e/run.ts decision-models prepare <case file>... --out <new folder> [--seed <seed>]
node e2e/run.ts decision-models run --packets <packets.json> --out <run file> --provider {jev,opus,openrouter-decisions,external} --model <model> [--command <JSON argv>] [--adapter-revision <text>] [--timeout <seconds>] [--retry-failed]
node e2e/run.ts decision-models compare --key <key.json> --a <run file> --b <run file> [--split {calibration,holdout,all}] [--threshold <0 to 1>]
node e2e/run.ts decision-models verify-history [--repo <checkout>]
```

`prepare` writes `packets.json` and `key.json` byte for byte as the Python harness did for the same cases and seed, so stored studies stay comparable. `run` collects one arm into a run file, saving before and after each packet; it reads `TYPESAFE_API_KEY`, `OPENROUTER_API_KEY` or `CLAUDE_CODE_OAUTH_TOKEN` for the provider chosen, and for `external` starts the adapter program named by `--command` once for each packet. `e2e/chat-adapter.ts --endpoint <url>` is such a program for a Chat Completions endpoint (key in `DECISION_CHAT_API_KEY`, optional). The exit code is 0 when done, 1 when the work was refused or failed, and 2 for wrong arguments.

A run file belongs to one arm. The arm's identity covers the harness's own source and what an adapter program runs (the rule is written in `domain/decision-models/arm.ts`), so a run file is resumed only by the same source: a change to a file the arm runs, or a run file started by the Python harness, makes `run` say so and leave the file as it is. `compare` still reads such a file. Reports write a whole-valued rate as `1` or `0`, where Python wrote `1.0` or `0.0`; the numbers are equal.

## The fakes

The fakes stand in for the issue tracker and for GitHub during a run. Each call is one exclusive read-modify-write of a state file, so several programs can share a run folder:

| Fake | Started as | State | Reads from the run |
|---|---|---|---|
| tracker | `node e2e/fake-tracker.ts --state <tracker.json>`, an MCP server | `tracker.json`: issues, comments, attachments, spec reviews, and a log of every call | nothing else |
| forge | `gh ...` with `QUAL_ARM` naming the run folder | `forge.json`: pull requests, the check of every commit tested, and a log of every call | `origin.git`: it tests a commit by running `node --test` on a checkout, and merges by moving the refs |

The text a tool or a `gh` command gives back keeps the layout of the Python fakes, so stored runs stay comparable. The scorer reads the two state files after the run; `adapters/outbound/node/state-files.test.ts` holds the two sides to one layout.

## Checks

Type-check and run the tests from the repository root (uses the compiler installed for the plugin):

```
(cd plugin/skills/faff && npm ci) && bash e2e/check.sh
```

`check.sh` compiles `e2e/` under `tsconfig.json`, compiles `ported/` under the looser `tsconfig.ported.json`, and runs every `*.test.ts` with `node --test`. The tests start no model and make no request to an outside service. Where a test needs `claude`, a small shell program stands in for it (`adapters/outbound/claude-code/testing/stand-in-claude.ts`).

TypeScript lives here and not under `test/`, where `test/no-typescript-under-test.test.mjs` refuses it.

## What still depends on Python

| Where | What |
|---|---|
| The workflow suite's fixture scenario | still runs `python3 -m unittest discover -s test/beep-boop-e2e` from the harness snapshot |
| `test/workflow-suite/README.md` | still shows the Python commands (`python3 test/workflow-suite/run.py ...`) |
| `verification/decision-models/README.md` | still shows the Python commands (`python3 suite.py ...`) |
| The daily suite | not rebuilt; it runs the Python harnesses |
| `ported/` | the file-for-file translation of the Python harnesses under `test/beep-boop-e2e/`, `test/workflow-suite/` and `verification/decision-models/`, kept behaviour for behaviour as a working reference. Each of its parts now has a rebuilt counterpart in the layout above, and nothing outside `ported/` imports it |
