# Beep-boop end-to-end tests

Each command installs the selected plugin revision into a fresh Claude Code home and invokes `/faff:faff-beep-boop` once. Both scenarios exercise queue discovery, prep, graft, PR creation, merge, same-run scope discovery, and convergence against a disposable tracker MCP server and local Git forge. Use a Claude worker with Python 3.9+, Git, Node, npm, Claude Code, and an exported `CLAUDE_CODE_OAUTH_TOKEN`. Live invocations use the model subscription and have a two-hour timeout per run.

The local forge uses `jq` for GitHub CLI queries. The runner checks for it before starting Claude. Run either command from the repository root.

```sh
python3 test/beep-boop-e2e/waves.py sequential
python3 test/beep-boop-e2e/waves.py parallel
```

The fixture repo's `.faff/config.yaml` keeps faff's default delivery skills and sets only the executor for the scenario. The default spec and code reviewers are adversarial and need backends on a local model gateway that answers OpenAI-style requests under `/v1`:

- `LOCAL_BASE_URL` is the gateway address, without `/v1`.
- `--review-model` names the model that reviews, and defaults to `LOCAL_MODEL`.
- `--judge-model` names a different model for the spec and build judges, and defaults to `LOCAL_JUDGE_MODEL`. faff never lets a judge use a reviewer's backend.
- `LOCAL_API_KEY` holds the gateway key. The config names this variable and never holds the key.

The runner stops before it clones anything when one of these is missing. Because a local model is slower than a hosted one, the config also:

- gives each spec-review round 540 seconds, against faff's default of 300;
- turns reasoning off for the reviewer, as faff's own config does for its reviewers, so a reasoning model cannot spend its whole output budget thinking and return an empty review;
- allows 6,000 output tokens for spec review, code review and both judges, against the default of 2,000.

Claude Code needs the key in its environment for the reviews, so the agent's commands can see it. After the run, the runner removes the key from every file in the run directory except git objects. It records the files it changed in `invocation.json`, and warns when the fixture repo's git history holds the key.

Use `--guarded-run` with either scenario to test the run owner's Stop checks.

```sh
python3 test/beep-boop-e2e/waves.py sequential --guarded-run --run-metrics
```

The driver reserves an ID for `run open`. Only the Stop checks receive the future directory. Passing it to `run trigger` would ask for an existing ledger. Before Claude starts it supplies the installed `runcheck`, `inflightcheck` and `turncheck` commands through explicit settings. It keeps project settings out of the isolated session. This covers those three Stop checks only. The default mode retains the original settings for older comparisons.

Inspect `reserved_run_id` and `stop_hooks` in `invocation.json`. Claude must report the checks completing for the parent session. A block followed by a clean stop can pass. Missing or failed checks, a final block, the wrong run ID or an open ledger fail the workflow. The driver retains counts and discards hook output. Compare runs using the same options.

The sequential fixture seeds four tickets. KIT-18 depends on KIT-17, and KIT-19 depends on a human-only decision. Building KIT-17 exposes a batch-normalization bug that should become KIT-21 and land during the same run. The parallel fixture adds three independent tickets and sets a cap of three grafts. The scorer checks the merged behaviour on Git objects, the prerequisite merge before dependent dispatch, the human block, and tracker claim overlap. Sequential expects one active claim and parallel expects two or three. Claim overlap measures implementation through handoff. It does not prove immediate slot refill, optimum wave membership, or continuous worker activity.

Both commands default to the current committed HEAD. Use `--ref TAG_OR_SHA` to compare a release, `--model MODEL` to choose a Claude model, or `--output NEW_DIRECTORY` for a particular artifact location. Each run prints its directory. By default, the fixture repo, Git objects, tracker and forge receipts, and model trace live under the gitignored `runs/` directory beside the harness. `workflow.json` holds the scenario verdict and `score.json` contains supporting observations, including diagnostic checks for alternative scheduling orders. For each required delivery, the tracker must acknowledge the issue’s marked terminal review comment during the build and retain its body. A failing workflow returns a nonzero exit status.

A passing workflow requires every captured spec to match the prep digest and the tracker copy acknowledged before build. A mismatch fails `all_specs_and_builds_verified` in `workflow.json`. Find the issue in `score.json` under `spec_bytes_match_<ID>`.

A prep refresh can precede a build. The scorer requires ordered start and finish pairs and a single build start. For repeated preps the first must record a promotion or refresh. Every extra pair must end with `outcome: refreshed`. Queue checks use the first prep start. Build checks use the last prep finish.

Run the fixture/scorer tests or re-score an existing run without starting Claude:

```sh
python3 -m unittest discover -s test/beep-boop-e2e
python3 test/beep-boop-e2e/wave_outcome.py parallel /path/to/run
```

Each live run saves a compact `responses.jsonl` timeline. Timestamps are observations at the stream reader. One response may have multiple content records. The analyzer deduplicates by model message ID, links workers by dispatch ID, and keeps unknown or mixed ticket attribution explicit. Use `--run-metrics` to let faff read transcripts in the disposable Claude home during the run. The runner removes that home on exit. Without this flag the harness disables session persistence and the run may report an unreadable transcript.

Read the analyser's `usage_coverage` before comparing costs. These measurements overlap.

| Field | Meaning |
|---|---|
| `model_total` | Sum of the terminal per-model counters, including any worker usage the provider reports there. Missing or incomplete counters give `null`. |
| `model_minus_timeline` | Per-model sum less the deduplicated stream. Output can differ because streamed assistant messages can precede final usage. |
| `session_input_matches` | Which observed input and cache counts equal the terminal session receipt. Values are `parent`, `timeline` (including workers), `both`, `neither` or `null` when unknown. |
| `total` and `groups` at the top level | Observed stream counts for the run and for each role or phase. Use these to locate expensive steps. |

An older session can have a parent-only receipt and no per-model breakdown. Keep the worker response counts, and leave the full output total unknown.

```sh
python3 test/beep-boop-e2e/analyze_responses.py /path/to/release /path/to/candidate
```

Adjacent responses in the same tool category are leads for inspection. Combining calls requires checking data dependencies, freshness, authority and failure behaviour.

The analyzer's `request_metrics` counts unique observed model responses across parent and workers per shipped ledger issue. Parent wave windows start at the first logged prep/build start after the preceding wave checkpoint and end with the parent's wave checkpoint request. Startup, later reporting and responses between windows are counted separately. A mismatch with the recorded wave directories leaves the breakdown unavailable.

For each issue the analyzer also reports direct worker responses from the first recognizable `graft verify-build` invocation through the last observed response in that dispatch, inclusive. Independent dispatch attempts appear separately and are summed per issue for the mean. This window includes review, evidence and handoff. Nested workers and subsequent parent merges are outside it. Compare completed runs alongside their workflow verdict. Missing markers and ambiguous multi-issue workers are reported as coverage gaps. Older releases can provide wave counts even when they predate the verification command.
