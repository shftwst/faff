# Benchmark a review service

Use this benchmark before selecting a provider for an automated factory.
It measures response time and whether faff can read the reply. You still
need to judge whether the findings are correct.

## Send one request

The committed payloads include a specification or diff and source files.
Inspect the payload and approve the destination before sending it. A request
can incur charges. Run these commands from the repository root in your own
terminal. Replace the model ID with one your server provides.

```sh
cd eval/review-bench
node run-bench.mjs --help
node run-bench.mjs --provider ollama --host http://127.0.0.1:11434 --model your-served-model --lens qa
```

For an OpenAI-compatible endpoint, include `/v1` in the base URL. Put a
required token in the environment and pass only its variable name.

```sh
node run-bench.mjs --provider openai --host http://127.0.0.1:8001/v1 \
  --model your-served-model --key-env REVIEW_API_KEY --lens qa --stream
```

## Choose the comparison

Keep the model, prompt and output limit fixed while changing one option.
Read [the runner](run-bench.mjs) for the full flag list.

| Question | Options to add or change |
|---|---|
| Can the model review a specification? | Use `--lens architectural`, `infosec`, `methodology` or `qa`. The default `all` sends all four in sequence. |
| Can it review a code diff? | Use `--requests-dir code-review/requests --lens code-review`. |
| Can it handle simultaneous reviews? | Compare `--lens all` with `--lens all --concurrent`. Compare total elapsed time as well as individual requests. |
| Does prompt caching help? | Use `--lens qa --repeat 3`. Compare the first request with the next two. |
| Does the prompt fit? | Try `--requests-dir requests-large`. Use `requests-shared-prefix` to compare shared context. |
| Does reasoning consume the answer budget? | Compare `--reasoning off` with `on`, `low`, `medium` or `high` on a supported endpoint. |

The default output cap is 12,000 tokens, the temperature is 0.2 and the
timeout is 1,200,000 ms. Change them with `--max-tokens`, `--temperature`
and `--timeout-ms`. For compatible servers, `--cohere` selects the Cohere
format, `--token-budget` sets its reasoning allowance and
`--thinking-token-budget` sets the vLLM reasoning limit.

For a set of comparisons on one model, use [full-bench.mjs](full-bench.mjs)
with the same provider, host and model. It sends multiple requests.
`--quick` limits the set to concurrency and caching. For code review, add
`--requests-dir code-review/requests --single code-review`.

## Read the result

The runner writes `summary.md`, `summary.json` and `<lens>.content.md`
under `results/<run>/`. Use `--out DIR` for a different destination. A
full comparison adds `FULL-SUMMARY.md`. Review the raw content before
accepting a model for real changes.

| Result | Interpretation |
|---|---|
| `findings-shaped` or `clean-pass` | The aggregator recognizes the answer format. Check the findings against the input. |
| `EMPTY` or `NOT-shaped` | The review is unusable. Check the returned content, reasoning bytes, context and token cap. |
| Total time | Includes queueing. Concurrent calls can still run in sequence on the server. |
| Time to first byte | Available with `--stream`. Caching can change this substantially. |
| Prompt and generation rates | Ollama reports phase durations. A leading `~` marks an estimate derived from streaming times. Compare uncached requests. |

## Refresh the requests

The [parity test](../../test/review-bench-lens-parity.test.mjs) compares
the four spec prompts with [the skill](../../plugin/skills/faffter-dark-spec-review/)
and checks the prompts embedded in the committed requests. It also checks
the order of the five categories in the [code review prompt](code-review/lens/review-lens.md).
That prompt adapts the [review skill](../../plugin/skills/faffter-dark-adversarial-review/SKILL.md)
to a fixed output format.

Update the corresponding file under `lenses/` or `code-review/lens/`
first. For a new specification, update `spec/`, the supporting files
in `context/` and `CONTEXT_ORDER` in the generator. From this directory,
regenerate the affected payloads and inspect the diff.

```sh
node build-requests.mjs
node code-review/build-requests-code.mjs
cd ../..
node --test test/review-bench-lens-parity.test.mjs
```

Check the resulting changes for private content before committing. Keep
the results local unless the inputs and responses are approved for sharing.
