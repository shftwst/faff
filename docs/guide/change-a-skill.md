# Change a skill

Use a [slot](skills.md#factory-defaults) to replace one step in the
factory. To change the model behind an existing reviewer, follow
[choose a reviewer](setup.md#choose-a-reviewer).

## Run one build at a time

Suppose your test environment can support only one build at a time. Preview
the change, write it, then check the effective value.

```sh
faff config set slots.concurrency faffter-noon-concurrency-sequential --dry-run
faff config set slots.concurrency faffter-noon-concurrency-sequential
faff config get slots.concurrency
faff validate-adapters --configured
```

These commands assume the base file has no existing override. To replace a
different explicit value, review it first and add `--force` to both `set`
calls. Use `--local` on writes for a machine-specific choice. Remove the
override with `faff config unset slots.concurrency` in the same file, then
check the effective value again.

For other choices, see [alternative skills](skills.md#alternative-skills).
Keep a record of which checks your team expects. The lights-out preview
requires both adversarial reviewers.

## Bring your own reviewer

A producer returns a named block of JSON. The consumer checks the block with
`faff contract`. For example, a reviewer can return this finding on `APP-42`.

```faff-contract:review-verdict
{
  "signal": "fail",
  "findings": [{
    "location": "export.test.js",
    "location_present": true,
    "action": "Test zero matches.",
    "action_present": true
  }]
}
```

1. Run `faff contract review-verdict --describe` to see the accepted fields.
2. Save the JSON alone as `review.json` and run
   `faff contract review-verdict --in review.json`. The example is valid
   (`conformant: true`) and still calls for a fix (`signal: fail`).
3. If your tool only emits prose, use the `faffter-dark-authoring-adaptors`
   skill to wrap it. Map ambiguous output to `needs-human`. A provider outage has a
   separate signal, `unavailable`.
4. Set `slots.review` to the installed skill name. Run
   `faff validate-adapters --configured` and read any warnings. A skill faff
   cannot locate gets a warning and skips the structural check. Try the
   reviewer on an interactive ticket before relying on its verdict.

The equivalent contracts for specs, spec review and delivery are
`spec-readiness`, `spec-review-verdict` and `delivery-outcome`.
Run `faff contract --describe` to list all contracts. See the
[CLI reference](cli.md) for validation commands.
