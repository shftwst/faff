# Factory contract reference

A skill returns a structured result that the next stage can check. For
example, a code reviewer returns a `review-verdict`. A valid result can
still contain a blocking finding. Read its verdict before proceeding.

From the repository root, give the CLI a decision with a marker and a
record of its source. The result should include `"classification":"closed"`
and `"markers_valid":true`.

```sh
node plugin/skills/faff/bin/faff contract spec-readiness --describe
echo '{"confidence":"high","decisions":[{"marker":"chosen","provenance_present":true}]}' |
  node plugin/skills/faff/bin/faff contract spec-readiness
```

The output schema checks the **result**. Feed the saved result to the
standalone validator. Expect `PASS` for this example.

```sh
dir=plugin/skills/faff/contracts
node "$dir/validate-schema.mjs" "$dir/examples/spec-readiness.good.json" "$dir/spec-readiness.schema.json"
```

| Path | Contents |
|---|---|
| `NAME.schema.json` | Fields and allowed values of one contract. |
| [examples](examples/) | Valid and invalid examples for checking a validator. |
| [validate-schema.mjs](validate-schema.mjs) | Standalone validator for the supported subset of JSON Schema. |
| [evidence-v0.3](evidence-v0.3/README.md) | Bundled schemas for files saved with a pull request. |

The [CLI reference](../../../../docs/guide/cli.md) lists the checks for
a run. [Change a skill](../../../../docs/guide/change-a-skill.md) shows
how to supply a different reviewer while keeping the same contract.
