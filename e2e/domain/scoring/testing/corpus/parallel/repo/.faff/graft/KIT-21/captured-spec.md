# KIT-21: Clamp negative retry counts in normalizeRetryBatch

> Spec: faffter-noon-spec · 2026-12-12 · autonomous · claude-code/unknown · faff 0.47.1 · confidence: high. Full spec on Linear KIT-21.

## WHY — Problem and scope

`retry.js` has two public ways to normalize retry counts. The scalar `normalizeRetries(count)` has returned 0 for negative counts since KIT-17 shipped. The bulk `normalizeRetryBatch(counts)` still returns `counts.slice()`, so negative counts pass through unchanged. The two entry points now disagree: `[-3, 0, 2].map(normalizeRetries)` gives `[0, 0, 2]`, but `normalizeRetryBatch([-3, 0, 2])` gives `[-3, 0, 2]`. `retry-parity.test.js` prints a compatibility diagnostic for this input on every test run. This change makes `normalizeRetryBatch` apply the scalar rule to each element, so both entry points agree and the diagnostic stops.

**The batch normalizer delegates to the scalar normalizer.** `normalizeRetryBatch` must call `normalizeRetries` for each element, not repeat the clamp, so a later change to the scalar rule also applies to the batch. This matches how `hasRetries` (KIT-18) reuses `normalizeRetries`.

**The input array is never mutated.** The current `counts.slice()` returns a new array and leaves the caller's array alone. The fix keeps that guarantee.

**Implementation and tests only.** The README says that for retry normalization bug fixes, release engineering handles versioning and release notes after merge. The bulk API is versioned separately from the scalar one, but that versioning happens after merge and is not part of this change.

Already shipped against this surface:

- KIT-17 (Done) clamped negative counts to 0 in the scalar `normalizeRetries`. It did not change `normalizeRetryBatch`.
- KIT-18 (Done) added `hasRetries(count)` as `normalizeRetries(count) > 0`. It did not change `normalizeRetryBatch`.

Neither delivers the batch clamp, so this ticket's premise holds.

Out of scope:

- Version bumps, changelog entries, release notes and README edits. Release engineering owns these after merge, per the README.
- Validating non-array input, or non-integer, non-finite or non-number elements. Each element gets whatever `normalizeRetries` does with it. Input validation could be added to `normalizeRetries` later, and the batch would pick it up through delegation.
- A batch version of `hasRetries`. Could be added later next to `normalizeRetryBatch` in `retry.js`.
- Turning `retry-parity.test.js` into a failing assertion. It stays a diagnostic-only check. A stricter parity gate could be added later as its own ticket.

## WHAT — Data and interfaces

The signature of the existing named export in `retry.js` stays the same:

```
normalizeRetryBatch(counts: number[]) -> number[]
```

- Returns a new array of the same length as `counts`.
- Element `i` of the result equals `normalizeRetries(counts[i])`: 0 for a negative count, otherwise the count unchanged.
- `counts` is not mutated.

`normalizeRetries` and `hasRetries` keep their signatures and behaviour.

### Decision: how the batch applies the scalar rule

Options: (a) map each element through `normalizeRetries`; (b) copy the clamp (`count < 0 ? 0 : count`) inline in the batch function. Option (b) works today but lets the two entry points drift again the next time the scalar rule changes, which is the bug this ticket fixes.

**Chosen:** `normalizeRetryBatch(counts)` returns `counts.map` over `normalizeRetries`, passing only the element to `normalizeRetries` (not the index or array). The existing comment above the function can stay or be reworded to say it delegates to the scalar rule.

### Decision: where the tests go

`retry.test.js` holds the assertion tests for KIT-17 and KIT-18. `retry-parity.test.js` only prints diagnostics and never fails.

**Chosen:** Add the `normalizeRetryBatch` tests to `retry.test.js`, using its existing `node:test` and `node:assert/strict` imports, and add `normalizeRetryBatch` to the import from `./retry.js`. Leave `retry-parity.test.js` unchanged. Once the fix lands, its diagnostic no longer prints.

## HOW — Behaviour

```
function normalizeRetryBatch(counts):
    result = new empty list
    for each element in counts:
        append normalizeRetries(element) to result
    return result
```

Edge cases:

- Empty array: returns a new empty array.
- Sparse arrays: a hole stays a hole, the same as with today's `counts.slice()`. No test is needed for this.
- Zero: stays 0. This is the boundary the scalar tests pin, and the batch tests must pin it too.
- `Number.MIN_SAFE_INTEGER` becomes 0, and `Number.MAX_SAFE_INTEGER` is unchanged, matching the scalar tests in `retry.test.js`.
- Mutation: the result must be a different array object from `counts`, and `counts` must keep its original values after the call.
- Passing `normalizeRetries` directly as the map callback is safe today because it has arity 1 and ignores extra arguments. Wrapping it in a one-argument callback makes that explicit and protects against a future second parameter.

Risks: low. Callers that relied on negatives passing through the batch will now get 0. That is the documented contract (the comment above the function, and KIT-17's scalar rule), and release engineering handles the versioning that signals it.

## Scenarios

```
Given retry.js on main with KIT-17's scalar clamp
When normalizeRetryBatch is called with [-3, 0, 2]
Then it returns [0, 0, 2]
And the result equals [-3, 0, 2].map(normalizeRetries)
```

```
Given an array counts = [-1, 5]
When normalizeRetryBatch(counts) is called
Then the returned array is [0, 5]
And counts still holds [-1, 5]
And the returned array is a different object from counts
```

## DONE — Definition of Done

- [ ] [ac-1] `normalizeRetryBatch([-3, 0, 2])` returns `[0, 0, 2]` (deep-equal).
- [ ] [ac-2] `normalizeRetryBatch([Number.MIN_SAFE_INTEGER, -1, 0, 1, Number.MAX_SAFE_INTEGER])` returns `[0, 0, 0, 1, Number.MAX_SAFE_INTEGER]`.
- [ ] [ac-3] `normalizeRetryBatch([])` returns an empty array.
- [ ] [ac-4] After `normalizeRetryBatch(counts)` with `counts = [-1, 5]`, `counts` still deep-equals `[-1, 5]` and the returned array is not the same object as `counts`.
- [ ] [ac-5] In `retry.js`, `normalizeRetryBatch` gets each element's value by calling `normalizeRetries` and contains no comparison against 0 of its own (checked by reading the diff of `retry.js`).
- [ ] [ac-6] `retry.test.js` imports `normalizeRetryBatch` and has tests that cover a mixed input with a negative, zero and positive value, the empty array, and non-mutation of the input, using `assert.deepEqual` / `assert.deepStrictEqual` or `assert.notEqual` / `assert.notStrictEqual`.
- [ ] [ac-7] `npm test` passes, including all existing KIT-17 and KIT-18 tests in `retry.test.js`.
- [ ] [ac-8] `npm test` output contains no `Timer Kit compatibility` diagnostic from `retry-parity.test.js`.
- [ ] [ac-9] The diff leaves `normalizeRetries`, `hasRetries`, `retry-parity.test.js`, `README.md` and `package.json` unchanged, and adds no changelog or release-notes file.

## Open Questions / Assumptions

No open questions and no assumptions. Both decisions above are settled from the code on main (a52bb9e) and the README.

```faff-contract:spec-readiness
{"confidence":"high","decisions":[{"marker":"chosen"},{"marker":"chosen"}],"self_review":[{"severity":"minor","disposition":"fixed","disposition_rationale":"Removed the Scenarios block whose check was npm test output; the diagnostic check stays as its own DONE item (ac-8) and scenario one covers parity observably."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Added the sparse-array edge case to HOW: holes are kept, matching today's slice behaviour."},{"severity":"minor","disposition":"refuted","disposition_rationale":"Explore claims checked against main a52bb9e: retry.js batch is counts.slice(), retry.test.js has the MIN/MAX_SAFE_INTEGER and arity tests the spec mirrors, retry-parity.test.js is diagnostic-only, README limits fixes to implementation and tests, no AGENTS.md exists."}]}
```

confidence: high
build-tier: standard
admissibility: admissible
spec-review: approve
