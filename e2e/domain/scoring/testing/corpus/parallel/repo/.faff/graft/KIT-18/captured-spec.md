# KIT-18: Expose a retry availability predicate

> Spec: faffter-noon-spec · 2026-12-12 · autonomous · claude-code/unknown · faff 0.47.1 · confidence: high. Full spec on Linear KIT-18.

## WHY — Problem and scope

Callers of `retry.js` can normalize a retry count with `normalizeRetries(count)` but have no direct way to ask "are any retries left?". Each caller would have to repeat the normalize-then-compare logic, and a caller that compared the raw count could drift from the normalization rules. This change exports `hasRetries(count)` from `retry.js`. It answers that question by reusing `normalizeRetries`, so the predicate always follows the same rules as the normalized counter.

**The predicate delegates to the scalar normalizer.** `hasRetries` must call `normalizeRetries` and not duplicate its clamping, so a later change to normalization also changes the predicate.

Out of scope:

- A batch predicate over arrays, such as a `hasRetries` for `normalizeRetryBatch`. Could be added later next to `normalizeRetryBatch` in `retry.js`.
- Changes to `normalizeRetries` or `normalizeRetryBatch`. KIT-17 owns the scalar clamp, and the batch parity gap reported by `retry-parity.test.js` belongs to a separate ticket.
- Validating non-integer, non-finite or non-number inputs. `hasRetries` inherits whatever `normalizeRetries` does with them. Input validation could be added to `normalizeRetries` later.
- README, version or changelog edits. Release engineering handles versioning.

## WHAT — Data and interfaces

New named export in `retry.js`:

```
hasRetries(count: number) -> boolean
```

- Returns `true` when `normalizeRetries(count)` is greater than zero.
- Returns `false` otherwise, which covers zero and (after KIT-17) every negative finite integer.
- Always returns a real boolean (`true` or `false`), never the normalized number.

Existing exports `normalizeRetries` and `normalizeRetryBatch` keep their signatures and behaviour.

### Decision: how to compute availability

Options: (a) compare the normalized count, `normalizeRetries(count) > 0`; (b) compare the raw input, `count > 0`. Option (b) gives the same answers for integers today but would silently diverge if normalization rules change, and the issue requires reuse.

**Chosen:** `hasRetries(count)` returns the result of `normalizeRetries(count) > 0`. It lives in `retry.js` beside `normalizeRetries` and is a named ESM export, matching the file's existing style.

### Decision: where the tests go

The scalar test lives in `retry.test.js` (one test today: `normalizeRetries(3) === 3`). `retry-parity.test.js` only emits diagnostics and is not the place for assertions.

**Chosen:** Add the `hasRetries` tests to `retry.test.js`, using the file's existing `node:test` and `node:assert/strict` imports, and import `hasRetries` alongside `normalizeRetries`.

### Decision: dependency on KIT-17

KIT-17 changes `normalizeRetries` to return 0 for negative finite integers and keep zero and positive counts unchanged. It also adds its own regression tests to `retry.test.js`. KIT-17 is queued to build before this issue in the same run.

**Assumes:** KIT-17's clamp is merged to main before this issue is built, so `hasRetries` composes with the clamped `normalizeRetries`. The `> 0` comparison also returns `false` for negatives on the pre-KIT-17 stub, so the predicate's answers do not strictly depend on the clamp. The builder should rebase on main and keep KIT-17's tests in `retry.test.js` intact when adding the new ones.

## HOW — Behaviour

`hasRetries` is a one-line wrapper:

```
function hasRetries(count):
    normalized = normalizeRetries(count)
    return normalized > 0
```

Edge cases:

- `0` normalizes to `0`, so the result is `false`. This is the boundary case and must be tested explicitly.
- Negative inputs such as `-1` and `-3` normalize to `0` after KIT-17, so the result is `false`.
- Positive inputs such as `1` and `3` stay unchanged, so the result is `true`. Include `1` to pin the lower boundary.

Risks: a merge conflict in `retry.test.js` if KIT-17's tests and these tests are written against different bases. Rebasing on main after KIT-17 merges avoids it.

## Scenarios

```
Given retry.js exports hasRetries
When hasRetries is called with -1, -3 and 0
Then each call returns the boolean false
```

```
Given retry.js exports hasRetries
When hasRetries is called with 1 and 3
Then each call returns the boolean true
```

## DONE — Definition of Done

- [ ] [ac-1] `retry.js` exports a named function `hasRetries`.
- [ ] [ac-2] `hasRetries(count)` computes its result by calling `normalizeRetries(count)` and comparing the result with `> 0`, with no duplicated clamping logic (checked by reading the diff of `retry.js`).
- [ ] [ac-3] `hasRetries(-1)` and `hasRetries(-3)` each return `false` (strict boolean).
- [ ] [ac-4] `hasRetries(0)` returns `false` (strict boolean).
- [ ] [ac-5] `hasRetries(1)` and `hasRetries(3)` each return `true` (strict boolean).
- [ ] [ac-6] `retry.test.js` contains tests for a negative, a zero and a positive input to `hasRetries`, asserting with `assert.equal` or `assert.strictEqual` against `true` or `false`.
- [ ] [ac-7] `npm test` passes, including the existing `normalizeRetries(3) === 3` test and KIT-17's regression tests.
- [ ] [ac-8] `normalizeRetries`, `normalizeRetryBatch`, `retry-parity.test.js`, `README.md` and `package.json` are unchanged by this issue's diff.

## Open Questions / Assumptions

- **Assumes:** KIT-17's clamp is merged to main before this issue is built (see "Decision: dependency on KIT-17").

No open questions.

```faff-contract:spec-readiness
{"confidence":"high","decisions":[{"marker":"chosen"},{"marker":"chosen"},{"marker":"assumes"}],"self_review":[{"severity":"minor","disposition":"fixed","disposition_rationale":"ac-2 now names how the delegation is checked (reading the retry.js diff)."},{"severity":"minor","disposition":"refuted","disposition_rationale":"Repeating the KIT-17 Assumes marker in the Open Questions / Assumptions section is required by the contract collection rule; the decisions array lists the decision once."},{"severity":"minor","disposition":"refuted","disposition_rationale":"Explore claims verified: retry.js normalizeRetries is a pass-through stub, retry.test.js has one test, retry-parity.test.js only emits diagnostics, no AGENTS.md exists."}]}
```

confidence: high
build-tier: standard
admissibility: admissible
spec-review: approve
