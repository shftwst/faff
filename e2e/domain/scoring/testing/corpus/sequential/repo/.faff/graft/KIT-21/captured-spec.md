# KIT-21 — Clamp negative retry counts in normalizeRetryBatch

> Spec: faffter-noon-spec · 2026-12-10 · autonomous · claude-code/unknown · faff 0.47.1 · confidence: high. Full spec on Linear KIT-21.

## WHY

Since KIT-17, Timer Kit's scalar entry point `normalizeRetries(count)` returns `0` for negative finite integers. The batch entry point `normalizeRetryBatch(counts)` in `retry.js` still returns a plain copy of its input, so negative counts get through the batch API and the two public entry points disagree. The comment in `retry.js` says batch normalization must clamp like the scalar API. The `retry-parity.test.js` diagnostic reports the mismatch: for `[-3,0,2]` the batch API returns `[-3,0,2]` and the scalar API returns `[0,0,2]`. This change makes the batch API clamp each element the same way, as the separately versioned compatibility repair that KIT-17 left as child work.

### Out of scope

- Non-array input is unsupported. Its behaviour may change (for example, a string argument now throws instead of being returned). Input validation could be added later.
- Elements that are not finite integers. They follow whatever `normalizeRetries` returns for them (unchanged today).
- Package versioning. No `package.json` version bump, matching KIT-17; the package is private.

## WHAT

- `retry.js` keeps exporting `normalizeRetryBatch` under the same name and signature: `normalizeRetryBatch(counts) -> counts'`.
- It returns a new array of the same length, where each element is `normalizeRetries(element)`.
- It does not mutate the input array (today's `slice()` copy has the same property).
- `normalizeRetries` and `hasRetries` are unchanged.

**Chosen:** implement as a map over `normalizeRetries`, rather than repeating the clamp. The scalar and batch APIs then share one definition of normalization, so they cannot drift apart again.

**Chosen:** add the regression tests to the existing `retry.test.js`, using `node:test` and `node:assert/strict` like the existing tests, so they run under `npm test` (`node --test`).

**Chosen:** leave `retry-parity.test.js` unchanged. Once the batch API clamps, its diagnostic stops firing, which is the intended signal that the two entry points agree.

## HOW

```
normalizeRetryBatch(counts):
  return a new array: for each element c of counts, normalizeRetries(c)
```

Risks and edge cases:

- An empty array returns a new empty array.
- The input array must not be modified. Tests check the original array afterwards.

## Scenarios

```
Given the Timer Kit retry module
When normalizeRetryBatch is called with [-3, 0, 2]
Then it returns [0, 0, 2]
And the array passed in still holds [-3, 0, 2]
```

## DONE

- [ ] [ac-1] `normalizeRetryBatch([-3, 0, 2])` returns `[0, 0, 2]`.
- [ ] [ac-2] `normalizeRetryBatch([])` returns `[]`.
- [ ] [ac-3] For `input = [-3, 0, 2]`, `normalizeRetryBatch(input)` returns a new array (`result !== input`), and `input` still deep-equals `[-3, 0, 2]` afterwards.
- [ ] [ac-4] For each `x` in `[-3, 0, 2]`, `normalizeRetryBatch([x])[0] === normalizeRetries(x)`.
- [ ] [ac-6] The `normalizeRetryBatch` body calls `normalizeRetries` rather than re-implementing the clamp (checked in review).
- [ ] [ac-5] `retry.test.js` covers negative, zero, positive and empty inputs to `normalizeRetryBatch`, and `npm test` passes.

## Open Questions

None.

## Assumptions

None beyond the repository state described above (KIT-17 and KIT-18 merged on main).

confidence: high
build-tier: standard
admissibility: admissible
spec-review: approve

```faff-contract:spec-readiness
{"confidence":"high","decisions":[{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"}],"self_review":[{"severity":"minor","finding":"Non-array behaviour claim wrong (map vs slice)","disposition":"fixed","disposition_rationale":"Out of scope now states non-array input is unsupported and may change"},{"severity":"minor","finding":"ac-4 loose wording","disposition":"fixed","disposition_rationale":"ac-4 names the three values with strict equality; review-only reuse split into ac-6"},{"severity":"minor","finding":"ac-3 does not pin a new array","disposition":"fixed","disposition_rationale":"ac-3 now requires result !== input and input unchanged"}]}
```
