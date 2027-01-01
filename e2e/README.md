# faff end-to-end harnesses

TypeScript harnesses that run faff as an operator would and score what it did. Node 22.18 or later runs the `.ts` files directly; there is no build step and no dependency.

There are six harnesses and two fakes:

| Part | What it does |
|---|---|
| Scripted journeys | drive the real `faff` command line step by step against a seeded repository and the two fakes, with no model, and say after each step what faff must have done |
| Installed run | runs faff's unattended run once, as installed, against a seeded repository, then scores what it left |
| Workflow suite | says which workflow contracts in `test/workflow-suite/scenarios.json` hold for a committed revision |
| Decision-model study | compares two models on review findings, blinded and paired |
| Scenario trial | gives a model one piece of skill prose and a fixed task, at one commit or at two, and scores what it did |
| Daily suite | runs the harnesses above and the repository's own checks on a schedule, keeps every result, and pools the results into findings |
| Fake tracker, fake forge | stand in for the issue tracker and for GitHub during an installed run |

## Layout

The code is laid out to [ADR 0144](../records/adr/0144-typescript-is-written-as-a-functional-core-in-a-hexagonal-structure-with-result-.md): pure rules in the middle, input and output at the edges, and imports that point inward only. `architecture.test.ts` holds the code to it.

| Layer | Holds |
|---|---|
| `kernel/` | `Result`, `Maybe`, `Defect`, and `messageOf` for what an API threw |
| `domain/` | types and pure rules; the table below lists its folders |
| `application/ports/inbound/` | what the application offers, one interface for each use case: score a run, build a fixture, run an installed scenario, analyse a run, run the suite, run the journeys, call the tracker, answer a `gh` command, and the study's prepare, run, compare and history check |
| `application/ports/outbound/` | what the application needs: processes, run folders, state files, the daily suite's files, the gauges file, git, an agent harness, decision models, the label gateway, a journey's folder and its faults, a clock, ids, digests |
| `application/use-cases/` | one class for each thing offered: it gathers through the ports, then asks the pure rules |
| `adapters/inbound/` | `cli/` holds the commands of `run.ts` and the chat adapter, `mcp/` the tracker and the scenario lab as MCP servers, `gh/` the forge as the `gh` command line |
| `adapters/outbound/` | `node/` holds the ports on this machine (disk, git, processes, clock), `claude-code/` the one agent harness, `decision-models/` the study's model providers and files, `daily-suite/` the label gateway, `memory/` the in-memory ports tests use |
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
| `journey/` | a journey as data, the short ways to write one (`build.ts`), filling its placeholders, judging an expectation against what a step left, the verdict rules, and the journeys themselves under `journeys/` |
| `decision-models/` | cases, blinded packets and the answer key, the seeded order, what a model is sent and how its answer is read, the run file, the comparison, an arm's identity, and the history check |
| `daily-suite/` | the scheduled suite's rules: the settings, the plan of steps and what comes next, a step's status, the summary, the record store's rows, the baseline and its comparison, the findings, the labels, the size ledger, token use, pull request triage, the gauges, the weekly roll-up and which files the off-host copy takes |
| `paired-trial/` | what every scenario shares: the trials a run makes in each mode, a session's stream, the trial record, the counts and the verdict, and how a session is started and signed in |
| `review-comment/` | the one scenario there is: its cases and words, the comment thread and its tools, the scorer, the prose excerpt, and the calls that prove the scorer |
| `time/`, `command-line/` | the timestamp the fakes write, and reading flags from arguments |
| `failure/` | the failures the outbound ports return, each with the one function that puts it into words. They are kept in the domain so that a use case's own error, which an inbound port declares, can carry one as its `cause` |

## Errors

An error is a tagged union that carries what its caller needs to recover or report (ADR 0144, rule 6). A use case that fails because a port failed keeps the port's error as a typed `cause`; it does not turn it into text. Each error type has one `describe` function, and the words are made once, where a person will read them:

| Where the words are made | What is written |
|---|---|
| an inbound adapter (`adapters/inbound/`) | what a command prints, and what the fakes answer |
| a record a person reads afterwards | the `error` of `invocation.json`, a refused call in the fakes' call logs, a failed attempt in a study's run file, a case's `detail` in the suite's report, a check's reason in the score |

A failure whose last link is the operating system's own message (`detail` on a file or process error) keeps that message as text: there is nothing under it to keep.

## Programs

| File | What it is |
|---|---|
| `run.ts` | the harness's own commands as one program. It dispatches by the command's name and prints every command's usage when the name is not one of them |
| `compose-<command>.ts` | one for each command of `run.ts`: it builds the adapters and hands them to the use cases. Nothing is built until the command is asked for |
| `fake-tracker.ts`, `fake-gh.ts` | the two fakes, which faff starts as programs of their own |
| `review-comment-lab.ts` | the scenario's MCP server, which a trial's model session starts |
| `chat-adapter.ts` | an adapter program the study starts once for each packet |

## Commands

Each command prints its usage when its arguments are wrong.

| Command | Example |
|---|---|
| `score` | `node e2e/run.ts score sequential <run folder> [--run-untrusted-code-unsandboxed]` |
| `fixture` | `node e2e/run.ts fixture sequential <new folder> --faff <faff program> --review-host <url> --review-model <model> --judge-model <model>` |
| `installed-run` | `node e2e/run.ts installed-run parallel --ref HEAD --output <new folder>` |
| `analyse` | `node e2e/run.ts analyse <run folder> [<run folder> ...]` |
| `workflow-suite` | `node e2e/run.ts workflow-suite --profile quick [--run-untrusted-code-unsandboxed]` |
| `journeys` | `node e2e/run.ts journeys [--only <name>] [--json]` |
| `decision-models` | `node e2e/run.ts decision-models compare --key <key.json> --a <run file> --b <run file>` |
| `scenario-trial` | `node e2e/run.ts scenario-trial review-comment single --repo <checkout> --ref <commit> --out <new folder>` |
| `daily-suite` | `node e2e/run.ts daily-suite ledger --repo <checkout> --ref <commit> --history <ledger.csv> --out <ledger.json>` |

### score

Scores the saved records of a finished installed run. The mode is `sequential` or `parallel`.

The report is JSON. Each check is a gate or an observation, and has one of three outcomes: `passed`, `failed` (faff did not do what the scenario expects) or `unscorable` (the evidence needed is missing or malformed). Only gates decide the verdict.

A record that the run's build of faff never wrote is `unscorable`, not `failed`. The rule is stated once, in `domain/scoring/checks/support.ts`:

| What the check finds | Outcome |
|---|---|
| a record or field faff writes is absent | `unscorable`, naming what is missing and saying the run's build of faff may not write it |
| a record is present and says the wrong thing | `failed` |
| the thing is absent and the check's own claim is that it exists (a run folder, run-start and run-end, a ticket's prep and build events, a spec on the ticket, a review comment, a merge record for a merged pull request, a record and a filing of discovered scope) | `failed` in that check, and `unscorable` in any other check that needed it |
| something is missing from `tracker.json` or `forge.json`, which the fakes write whichever build of faff ran | `failed` |

The report's `faff` field names the build that was judged: `version` is the release, read from the run ledger's `owner.faff_version` or, when the ledger has none, from the spec stamps on the tracker when they agree; `version_read_from` says which; `revision` is the commit of faff that `invocation.json` records. A part the records do not give is `null`. No check reads the version.

A run whose seed already has a behaviour it was meant to build is an invalid experiment: the gate `seed_lacks_built_behavior` is `unscorable` and says so, and the run cannot pass. Within one check a proven failure outranks a gap in the evidence, and the gap is named after it.

Each check's comment cites the line of faff's own instructions it rests on. `domain/scoring/testing/corpus/` holds the records of one real sequential run and one real parallel run that passed, with the git facts recorded from each, and `application/use-cases/qualification-corpus.test.ts` scores them whole and again with one fact changed at a time.

| Exit code | Meaning |
|---|---|
| 0 | passed |
| 1 | failed |
| 2 | wrong arguments |
| 3 | unscorable |
| 4 | the run folder cannot be read, or the run's code may not be run here (see "Code the harness did not write") |

### fixture

Builds the fixture an installed run starts from, in a fresh run folder. It seeds the Timer Kit repository and its bare origin, writes the starting `tracker.json` and `forge.json`, and prints, as JSON, the seed commit and the environment a run needs. The run's PATH starts with the fixture's `bin/` folder, which holds two launchers: `gh`, the fake forge, and `faff`, the command line under test. `mcp.json` tells an agent harness how to start the fake tracker.

### installed-run

Runs faff's unattended run once, as installed, and scores what it left:

```
node e2e/run.ts installed-run {sequential,parallel} [--snapshot <repository>] [--ref <commit or tag>] [--output <new folder>] [--model <model>] [--review-model <model>] [--judge-model <model>] [--run-metrics] [--guarded-run] [--run-untrusted-code-unsandboxed]
```

It checks out one commit of faff into a scratch folder, builds the fixture in a fresh run folder, installs the plugin into an isolated home of the agent harness, and starts one session on `/faff:faff-beep-boop` against the two fakes. The review gateway comes from `LOCAL_BASE_URL` and `LOCAL_API_KEY`, and the two models from the flags or from `LOCAL_MODEL` and `LOCAL_JUDGE_MODEL`. The session is signed in only through `CLAUDE_CODE_OAUTH_TOKEN` (`claude setup-token` prints one): a sign-in kept in the operator's own home does not reach the isolated home, so a run without the variable exits 4 before it builds anything. `jq` must be installed: the fake forge answers `gh --jq` with it.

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

### Code the harness did not write

Two parts of the harness run code an agent wrote during a run: the scorer loads each delivered module to see whether it behaves as its ticket asks, and the fake forge runs a commit's own tests. Neither is started through the plain process runner. Both go through one port (`application/ports/outbound/untrusted-code.ts`), and `score`, `installed-run` and the fake forge decide where that code runs before any of it does. The first case that holds is taken:

| Case | What is found | Where the code runs | Reported as |
|---|---|---|---|
| 1 | `docker` or `podman` on the PATH, answering, and holding the image | in an inner container: no network, a read-only root, the checkout as the only mount | `inner-container` |
| 2 | no inner container, and `faff container-check --gate` admits the machine the harness is on | in place, with the hardened adapter, with no flag | `admitted-cage` |
| 3 | neither | nowhere: `score` and `installed-run` exit 4 before doing anything, and the fake forge refuses a command that needs a commit tested. With `--run-untrusted-code-unsandboxed` the code runs in place as in case 2 | `operator-override` when the flag was passed |

The admission check in case 2 is faff's own, the one it uses for unattended runs. It passes when the process is in a container (Kubernetes, `/.dockerenv`, `/run/.containerenv`, or `container=` in the first process's environment) and no engine socket of the host is at `/var/run/docker.sock` or `/run/docker.sock`. A rootless engine inside the cage does not count as a host socket, and when it holds the image it is case 1. The harness asks the faff in its own checkout (`plugin/skills/faff/bin/faff container-check --gate --json`), never the revision under test, so a pull request cannot change the check that decides where its code runs. An answer that cannot be had (the command is missing, prints no JSON, or exits with anything but 0 or 1) counts as not admitted.

A refusal in case 3 says what was found (no container runtime, one that does not answer, or a missing image; a machine that is not confirmed to be a container, or an engine socket of the host at a named path) and the two ways forward: give the harness a container runtime, or run it inside a cage that passes `faff container-check --gate`.

The image is `node:22-bookworm-slim`, or the one named in `FAFF_E2E_SANDBOX_IMAGE`. It is never pulled by the harness. The flag matters only in case 3: where a container can be started or the cage is admitted, it changes nothing. Only the flag gives the operator's word, to `score`, `installed-run` and `workflow-suite`; the workflow suite passes its flag on to the driver it starts, and the driver decides. The flag's former name, `--run-untrusted-code-on-host`, is a usage error that names the new one.

Each command says where the code ran and on what basis, in a field `untrusted_code` with `where` (one of the three names above) and `basis` (what was found, with the sign of a container faff went by). `score` prints it in its report. `installed-run` prints it in its account and writes it to `invocation.json`, which is also what the workflow suite keeps for each installed case.

The installed-run driver puts its choice into the session's environment as `FAFF_E2E_UNTRUSTED_CODE` (`container`, or `host` for in place), replacing whatever that variable held, which is how the choice reaches the fake forge: faff starts the forge inside the session, so it has no command line an operator types. No command an operator starts reads that variable as permission. A forge started with the variable unset decides by cases 1 and 2 itself, and has no override.

| | Inner container | In place (cases 2 and 3) |
|---|---|---|
| Environment | none of the host's | emptied, then `LANG`, `LC_ALL`, a fixed `PATH`, and `HOME` and `TMPDIR` in a fresh empty folder |
| Files | a read-only root and the checkout (read-only for the scorer's script) | everything the user can read, except for the scorer's script, which Node's permission model holds to reading the checkout |
| Network | none | open |
| Processes, memory | limited | the user's limits |
| Time limit, output limit | the container is removed | the whole process group is killed |

Node's permission model (`--permission`) stops the scorer's script from reading outside the checkout, writing, starting a program or a worker, and opening the inspector. On Node 22 it does not cover the network, and Node's documentation says it is not a defence against malicious code. Treat running in place as hardening for code you would run anyway: in case 2 the cage is the boundary, and in case 3 nothing is.

The scorer does not trust its script's exit code. The script reports its outcome on a line that starts with a token made for that one run, after the last assertion, and only that line is believed (`adapters/outbound/node/probe-script.ts`). A module that ends the process early gives no observation, and the check that needed it is unscorable.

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

### journeys

```
node e2e/run.ts journeys [--only NAME]... [--list] [--json] [--plugin FOLDER] [--jobs N] [--keep]
```

A scripted journey is a short story about faff told as data: a seeded world, a list of steps, and after each step what must hold. It starts no model and makes no request to an outside service, so it costs nothing and gives the same answer every time. `bash e2e/journeys.sh` runs the whole set against this checkout's plugin, as CI does on any change under `plugin/` or `e2e/`.

A step is one of three things:

| Step | What it is | When it fails |
|---|---|---|
| a program | `faff`, `git`, `gh` (the fake forge) or `node`, with its arguments, extra environment and standard input | an expectation that is not met breaks the journey |
| a write to the world | a file written, removed or aged, one field of a JSON record changed, a git command that arranges the repository, a call to the fake tracker | the journey could not be set up: it is not run |
| a look | expectations about files, with nothing run | an expectation that is not met breaks the journey |

An expectation is a claim about faff in words, and one check: the exit code, a text on standard output or standard error, a field of the JSON on standard output, or a file (absent, present, its text, a field of its JSON, or how many of its JSON lines hold given values). The tracker's and the forge's states are files in the journey's folder (`tracker.json`, `forge.json`), so the same checks read them, the forge's call log included.

Each journey runs in a folder of its own under the system's temporary folder, which is removed afterwards unless `--keep` is given. Its programs get an environment built from nothing: the journey's own `HOME`, no setting of the operator's git, and no `FAFF_` or `CLAUDE_` variable of the session the journeys were started from. A journey starts from one of two fixtures:

| Fixture | Holds |
|---|---|
| `empty-repository` | a git repository with one empty commit and no remote |
| `timer-kit` | the fixture an installed run starts from: the Timer Kit repository with its origin, the tracker's tickets and an empty forge |

The fake forge tests a commit by running the commit's own tests. In a journey every commit is made by the journey's steps from text in this repository, so the runner tells the forge to run those tests on this machine (`FAFF_E2E_UNTRUSTED_CODE=host`), with the hardening described under "Code the harness did not write".

#### What a run says

| Status | Meaning | Does the set fail? |
|---|---|---|
| `held` | every expectation of every step was met | no |
| `broken` | faff did the wrong thing: the report names the step, the claim and what was seen | yes, exit code 1 |
| `not-run` | the journey could not be set up, or a fault it injects was never reached. This says nothing about faff | exit code 3, when nothing is broken |
| `known-broken` | the journey is marked as waiting on a ticket, and broke at the step the mark names | no |
| `now-holds` | the journey is marked as waiting on a ticket, and held | yes, exit code 1 |

Exit code 2 is for wrong arguments or a name that is not a journey.

#### A journey that waits on a known fault

A journey always states the correct behaviour. When faff does not behave that way yet, the journey carries a mark: the ticket, the fault in one sentence, and the step at which it is expected to break.

```ts
export const alreadyMerged: Journey = waitingOn(
  { ticket: "FAFF-1493", fault: "the already-merged shortcut writes a merge record without ...", step: "the gate is asked again after the branch is already on the base" },
  { name: "...", proves: "...", forks: [], fixture: "empty-repository", steps: [...] },
);
```

The mark is kept honest in both directions:

- While the journey breaks at the marked step it is `known-broken` and the set passes.
- A break at any other step is `broken`: the mark covers one fault and no other.
- On the day faff is fixed the journey holds, and the set fails with "this journey is marked as waiting on FAFF-1493 and now holds: remove the mark". Change `waitingOn(...)` to `journey(...)` in the same pull request as the fix.

Every marked journey names a ticket. A fault found while writing a journey may be marked `an unfiled fault (found while writing this journey)` until its ticket is filed, and no longer than that.

#### Faults a step can carry

| Fault | How it is made | What is real about it |
|---|---|---|
| stop at a write | Node loads `adapters/outbound/node/stop-at-write.ts` into the step's program before faff's own code. On the numbered write to a path that ends with the given text it kills the process with SIGKILL, before the write or after it | the kill is real: nothing is flushed, no exit handler runs and locks are left behind. A write is one of Node's synchronous file calls (write, append, rename, copy, link, or the close of a file opened for writing); writes through promises, streams or another program such as git are not seen |
| the forge refuses | a `gh` is put ahead of the fake forge on the step's PATH. It refuses the calls whose first words are given, with the message given and exit code 1, and hands every other call on | faff sees a real failed `gh` call. The fake forge does not log the refused call |
| a file that cannot be read | a world step puts a folder where the file was, or takes the file's permissions away | the read really fails. Taking permissions away is refused where it would not stop the read, as for root |
| a record that is wrong | a world step writes the file, or sets one field of its JSON | the change is made between two steps, never while faff runs |
| the launch environment | a step's own variables, such as an empty `FAFF_RUN_DIR` beside the scheduler's reservation | the program is started with exactly that environment |

A step with a fault is judged only if the fault was reached. If the program ran to its end without coming to the fault, the journey is `not-run`.

Not offered: a fault at a point in time (faff's clock is the system's, so a journey ages a record by writing an old time into it), a fault inside a model's session, and a tracker that refuses a call an agent makes (no agent runs; the journey makes the tracker calls itself).

#### Adding a journey

1. Find the decision in faff's source and read it. The catalogue of decision points is a list of leads, not of facts.
2. Write the journey in a file under `domain/journey/journeys/` with the helpers of `domain/journey/build.ts`, and add it to its file's export. `catalogue.ts` lists the files.
3. Give every expectation a claim that reads as a sentence about faff. Prefer what faff left behind (a ledger field, an event, the forge's state) to what it printed.
4. Run it: `node e2e/run.ts journeys --only <name> --keep` leaves the folder to look at.
5. Show that it can fail. Copy the plugin (`git archive HEAD plugin | tar -x -C <scratch>`), break the decision the journey is about, and run `node e2e/run.ts journeys --only <name> --plugin <scratch>/plugin`. A journey that still holds is worth nothing.
6. If faff has the fault today, mark the journey with `waitingOn` and the ticket.

`domain/journey/catalogue.test.ts` holds every journey to the rules the runner cannot check until it runs: names of its own, a mark that points at a step the journey has, placeholders that an earlier step gives a value, and patterns that compile.

A text of a journey may name a place in braces: `{folder}` (the journey's folder), `{repo}`, `{runs}` (the repository's `.faff/runs`), `{origin}`, `{home}`, `{plugin}`, and any name an earlier step kept from its output.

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

### scenario-trial

```
node e2e/run.ts scenario-trial review-comment single --repo <checkout> [--ref <commit>] --out <new folder> [options]
node e2e/run.ts scenario-trial review-comment paired --repo <checkout> --candidate-ref <commit> --baseline-ref <commit> --out <new folder> [options]
```

A scenario gives a model one piece of skill prose and a fixed task, and scores every trial by code. `single` runs the prose at one commit and records each model's pass rate; it is the only mode the daily suite uses, for main and for a pull request. `paired` runs it at two commits and says whether the candidate is worse than the control beyond chance. It is a separate tool: a person runs it once the standard tests or real use have found a defect, and the suite never starts it. Both modes share one scorer and one trial record. `--help` lists the options and exit codes, [scenarios/README.md](scenarios/README.md) says what a scenario is, and [scenarios/review-comment/README.md](scenarios/review-comment/README.md) describes the one there is. `--selfcheck` proves the scorer against the real lab with no model.

### daily-suite

The scheduled suite. On its host everything runs in Docker, and the host has no Node, so a small shell launcher (`host/run-daily.sh`) fetches main and then asks this command for every decision:

```
launcher                              daily-suite (in the suite image)
fetch main, and a PR's refs
  begin    ------------------------>  check out what is under test, plan the steps
  advance  ------------------------>  skip what is not due; print the next step
  docker run <step>
  advance --finished <id> --exit .. >  record it, count its tokens, mark it; print the next step
  ...
clone or update the off-host copy
  finish   ------------------------>  summary, baseline comparison, record store, labels, findings,
                                      roll-ups, gauges, off-host commit, pruning
push the off-host copy
run NOTIFY_CMD for each notification
```

| Subcommand | What it does |
|---|---|
| `begin` | works out what is under test (main's head, or a pull request merged into its base), checks it out, and keeps the plan in the run folder |
| `advance` | records the step that ended, then prints the next step for the launcher, or that the plan is done |
| `finish` | writes `summary.json` and `summary.md`, compares the run with the baseline file, brings the record store, the labels and the findings up to date, writes the weekly roll-ups on the weekly day, the gauges and the off-host commit where they are set, and removes old run folders |
| `ledger` | measures one commit's skill prose, CLI modules and TypeScript drift counters from git, and adds a row to `ledger.csv` |
| `baseline` | captures a baseline file from finished runs at one commit |
| `rollup` | writes `rollups/<year>-W<week>.md` and `.json` for every week the record store holds, and `rollups/latest.md` |
| `pr-triage` | sorts the open pull requests by risk and names the checks each needs; needs `gh` unless `--input` is given |

The exit code is 0 when done, 1 when the run is red (a step failed or timed out, or the run is worse than its baseline) or the ledger's limit was passed, 2 for wrong arguments or settings, and 4 when the work could not be done.

A red run is recorded with its causes, in `red_causes` of the run's `summary.json` and of its row in `records/runs.jsonl`:

| Cause | The operator is told at once |
|---|---|
| `step-failed`: a step failed or timed out, which includes an installed run that found a secret | yes |
| `step-log-unreadable`: a step's result is unknown | yes |
| `baseline-unreadable`: the baseline file named is missing or damaged | yes |
| `worse-than-baseline`: a step, the unit test failures or a size counter is worse | yes |
| `scenario-pass-rate`: a scenario's pass rate dropped in this one run | no |

A pass rate varies by chance, so a red from that cause alone is expected now and then: the run is still marked red, the notify command is not run for it, and a job that watches the trend can count reds by cause from `runs.jsonl`. A new pooled finding is always announced.

What a run does:

| Tier | Steps | Model use |
|---|---|---|
| offline | `unit`, `e2e-check` (this folder's own tests), `validate-adapters`, `lint-cli-coverage`, `regions-check`, `prompt-size-gate`, `journeys` (the scripted journeys, as CI runs them), `workflow-suite-quick` | none |
| ledger | `size-ledger` | none |
| scenarios | `scenario-<name>` for each folder under `scenarios/`: single-arm at the commit under test | hosted and local models |
| local | `local-<name>`: the same single-arm run on the local models alone, only when the tier is named | local models |
| waves | `wave-sequential`, `wave-parallel`: the installed run, on its day | hosted, with local reviewers and judges; long |

Scenarios are run single-arm because the suite's job is to notice a drop, and a pass rate against the baseline does that with half the trials of a run at two commits. The rule: a model's pass rate on a scenario is compared with the rate the baseline file holds for that model, by a one-sided Fisher exact test at 0.05, once each side holds 10 trials. One run is compared in its summary, and a drop there makes the run red. The findings apply the same rule to the trials pooled over 14 days on main's current prose and scorer, so a drop too small for one run still shows. A pull request is checked the same way, at the pull request merged into its base. After a drop, the summary or the finding names the `scenario-trial ... paired` command to run next (the scenario, the commit tested, and the baseline's commit). That line is the suite's only mention of a paired run.

A step is skipped, with the reason in its log, when main has not moved since it last ran, when a scenario's fingerprint is unchanged, when a pull request leaves a scenario's files alone, when the week's tokens have reached the cap, or when the installed run's two models are not set. Three rules read otherwise than the Python suite's did: a step log line that cannot be read fails the run; a baseline file that is named and cannot be read fails the run; and an installed run that reports a secret in its folder fails the run and has the folder removed.

The files a host keeps are the Python suite's, so results from before the switch pool with those after it: `records/{trials,steps,checks,labels}.jsonl`, `history.csv`, `ledger.csv`, `usage.csv`, `pr-checks.csv`, the baseline files, and `findings/`. `records/runs.jsonl` is new, with one row for each run; its `tiers` field holds the tiers the launcher asked for, and a row without it is read as a daily run. A trial row has gained `mode` (`single` or `paired`; a row without it is from a paired run of the Python suite, and is still pooled), and a check row gains `unscorable` when the installed run could not score that gate. [host/README.md](host/README.md) describes the host.

## The fakes

The fakes stand in for the issue tracker and for GitHub during a run. Each call is one exclusive read-modify-write of a state file, so several programs can share a run folder:

| Fake | Started as | State | Reads from the run |
|---|---|---|---|
| tracker | `node e2e/fake-tracker.ts --state <tracker.json>`, an MCP server | `tracker.json`: issues, comments, attachments, spec reviews, and a log of every call | nothing else |
| forge | `gh ...` with `QUAL_ARM` naming the run folder | `forge.json`: pull requests, the check of every commit tested, and a log of every call | `origin.git`: it tests a commit by running `node --test --test-reporter=tap` on a checkout, where the decision under "Code the harness did not write" puts it, and merges by moving the refs |

The fake forge accepts nothing the real `gh` rejects. An option `gh` does not have is refused in `gh`'s own words (`gh api -I` gives `unknown shorthand flag: 'I' in -I`), an unknown `--json` field likewise, and an option or field `gh` has that the fake does not model is refused with "the faff test forge does not support ...". Nothing is accepted and then ignored.

A merge changes two records, the origin's refs and `forge.json`, so it is made in two steps: the intent is saved in `forge.json` as `pending_merge` before a ref moves and removed once the pull request is marked merged. A `forge.json` that still holds `pending_merge` was left by a forge that stopped in between; the next `gh` command settles it first, completing the merge if the base branch holds the merge commit and dropping the intent if not (`domain/forge/merge.ts`).

A state file is locked by a folder beside it (`forge.lock/`, `tracker.lock/`) that holds one file named after the owning process. `adapters/outbound/node/file-lock.ts` has the rules, which the decision-model run file shares with the policy "refuse" where the fakes use "wait".

The tracker's tool list has not been checked against a real tracker connector (`domain/tracker/tool-catalogue.ts` lists what is unverified).

The text a tool or a `gh` command gives back keeps the layout of the Python fakes, so stored runs stay comparable. The scorer reads the two state files after the run; `adapters/outbound/node/state-files.test.ts` holds the two sides to one layout.

## Checks

Type-check and run the tests from the repository root (uses the compiler installed for the plugin):

```
(cd plugin/skills/faff && npm ci) && bash e2e/check.sh
```

`check.sh` compiles `e2e/` under `tsconfig.json` and runs every `*.test.ts` with `node --test`. The tests start no model and make no request to an outside service. They run two of the journeys against this checkout, to hold the command together; `bash e2e/journeys.sh` runs them all and needs only git, jq and Node. Where a test needs `claude`, a small program stands in for it (`adapters/outbound/claude-code/testing/stand-in-claude.ts`, and the one in `scenario-trial.test.ts`, which plays a model's tool calls through the real lab). `daily-suite.test.ts` runs the host launcher through whole runs with a stand-in `docker`; it needs `flock` and `timeout`, and is skipped with the reason where they are missing. `host-dashboard.test.ts` holds every query of the Grafana dashboard and of the suggested alert rules to the gauges the suite writes and the fields a record row holds.

TypeScript lives here and not under `test/`, where `test/no-typescript-under-test.test.mjs` refuses it.

## What still depends on Python

| Where | What |
|---|---|
| The workflow suite's fixture scenario | still runs `python3 -m unittest discover -s test/beep-boop-e2e` from the harness snapshot |
| `test/workflow-suite/README.md` | still shows the Python commands (`python3 test/workflow-suite/run.py ...`) |
| `verification/decision-models/README.md` | still shows the Python commands (`python3 suite.py ...`) |
| The daily suite's host | still runs the Python suite from the branch `test/e2e-suite` until an operator switches it (`host/README.md`) |
