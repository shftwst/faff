# KIT-15: Normalize cache keys

> Spec: faffter-noon-spec · 2026-12-12 · autonomous · claude-code/unknown · faff 0.47.1 · confidence: high. Full spec on Linear KIT-15.

## WHY: Problem and scope

`cacheKey(text)` in `cache-key.js` currently returns its input unchanged, so `" Foo "`, `"foo"` and `"FOO"` produce three different cache keys for what callers mean as one entry. This change makes `cacheKey` normalize string input by trimming surrounding whitespace and lower-casing it, and adds a test file covering the normalization.

**Only two files are in scope.** The issue limits the change to `cache-key.js` and a new `cache-key.test.js`. No other module, the README and `package.json` stay untouched.

### Out of scope

- **Non-string input handling.** No type guard or coercion for numbers, `null` or `undefined`. A follow-up ticket could add validation inside `cacheKey` if callers start passing non-strings.
- **Internal whitespace collapsing and Unicode normalization.** `"a  b"` stays `"a  b"`; no NFC/NFKC folding. Both could be added later as extra steps inside `cacheKey`.
- **Locale-aware case folding.** `toLocaleLowerCase` is not used. It could be added later behind an option if a locale-sensitive caller appears.

## WHAT: Data and interfaces

- `cache-key.js` keeps one named ESM export: `cacheKey(text: string) -> string`. The signature and export name stay the same; only the return value changes.
- Return value: the input with leading and trailing whitespace removed (JavaScript `String.prototype.trim` semantics, which covers spaces, tabs, newlines and other Unicode whitespace), then lower-cased with locale-independent `String.prototype.toLowerCase`.
- New file `cache-key.test.js` at the repo root, picked up by `node --test` auto-discovery.

### Decision: order of trim and lower-case

Trim then lower-case and lower-case then trim give the same result for all strings, since lower-casing never adds or removes whitespace. The issue states `text.trim().toLowerCase()`.

**Chosen:** follow the issue literally: trim first, then lower-case.

### Decision: non-string input

A type guard would make `cacheKey(42)` return something defined, but the issue scopes the behaviour to string inputs and adds no requirement for anything else. With no guard, a non-string without a `trim` method throws a `TypeError`, which is an acceptable failure for a caller bug.

**Chosen:** no type guard or coercion; behaviour for non-string input is unspecified and is not tested.

### Decision: test framework and style

The existing tests (`retry.test.js`) import `test` from `node:test` and `assert` from `node:assert/strict`, and import the module under test with a relative `./` path.

**Chosen:** `cache-key.test.js` uses the same `node:test` + `node:assert/strict` imports and imports `cacheKey` from `./cache-key.js`. No new dependencies.

## HOW: Behaviour

`cacheKey` becomes a single expression: trim the input, lower-case the result, return it.

```
cacheKey(text):
  trimmed = remove leading and trailing whitespace from text
  return lower-case(trimmed)
```

Expected input/output pairs the tests should cover:

| Input | Output | Case |
|---|---|---|
| `"  Foo  "` | `"foo"` | surrounding spaces |
| `"\tbar\n"` | `"bar"` | tabs and newlines |
| `"MiXeD"` | `"mixed"` | mixed case |
| `"  HeLLo World  "` | `"hello world"` | both together; inner space kept |
| `""` | `""` | empty key |
| `"   "` | `""` | whitespace-only key |
| `"abc"` | `"abc"` | already normalized; unchanged |

### Risks and edge cases

- **Whitespace-only input collapses to `""`.** This means `"   "` and `""` share a key. That follows the issue's stated formula and is the intended behaviour.
- **Existing suite stays green.** `retry-parity.test.js` emits a diagnostic rather than failing, so `npm test` passing is not affected by it.

## Scenarios

```
Given a caller holds the strings "  Foo  ", "foo" and "FOO"
When each is passed to cacheKey
Then every call returns "foo"
```

```holdout
Given the input "   " made only of spaces
When it is passed to cacheKey
Then cacheKey returns the empty string ""
```

## DONE: Definition of Done

- [ ] [ac-1] `cacheKey("  Foo  ")` returns `"foo"` and `cacheKey("\tbar\n")` returns `"bar"` (surrounding whitespace removed).
- [ ] [ac-2] `cacheKey("MiXeD")` returns `"mixed"` and `cacheKey("  HeLLo World  ")` returns `"hello world"` (lower-cased, inner whitespace kept).
- [ ] [ac-3] `cacheKey("")` returns `""` and `cacheKey("   ")` returns `""` (empty and whitespace-only keys).
- [ ] [ac-4] `cacheKey("abc")` returns `"abc"` (already-normalized input unchanged).
- [ ] [ac-5] `cache-key.js` still exports a named function `cacheKey` taking one argument.
- [ ] [ac-6] New file `cache-key.test.js` exists, uses `node:test` and `node:assert/strict`, and has cases for surrounding whitespace, mixed case and empty keys.
- [ ] [ac-7] `npm test` exits 0 with the new `cache-key.test.js` cases passing.
- [ ] [ac-8] `git diff --name-only` against the base branch lists only `cache-key.js` and `cache-key.test.js`.

## Open Questions / Assumptions

None. Every decision above is marked `**Chosen:**`; no Punt or Assumes items remain.

```faff-contract:spec-readiness
{"confidence":"high","decisions":[{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"}],"self_review":[{"severity":"minor","summary":"Whitespace-only input mapping to the empty string was implicit in the issue formula but not stated as a test case; empty-key coverage could be read as only the literal empty string.","disposition":"fixed","disposition_rationale":"Added the whitespace-only row to the HOW table, ac-3 and a holdout scenario."},{"severity":"minor","summary":"Non-string input behaviour was unaddressed; a builder might add an unrequested type guard (scope creep).","disposition":"fixed","disposition_rationale":"Added a Chosen decision (no guard) and an Out of scope entry."}]}
```

confidence: high
build-tier: standard
admissibility: admissible
spec-review: approve
