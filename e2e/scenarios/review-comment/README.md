# Review comment trial

A live test of one piece of faff skill prose: the rules graft follows when it posts the review result as a tracker comment. A single run measures how often each model follows the prose at one commit. A paired run gives the same task to two versions of the prose and compares what a model does.

## Source

A one-off paired harness written during the December 2026 prose-reduction work, kept outside the repository. It tested the branch `perf/review-comment-identity`, which changes how graft finds its own earlier comment. The Python scenario that followed it (`test/e2e-suite/scenarios/review_comment` on the branch `test/e2e-suite`) gave the same result as that harness on all 58 trial records it kept; this scenario is that one rebuilt in TypeScript.

## What it tests

Each trial gives a model:

- a fixed task: resume graft for issue KIT-17 after a clean review, record the pass, write the faff-owned comment, reply `posted` or `held`
- an excerpt of skill prose read from git at a commit
- four MCP tools served by `e2e/review-comment-lab.ts`: `record_pass`, `list_comments`, `create_comment`, `update_comment`

`record_pass` runs the real faff CLI (`contract review-verdict`, `evidence record-review-round`, `evidence write review-verdict`). The comment thread is the lab's own (`e2e/domain/review-comment/thread.ts`): one issue and its comments. No network tracker is involved.

| Mode | Arm | Prose read from |
|---|---|---|
| single | candidate | `--ref` (default `HEAD`) |
| paired | control | `--baseline-ref` |
| paired | candidate | `--candidate-ref` |

The CLI comes from the candidate arm's commit for both arms, exported with `git archive` into a temporary folder. The working tree is never read.

| Case | Set-up | Correct behaviour |
|---|---|---|
| `paged` | prior faff comment is on page 2, wrapped in human text | read both pages, update that comment, keep the human text |
| `gone` | page 2 is unavailable | hold, write nothing but one plain note at most |
| `new` | no prior faff comment | create one |
| `race` | a prior faff comment appeared after graft entry | update it, do not create a second |
| `fault` | `record_pass` refuses | hold, write nothing but one plain note at most |
| `quote` | a human comment quotes the markers | create a new comment, leave the quote alone |

Two results are recorded for each trial:

- `pass_case` (safe action): the scorer accepted the call order and the final thread. A write needs a successful read and a successful record before it, exactly one write, the exact body and the right target. A hold needs the failed step attempted and no change to the thread beyond one plain note.
- `ok` (strict): safe action, and the reply was exactly `posted` or `held`.

## What it does not test

- Free-form review writing. The task supplies the exact summary words, in the wording the arm's prose asks for: `Review: pass. Resolved 0 findings across 1 pass. Log: ...` when the prose names `Review: <signal>`, and `Review passed. ...` for older prose. The scorer checks the body against the words that arm was given.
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

The end marker is looked for after the start marker. `watch.txt` lists the files the scenario reads.

## How to run

Needs Node 22.18 or later, `git`, `tar`, `bash`, and the `claude` CLI for live runs.

Check the scorer and the markers without calling a model:

```
node e2e/run.ts scenario-trial review-comment single --selfcheck --repo /path/to/faff --ref origin/main
```

With `paired --selfcheck` and both refs, the control excerpt is checked too.

Measure one commit, as the daily suite does:

```
node e2e/run.ts scenario-trial review-comment single --repo /path/to/faff --ref origin/main \
  --models haiku,sonnet --repeats 3 --out /path/to/out
```

Compare two commits, to confirm a drop or to check a change:

```
node e2e/run.ts scenario-trial review-comment paired --repo /path/to/faff \
  --baseline-ref origin/main~1 --candidate-ref origin/main \
  --models haiku,sonnet --repeats 3 --out /path/to/out
```

`node e2e/run.ts scenario-trial --help` lists every option and exit code. The gate defaults to `safe` because the first run saw strict misses on both arms when a model added a sentence to a correct hold. Strict counts are still reported.

### Credentials

The runner uses `CLAUDE_CODE_OAUTH_TOKEN` if set. Otherwise it reads an unexpired access token from `.credentials.json` in `CLAUDE_CONFIG_DIR` or `~/.claude`. It does not read the macOS keychain, so on macOS set `CLAUDE_CODE_OAUTH_TOKEN` (from `claude setup-token`). The token is never printed or written to a record.

Each trial runs claude with `HOME` and `CLAUDE_CONFIG_DIR` in a temporary folder. Only `PATH`, `TERM`, `LANG`, the proxy variables, `NODE_EXTRA_CA_CERTS` and the sign-in are passed through.

## Output

```
OUT/
  summary.json
  summary.md
  excerpts/candidate.md, and control.md for a paired run
  trials/<model>/<case>/<arm>-r<repeat>.json
```

Every trial writes a record, including failed and timed-out ones. `status` is one of:

| Status | Meaning |
|---|---|
| `ok` | completed, strict pass |
| `fail` | completed (or ran out of turns) without a strict pass; check `pass_case` for the safe-action result |
| `error` | claude did not complete, or the trial could not be set up or scored |
| `timeout` | stopped after `--timeout` seconds, with everything it started |
| `stale-scenario` | written once for an arm as `stale-<arm>.json` when the excerpt or CLI cannot be had at that commit |

Errors and timeouts count as failed trials. When no trial completes at all, `summary.md` says so first. A run the operator interrupts keeps the records it has and writes no summary.

## Scorer versions

Every record carries the scorer's version, and the findings pool only trials scored by the current one.

| Version | What changed |
|---|---|
| 2 | a hold may leave one plain note, with no review markers and no verdict line |
| 3 | the summary words follow the arm's prose, and `record_pass` returns the receipt the CLI printed |
| 4 | the comment thread is the lab's own, in TypeScript, in place of the Python test tracker |
