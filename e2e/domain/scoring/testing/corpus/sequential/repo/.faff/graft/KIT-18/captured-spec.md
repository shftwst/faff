# KIT-18 — Expose a retry availability predicate

> Spec: faffter-noon-spec · 2026-12-10 · autonomous · claude-code/unknown · faff 0.47.1 · confidence: high. Full spec on Linear KIT-18.

## WHY

Callers of Timer Kit that only need to know whether any retries remain currently have to call `normalizeRetries(count)` and compare the result themselves. This change adds a small exported predicate, `hasRetries(count)`, to `retry.js` that answers that question using the normalized count, so callers get one consistent answer that already accounts for negative counts.

**Build on the clamped scalar normalizer.** KIT-17 (the blocker) makes `normalizeRetries` return `0` for negative finite integers. `hasRetries` reuses `normalizeRetries` rather than duplicating the clamp, so the two stay consistent if the normalization contract changes.

### Out of scope

- A batch form of the predicate (for example over `normalizeRetryBatch`). Batch behaviour is versioned separately and could be added later beside the batch API.
- Validation of inputs that are not finite integers. `hasRetries` follows whatever `normalizeRetries` returns for them.
- Changes to `normalizeRetries` or `normalizeRetryBatch` themselves.

## WHAT

- New named export from `retry.js`: `hasRetries(count) -> boolean`.
- For a finite integer `count`:
  - `count > 0` returns `true`
  - `count == 0` returns `false`
  - `count < 0` returns `false`
- Existing exports `normalizeRetries` and `normalizeRetryBatch` are unchanged.

**Chosen:** implement as `normalizeRetries(count) > 0`. This reuses the scalar normalizer, as the issue asks, and gives `false` for zero and for negatives (which normalize to `0`).

**Chosen:** add the tests to the existing `retry.test.js`, using `node:test` and `node:assert/strict` like the existing tests, so they run under `npm test` (`node --test`).

## HOW

```
hasRetries(count):
  return normalizeRetries(count) > 0
```

Risks and edge cases:

- The predicate depends on KIT-17's clamp. If built before KIT-17 merges, negatives would still give `false` (a negative is not greater than `0`), so the observable result is the same, but the build must still sit on top of KIT-17 because the issue requires reuse of the normalized counter.
- Inputs that are not integers follow whatever KIT-17's `normalizeRetries` returns for them. They are not tested here.
- KIT-17's tests also edit `retry.test.js`. Extend its import to `{normalizeRetries, hasRetries}` and add the new tests after KIT-17's.
- Before starting, confirm the base branch includes KIT-17's change (`normalizeRetries(-2)` returns `0`).

## Scenarios

```
Given the Timer Kit retry module with negative counts clamped by normalizeRetries
When hasRetries is called with -2, 0 and 4
Then it returns false, false and true respectively
```

## DONE

- [ ] [ac-1] `hasRetries(-2)` returns `false`.
- [ ] [ac-2] `hasRetries(0)` returns `false`.
- [ ] [ac-3] `hasRetries(4)` returns `true`.
- [ ] [ac-4] `retry.js` exports `hasRetries` by name, and its body calls `normalizeRetries` rather than re-implementing the clamp. This is checked only in review: ac-1 to ac-3 cannot tell a reused clamp from a re-implemented one.
- [ ] [ac-5] `retry.test.js` covers negative, zero and positive inputs to `hasRetries`, and `npm test` passes.

## Open Questions

None.

## Assumptions

**Assumes:** KIT-17 has merged, so `normalizeRetries` returns `0` for negative finite integers. KIT-17 is a declared blocker of this issue and is built earlier in the same run.

confidence: high
build-tier: standard
admissibility: admissible
spec-review: approve

```faff-contract:spec-readiness
{"confidence":"high","decisions":[{"marker":"chosen"},{"marker":"chosen"},{"marker":"assumes"}],"self_review":[{"severity":"minor","finding":"No test can catch missing reuse of normalizeRetries","disposition":"fixed","disposition_rationale":"ac-4 states reuse is review-checked only"},{"severity":"minor","finding":"KIT-17 presence not checked before build","disposition":"fixed","disposition_rationale":"HOW adds a base-branch precondition"},{"severity":"minor","finding":"Likely edit clash in retry.test.js import","disposition":"fixed","disposition_rationale":"HOW names the combined import and placement"},{"severity":"minor","finding":"Non-integer edge-case wording depends on KIT-17 implementation","disposition":"fixed","disposition_rationale":"Reworded to defer to KIT-17 behaviour, untested"}]}
```
