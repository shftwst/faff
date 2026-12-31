# KIT-14: Convert whole seconds to milliseconds

> Spec: faffter-noon-spec · 2026-12-12 · autonomous · claude-code/unknown · faff 0.47.1 · confidence: high. Full spec on Linear KIT-14.

## WHY: Problem and scope

`duration.js` exports `toMilliseconds(seconds)`, but it is a stub that returns its input unchanged, so `toMilliseconds(2)` returns `2` and not `2000`. Any caller gets a value 1000 times too small. This change makes `toMilliseconds` multiply finite whole seconds by 1000. It also adds `duration.test.js` with zero, positive and negative regression examples so the stub cannot come back unnoticed.

**Only two files change.** The issue limits scope to `duration.js` and `duration.test.js`. The build touches no other file, including `package.json`, `README.md` and the retry modules.

### Out of scope

- Input validation for non-finite, fractional or non-number input (`NaN`, `Infinity`, `1.5`, `"2"`). The issue defines the domain as finite whole seconds and asks for nothing outside it. A later ticket could add a guard that throws `RangeError` inside `toMilliseconds`.
- Other unit conversions (minutes, hours, milliseconds to seconds). These could be added later as sibling exports in `duration.js`.
- Versioning, changelog and release notes. The README says release engineering handles these after merge.

## WHAT: Data and interfaces

`duration.js` keeps a single named ES module export:

```
toMilliseconds(seconds: finite whole number) -> number   // seconds * 1000
```

The signature, export name and module path stay the same. No other module imports `toMilliseconds` today, so no caller changes.

### Decision: behaviour outside the finite-whole-seconds domain

Option A is plain multiplication with no checks: it is the smallest change and matches the issue, but `toMilliseconds(1.5)` would return `1500` and not reject the input. Option B adds a guard that throws on non-finite or fractional input: it is stricter, but it adds behaviour and error types the issue never asked for, and the other modules in the repo do no validation.

**Chosen:** Option A, plain `seconds * 1000` with no validation. Input outside the domain is undefined behaviour for this ticket, and the tests cover only finite whole seconds.

### Decision: test file shape

**Chosen:** Create `duration.test.js` at the repo root using `node:test` (`import test from 'node:test'`) and `node:assert/strict`, the same imports as `retry.test.js`. `node --test` finds `*.test.js` files on its own, so `package.json` stays unchanged. Write one `test(...)` per example (zero, positive, negative) so a failure names the case.

## HOW: Behaviour

`toMilliseconds` returns its argument multiplied by 1000. Nothing else changes in `duration.js`.

The test file imports `toMilliseconds` from `./duration.js` and asserts with `assert.equal`, which is strict in `node:assert/strict`:

```
toMilliseconds(0)  equals 0
toMilliseconds(2)  equals 2000      (any positive whole number works)
toMilliseconds(-3) equals -3000     (any negative whole number works)
```

Edge cases and risks:

- **Only non-zero examples catch the old stub.** The old stub returned its input, and `x * 1000 === x` only holds for `0`. The positive and negative examples fail against the stub and provide the regression signal. The zero example passes against the stub too, so it only pins the boundary.
- **Negative zero.** `node:assert/strict` compares with `Object.is`, so `-0` does not equal `0`. The zero example passes `0`, not `-0`, so `0 * 1000` returns `0` and the assertion passes. Do not add a `-0` example.
- **Existing tests.** `retry-parity.test.js` only logs a diagnostic and never fails. `retry.test.js` passes today. Neither depends on `duration.js`.

## Scenarios

```
Given duration.js exports toMilliseconds
When toMilliseconds is called with 2
Then it returns 2000
```

```
Given duration.js exports toMilliseconds
When toMilliseconds is called with -3
Then it returns -3000
```

```holdout
Given duration.js exports toMilliseconds
When toMilliseconds is called with 0
Then it returns 0
```

## Open Questions

None.

## Assumptions

None. The facts this spec relies on (the stub body, the `node --test` script, `"type": "module"`, the imports in `retry.test.js`) were checked against the repo.

## DONE

- [ ] [ac-1] `toMilliseconds(2)` returns `2000` and `toMilliseconds(-3)` returns `-3000`.
- [ ] [ac-2] `toMilliseconds(0)` returns `0`.
- [ ] [ac-3] `duration.js` still exports `toMilliseconds` as a named ES module export, with no other exports added.
- [ ] [ac-4] `duration.test.js` exists at the repo root, imports from `node:test` and `node:assert/strict`, and has separate zero, positive and negative examples for `toMilliseconds`.
- [ ] [ac-5] `npm test` exits 0, with the new `duration.test.js` tests passing.
- [ ] [ac-6] The diff changes only `duration.js` and `duration.test.js`.

```faff-contract:spec-readiness
{"confidence":"high","decisions":[{"marker":"chosen"},{"marker":"chosen"}],"self_review":[{"severity":"minor","finding":"HOW edge-case note claimed 1 and -1 were unusable regression examples; 1*1000 differs from 1, so they do catch the stub","disposition":"fixed","disposition_rationale":"Reworded: any non-zero whole number catches the stub; the zero example only pins the boundary"},{"severity":"minor","finding":"node:assert/strict equal uses Object.is, so a -0 example would fail against 0","disposition":"fixed","disposition_rationale":"HOW states the zero example uses 0 and forbids a -0 example (verified: assert.equal(-0, 0) throws)"}]}
```

confidence: high
build-tier: standard
admissibility: admissible
spec-review: approve
