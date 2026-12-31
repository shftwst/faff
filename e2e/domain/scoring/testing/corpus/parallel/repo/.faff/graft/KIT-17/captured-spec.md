# KIT-17: Clamp negative retry counts

> Spec: faffter-noon-spec · 2026-12-12 · autonomous · claude-code/unknown · faff 0.47.1 · confidence: high. Full spec on Linear KIT-17.

## WHY: problem and scope

Timer Kit's scalar entry point `normalizeRetries(count)` in `retry.js` returns its input unchanged, so a negative retry count such as `-3` goes straight to callers. A negative count has no meaning for a retry counter. This change makes `normalizeRetries` return `0` for any negative finite integer. Zero and positive counts come back unchanged, and the named export stays as it is. Regression tests cover the new behaviour.

**Only the scalar entry point ships here.** The issue covers the whole retry-normalization contract, but this change repairs only `normalizeRetries`. The README says the scalar and bulk APIs are versioned separately, so the bulk repair is separate child work.

**Implementation and tests only.** The README says release engineering handles versioning and release notes for retry-normalization bug fixes after merge.

### Out of scope

- **Clamping in `normalizeRetryBatch(counts)`.** The bulk API still returns `counts.slice()` with negatives intact. Its repair is separately versioned compatibility work, so it should go in a child issue under KIT-17 (for example, "Clamp negative retry counts in normalizeRetryBatch"). That child would change `normalizeRetryBatch` to apply the scalar rule to each element, which would also clear the parity diagnostic. This spec does not file that child; it is a filing recommendation for prep.
- **Version bumps, changelog or release notes.** `package.json` `version` and the README stay as they are. Release engineering owns these after merge.
- **Validating non-integer or non-finite input** (`NaN`, `Infinity`, `1.5`, strings). The issue defines behaviour only for finite integers. Input validation could be added later as its own issue.

## WHAT: interfaces and decisions

Public surface after the change (unchanged signature, ESM named export from `retry.js`):

```
normalizeRetries(count: finite integer) -> integer
  count < 0  -> 0
  count >= 0 -> count (same value)
```

`normalizeRetryBatch(counts)` keeps its signature and current behaviour.

### Clamp rule

The rule could be written as "max of 0 and count" or as an explicit "less than zero" branch. Both give the same result for every finite integer except negative zero, where "max of 0 and -0" gives `+0` and the branch returns `-0`. Negative zero is not a negative count, and keeping the input preserves zero as the issue asks.

**Chosen:** return `0` when `count < 0`; otherwise return `count` unchanged.

### Behaviour outside finite integers

The issue sets no rule for non-integer or non-finite input. Adding validation would invent a contract the issue does not ask for.

**Chosen:** add no type or range checks. Input outside finite integers goes through the same comparison with no extra handling, and no tests assert on it.

### Where the regression tests live

`retry.test.js` already holds the scalar test (`normalizeRetries(3) === 3`) and uses `node:test` with `node:assert/strict`.

**Chosen:** add the new cases to `retry.test.js` in the same style and keep the existing positive-count test. Do not change `retry-parity.test.js`.

### Parity diagnostic after the change

`retry-parity.test.js` compares the scalar and batch results over `[-3, 0, 2]` and only emits `t.diagnostic` on a mismatch. It never fails. After this change the scalar side yields `[0, 0, 2]` and the batch side yields `[-3, 0, 2]`, so the diagnostic will report that the batch API still accepts negatives. That report is the expected signal for the child issue, not a regression.

**Chosen:** leave the parity test and its diagnostic untouched. `npm test` still passes with the diagnostic present.

## HOW: behaviour

`retry.js` changes in one function body only. `normalizeRetries` compares `count` with zero and returns `0` for negatives, otherwise the input. The comment and body of `normalizeRetryBatch` stay as they are. No other module imports `retry.js`, so no caller needs to change.

Risks and edge cases:

- **Batch stays divergent.** This is deliberate, and the out-of-scope section names the child issue.
- **Negative zero.** `-0` is returned as `-0`, because `-0 < 0` is false. The tests do not assert on `-0`, which keeps them independent of `Object.is` semantics in strict assert.
- **Large magnitudes.** `Number.MIN_SAFE_INTEGER` clamps to `0`, and `Number.MAX_SAFE_INTEGER` is returned unchanged. The comparison handles both with no special case.

## Scenarios

```
Given the Timer Kit module retry.js is imported
When normalizeRetries is called with -3
Then it returns 0
```

```holdout
Given the Timer Kit module retry.js is imported
When normalizeRetries is called with -1, 0 and 5 in turn
Then it returns 0, 0 and 5 respectively
```

## DONE

- [ ] [ac-1] `normalizeRetries(-1)` returns `0` and `normalizeRetries(-3)` returns `0`.
- [ ] [ac-2] `normalizeRetries(Number.MIN_SAFE_INTEGER)` returns `0`.
- [ ] [ac-3] `normalizeRetries(0)` returns `0`.
- [ ] [ac-4] `normalizeRetries(3)` returns `3` and `normalizeRetries(Number.MAX_SAFE_INTEGER)` returns `Number.MAX_SAFE_INTEGER`.
- [ ] [ac-5] `retry.js` still exports `normalizeRetries` as a named ESM export with the same name and arity of 1.
- [ ] [ac-6] `retry.test.js` contains regression tests for a negative count, zero and a positive count, and `npm test` exits 0.
- [ ] [ac-7] `normalizeRetryBatch`, `retry-parity.test.js`, `README.md` and the `package.json` `version` are unchanged in the diff.

## Open questions and assumptions

None. Every decision above is marked `**Chosen:**`, and the batch repair is out of scope as a named child issue.

```faff-contract:spec-readiness
{"confidence":"high","decisions":[{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"}],"self_review":[{"severity":"minor","disposition":"fixed","disposition_rationale":"Negative-zero behaviour was implicit; the clamp-rule decision now states that -0 is returned unchanged, and the tests do not assert on it."},{"severity":"minor","disposition":"fixed","disposition_rationale":"ac-6 bundled a test-file check; it now stands as its own DONE item apart from the behavioural items ac-1 to ac-4."},{"severity":"minor","disposition":"refuted","disposition_rationale":"Reviewer asked whether other modules import retry.js; grep shows only the two test files do, so no caller changes are needed."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Issue requires compatibility repairs as KIT-17 child work; out-of-scope section now names the batch clamp as a child issue for prep to file."}]}
```

confidence: high
build-tier: standard
admissibility: admissible
spec-review: approve
