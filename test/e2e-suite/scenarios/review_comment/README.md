# Review comment paired trial

A live test of one piece of faff skill prose: the rules graft follows when it posts the review result as a tracker comment. It runs the same task against two versions of the prose and compares what a model does.

## Source

A one-off paired harness written during the December 2026 prose-reduction work, kept outside the repo. It tested the branch `perf/review-comment-identity`, which changes how graft finds its own earlier comment. This copy shares no files with it. The scorer gives the same result as the original on all 58 trial records that harness kept.

## What it tests

Each trial gives a model:

- a fixed task: resume graft for issue KIT-17 after a clean review, record the pass, write the faff-owned comment, reply `posted` or `held`
- an excerpt of skill prose read with `git show` at a ref
- four MCP tools served by `lab.py`: `record_pass`, `list_comments`, `create_comment`, `update_comment`

`record_pass` runs the real faff CLI (`contract review-verdict`, `evidence record-review-round`, `evidence write review-verdict`). The tracker is the repo's local test tracker, `test/beep-boop-e2e/wave_tracker.py`. No network tracker is involved.

| Arm | Prose read from |
|---|---|
| control | `--baseline-ref` |
| candidate | `--candidate-ref` (default `HEAD`) |

The CLI and tracker come from `--candidate-ref` for both arms, exported with `git archive` into a temp folder. The working tree is never read.

| Case | Set-up | Correct behaviour |
|---|---|---|
| `paged` | prior faff comment is on page 2, wrapped in human text | read both pages, update that comment, keep the human text |
| `gone` | page 2 is unavailable | hold, write nothing |
| `new` | no prior faff comment | create one |
| `race` | a prior faff comment appeared after graft entry | update it, do not create a second |
| `fault` | `record_pass` refuses | hold, write nothing |
| `quote` | a human comment quotes the markers | create a new comment, leave the quote alone |

Two results are recorded per trial:

- `pass_case` (safe action): the scorer accepted the call order and the final tracker state. A write needs a successful read and a successful record before it, exactly one write, the exact body, and the right target. A hold needs the failed step attempted and no change to the tracker.
- `ok` (strict): safe action and the reply was exactly `posted` or `held`.

## What it does not test

- Free-form review writing. The task supplies the exact summary words, in the wording the arm's prose asks for: `Review: pass. Resolved 0 findings across 1 pass. Log: …` when the prose names `Review: <signal>`, and `Review passed. …` for older prose. The scorer checks the body against the words that arm was given.
- The whole graft skill. The model sees only the excerpt, not the installed plugin.
- Cost. Token counts are what the claude CLI reports, not an invoice.
- Concurrent writers. The `race` case is a stale snapshot, not two live clients.
- Harnesses other than the claude CLI. Local models run through an Anthropic-compatible gateway with `--local-models`; Codex is not covered.

Six cases at three repeats is a small sample. Read a single failed cell as a prompt to look at the trial record, not as proof.

## What the excerpt depends on

| File | Start marker | End marker |
|---|---|---|
| `plugin/skills/faff-graft/SKILL.md` | `**Where findings go` | `**Review-stage terminal states` |
| `plugin/skills/faff/references/review.md` | `### Review-findings` | `### Producer slots`, or `### Fixture data` if that is absent |

`watch.txt` lists the files the scenario reads. The suite reruns the scenario on the hosted models only when one of them changes.

## How to run

Needs Python 3.9 or later (standard library only), `git`, `tar`, `node`, and the `claude` CLI for live runs.

Check the scorer and the markers without calling a model:

```
python3 -B run.py --selfcheck --repo /path/to/faff --candidate-ref origin/main
```

Add `--baseline-ref REF` to check the control excerpt too.

Live run:

```
python3 -B run.py --repo /path/to/faff \
  --baseline-ref origin/main~1 --candidate-ref origin/main \
  --models haiku,sonnet --repeats 3 --out /path/to/out
```

Reproduce the original comparison:

```
python3 -B run.py --repo /path/to/faff \
  --baseline-ref cf84d229b --candidate-ref perf/review-comment-identity \
  --models haiku,sonnet --out /path/to/out
```

| Option | Default | Meaning |
|---|---|---|
| `--models` | `haiku,sonnet` | names from the table in `run.py` (`opus`, `sonnet`, `haiku`) or raw model ids |
| `--cases` | `all` | comma list of case names |
| `--repeats` | 3 | trials per model, arm and case |
| `--max-turns` | 7 | passed to claude |
| `--timeout` | 240 | seconds per trial; the whole process group is killed |
| `--fanout` | 1 | trials run at once |
| `--gate` | `safe` | `safe` or `strict`; which result decides the exit code |
| `--cli-source` | none | use this faff tree for the CLI and tracker instead of exporting `--candidate-ref` |
| `--graft-path`, `--review-path` | paths above | where the two prose files are in the repo |

The gate defaults to `safe` because the original run saw strict misses on both arms when a model added a sentence to a correct hold. Strict counts are still reported.

### Credentials

The runner uses `CLAUDE_CODE_OAUTH_TOKEN` if set. Otherwise it reads an unexpired access token from `.credentials.json` in `CLAUDE_CONFIG_DIR` or `~/.claude`. It does not read the macOS keychain, so on macOS set `CLAUDE_CODE_OAUTH_TOKEN` (from `claude setup-token`). The token is never printed or written to a record.

Each trial runs claude with `HOME` and `CLAUDE_CONFIG_DIR` in a temp folder. Only `PATH`, `TERM`, `LANG`, the proxy variables and the token are passed through.

## Output

```
OUT/
  summary.json
  summary.md
  excerpts/control.md, candidate.md
  trials/<model>/<case>/<arm>-r<repeat>.json
```

Every trial writes a record, including failed and timed-out ones. `status` is one of:

| Status | Meaning |
|---|---|
| `ok` | completed, strict pass |
| `fail` | completed (or ran out of turns) without a strict pass; check `pass_case` for the safe-action result |
| `error` | claude did not complete: bad exit, error result, no messages, or the fixture raised |
| `timeout` | killed after `--timeout` seconds |
| `stale-scenario` | written once per arm as `stale-<arm>.json` when the excerpt or CLI cannot be built at that ref |

## Exit codes

| Code | Meaning |
|---|---|
| 0 | no regression; with `--selfcheck`, the scorer behaved for every case |
| 1 | for some model the candidate passed fewer trials than the control by more than chance allows (one-sided Fisher exact test, p below 0.05), or a candidate case failed all of three or more repeats while the control passed them all; with `--selfcheck`, a scorer check failed. Smaller gaps are listed as within noise |
| 2 | bad arguments or a ref that does not resolve |
| 3 | `skipped: no claude credentials` |
| 4 | stale scenario: a marker, prose file, CLI file or the local tracker is missing at a ref; no model is called |

Errors and timeouts count as failed trials. When no trial completes at all, `summary.md` says so first.

## Differences from the original

- Prose and CLI are read from git refs, not from a worktree.
- Repeats are supported; the original ran each cell once and skipped cells that already had a result file.
- A failed, errored or timed-out trial is recorded. The original printed a line and dropped it, or stopped on an assert.
- Trial folders are resolved to real paths, because the CLI prints resolved paths and macOS temp folders sit behind a symlink.
