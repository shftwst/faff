# CLI reference

The faff CLI works independently of your agent harness. Use the shell to
check which tickets qualify, what ran and why a change stopped. The
[`faff-beep-boop` skill](unattended.md) coordinates an automated run.
The `faff run` commands below are the individual steps the skill calls.

| Task | Reference |
|---|---|
| See which settings the factory will use | [Check the installation](#check-the-installation) and [resolve configuration](#resolve-configuration) |
| Find out why a ticket was skipped | [Check the queue](#check-the-queue) |
| Decide who needs to act | [Review a run](#review-a-run) and [disposition exit codes](#disposition-exit-codes) |
| Check a reported merge | [Trace the evidence](#trace-the-evidence) and [verify a merge](#verify-a-merge) |
| Pick up interrupted work | [Recover a run](#recover-a-run) |
| Check how the factory supervises workers | [Run lifecycle](#run-lifecycle) |
| Inspect a proposed change | [Specifications](#specifications-and-acceptance-criteria), [review decisions](#review-decisions) and [tests](#worktrees-and-tests) |
| Connect another producer | [Commissaire as its own CLI](#commissaire-as-its-own-cli) |
| Check changes to faff itself | [Contributor checks](#contributor-checks) |

## Running it by hand

Run `faff` from the project root. Use `command -v faff` to check which
installation your shell will use.

| Installation | Where to find the CLI |
|---|---|
| [Linked skills](setup.md#link-the-skills) | The installer links `~/.local/bin/faff` and `~/.local/bin/commissaire`. Add `~/.local/bin` to `PATH` in the agent's shell. |
| Source checkout | Run `node plugin/skills/faff/bin/faff --help` from the faff checkout. To use it in another project, add the absolute path of `plugin/skills/faff/bin` to `PATH` first. |
| Claude Code marketplace | Find the plugin's bundled CLI with the command below. Match the version to the active plugin and add its `bin` directory to `PATH`. |

```sh
find "$HOME/.claude/plugins" -path '*/skills/faff/bin/faff' -type f
```

**Reading the tables.** Prefix each entry with `faff`. The tables show
common forms, with optional arguments in brackets. Substitute your own
values for `ID` (ticket), `RUN` (run ID), `DIR` (directory) and `FILE`
(path). Some helpers use `--mode autonomous` for automated work. Where
`--level LEVEL` is required, use the exact `level` from the run's
`run-ledger.json`. Preserve these values when replaying a run.

| [Mode](../concept/levels.md) | Saved `level` |
|---|---|
| Interactive build | `L2` |
| Automated run | `L3` |
| Automated run with the lights-out preview | `L4` |

## Review a run

After the agent exits, use the ID from its report. The checkout may hold
several runs. `APP-42` is the [CSV export example](unattended.md#run-one-ticket).

```sh
run_id='replace-with-your-run-id'
run_dir=".faff/runs/$run_id"
faff runcheck "$run_dir" --json
faff audit "$run_id" --issue APP-42 --json
faff disposition --run-dir "$run_dir" --json
```

A parked ticket can satisfy `runcheck` and still trigger `disposition`.
See [inspect a run](inspect-a-run.md) to decide what to do next.

| Command | Read the result |
|---|---|
| `runcheck DIR [--json]` | Every admitted ticket needs a terminal outcome. Exit 0 for complete, 3 for undispatched tickets, 2 for a missing or malformed ledger or invalid outcomes. |
| `audit RUN [--issue ID] [--json]` | Reconstruct the timeline, intake record, outcome, recorded human overrides, budget and supervision. Check `coherence` for gaps between events and the ledger. |
| `disposition --run-dir DIR [--json]` | Return the [CI exit code](#disposition-exit-codes), outcome counts and any items needing attention. Without a path it only uses `FAFF_RUN_DIR`. |
| `quality --run-dir DIR [--json]` | Compare outcomes, rework and the checks that caught issues. Missing event data limits the report. |
| `budget check --run-dir DIR [--until HH:MM] [--max N] [--json]` | Read `spent`, `breached`, `outcome` and `warnings` before dispatching more work. The attempt limit counts builds, including unsuccessful ones. |
| `economics --run-dir DIR [--by AXIS] [--json]` | Inspect tokens, cost per attempt and cost per shipped ticket. Group by `model`, `class`, `day`, `mcp`, `effort` or `phase`. Check `tokens_source` and `warnings` for estimates. |
| `economics --by requests [--run-dir DIR] [--details] [--refresh] [--session-id ID]` | Read saved parent and worker request counts. Use `--details` to inspect individual observations. |
| `judge-history [--issue ID] [--run RUN] [--lens NAME] [--outcome RESULT] [--rounds] [--json]` | Read saved judgements, including for tickets that never reached a PR. Investigate `tamper_suspect` before relying on a record. |
| `park-history --now ISO [--issue ID]` | Count repeated parks by cause over 21 days. Three occurrences of the same cause trigger a repeat park. |

For resumed runs with transcript data, the total includes earlier sessions,
as do the breakdowns by model and class. Figures by day, tool, phase and
ticket may cover only the latest session. Effort uses events from the
whole run. Check the warnings before comparing these numbers.

### Disposition exit codes

| Exit | Meaning | Details |
|---|---|---|
| 0 | `clean` | No condition checked by `disposition` needs intervention. [Check shipped tickets](inspect-a-run.md#trace-a-shipped-ticket) for skipped reviews and post-merge failures. |
| 1 | `needs-attention` | Each entry in `attention` has a `kind`, `issue`, `outcome` and `cause`. Run-wide items can have no issue. |
| 2 | Input error | Invalid arguments or an unreadable or malformed ledger. |
| 3 | Missing run | No explicit run directory or environment setting, or no `run-ledger.json` in the selected directory. |

## Check the installation

```sh
faff version --json
faff config check --json
faff labels --names
faff gates discover --json
```

| Command | Purpose |
|---|---|
| `version [--json]` | Also available as `faff --version`. Show the plugin version stamped on run records. `unknown` means faff could not establish the version from the manifest. |
| `doctor [--target DIR] [--root DIR] [--json]` | Inspect global skill links, stale copies, partial installs and the merge hook. The default targets come from `install.skill_targets`, otherwise `~/.claude/skills` and `~/.agents/skills`. |
| `sync [--dry-run]` | Relink a stale development install using the repository's link script. Preview replacements first. |
| `harness identify [--json]` | Report the [harness, model and source](harness-support.md#harness-and-model-on-a-record). A default value can appear when detection fails. In a faff checkout, `harness seams` lists the integration points and `harness check` checks the registered bindings. |
| `hooks-ensure [--local] [--dry-run]` | Register stop checks and tool fences in `.claude/settings.json`. Use `--local` for `.claude/settings.local.json`. |
| `gitignore-ensure [--local] [--json]` | Write `.faff/.gitignore` or local exclusions in `.git/info/exclude`. Read warnings about rules hiding shared config or anchors. |
| `github-auth-check [--json]` | Query GitHub to check the runner's credentials. A valid identity alone cannot establish push access. |
| `branch-protection-check [--repo OWNER/NAME] [--branch NAME] [--json]` | Inspect target branch protection without changing it. |
| `container-check [--gate] [--json]` | Probe the current environment for containment. With `--gate`, the launcher also refuses a visible or unreadable host socket. |
| `validate-adapters --configured [--skills-dir DIR]` | Check configured [skills](skills.md). Read warnings for replacements faff could not inspect. |
| `validate-adapters scaffold --slot SLOT --name NAME --description TEXT --judgement-seam KIND[,KIND...] --path DIR/SKILL.md` | Write a draft skill with the contract references for its slot. Refuses to overwrite a file. |
| `validate-adapters check --slot SLOT (--path FILE_OR_DIR \| --skill NAME [--skills-dir DIR])` | Check one skill by path or name. Exit 1 indicates structural errors. |

### Claude Code hooks

`faff hooks-ensure --dry-run` previews the settings. The default hook
set depends on the commands available in the installed CLI.

| Event | Commands |
|---|---|
| Stop | `runcheck`, `prepcheck`, `inflightcheck`, `resumecheck`, `sentrycheck` and `turncheck` |
| PreToolUse for Bash | `merge-fence` and `background-fence` |
| PreToolUse for Monitor | `background-fence` |

## Resolve configuration

`.faff/config.local.yaml` overrides `.faff/config.yaml`. Maps merge by key.
A local list or scalar replaces the corresponding shared value. Use
`config get` to include a built-in default. See [configuration](configuration.md)
for tracker setup, review providers and examples.

| Command | What it reads or changes |
|---|---|
| `config path` | Print the active files, base first. Exit 3 if neither exists. Older root-level `.faffrc.yaml` and `.faffrc.local.yaml` paths remain fallbacks. |
| `config resolved` | Show the run banner with paths, overrides and model routing. Look for invalid dispatch settings and effort settings the host cannot apply. |
| `config get KEY [--json]` | Read one dotted key, such as `slots.review`. Use JSON for maps and lists. Exit 3 for a missing key without a built-in value. |
| `config defaults` | Print the built-in registry as JSON, independent of this repository's overrides. |
| `config dump` | Print the merged file contents. Treat the output as private because it can contain credentials. |
| `config check [--root DIR] [--json]` | Check parsing, Git tracking, local overrides, suspicious secrets and configuration conflicts. Exit 0 for clean, 1 for findings, 2 for a read or parse error. |
| `config init --set KEY=VALUE [--dry-run]` | Create or update tracking settings. Repeat `--set` for multiple fields. |
| `config init --local --pin-local-bundle --set k=v [--set …] [--dry-run \| --expect-preview FILE]` | Preview tracker changes and `bundle_store: local` in the personal overlay. Pass the preview file on apply to refuse an unexpected change. |
| `config entry [--root DIR]` | Read the installation and configuration findings, including `no_config` for a new project. |
| `config set KEY VALUE [--local] [--dry-run] [--force]` | Set a scalar. Preview a replacement before adding `--force`. |
| `config unset KEY [--local] [--dry-run]` | Remove a scalar or a map from one file. Check the effective value afterwards. Exit 3 means already absent, 2 includes unsupported list edits. |
| `config spec-docs-path` | Find the spec directory. Other path commands are `prd-docs-path`, `prdr-docs-path`, `adr-docs-path`, `adr-superseded-docs-path` and `spike-docs-path`. |
| `config templates-path [--absolute] [--create]` | Resolve the template directory, normally `.faff/templates`. Only `--create` requests directory creation. |
| `conventions show [--json]` | Inspect branch, commit and PR naming rules. Use `conventions mine` to discover rules or `conventions get KEY` for a single value. |

### Check which model will run

```sh
faff config get slots.review
faff adversarial-backends --consumer code_review
faff dispatch resolve build --tier standard --confidence high
```

Slot names select the work a skill does. Backend settings select where
review data goes. Check the entire provider list before sending a diff.

| Command | Purpose |
|---|---|
| `adversarial-backends [--consumer NAME]` | Print the shared [review services](configuration.md#review-services) in order as JSON. A specific list for `spec_review`, `code_review`, `spec_judge`, `build_judge` or `prdr_review` takes precedence. Exit 3 for no provider, 2 for malformed references or fallback data. |
| `backends resolve --refs a,b` | Resolve names in `backends` and the older `engines` map. A duplicate or unknown name is an error. |
| `backends realizable --refs a,b [--requires local] [--harness NAME]` | Check for a supported provider with a configured host. With local access required, any external destination disqualifies the chain. This check does not contact the service. |
| `dispatch resolve LANE [--tier T] [--confidence C]` | Resolve model and effort. Only `build` takes tier and confidence. Confidence can change the model only. |
| `dispatch prepare-producer <lane> [--in-context \| --fresh-adversarial \| --shared-spec-files] [--open-marker KEY] [--root DIR]` | Resolve the selected producer and prepare its inputs. Use `--open-marker` to record a pending dispatch. |
| `dispatch prepare-build --executor sequential\|parallel [--root DIR]` | Read an ordered group of build units on standard input and prepare their dispatch settings. |
| `dispatch await-return --run-dir DIR --root DIR --session-id ID [--timeout-ms MS] ISSUE...` | Feed the dispatcher-held run manifest on stdin when only parallel workers can advance. Returns a build checkpoint action, updated `baseline` and wake details. |
| `dispatch verify-member --run-dir DIR --issue ID --return JSON [--record] [--manifest -]` | Compare the returned evidence digests with the dispatch manifest on standard input. Optional `--manifest -` names that stream in both modes. Paths fail. Pass `null` for a missing return. `--record` persists an agreed claim and returns the updated baseline. |
| `dispatch verify-member --run-dir DIR --issue ID --against-ledger [--manifest -]` | Before merge, supply the held manifest on stdin. Recheck the member against the protected ledger. Any existing post-open tracker checkpoint must be complete. Both modes return 0 for agreement, 1 for a mismatch and 2 for unavailable verification. `scope` identifies the run or member to park. |
| `engine call --lane LANE --system FILE --user FILE [--run-dir DIR]` | Send the supplied prompts to the configured engine for `methodology` or `intake`. This is a live call. |
| `verification resolve [--holdout] [--spec-review] [--code-review] [--json]` | Show additional interactive checks. The flags apply to this lookup. Declared unattended runs use their own rules. |

## Check the queue

```sh
faff labels --names
faff eligible --label faff-automate
faff state APP-42 --json
faff next --status todo --spec high
```

`eligible` checks the labels you supply. `next` evaluates the facts you pass.
Neither command fetches the ticket. With the default labels the example
prints `true` and the next step is `graft`. A live claim, a dependency or a
missing review can still stop the build.

| Command | Purpose |
|---|---|
| `tracker probe [--json]` | Check whether the configuration names a tracker. A pin says which connector to use, with no live availability check. |
| `tracker facts --source linear\|github` | Classify tracker data on standard input. Supply the complete fetched batch, dependency edges and queue. |
| `state ID [--json]` | Inspect local spec, park, branch, worktree and ledger state. Resolve unknowns against the tracker. |
| `labels [--names]` | Print the control labels after applying the prefix and per-role overrides. |
| `eligible [--label NAME]...` | Print `true` only if the configured automate label is present. Both tracker and Git-only queues use opt-in. The legacy `--default` and `--tracker` flags have no effect. |
| `label add ID NAME`, `label remove ID NAME` | Produce a label operation for the caller to apply. Use `label transition ID ROLE` with repeated `--present-label NAME` to replace a state label. |
| `intakecheck ID [--labels CSV] [--interactive]` | Check how the ticket entered the queue and report any missing intake evidence. |
| `intake-record ID --via METHOD [--reason TEXT]` | Write the intake record. The methods are `jot`, `backfill` and `fast-track`. |
| `next --status STATUS --spec CONFIDENCE` | Determine the legal next step. Supply `none`, `low`, `medium` or `high` and known facts such as `--blocked`, `--parked` or `--not-eligible`. |
| `next routes [--wave] [--root DIR] [--run-dir DIR]` | Resolve eligibility and next actions for a complete issue batch on standard input. |
| `next routes --wave` | Plan re-entry from the same batch with each issue's `open_blockers` and top-level `dependency_prs` as for prep. Return ordered `prep` and `graft` IDs, `held` by reason and optional `stack_on` mapping dependents to their selected parent issue. Unknown routing facts exit 2. Blocked work needs stack mode and a fetched open, non-draft PR for every direct blocker with one tip containing all the others. Repeat live graft admission before dispatch. |
| `next prep-queue [--plan] [--root DIR] [--run-dir DIR]` | Select prep IDs from a complete, ordered batch. Supply each issue's `open_blockers` as IDs (`[]` if none). Legacy `blocked` alone is accepted. If both are present they must agree. `--plan` adds prerequisites and any usable stack bases. |
| `graft admit --mode MODE --facts FILE [--spec-file PATH] [--run-dir DIR] [--json]` | Run the admission checks on a fresh issue snapshot, including eligibility, claim and spec checks. Use `interactive` or `autonomous`. No tracker update occurs. On automated tracker captures, `capture_check` flags a possibly omitted approval line (`approval-line-absent`) or readiness block (`readiness-block-absent`). Compare against the selected live source before claiming. The command leaves the file and eligibility decision intact. |
| `build-queue-partition --facts FILE\|-` | Group the admitted queue for dispatch using the issues, dependencies, touched paths and inferred overlaps in the supplied JSON. |
| `planning-graph [--cycles] [--unlock] [--unlock-details]` | Check the supplied issue IDs and blocker edges for cycles or work that completing an issue would unlock. |
| `prep-context --issue ISSUE --root DIR [--run-dir DIR] --resolutions-file FILE\|-` | Prepare the agreed scope for a round from committed decisions and supplied resolutions. See [input format](https://github.com/shftwst/faff/blob/main/docs/reference/prep-context.md). |
| `discovered-scope-capture --facts FILE\|- --skill beep-boop\|prep\|tidy [--run RUN-ID]` | Record a tooling defect locally. Pass `title`, `observed`, `command` (or `step` if unknown) and optional `expected`. A command and expectation make it concrete. The receipt reports `path`, `recorded` and any `preserved` malformed file. A missing run uses the dated log. Duplicate title and command or step pairs share one entry per file. |
| `discovered-scope-capture --skill graft --issue ID [--run RUN-ID] --facts FILE\|-` | Record a build or review finding. Supply `title`, `description`, `source_ref`, `source` (build, review, post-merge or ci-triage), `relationship` (blocker, blocked-by, peer or none), `confidence` (concrete or vague) and optional boolean `gate_defect`. The CLI computes priority, leaves containment open and returns the local path. Identical retries in the file share a record. Omit `--run` for a standalone dated log. An explicit run must exist. |
| `discovered-scope-plan --facts FILE\|- [--record RUN-ID [--phase run\|tidy]]` | Plan where a discovered ticket belongs from placement and policy facts. Every create proposal sets `omit_automation_label: true`. Only a human can grant automation beyond this run. Use `--record` to save the decision. |
| `park prepare\|finalize [--root DIR]` | Prepare a transition from the supplied facts, then use fresh observations to determine the next tracker action. |
| `claim-verdict --claimed-at ISO --now ISO --ttl-hours N` | Classify a claim as live or stale using the timestamps supplied. Confirm ownership before reclaiming it. |
| `park-verdict --status STATUS --draft-pr STATE --park-comment KIND --human-takeover BOOL` | Decide whether an old park label can be cleared. Supply draft presence, type of comment and whether a person took over. |
| `queue-state new-key` | Create a stable identifier for a Git-only intake item. |
| `queue-state derive [--run-dir DIR]` | Compare intake and spec keys with terminal outcomes. Read `queue_empty` and `all_parked` separately. Finding no keys does not establish completion. |
| `queue-state new-key [--count N]` | Print stable keys for new Git-only tickets. The count defaults to one. |
| `drain-filter [--runs-dir DIR] [--max-age-hours N] [--json]` | Filter a JSON list of candidates on stdin by issue ID, change time and recent attempts. |
| `project-next --kind KIND --current STATE --total N --active N --done N` | Decide if a project or parent issue may advance. A project with a release condition also needs `--has-dod --dod-met` to finish. |

### Work discovered during a run

| Command | Purpose |
|---|---|
| `contain MANDATE --parent ID --ancestry JSON` | Check whether a proposed child belongs under the authorised scope. Use `--root` for a new root. `--record RUN` logs the decision. |
| `self-intake MANDATE --target JSON [--record RUN]` | Check whether a defect found while building faff itself belongs in its own backlog. |
| `discovered-scope-priority --relationship REL --source SOURCE [--gate-defect]` | Derive a priority for a follow-up from its relationship to the original work and where it was found. |
| `findings-reconcile` | Read `finding_tickets` and `fix_corpus` in a JSON object on stdin. Look for fixes that may already cover a finding. |
| `github-templates scan [--type TYPE] [--json]` | Discover candidate Markdown issue templates in the checkout. |
| `native-map get [--type TYPE]` | Read the team's template mapping. Use `native-map set --team KEY --tracker NAME --dry-run` with confirmed mappings on stdin to preview a change. |
| `native-map fields --type TYPE [--local \| --native-body FILE\|-] [--root DIR]` | Find the mapped template or extract ordered ticket fields from a supplied template. |


## Trace the evidence

Use `run_id` and `run_dir` from [Review a run](#review-a-run). First check
the event chain. Then check the claim on the ticket. For `APP-42`, look
for both the empty result and the CSV header in the acceptance checklist.

```sh
faff events verify --run-dir "$run_dir" --json
faff governance-check --run-dir "$run_dir" --issue APP-42 --json
faff evidence render ac-checklist --run-dir "$run_dir" --issue APP-42
faff commissaire contract status --run-dir "$run_dir" --json
```

An **anchor** is a snapshot of evidence committed with a change. Use it
to check a PR when you don't have the runner's private files. A consistent
event chain alone cannot tell you who approved an action. For signed
decisions, see [Commissaire](#commissaire-as-its-own-cli).

Keep the run directory private. It can contain credentials. faff redacts
known secret values in selected records. Check content before sharing it,
particularly free text and command output.

### Check an anchor

| Command | What to look for |
|---|---|
| `governance-check --run-dir DIR [--issue ID] [--json]` | Check completion, recorded budget decisions, integrity and the required merge evidence. Read individual results even on exit 0. |
| `governance-check --anchor-dir DIR [--summary-md FILE]` | Check committed evidence. Repeat the directory flag for more than one anchor. Use `--legacy-policy warn` or `fail` for older chains. The default is `pass`. |
| `governance-check --anchor-dir DIR --pr-body-file FILE` | Give the check the published pull request description, used only for criteria about that description. An unreadable file exits 2. Without it, those criteria fail with `PR narrative is unavailable`. |
| `governance-check --derive-anchor-dirs PATH [--from-tree]` | Find anchor directories from changed paths or search a tree, optionally limiting the tree scan to `--run RUN`. |
| `evidence capabilities --json` | Report supported validation flags and the active schema version, currently `v0.4`. Governance CI uses the trusted base CLI to select candidate schemas. Older capability reports without a version use `v0.3`. |
| `evidence validate DIR [--require-evidence-schema] [--json]` | Check evidence documents in an anchor. Distinguish a valid document from a legacy record, invalid data or an unavailable schema. Use `--candidate-schemas DIR` to test proposed schemas. |
| `evidence-readiness --since <rev> [--anchors-root DIR] [--json]` | Check anchors added after the baseline. An enforcement change requires `faff evidence-readiness --since <rev>` to exit 0 at the commit it branches from and again at its own head. Include one beep-boop list run and one graft run with a holdout scenario. |

By default `governance-check` includes a report-only `evidence_schema` leg.
Use `--require-evidence-schema` to enforce it. See
[governance checks in CI](governance-check.md) and
[verify run evidence](verify-run-evidence.md) for the scope of each check.

### Record and check events

| Command | What it does |
|---|---|
| `events read --run RUN [--type TYPE] [--issue ID] [--json]` | Filter `events.jsonl`. Use the sequence number to order events. |
| `events validate [--file FILE]` | Validate an event stream from a file or standard input, one JSON object per line. |
| `events verify --run-dir DIR [--json]` | Check the hash chain and its relationship to the ledger. Read the legacy status on older runs. |
| `events append --run RUN [--tokens]` | Append one JSON event from standard input. faff supplies the sequence number and timestamp. `--tokens` adds usage since the last checkpoint. Retrying a plain `run` / `discovered-scope-filed` event for the same issue with only `source: contained` returns the existing verified receipt. Explicit timestamps and token measurements still append. |
| `events anchor --run-dir DIR --issue ID --dest DIR [--check]` | Prepare the PR snapshot. Preview with `--check` before writing. A missing checklist or review can return 3. A schema refusal returns 4. |
| `events anchor-run --run-dir DIR [--dest DIR]` | Create and verify a snapshot for each admitted ticket at the end of a Git-only run. |
| `judge-trail mint --run-dir DIR` | Save judge records in Git under `refs/faff/judge-trail` for `judge-history`, including decisions made before a PR existed. |

### Check actions against the plan

An **effect** is an action that changes something outside the agent, such
as merging a PR. A clean ledger comparison can miss an unrecorded action.
Check Git as well.

| Command | What it checks or records |
|---|---|
| `effects check --run-dir DIR [--issue ID]` | Compare observed effects with declarations. No recorded activity can give a clean result. |
| `effects reconcile-merges --run-dir DIR [--issue ID]` | Compare merges in Git's first-parent history since `base_sha` with the ledger. Inspect any unexplained merge. |
| `effects verify --run-dir DIR [--json]` | Verify the integrity of the effects log. |
| `effects declare --run-dir DIR --issue ID --step NAME` | Read a JSON list of planned effects on standard input and record it. A declaration provides no permission to act. |
| `effects observe --run-dir DIR --issue ID --step NAME` | Record what actually happened from the same input format. Check the result even if the attempted action failed. |

### Write a ticket's evidence

These are producer commands. Run them in the checkout that owns the run.
The skill normally supplies the original artefacts. Keep the originals
if validation fails so you can investigate.

| Command | Input or output |
|---|---|
| `evidence write spec-review-verdict --run-dir DIR --issue ID` | Read the original spec or review comment on standard input. Check its embedded digest before saving the verdict. |
| `evidence write ac-checklist --run-dir DIR --issue ID` | Read `all_verified` and the criteria from JSON on standard input. Each criterion records the requirement, result and how it was checked. The `ac_id`/`verifications` fields link a criterion to its evidence. |
| `graft verify-build --worktree DIR --issue ID --spec FILE [--run-dir DIR] [--delivery ID]` | Run the foreground checks, verify the builder specification and return its criteria and digest. A scoped delivery returns only its assigned criteria. |
| `graft record-criteria --worktree DIR --issue ID --spec FILE --run-dir DIR --builder-sha SHA256 [--pr-body FILE] [--delivery ID] [--require-verified]` | Read verification results on standard input and match them against the pinned builder specification. A successful write exits 0. A grade may carry `exception: {justification, built_instead}`; the recorder adds `text_sha256` to every row and `recorded_at` to the exception, and the row stays unmet. With `--require-verified`, a saved checklist with a row that neither passed nor carries an exception still prints its path and exits 4, preventing a chained checkpoint; when every row passed or is excepted it exits 0 and reports the excepted count on standard error. Refusals and usage errors keep their exit codes. Pass `--pr-body` to bind passing PR-content results to the prepared narrative. PR opening and merge check that the narrative still matches the evidence. Record unavailable machine checks as unverified. Reserve deferred human QA for criteria that allow it. Other deliveries retain ownership of their deferred criteria. |
| `graft settle-review --run-dir DIR --issue ID --round N` | Outside dialogue, read one JSON or fenced review verdict from stdin. Validate it, record a numbered round and collate final `pass` or `needs-human` evidence. A `fail` keeps the loop open. An `unavailable` response records nothing. Escalated criticals go through dialogue unless `graft.build_review_judge` is explicitly off, when a matching `needs-human` records the criticals for the caller to park. Read `signal` even on exit 0. A final `pass` or `needs-human` also returns `rounds_total`, `findings_count` and `resolved_count`, counted as in the `evidence write review-verdict --json` receipt. Exit 1 refuses invalid input, or a `pass` that leaves a defect finding without a settled outcome (`unsettled finding`); settle each finding and send the settled verdict with the same round. 2 indicates usage or a writer fault and 3 means the round was saved but collation failed. Retry exits 2 and 3 with identical input and round. |
| `evidence write human-only-acs --run-dir <dir> --issue <id>` | Write `human-only-acs.json` for an issue and record the file digest in the event log. |
| `evidence render ac-checklist --run-dir <dir> --issue <id>` | Validate the saved checklist and print the acceptance criteria section for the PR. |
| `evidence record-review-round --run-dir DIR --issue ID [--prior-dir DIR]` | Read one review verdict from standard input and save the round. A `pass` that leaves a defect finding without a settled outcome, judged on the findings as the rounds collate, is refused and records nothing. |
| `evidence write review-verdict --run-dir DIR --issue ID [--json]` | Combine the rounds. Use `--park needs-human` or `--park unavailable` for a park, `--judge-admitted` for a judge decision, or `--terminal-only` with the final verdict on standard input during recovery. On success, stdout is the written path; `--json` instead returns `{written, signal, rounds_total, findings_count, resolved_count}` from the same redacted, validated document after persistence. Count each finding once. `resolved_count` includes fixed, refuted and accepted-risk findings. Open or missing dispositions stay unresolved even on a pass. Failure emits no receipt and preserves any previous verdict. A `pass` that leaves a defect finding without a settled outcome is refused. With `--judge-admitted`, each finding of a case the judge resolved as `OVERTURN` is collated as `refuted`. Merge-gate still independently validates the anchored file. |
| `evidence return --run-dir DIR --issue ID` | Print the digests the builder sends to the dispatcher. |
| `evidence verify-return --run-dir DIR --issue ID [--against-ledger]` | Compare the returned digests on standard input with the files on disk. Use `--against-ledger` to repeat the check from the recorded return. |

## Verify a merge

For an **open** PR, replace `123` with the PR number. A preview can call
GitHub and read the PR head. It cannot merge it.

```sh
faff merge-gate --pr 123 --issue APP-42 --run-dir "$run_dir" --check-only --json
```

For a **merged** PR, compare the commit and check results with the
[anchor](#check-an-anchor), `merge-record.json` in the ticket directory
and the outcome in `faff audit`. Investigate discrepancies before closing
the ticket.

| Command | What changes |
|---|---|
| `pr-body check --target ID` | Inspect the PR body on standard input for unintended closing references. Use `pr-body sanitize --target ID` to print a cleaned copy. |
| `pr open --issue ID --run-dir DIR --base BRANCH --title TEXT --body-file FILE` | Check review evidence, prepare the anchor and open a PR. With `--append-ac-checklist` leave the checklist out of the body. Use `--spec-review-evidence FILE` for a separate copy of the spec review. |
| `pr preflight (--branch NAME \| --issue ID --slug SLUG [--tracker-branch NAME])` | Check push and squash permissions for the selected branch before delivery. |
| `pr plan-in-review --issue ID [--run-dir DIR]` | Plan the tracker update from the PR transition and fresh tracker facts on standard input. |
| `pr-create --issue ID --run-dir DIR --base BRANCH --body-file FILE` | Perform the underlying PR creation step, checking for a grant where required. |
| `landing-comment --pr N --head-ref REF --files-file FILE` | Render a comment from changed paths and anchors. `--files-stdin` reads the list from standard input. The caller posts the comment. |
| `ci-triage --pr N --issue ID --run-dir DIR` | Classify failing checks by likely cause, persistence and whether the base already failed. Read `action` for the proposed response. |
| `land --pr N --issue ID --run-dir DIR [--dry-run] [--json [--loop]]` | Update a branch and retry eligible checks within limits. Exit 3 means pending. Resume with the same inputs. `ready` still needs a merge decision. |
| `land --loop --pr N --issue ID --run-dir DIR --json` | Start or resume autonomous landing in the branch worktree. Resolves `graft.landing.autofix` and returns a saved `fix-attempt` action before polling CI. Otherwise checks decision records from the same PR view before CI, after conflicts and behind heads have been handled. An accepted branch update returns `branch-updated` with the original head and target for a verified fast-forward in the caller’s clean checkout before resuming. A clear plan accompanies `ready`. `needs-renumber` carries a read-only `record_plan`. Unsafe comparisons return `leave-for-human` with reason `record-check`. Use `--fix-checks --expect-head SHA` in place of `--loop` when assessing a pushed fix. |
| `land record-plan --pr N` or `land record-plan --local --branch NAME [--base NAME]` | Inspect added ADRs and PRDRs against the live target branch or the local merge target. Hosted planning reads both branch tips and the PR state together. A stale PR snapshot cannot substitute for a missing ref. If the hosted target commit is missing locally, a read-only GitHub comparison must match both tips, a local ancestor and the commit count. A branch adding records still needs to incorporate the current target. A proposed repair requires the checked-out branch and a clean index. Returns `clear` or `renumber` with the checked head and proposed file scopes. A stale or unsafe comparison returns `blocked` and exits 1. Invalid arguments exit 2. The command never edits files or authorises a merge. |
| `land watch --pr N` | Watch GitHub checks every 15 seconds. |
| `land assess-fix --mode shadow\|unattended --before FILE [--pushed SHA --after FILE]` | Compare observations before and after a proposed fix to the same pull request. |
| `land fix-attempt <status\|begin\|submit\|assess> --run-dir DIR --issue ID --pr N --mode shadow\|unattended` | Inspect, start, submit or assess one repair attempt. Keep the attempt ID to resume it. |
| `merge authorize --run-dir DIR --issue ID --pr N` | Declare the intended merge and request permission where required. Include `--delete-branch` if the action will delete it. |
| `merge-gate --pr N --issue ID --run-dir DIR --check-only` | Check the current head, acceptance criteria, review, CI, dependencies and applicable custody, holdout and grant requirements. For Git-only work, replace `--pr N` with `--local`. Both modes refuse a head whose merge base already holds the named run's anchor for the issue, and a run whose `merge-record.json` names another head or pull request. `merge authorize` checks both before it writes a grant. |
| `merge-gate --pr N --issue ID --run-dir DIR --execute` | Attempt the actual merge at the checked head and record the result. The two modes are mutually exclusive. Choose at most one of `--merge`, `--squash` or `--rebase`. |
| `merge land-default --execute [--require-shipped] --run-dir DIR --issue ID --level LEVEL (--pr N \| --local [--base B] [--branch R]) [--custody-verdict FILE --custody-verdict-sha256 SHA]` | After approval, the integrity floor and diff-specific policy checks, land through the built-in producer. For an open PR this probes push and squash access on the live head before authorization. A confirmed block returns `not-ready` and exits 1. Git-only delivery and replay of a verified merge skip the PR probe. By default a formatted refusal can exit zero. Use `--require-shipped` before `&& faff shipped-closeout` so only a confirmed shipment exits zero. A gate refusal retains its receipt and exits 1. Reconcile an incomplete observation or invalid receipt before any retry. Retry a failed closeout separately. |
| `merge-gate delivery-receipt --merge-exit CODE [--precondition REASON]` | Read a gate receipt on standard input and append the shipping result. |
| `shipped-closeout --run-dir DIR --issue ID --pr N [--claim-sha SHA --session-id ID] [--verified-receipt-sha256 DIGEST] [--tracker-mode connector\|git-only]` | After a merge, check the pinned revision according to `post_merge.check` and record the outcome. `verification_persisted` is true for a saved receipt, false on write failure, or null when disabled; only persisted receipts carry `verification_receipt_sha256`. Keep split tickets In Review until all planned deliveries are verified on the default branch. |
| `merge observe --run-dir DIR --issue ID --pr N` | Use the merge record to record the observed action. Match the authorisation options. Both commands also take `--local` for Git-only work. |
| `post-merge-check --pr N --issue ID --run-dir DIR [--receipt]` | Rerun unit checks in a temporary worktree at the recorded commit. Exit 0 for pass, 1 for failure, 2 for invalid inputs and 3 for unverified. A failure leaves the merge in place. With `--receipt`, return `{verification,persisted,verification_receipt_sha256}`; the hash binds the exact saved bytes including the final newline and is null on write failure. Exit codes are unchanged. |

A dispatched build can require a custody verdict and its digest. See
[agent lanes](architecture.md) for what the dispatcher verifies. The
interactive options `--human-override` and `--accept-review-unavailable`
require a human at the terminal and an `--override-reason`. Review these
decisions in `faff audit`.

## Recover a run

Use the original run ID and ticket ID to find the last recorded step.
For a lights-out run with its ledger intact, see
[resume an automated run](unattended.md). A missing checkout and a
merged PR with an unfinished ledger require different checks.

| Command | When it applies |
|---|---|
| `reconcile --run-dir DIR --level LEVEL [--json]` | Compare the ledger with Git, PR and tracker facts supplied as a `ReconcileInput` JSON object on standard input. The caller collects those facts. Exit 1 means a discrepancy. |
| `reconcile-recover --run-dir DIR --issue ID --level LEVEL --dry-run` | Check a recorded merge whose ticket has no outcome. A preview can run verification tests. Without `--dry-run` this can write the missing outcome and close the ledger. |
| `bundle-recover --issue ID [--run-id RUN] --dry-run` | Find a published recovery point when the original runner is lost. Without `--dry-run` this can restore local files from the verified bundle. It performs no merge. |
| `bundle publish --run-dir DIR --boundary-kind KIND --boundary-key KEY` | Save evidence at `issue-merge-floor` or `run-close` using the configured store. Check `published` in JSON output. An unavailable store can leave the run local with exit 0. |
| `bundle verify --run-id RUN --run-segment-id N --boundary-kind KIND --boundary-key KEY` | Verify the contents for an exact recovery point. `--bundle-store local` or `--bundle-store git-remote` selects the store for verification only. |

### Claims and progress

Check for an active owner before resuming. The default remote for claims
is `origin`. A tracker label alone cannot establish ownership.

| Command | Record |
|---|---|
| `machine-id [--json]` | Return the host identity used for claims. This can create a local ID. |
| `build-claim read --issue ID` | Inspect who owns the build in Git. The build worker uses `acquire`, `confirm`, `reclaim`, `release` and `release-if-stale` to manage ownership. |
| `landing-claim read --issue ID` | Inspect who can resume landing the PR. The worker uses `acquire`, `tick`, `confirm`, `reclaim` and `release`. |
| `build-progress read DIR ID` | Read the pushed branch and diff hash. The builder saves them with `write DIR ID --build-complete --diff-hash HASH --branch NAME`. |
| `review-progress read DIR ID` | Read completed review phases, findings and retry counts. `write DIR ID` records `--phase1-pass --diff-hash HASH`, `--phase2 STATUS` or `--outage-retry`. |
| `build-review-round record\|reply\|resume --run-dir DIR --issue ID --round N` | Record a build review, supply the author replies or resume the last decision. For `record`, supply `--diff-hash SHA256` and pipe in the verdict. A `pass` with an unsettled defect finding is refused with exit 1 before the round file is written. |
| `review-progress resume <run-dir> <issue> --diff-hash H` | Check the captured diff before resuming the review. A matching result can save a repeated review stage. |
| `landing-progress read DIR ID` | Read attempts to fix conflicts or regressions. `record-fix-cycle DIR ID --kind KIND --head-sha SHA` saves one attempt. `clear DIR ID` resets the state. |
| `resume-store read --issue ID` | Inspect work held across runs. `stash --issue ID --run-dir DIR --cause CAUSE` saves a hold for `review-outage` or `build-review-dialogue`. `restore --issue ID --run-dir DIR` brings it into a new run. |
| `resume-store prepare-hold --run-dir DIR --issue ID --cause review-outage\|build-review-dialogue --mode interactive\|autonomous [--resumed] [--fix-rounds-used N --rebuttal-rounds-used N] [--store-root DIR] [--root DIR]` | Prepare a review pause for one issue in the source run. Check the returned action before leaving the job. |

### Run timing

`faff run timing` reads the latest run. Use `--run-dir DIR --json` for a
specific timeline. Closing a run saves `run-timing.json` beside the ledger.
A standalone build saves a snapshot when its queue drains. Standalone
specification timing starts at attachment staging and is saved under
`.faff/prep/timing/<id>/`.

The report separates preparation, build attempts and closeout. A missing
boundary gives a null duration. Time between the worker writing its final
evidence and the dispatcher starting verification includes scheduling
and transport. Concurrent request windows can overlap. The recorded
outcome can come after the merge.

Use `dispatch await-return` once per idle wait with every outstanding issue.
Keep the current run manifest in context and pass it over stdin. Each wait
ends at a worker hint or the next build checkpoint, within 60 seconds.
Only an uneventful continue repeats, up to three checks or 180000 ms total
by default. A shorter timeout is allowed, including zero for an immediate
check. Checkpoint execution time is additional. After a clean checkpoint
the command allows up to 13 seconds from a new evidence hint for the
terminal message to arrive, within the original timeout. It rechecks the
held manifest after this delay. Stops and advisories return immediately.

Apply the returned checkpoint action, retain its `baseline` and collect actual
worker returns. The `wait` field gives the number of checkpoints and a wake
reason of `evidence-ready` (with issue), `checkpoint` or `unavailable`.
Custody failures return no fresh baseline. Exit 1 reports changed paths,
2 means usage or verification failure, and 3 stops dispatch. Respect any
nested checkpoint decision on failure. A wake cannot free a slot or
authorise a merge. Verify each terminal return before scheduling more work.

`faff run wait-ready --run-dir DIR --since DISPATCH_UTC --timeout-ms MS ISSUE...`
waits for an evidence update across issues dispatched together. On timeout
the dispatcher can check progress again. Verify the worker's final return
and evidence before releasing a slot.

## Run lifecycle

These commands support the [automated run](unattended.md) skill. Opening a
run creates records. The orchestrator still has to select tickets, invoke
the workers and close the run.

| Command | Result |
|---|---|
| `lights-out --check [--until HH:MM] [--max N] [--json]` | Check launch requirements without creating a ledger. A build count alone is insufficient. Set a time, cost or token limit. |
| `lights-out [--id RUN]` | Check requirements and create a new ledger. Use `--resume RUN` instead of `--id RUN` to claim an existing run. The caller passes its directory to the orchestrator in `FAFF_RUN_DIR`. |
| `run open --mode MODE --root DIR --session-id ID [--export]` | Start the ledger, budget and supervision. Accepts `--until HH:MM` and `--max N`. Replace `--mode MODE` with `--adopt-run-dir DIR` for an inherited run. Exit 3 can indicate refused admission. |
| `run preflight [--repo OWNER/REPO] [--branch NAME]` | Inspect the configuration, execution environment and GitHub permissions before starting a run. |
| `run trigger --run-dir DIR [--prd-readiness FILE]` | Check whether the inherited lights-out run needs planning from a product requirements document (PRD). `--after-plan` records the planning result with its correlation ID. |
| `run prep-start --run-dir DIR --issue ID` | Open the in-flight marker and record `prep-start` before dispatch. An invalid run, duplicate start or conflicting marker exits 2. |
| `run checkpoint --run-dir DIR --phase PHASE [--json]` | Check budget, effects and supervision at `prep`, `build` or `wave` boundaries. Read `action` even on exit 0. Work can narrow or individual tickets can park. |
| `run checkpoint --run-dir DIR --phase PHASE --json --manifest -` | For an open chain, pipe the held run manifest with events on stdin. This also works with prep completion. The command verifies before writing and checks the ledger receipt and evidence afterwards. On exit 0 or 3 use the returned `baseline` for `custody: advanced` or keep yours for `unchanged`. On exit 1 (changed evidence) or 2 (unavailable) stop and inspect `paths`, `reason` or stderr. A nested `checkpoint` reports earlier effects only. Never replay it as a dispatch decision. |
| `run checkpoint --run-dir DIR --phase prep --prep-done ID --outcome RESULT --session-id ID [--root DIR] [--json]` | After reconciling the prep return, supply its exact token. The command meters `prep-done`, closes the marker and runs the checkpoint once. On exit 2 inspect the event log and marker before retrying. |
| `run prepare-wave --run-dir DIR --facts FILE\|-` | Group the current wave with the `build-queue-partition` rules. Include a `sibling_states` map of external ticket IDs to their first observed terminal status (true, false or null if unknown). Use `{}` for no new IDs. The run saves the first observations with the covered admissions in `sibling-baseline.json`. |
| `run wave-mode --run-dir DIR [--root DIR] [--converge \| --no-converge] [--git-only]` | Report whether to include discovered work and check the stopping conditions between batches. |
| `run wave-consult --run-dir DIR --wave N --budget JSON` | Pass `--queue JSON` and `--coverage JSON` or `--no-prd`. For Git-only work use `--git-only` and `--prd PATH` or `--no-prd`. Read the decision and its reason. With `--admitted-work` the progress write also reports `progress.discovered_scope_filed` if verified discoveries from this run raise the ledger total. It preserves higher totals and excludes splits and chain gaps. |
| `run return-map --outcome TOKEN` | Classify a reconciled build outcome and identify whether it needs a merge handoff. |
| `run reconcile --run-dir DIR --level L1\|L2\|L3\|L4 [--facts FILE] [--root DIR] [--json]` | Compare the ledger with live PR heads or local branch ancestry. Use the level recorded for that run. |
| `run summary --run-dir DIR [--facts FILE] [--out FILE]` | Write the run summary. The default file is `summary.md`. Supplied facts are marked as reported. Pre-admission route-outs use the ledger's `declined` records. The summary keeps the recorded reason when no detail was supplied and omits stale route-outs after an admission, a different terminal outcome or a peer claim. |
| `run read-latest-summary [--root DIR]` | Find the most recently modified run summary. Read the returned path for a summary over 8 KiB. |
| `run close --run-dir DIR --stop-reason TOKEN [--git-only]` | Check terminal outcomes, reconcile protected actions, close the ledger and save evidence. Exit 3 for unfinished work, except for a recorded Sentry abort. `--git-only` requests run anchors. |

### Ledger and decision helpers

| Command | What it records or decides |
|---|---|
| `run-ledger init-interactive --issue ID` | Start a ledger for one interactive ticket. `init-self-drain [--mode MODE]` creates the automated ledger used by `run open`. |
| `run-ledger capture-capability --issue ID --sut-env-stood BOOL --run-dir DIR` | Record whether the system under test was available for evaluation. |
| `run-ledger record-outcome --issue ID --outcome RESULT --run-dir DIR` | Record a terminal outcome for an admitted ticket. |
| `run-ledger record-declined --issue ID --reason TEXT --observed-at ISO --run-dir DIR` | Record a refusal at intake without adding a successful build to the run. |
| `budget baseline --run-dir DIR [--session-id ID]` | Save the starting point for later spend calculations. |
| `run-outward --target JSON [--self JSON]` | Compare the target with faff's own repository and tracker identity. |
| `run-start --signals JSON` | Decide how to start from supplied facts about the target, PRD and coverage. |
| `run-record-prd --run-dir DIR --classify` | Inspect an inherited PRD handoff. With `--prd-creative-licence broad` or `tight` and the applicable `--prd-root-container`, record the planning authority. |
| `run-done [--queue-empty] [--all-parked] [--ledger-clean] [--budget JSON]` | Decide between continuing, completing and escalating. The caller supplies facts such as `--prd-coverage JSON` or `--no-prd`. |

### Supervision and alerts

| Command | Effect |
|---|---|
| `heartbeat --run-dir DIR [--unit ID]` | Refresh the record that a worker is alive. This says nothing about completed work. |
| `sentry check --run-dir DIR [--summary-md FILE] [--json]` | Check for conditions requiring intervention. Optionally append the result to a Markdown summary. |
| `sentry abort --run-dir DIR [--issue ID] [--signal NAME]` | Record an abort and preserve information needed to resume. |
| `sentry-poller status --run-dir DIR` | Inspect the separate watchdog process. `start` and `stop` manage it. `run` executes the polling loop. |
| `andon pump --run-dir DIR` | Send configured alerts for new critical events. The cursor avoids repeated delivery on each checkpoint. |
| `andon send --class CLASS --title TEXT --body TEXT` | Send a live notification. `andon send --check` also contacts the configured destination. |

### Protect run records

| Command | What it checks or produces |
|---|---|
| `integrity-boundary [--run-dir DIR] [--issue ID] [--events]` | Print the declaration for `FAFF_INTEGRITY_BOUNDARY`, including which paths need protection. Printing it creates no isolation. |
| `integrity-digest snapshot --run-dir DIR [--issue ID] [--events]` | Produce a manifest for the dispatcher to hold separately while a worker runs. |
| `integrity-digest verify --run-dir DIR --manifest FILE` | Compare files with the retained manifest. `rebaseline` takes `--written-path FILE --reported-sha256 HASH` for a recorded write. |
| `integrity-digest hash` | Print the SHA-256 digest of the bytes on standard input. |
| `corrective-integrity [--consumer NAME] [--json]` | Report whether a corrective or detection step can rely on the declared boundary. |
| `corrective author --run-dir DIR --issue ID --op OP --cites-signal SIGNAL` | Write a narrower instruction after intervention. `corrective check` verifies the instruction before dispatch. |

### Session hooks

Hooks receive the host's event on standard input. The installer is
[`hooks-ensure`](#check-the-installation).

| Command | Condition |
|---|---|
| `runcheck --hook` | Check for missing terminal outcomes at session end. |
| `prepcheck --hook` | Check for a prepared spec that has yet to reach the ticket. |
| `inflightcheck --hook` | Check for outstanding dispatches marked with `--open --key KEY` and cleared with `--close --key KEY`. |
| `inflightcheck (--open --key K [--describe T] \| --close --key K \| --hook \| --list \| --json) [--recover] [--root DIR]` | Open, close or inspect work markers. The list uses the JSON report and exit status. |
| `turncheck --hook` | Detect an attempted stop while the run still reports an active owner. |
| `resumecheck --hook` | Release a stale claim from the same headless resume session. |
| `sentrycheck --hook` | Consult Sentry when supervision is stale. |
| `merge-fence --hook` | Intercept direct merge attempts that bypass the merge gate. |
| `background-fence --hook` | Check background shell launches in supervised sessions. |

## Specifications and acceptance criteria

The spec describes the behaviour the builder is responsible for. The
definition of done lists the criteria for accepting it. The CLI can check
the structure and the evidence recorded for each criterion.

| Command | Purpose |
|---|---|
| `contract NAME --describe [--json]` | Show a producer's required output. Omit the name to list contracts. |
| `contract NAME [--in FILE]` | Validate a result from a file or standard input. A conforming verdict can still report failure. See [change a skill](change-a-skill.md). |
| `admissible --spec FILE [--lights-out] [--json]` | Check scenarios and completion criteria. `--lights-out` applies the stricter automated requirements. |
| `admissible --spec <path\|-> --author-diagnostics` | Report draft scenario and DONE findings. Optional `filing_candidates` lists one-based DONE positions for the author to check. These hints leave the verdict and rating unchanged. |
| `dod classify --spec <path\|-> [--issue <id>] [--json]` | Identify scenarios, assertions and prose criteria. Supply the issue to associate each `ac_id` with its ticket. |
| `dod split --spec FILE --view builder` | Print the builder's view, withholding holdout scenarios. `--view full` includes them for evaluation. |
| `tier FILE [--gate-history N] [--json]` | Estimate build complexity from the spec. The result is `mechanical`, `standard` or `complex`. |
| `punt-scan FILE` | Separate current blockers from deferred questions. `punt-scan --help` shows both formats. Draft diagnostics flag unmatched deferrals without changing admission. |
| `prep source --issue ID (--description FILE \| --description-json FILE) [--root DIR] --json` | Before writing or refreshing a spec, capture the exact issue description locally. Supply a raw UTF-8 file or use `--description-json` with a file containing one JSON string. The latter preserves embedded line endings even when the editor changes the end of the file. Carry its digest and human criteria to attachment. A changed capture invalidates the old binding. |
| `prep attach --issue ID --spec FILE --mode MODE [--source-sha SHA256] [--reviewed]` | Stage the attachment. Use `--git-only` for a Git-only queue. `--reviewed` checks approval, owner and content. Resolve any `reconcile-tracker-post` before another post. A missing or changed bound source stops staging and confirmation. The result carries `review_state` (`current`, `superseded` or `none`). A plain restage that changes the reviewed text moves the review receipt to `superseded_reviews` and removes `spec-review:` lines (listed in `removed_spec_review_lines`), so a plain confirm attaches and a new review round can run. A pending standalone receipt for text that changed is superseded too, so `confirm-comment` cannot publish it. Refuses `review-history-unreadable` when the review folder cannot be listed. |
| `prep attach --issue ID --confirm --comment-id ID [--reviewed-spec FILE --review-comment-id ID [--posted-comment FILE]]` | Confirm with the reviewed post ID and separate evidence ID. If the reviewed bytes changed and you edited the draft in place, save the connector's returned `{id,body}` as JSON and pass `--posted-comment FILE`. The CLI checks the returned data against the staged bytes locally. For a new post, use its new ID. Use `--park` instead of confirmation when the spec is parked. A plain confirm needs no `--review-comment-id` unless a reviewed pair is pending. It refuses `review-evidence-unbound` (receipt written before `covers_sha256`), `review-evidence-stale` (receipt does not cover the staged text) or `review-evidence-superseded` (the marker reads `superseded` but still holds a receipt). The result carries `review_state`. |
| `spec capture --issue ID --receipt SHA256` | Optional byte copy in the main checkout during an active graft. Use the command offered by the comment hook only after reading all pages and corrections and selecting the matching live spec. Rechecks the local attachment and build attempt. Writes `.faff/graft/<ID>/captured-spec.md` without replacing different bytes. On exit 2, check the live source and capture normally. Always run `graft admit` with fresh facts. |
| `spec commit --issue ID --title TEXT --spec FILE --worktree DIR --run-dir DIR [--prep-root DIR] [--delivery ID] [--promotion-source CHANNEL] [--json]` | Commit the builder's view of the captured spec in the issue worktree. For an approved [split delivery](https://github.com/shftwst/faff/blob/main/docs/reference/split-deliveries.md), select its ID on the isolated branch. With `--promotion-source tracker` for a known tracker intent, or `--promotion-source spec` otherwise, a successful commit returns the ADR source in its JSON receipt. Spec lookup uses the committed builder bytes. |
| `spec verify --issue ID --spec FILE --worktree DIR [--run-dir DIR] [--delivery ID] [--criteria] [--json]` | Compare the spec in the worktree with the expected builder view before grading. |

### Product and design decisions

| Command | Related operations |
|---|---|
| `prd list` | Find product requirements by container. `path` resolves the file, `new` creates it, `link` connects it to the tracker and `validate --strict` checks it. `mint-ids` writes a missing `[ac-N]` id on each criterion and `criteria --json` lists the criteria with their `prd:<slug>#ac-N` citations. |
| `prd select [--json] [--root DIR]` | Resolve a product requirements document for planning or show the candidates when a person needs to choose. |
| `prd-checklist FILE` | Extract Markdown task list completion from a checklist PRD. Fenced code examples do not count. |
| `prdr list` | Inspect product requirements decision records. Manage files with `path`, `new`, `accept`, `supersede` and `renumber`. Check them with `validate`, `admit`, `yagni`, `coverage` and `distance`. `land` records delivery. |
| `adr list` | Inspect architecture decision records. Read `format`, `next-number`, `live-decisions` or `extract-intent`. Use `new`, `accept`, `supersede`, `renumber`, `admit` and `validate` to maintain the log. |
| `adr finalize --base REF --issue ID [--check]` | Finalise new decisions marked for acceptance at merge. Preview with `--check`. |
| `adr live-decisions [--base REF]` | Show the recorded and effective status of each decision. A change pending on the target branch can still need a merge. |
| `adr promotion-source [--root DIR] (--tracker-intent \| --file SPEC)` | Find a decision to promote from a tracker comment or specification. |
| `decisions match --punt TEXT` | Search the decisions register for an answer. `list`, `validate` and `intent-status` inspect the register. |
| `ratified-scope --assemble [--container NAME]` | Build the agreed scope section from committed decisions. Check it with `ratified-scope --validate [--in FILE]`. |

## Review decisions

A **round** is one review result. A **window** is the set of rounds used to
decide if a revision is resolving findings. A **lens** is a perspective,
such as testing or security. `--appetite` takes `low`, `medium`, `high` or
`full`.

### Spec review

| Command | What it controls |
|---|---|
| `spec-review-lenses --tags CSV [--appetite VALUE]` | Select perspectives and a review mode. If no backend resolves, the selector returns `single-pass`. |
| `spec-review prepare-requests --dir DIR --spec FILE [--lenses CSV] [--context FILE]... [--root DIR]` | Prepare requests in order without contacting a reviewer. |
| `spec-review dispatch --dir DIR --spec FILE [--enabled-lenses CSV \| --retry-lenses CSV]` | Send the selected requests. Use `--retry-lenses` to retry only the requested subset. |
| `spec-review record-results --dir DIR --round N [--lenses CSV] [--receipts-only] [--strategy NAME] (--results FILE --backends-json FILE \| --no-results)` | Record the ordered responses and emit the specification review verdict. |
| `spec-review-dir --issue ID [--run-dir DIR]` | Find the working directory for a ticket's review rounds. |
| `spec-review-iteration-cap --appetite VALUE` | Get the limit on spec revisions. |
| `spec-review-pin --resolve --dir DIR --consumer NAME` | Read the reviewer choice for subsequent rounds. `--capture --dir DIR --backends-json FILE --winner-index N` saves the provider that served the request. |
| `spec-review-reputation --report [--consumer NAME]` | Inspect prior reviewer behaviour. `--eligible --backends-json FILE` checks which providers remain eligible. |
| `spec-review round --issue ID --dir DIR --verdict-file FILE --mode MODE --occupant TYPE` | Record the verdict and return the next step. Use `adversarial` or `single-pass`. Other forms include `--open-window` and interactive `--mark-ratified N --comment-id ID`. |
| `spec-review-window --read --dir DIR` | Inspect the start of the current window. `--next-round`, `--set N` and `--govern --round N` with `--any-served` or `--no-lens` advance the review state. |
| `spec-review hold --read --issue ID` | Inspect a paused review. `--cause outage` or `--cause turn-budget` with `--issue ID --mode MODE` records a hold. `--clear --issue ID` clears it. |
| `spec-review route [--file FILE]` | Route a rejected approach to a rewritten spec or a new split of the work. |
| `spec-review-churn --prev FILE [--prev FILE ...] --curr FILE` | Compare a verdict with every earlier round given, and report any objecting lens none of them named. |
| `spec-review-convergence --dir DIR [--window-start N]` | Check whether the rounds are resolving objections. |

### Keep the decision with the spec

| Command | What it produces |
|---|---|
| `spec-review collate-evidence --dir DIR [--admission FILE --spec FILE] [--comment]` | Combine all rounds, starting at `round-1.json`. Missing, unreadable or malformed rounds stop collation. Supply `--dispositions FILE` or `--from-judge --spec FILE` to include decisions. Use `--comment` to render the evidence and check stderr to confirm the verdict file was saved. |
| `spec-review record-admission --dir DIR --spec FILE --decision FILE --mode interactive` | Record explicit human admission with the actor, rationale and decision reference. The receipt binds the decision to the spec and review history. |
| `spec-review prepare-comment --dir DIR --file FILE [--root DIR]` | Validate a new or carried review comment and save its exact contents. If a reviewed attachment is pending, confirm its two posts together with `prep attach --confirm --reviewed-spec FILE --comment-id ID --review-comment-id ID`. For `ready-to-post`, post the file at `body_path` unchanged. When the comment is over the tracker's limit (`tracking.comment_max_chars`, or 100,000 characters for Linear, less a margin of 1,000), it returns `ready-to-post-parts`: post each part file in `parts` as its own comment. For `posted`, skip the duplicate. For `embed`, append the file to the spec in git-only mode. In tracker mode it refuses `review-evidence-uncovered` (exit 2) before writing anything when no review round newer than the marker's floor covers the current text, or the evidence parses but does not report the newest round. |
| `spec-review confirm-comment --dir DIR --comment-id ID [--comment-id ID]... [--root DIR]` | Pass the evidence comment ID returned by the tracker. For `ready-to-post-parts`, pass one ID per part in part order. faff checks the owner and digest before recording the receipt. Pending evidence blocks `prepcheck`. Confirm the spec post separately. |
| `spec-review join-evidence --file PART [--file PART]...` | Read-only. Rebuild the whole evidence comment from its posted parts, in any order, and print it. Exit 1 names the cause when the parts are missing, repeated, from another evidence or changed. |
| `spec-review extract-evidence [--file FILE]` | Extract the review record carried in the spec or comment. |
| `spec-review carry-check --before FILE --after FILE` | Decide whether a refreshed spec keeps its review: only paths changed, and git recorded each move. |
| `spec-review write-evidence --dir DIR --file FILE` | Save the carried record for the ticket associated with the review directory. |
| `spec-judge-evidence --assemble --dir DIR --window-start N --spec FILE --issue ID` | Prepare the evidence for a disputed review. `--admit` checks the result. `--restamp` refreshes the spec digest after a permitted change. |
| `spec-judge-evidence --assemble --sequence --dir DIR --window-start N --spec FILE --issue ID [--container C] [--run-dir DIR]` | Prepare a sequence of disputed findings with `--assemble --sequence`. Use `--step` with the review directory, start and spec to resume judging it. |
| `spec-judge-accept-bar --evidence FILE --verdict FILE --level LEVEL` | Apply the acceptance rules to a judge's verdict and supporting evidence. |

### Code review

| Command | Purpose |
|---|---|
| `review-target --resolve --issue ID [--run-dir DIR]` | Resolve the actual branch or worktree to review. `--guard` checks the target. |
| `review-fixture-paths [--ref BASE]` | Print directories treated as test data during review. |
| `review-iteration-cap --appetite VALUE` | Get the maximum number of code review iterations. |
| `review-prior --dir DIR [--block]` | List prior findings with identifiers the next reviewer can cite. |
| `build-review-churn --prev FILE --curr FILE` | Compare successive reviews for recurring findings. |
| `build-review-convergence --dir DIR [--window-start N]` | Determine whether the build is making progress across reviews. |
| `build-judge-evidence --assemble --dir DIR --issue ID --diff FILE` | Prepare disputes and run the judge. Exit 3 means the call ran out of time. Repeat with the same inputs to resume. |
| `build-judge-evidence --admit --dir DIR --level LEVEL --run-dir DIR` | Combine the rulings into an admission decision for this run. |
| `review-acceptance record --run-dir DIR --issue ID --finding ID [--finding ID ...] --reason TEXT [--decision-ref REF] [--json]` | A person runs this at a terminal to accept the named `major` or `critical` accepted-risk findings, or ones with no valid severity, of the current review verdict. It writes `review-acceptance.json` and its stamp event. The record is self-declared: the name comes from the repository's git settings, nothing verifies it and nothing is signed. Exit 1 refuses the input: a finding that is absent, not accepted-risk or below the threshold, a verdict that is missing or not a `pass`, or an empty reason. Exit 2 means no terminal, a refused path, no git name or email, a record that fails its schema or a write fault. |
| `review-acceptance status --run-dir DIR --issue ID [--json]` | Report whether the recorded review pass stands and what blocks it: a defect finding with no settled outcome, an accepted risk with no acceptance, or an acceptance recorded for an earlier verdict. Exit 0 whether or not the pass stands; exit 2 when the verdict cannot be read. `--json` keeps the exact finding ids that `record` matches. `--json` also carries `record_command`, the `record` command for the accepted risks with each exact id single-quoted and an empty `--reason=''` for the person to fill in (`null` when there is nothing to accept, a finding is unsettled or has no id, or a value holds a control character), and `text`, the plain output, which for a pass that does not stand ends with a line saying that a fix needs a new graft run. |
| `ac-exception ratify --run-dir DIR --issue ID --ac-id ID --reason TEXT [--decision-ref REF] [--json]` | A person runs this at a terminal to ratify one acceptance criterion that was recorded as unmet by exception. It appends an entry to `ac-exception-ratification.json` and writes its stamp event. The record is self-declared: the name comes from the repository's git settings, nothing verifies it and nothing is signed. The merge gates count a ratification only when it still matches the checklist and the criterion text, and only on an attended run (L1 or L2). The criterion stays unmet in the checklist. Exit 1 refuses the input: a criterion that is absent, not an exception, already passed, changed since it was recorded, or an empty reason. Exit 2 means no terminal, a refused path, no git name or email, or a write fault. |
| `ac-exception reject --run-dir DIR --issue ID --ac-id ID --reason TEXT [--decision-ref REF] [--json]` | Same as `ratify`, but records that the person rejects the exception. A rejection keeps the merge refused until a later `ratify` entry for that criterion. |
| `ac-exception status --run-dir DIR --issue ID [--json]` | Report each excepted criterion and whether it is unratified, ratified, rejected or stale. Exit 0 whatever the states. `--json` carries `ratify_commands` and `reject_commands`, each with the `ac_id` and a command with every value single-quoted and an empty `--reason=''` for the person to fill in (`command` is `null` when a value holds a control character), and `text`, the plain output. |

## Worktrees and tests

| Command | Purpose |
|---|---|
| `worktree-root [--assert PATH]` | Resolve the worktree root or check that a path stays inside it. `FAFF_WORKTREE_ROOT` takes precedence over `worktree_root` in config. |
| `worktree ensure --issue ID --mode MODE --slug SLUG` | Create or reuse a worktree. A fresh one reports `base_sha`. On `setup-refused`, check for `remote branch exists`, `path is a symlink`, `path already exists` or `remote branch check failed` before retrying. |
| `worktree checkpoint --issue ID --branch NAME --run-dir DIR [--head SHA] [--build-complete push\|git-only]` | Verify the branch and save its diff hash for later work. Build completion can push the branch. |
| `worktree-check --issue ID [--behind-threshold N]` | Check how far a reused worktree is behind the fetched default branch. |
| `worktree-heal --issue ID` | Repair lost Git metadata when the linked checkout and branch still exist. |
| `worktree-prune --issue ID [--run-dir DIR] --dry-run` | Preview cleanup of this ticket's dangling worktrees. `--own PATH` and `--branch NAME` identify work. Omitting `--dry-run` permits cleanup. |
| `stage-guard --worktree DIR --mode assert` | Check staged filenames for sensitive paths. `filter` can unstage them. `wip` stages eligible files. None of these modes scans file contents. |
| `gates discover [--json]` | List the test commands available in the repository. |
| `gates run [--budget-secs N] [--json]` | Execute the checks. On exit 3, repeat with `--resume` to continue. `--clear-progress` discards the checkpoint. |

### Test environment and evaluator

See [agent lanes](architecture.md#who-can-see-what) for which inputs the
builder and evaluator should receive.

| Command | Purpose |
|---|---|
| `profile show [--json]` | Show the effective infrastructure profile. `mine` infers a profile from the project. `validate --file FILE` checks one. |
| `profiles list [--json]` | List governance profiles for interpreting run records. `validate --file FILE` checks a profile. |
| `manifest validate [--file FILE]` | Check a binding manifest containing the names the environment needs. |
| `fixtures show` | Read the effective fixture manifest. `validate --file FILE` checks it. `realise --out DIR` prepares the data. |
| `env compose-gen [--profile FILE] [--out FILE]` | Generate the Docker Compose configuration without starting services. |
| `env up [--project NAME]` | Start and check the environment. `env seed` loads the test data and `env down` stops the environment. |
| `lane-boundary emit --run-dir DIR [--lane NAME]` | Record the isolation the configuration requests for a worker. |
| `evaluator-preflight [--repo-path PATH] [--json]` | Check the evaluator container and whether the repository is accessible from inside it. |
| `holdout record --issue ID --spec FILE [--run-dir DIR]` | Read the evaluator's result from standard input and bind it to the spec. |
| `holdout criteria --spec FILE [--counts]` | Extract the scenarios that the evaluator can exercise against a running system. |
| `holdout offer --spec FILE --issue ID --run-dir DIR --mode interactive\|autonomous [--holdout] [--answer yes\|no]` | Record the choice against the full specification. On `ask`, the output carries the `question` and, when nothing can be stood up, a `notice` to show first; wait for an answer. Interactive runs with judged criteria require that choice before `spec commit` or `spec verify --run-dir`. A missing or stale choice returns `holdout-offer-required`. |
| `holdout receipt --key KEY --run-dir DIR --writer-exit CODE [--caged] [--root DIR]` | Check the evaluator record and return its aggregate verdict. |
| `holdout verdict --issue ID [--require-spawner-attested]` | Read the evaluation for one ticket. The optional flag requires evidence from the launcher. |
| `holdout verdicts --association @FILE [--require-spawner-attested]` | Collect results for a set of associated issues. Accepts inline JSON or `-` for standard input. |

## Commissaire as its own CLI

`commissaire` and `faff commissaire` share the same commands. The standalone
entry point runs without the tracker and orchestration code. Both files
live in `plugin/skills/faff/bin` in the source checkout. The development
installer `bash scripts/link-skills.sh --global` links both binaries under
`~/.local/bin`.
`--global --unlink` removes the links owned by that checkout. With a
marketplace installation, see [running it by hand](#running-it-by-hand).

The following forms work as written with `commissaire` on your path.
A **producer** requests permission to act. A **governor** signs the
decision. The program performing the action must check for a grant.
See [a denial and a grant](commissaire-tutorial.md) for a working example
or [use Commissaire outside the factory](commissaire-reuse.md) to connect
an existing script.

### Contract and effects

| Command | Input or result |
|---|---|
| `commissaire contract admit-required --run-dir DIR --json` | Read `governance_required`, `unattended` and `dispatch_state`. The exit code alone does not answer whether admission is required. |
| `commissaire contract admit --run-dir DIR --producer NAME --contract-revision REV [--scope CSV]` | Admit a producer and its permitted kinds of effect. `--governor-dir` and `--producer-dir` select key locations. |
| `commissaire contract status --run-dir DIR --json` | Read `governed`, `custody` and the public key fingerprint. Check the signer separately. |
| `commissaire effect declare --run-dir DIR --producer NAME --unit-id ID --step NAME` | Read an array of proposed effects from standard input. |
| `commissaire effect authorize --run-dir DIR --producer NAME --unit-id ID --step NAME` | Read a JSON object containing `effect`. Check `verdict` for `grant` before acting. A denial can exit 0. |
| `commissaire effect observe --run-dir DIR --producer NAME --unit-id ID --step NAME` | Read an array describing the actions the producer observed. |
| `commissaire effect reconcile --run-dir DIR --unit-id ID` | Identify observations outside the declarations. Look for `any_escape`. |
| `commissaire verdict conclude --run-dir DIR --unit-id ID` | Record `conformed_to_contract` or report why the unit was refused. Either can exit 0. Contract compliance alone says nothing about product acceptance. |

### Audit

| Command | Result |
|---|---|
| `commissaire audit verify --run-dir DIR --json` | Verify the signed decision chain and its links to producer claims without the producer secret. Exit 0 for pass, 1 for verification failure, 2 for setup error. |
| `commissaire audit verify --run-dir DIR --base REF --repo OWNER/NAME --json` | Read the key policy from `.commissaire/trust.toml` on the remote base. Check for `trust.source` of `remote-base` and `key_classification` of `pinned`. `--trust-transport local` reads a local ref and cannot establish remote trust. |
| `commissaire audit anchor --run-dir DIR --unit-id ID [--dest DIR]` | Create one evidence snapshot. A schema failure refuses the write with exit 4. This command omits the separate merge checks. |
| `commissaire audit seal --run-dir DIR` | Create a recovery bundle at run close. Supports the local store only. |
| `commissaire audit export --run-dir DIR --dest DIR` | Copy an already sealed local bundle and manifest to the destination. |

The signer fingerprint comes from the signed admission. The fingerprint
read from `pk.json` alone is unauthenticated. See
[verify run evidence](verify-run-evidence.md) for the checks needed to
establish who held the signing key.

### Governor

| Command | Purpose |
|---|---|
| `commissaire governor status [--socket PATH] [--runner-user USER] [--repo OWNER/NAME]` | Report the conditions for independent evidence. Read `ready_to_count` and `caveats` even on exit 0. |
| `commissaire governor identify [--socket PATH] --json` | Ask the local governor for its identity. |
| `commissaire governor start [--key-dir DIR] [--socket PATH]` | Run a separate signing process. For TCP, `--listen HOST:PORT` on a non-loopback address requires an explicit access policy. |
| `commissaire governor install --runner-user USER --from-tag TAG` | Install a Linux systemd service as root. Use a reviewed release tag such as `faff--vX.Y.Z`. |
| `commissaire governor pin --socket PATH --runner-user USER --repo OWNER/NAME [--dry-run]` | Propose a fingerprint in a pull request. `--fly-app APP` can replace `--socket PATH`. A dry run previews the change. |
| `commissaire governor rotate [--key-dir DIR]` | Replace the signing key pair and archive the old fingerprint. Review the new fingerprint before updating the pin. |
| `commissaire governor uninstall [--purge-key]` | Remove the Linux service and account as root. The key directory stays with root unless explicitly purged. |

## Contributor checks

These commands operate on a faff source checkout.

| Command | Purpose |
|---|---|
| `validate-adapters [--skills-dir DIR] [--prose-base REF] [--allow-prose-growth]` | Check skill structure, contracts and authoring rules across the plugin. With `--prose-base REF`, a skill prose file that is larger than at `REF`, or new, fails. `--allow-prose-growth` reports that growth as warnings. On a pull request, CI passes `HEAD^1`, the base branch commit its merge commit was built on. `--configured` takes neither flag. |
| `eval affected [--surfaces CSV] [--diff REF] [--json]` | Suggest evaluations for changed skill behaviour. |
| `scenario-matrix record` | Convert a scenario result on standard input to one JSON record. `scenario-matrix render --in FILE` renders a collection. |
| `decision-capture record --run RUN --issue ID --kernel NAME [--action JSON]` | Record a decision for replay. `decide` and `action` can capture the question and action separately. A suppressed capture can exit 0. Read the diagnostic for the affected event and rule. |
| `decision-capture list [--run RUN] [--coverage STATUS]` | List decisions and replay coverage. `export --out DIR [--include-anchors]` writes a corpus. |
| `shadow-fidelity run --corpus FILE [--out DIR]` | Compare replayed decisions with recorded actions. `reproduce --dir DIR` checks a saved report. |
| `prose-size check --base REF [--skills-dir DIR] [--allow-growth] [--json]` | Compare skill prose files with the same files at `REF`. Exit 1 means a file is larger or new. `--allow-growth` reports the growth and exits 0. Exit 2 means `REF` could not be read. |
| `prose-size tally --from REF --to REF [--scope hot]` | Show how skill prose size changed between two revisions. |
| `rule-inventory check [--base REF] [--summary FILE]` | Check the inventory of rules against changes since a base revision. |
| `lint-refs [--root DIR]` | Check guides for internal tracking and decision references. |
| `lint-cli-doc [--json]` | Compare this reference with the registered CLI commands. |
| `lint-cli-coverage [--json]` | Check whether commands have registered tests. |
| `cli-surface --json` | List command grammars where available. Missing flag metadata means unknown coverage. |
| `regions list [--json]` | Show which commands belong to governance and which to the factory. |
| `regions check [--base REF]` | Check module boundaries, TypeScript source and committed JavaScript output. A base comparison also checks the legacy module list. |
| `regions selftest [--region NAME]` | Run built-in checks for `governance`, `factory` or `all`. The Node test suite covers additional commands. |
