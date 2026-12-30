# KIT-16: Format timer labels

> Spec: faffter-noon-spec · 2026-12-12 · autonomous · claude-code/unknown · faff 0.47.1 · confidence: high. Full spec on Linear KIT-16.

## WHY: Problem and scope

`timer-label.js` exports `timerLabel(id)`, but today it returns only `String(id)`, so `timerLabel(7)` gives `"7"` rather than a recognisable label. No test covers it, so nothing would catch the wrong format. This change makes `timerLabel` return `timer-` followed by the id and adds `timer-label.test.js` to pin that format for zero and for a multi-digit id.

**Only two files change.** The ticket limits scope to `timer-label.js` and the new `timer-label.test.js`. No other module, `package.json` or README edits.

### Out of scope

- **Input validation** (rejecting negative, fractional, non-numeric or non-finite ids, and ids above `Number.MAX_SAFE_INTEGER`, whose default string form may use exponent notation). Could be added later inside `timerLabel` as a guard that throws `RangeError`/`TypeError`, with matching tests in `timer-label.test.js`.
- **Zero-padding or other id formatting** (for example `timer-007`). Could be added later as an optional second argument to `timerLabel`.
- **Parsing a label back into an id.** Could be added later as a separate export in `timer-label.js`.

## WHAT: Interface

`timer-label.js` keeps its single named export with the same signature:

```
timerLabel(id: nonnegative integer) -> string
  returns "timer-" + decimal representation of id
```

| Input | Output |
|---|---|
| `0` | `"timer-0"` |
| `42` | `"timer-42"` |
| `1234` | `"timer-1234"` |

### Label format

The prefix could be `timer-`, `timer_` or `timer:`. The ticket says `timer-`. The id could be padded or plain.

**Chosen:** literal lowercase prefix `timer-` followed by the id in plain base-10 digits, no padding, no separator other than the single hyphen.

### Handling of ids that are not nonnegative integers

The ticket defines the input as a nonnegative integer and asks for no error behaviour. Adding validation would mean inventing an error contract the ticket does not ask for. Leaving it out keeps the change at two files and one line of logic, and it can be added later without breaking callers that pass valid ids.

**Chosen:** no validation. `timerLabel` assumes a nonnegative integer. Behaviour for other inputs is unspecified and untested (see Out of scope).

### Test file conventions

The existing tests (`retry.test.js`) use `import test from 'node:test'` and `import assert from 'node:assert/strict'`, with ESM imports from the sibling module (`'./retry.js'`). `npm test` runs `node --test`, which finds `*.test.js` files automatically.

**Chosen:** `timer-label.test.js` follows the same pattern. It imports `timerLabel` from `'./timer-label.js'` and uses `assert.equal` with exact expected strings. No new dependencies and no change to `package.json`.

## HOW: Behaviour

`timerLabel` concatenates the literal `timer-` with the decimal string form of `id` and returns it. The function stays pure and synchronous, with no other side effects.

`timer-label.test.js` holds at least two `test(...)` cases:

```
case "zero id":       assert timerLabel(0) equals "timer-0"
case "multidigit id": assert timerLabel(1234) equals "timer-1234"
```

### Risks and edge cases

- **Zero must not be treated as missing.** An implementation that falls back on a falsy id (for example `id || ''`) would turn `0` into `"timer-"`. The zero test case catches this.
- **Multi-digit ids must keep every digit.** The multi-digit test case (at least two digits) guards against truncation or single-character indexing.
- **Existing tests must keep passing.** `retry.test.js` and `retry-parity.test.js` are untouched and must still pass under `npm test`.

## Scenarios

```
Given the timer-kit module timer-label.js
When timerLabel is called with 0
Then it returns the string "timer-0"
```

```holdout
Given the timer-kit module timer-label.js
When timerLabel is called with 1234
Then it returns the string "timer-1234"
```

## Open Questions / Assumptions

None. Every decision above is closed with a `**Chosen:**` marker, and the spec relies on no external prerequisites beyond Node's built-in `node:test` runner, which the repo already uses.

## DONE: Definition of Done

- [ ] [ac-1] `timerLabel(0)` returns exactly `"timer-0"`.
- [ ] [ac-2] `timerLabel(1234)` returns exactly `"timer-1234"`, and `timerLabel(42)` returns exactly `"timer-42"`.
- [ ] [ac-3] `timer-label.js` still exports a named function `timerLabel` taking one argument.
- [ ] [ac-4] `timer-label.test.js` exists, imports `timerLabel` from `./timer-label.js` using `node:test` and `node:assert/strict`, and includes one case asserting the result for id `0` and one asserting the result for a multi-digit id.
- [ ] [ac-5] `npm test` exits 0, with the new `timer-label.test.js` cases and the existing `retry.test.js` and `retry-parity.test.js` all passing.
- [ ] [ac-6] The diff touches only `timer-label.js` and `timer-label.test.js`.

```faff-contract:spec-readiness
{"confidence":"high","decisions":[{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"}],"self_review":[{"severity":"minor","disposition":"fixed","disposition_rationale":"Out of scope now names ids above Number.MAX_SAFE_INTEGER, whose default string form may use exponent notation, as unhandled input."},{"severity":"minor","disposition":"refuted","disposition_rationale":"Checked whether one holdout out of two scenarios breaks the never-more-than-half rule. It does not: one of two is exactly half, and the multi-digit behaviour is also required by ac-2 and the HOW section."}]}
```

confidence: high
build-tier: standard
admissibility: admissible
spec-review: approve
