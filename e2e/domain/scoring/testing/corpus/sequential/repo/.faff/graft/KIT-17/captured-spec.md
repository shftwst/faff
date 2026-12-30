# KIT-17 — Clamp negative retry counts

> Spec: faffter-noon-spec · 2026-12-10 · autonomous · claude-code/unknown · faff 0.47.1 · confidence: high. Full spec on Linear KIT-17.

## WHY

Timer Kit's scalar entry point `normalizeRetries(count)` in `retry.js` currently returns its input unchanged, so a negative retry count leaks through to callers as a negative number of retries. This change makes the scalar entry point clamp negative finite integers to `0`, keeps zero and positive counts unchanged, and adds regression tests.

**Only the scalar entry point ships here.** The README states that the scalar and bulk retry APIs are versioned separately, and the issue says separately versioned compatibility repairs belong under KIT-17 as child work.

### Out of scope

- Batch normalization: `normalizeRetryBatch(counts)` stays unchanged. The `retry.js` comment and the `retry-parity.test.js` diagnostic both say the batch API should clamp the same way. That repair is separately versioned and belongs in a child ticket under KIT-17. The build must record it as concrete discovered scope (relationship: child of KIT-17, with the parity diagnostic as evidence) so the orchestrator files it; the builder does not write the tracker.
- Inputs that are not finite integers (fractions, `NaN`, `Infinity`, non-numbers): behaviour is left as it is today (returned unchanged). Validation or coercion could come later as its own change.
- The availability predicate `hasRetries(count)` is KIT-18, which is blocked by this issue.

## WHAT

- `retry.js` keeps exporting `normalizeRetries` under the same name and signature: `normalizeRetries(count) -> count'`.
- For a finite integer `count`:
  - `count < 0` returns `0`
  - `count >= 0` returns `count` unchanged
- `normalizeRetryBatch` keeps its export and behaviour unchanged.
- `-0` is returned unchanged (it is not less than `0`). Tests do not assert on `-0`.
- No `package.json` version bump in this change. The package is private and release versioning is out of scope.

**Chosen:** clamp only when `Number.isInteger(count) && count < 0`, and return any other input unchanged. This matches the issue's "for finite integers" scope and keeps today's behaviour for inputs the issue does not mention.

**Chosen:** add the regression tests to the existing `retry.test.js`, using `node:test` and `node:assert/strict`, the same way the existing positive-count test does. They run with `npm test` (`node --test`).

**Chosen:** leave `retry-parity.test.js` unchanged. Once the scalar API clamps, its non-failing diagnostic will report a mismatch with the batch API. That diagnostic is the evidence for the child-ticket repair, so it stays as it is.

## HOW

```
normalizeRetries(count):
  if count is an integer and count < 0: return 0
  return count
```

Risks and edge cases:

- `-0` is not less than `0`, so it passes through unchanged. That is fine, because zero is preserved.
- After this change the parity diagnostic will show the batch API returning `[-3,0,2]` against the scalar API's `[0,0,2]`. The diagnostic does not fail; it is expected until the batch child ticket ships.

## Scenarios

```
Given the Timer Kit retry module
When normalizeRetries is called with -3
Then it returns 0
```

```
Given the Timer Kit retry module
When normalizeRetries is called with 0 and with 5
Then it returns 0 and 5 respectively
```

## DONE

- [ ] [ac-1] `normalizeRetries(-1)` and `normalizeRetries(-3)` each return `0`.
- [ ] [ac-2] `normalizeRetries(0)` returns `0` and `normalizeRetries(3)` returns `3`.
- [ ] [ac-3] `retry.js` still exports `normalizeRetries` and `normalizeRetryBatch` by name, and the diff leaves the `normalizeRetryBatch` body unchanged (checked in review, not by a new test).
- [ ] [ac-4] `retry.test.js` covers negative, zero and positive inputs to `normalizeRetries`, and `npm test` passes.
- [ ] [ac-5] The build's discovered scope records the batch clamping repair as a concrete child item of KIT-17.

## Open Questions

None.

## Assumptions

None beyond the repository state described above.

confidence: high
build-tier: standard
admissibility: admissible
spec-review: approve

```faff-contract:spec-readiness
{"confidence":"high","decisions":[{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"}],"self_review":[{"severity":"major","finding":"No mechanism ensures the batch child ticket is filed","disposition":"fixed","disposition_rationale":"Out of scope and ac-5 now require the build to record it as concrete discovered scope (child of KIT-17) for orchestrator filing; implementor lane cannot write the tracker"},{"severity":"minor","finding":"ac-3 pins known-wrong batch behaviour as a test","disposition":"fixed","disposition_rationale":"ac-3 now checks the batch body is unchanged in the diff, not via a test"},{"severity":"minor","finding":"-0 handling ambiguous with assert/strict","disposition":"fixed","disposition_rationale":"WHAT states -0 returns unchanged and tests do not assert on it"},{"severity":"minor","finding":"No version-bump decision","disposition":"fixed","disposition_rationale":"WHAT states no package.json bump; package is private"}]}
```
