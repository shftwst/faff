# FAFF-1540: The review acceptance record's three text patterns match in linear time

> Spec: faffter-dark-nlspec · 2026-12-28 · interactive · claude-code/unknown · faff 0.48.1 · confidence: high. Full spec on Linear FAFF-1540.

This specification is for the build agent that rewrites three patterns in the schema of `review-acceptance.json`, the record in which a person accepts named risks in one review verdict, and for the people who review that change. [FAFF-1510](https://linear.app/shftwst/issue/FAFF-1510) (add the review acceptance file and its stamp event to the evidence schemas) added the schema. [FAFF-1500](https://linear.app/shftwst/issue/FAFF-1500) (a code review cannot pass with an open finding or a serious risk that only the builder accepted) adds the record's first writer and merges after this change.

Line numbers are at `main` commit `cf692e645` (28 December 2026), the merge of [pull request 1690](https://github.com/shftwst/faff/pull/1690) (FAFF-1510's change). Library paths are under `plugin/skills/faff/bin/lib/`. "Both copies" means `verification/evidence/v0.4/schema/review-acceptance.schema.json` and its byte-identical bundled copy, `plugin/skills/faff/contracts/evidence-v0.4/schema/review-acceptance.schema.json`. Patterns are shown as the regular expression itself; the JSON files escape each backslash. Times were measured with Node 26.0.0 on the prep machine; CI runs Node 20 and 24. Dates are UTC.

## 1. WHY: problem and principles

**How it works after this change.** Each of the three patterns checks once, in a lookahead at the start of the value, that a visible character is present, and then matches the value in one pass. A long value that fails is refused in well under a millisecond, and the patterns accept exactly the strings they accept today.

**Problem.** The current patterns put a repeated character class on each side of a character that both classes also match, so when a long value fails at its end, JavaScript's backtracking tries every way of splitting it, and the cost grows with the square of the length. A value of 64,000 characters followed by a line feed takes about 2.6 seconds to refuse in each field, and `faff evidence validate` takes 2.6 to 2.7 seconds on an anchor holding such a record, where the anchor comes from the pull request being checked (section 4). Nothing writes the record yet, so the patterns can change before any record exists.

**Design principles**

* **Same strings.** A replacement accepts every string its current pattern accepts and no other. A length bound would also cap the cost, but it changes which strings are accepted, so it is ruled out.
* **Only these three patterns change.**

**Reference context**

| System | Language | Relevance |
|---|---|---|
| Both copies of `review-acceptance.schema.json` (lines 110 to 113 and 126 to 137) | JSON Schema | The three patterns. The `issue` pattern (line 36) already uses a lookahead |
| `contract-engine.js` `validateAgainstSchemaDetailed` (lines 117 to 125) and `plugin/skills/faff/contracts/validate-schema.mjs` (lines 116 to 124) | JavaScript | The two validator copies. Each runs `new RegExp(schema.pattern).test(value)`, with no flags |
| `evidence.js` `walkSchemaChange` and `classifySchemaChange` (lines 477 to 521), and `resolveSchemaSet` (lines 532 to 566) | JavaScript | The schema-change classifier and the CI candidate path |
| `verification/evidence/README.md` (versioning policy, lines 39 to 58; changelog, from line 75) | Markdown | The versioning rule and the dated changelog |
| `.github/actions/governance-check/action.yml` (lines 349 to 398 and 533 to 548) | YAML, shell | The base-commit evidence leg |
| `test/review-acceptance-schema.test.mjs` | JavaScript | The record's tests. Lines 114 to 121 read the first changelog entry |

**Scope.** One schema file in both v0.4 trees, the evidence README's changelog and the record's test file. Nothing outside validation changes.

## 2. OUT OF SCOPE

* **The record's writer and reader.** FAFF-1500 adds them. Extension point: FAFF-1500's spec, section 3.
* **A length bound.** It changes the accepted strings. Extension point: the three `pattern` values.
* **Other patterns.** No other pattern in the v0.4 or v0.3 schemas has the slow shape (section 4). Extension point: `verification/evidence/v0.4/schema/`.
* **The classifier and the text of the versioning rule.** Extension point: `evidence.js`, lines 437 to 521, and `verification/evidence/README.md`, lines 39 to 58.
* **FAFF-1510's design record**, `records/specs/2026-12-28-FAFF-1510-add-the-review-acceptance-file-and-its-stamp-event-to-the-evidence-schemas-design.md`, which gives the current patterns (lines 70 and 73). It records what FAFF-1510 built and stays as written.
* **Pages.** No page and no test quotes the patterns. The v0.4 evidence documents page describes the fields in words that stay true, `Name <email>` and "One line with a visible character" (`verification/evidence/v0.4/evidence-documents.md`, lines 223 to 226).
* **The evidence README's version table.** [FAFF-1539](https://linear.app/shftwst/issue/FAFF-1539) (the evidence README names the current bundle version correctly) changes it.
* **Eval coverage.** No skill prose and no judgement seam changes.

## 3. WHAT: the patterns, the changelog entry and the tests

**The patterns**

| Field | Current | Replacement |
|---|---|---|
| `decided_by` | `^[^\r\n<>]*[^\s<>][^\r\n<>]* <[^\s<>]+>$` | `^(?=[^\r\n<>]*[^\s<>])[^\r\n<>]* <[^\s<>]+>$` |
| `reason` | `^[^\r\n]*\S[^\r\n]*$` | `^(?=[^\r\n]*\S)[^\r\n]*$` |
| `decision_ref` | `^[^\r\n]*\S[^\r\n]*$` | `^(?=[^\r\n]*\S)[^\r\n]*$` |

In JSON the `reason` replacement reads `"^(?=[^\\r\\n]*\\S)[^\\r\\n]*$"`. Nothing else in either file changes: `decision_ref` keeps `"type": ["string", "null"]`, so `null` still passes, and the descriptions, the other fields and the examples keep their bytes.

**The changelog entry.** One entry at the top of the changelog list in `verification/evidence/README.md` (line 77), dated the day it is written and naming FAFF-1540. It says that the `decided_by`, `reason` and `decision_ref` patterns of `review-acceptance.schema.json` are rewritten so that matching time grows in proportion to the value's length; that the accepted strings are unchanged, which a test checks on generated strings; that `classifySchemaChange` calls a changed `pattern` non-additive, and why the change lands in place (section 7); and that v0.3 is unchanged.

**The tests.** All three go in `test/review-acceptance-schema.test.mjs`.

| Test | What it checks |
|---|---|
| Equivalence | For each field, through both validator copies on the schema `{ "type": "string", "pattern": <p> }`, the current pattern, held as a literal in the test, and the schema file's pattern give the same result on: every string of up to 6 characters over the field's alphabet; at least 10,000 seeded random strings per field over the wider alphabet; and every edge case in the table below |
| Speed | For each field, the valid example with that field set to 64,000 `a` characters followed by a line feed is refused by both validator copies, and the fastest of three validations with each copy takes under 5 ms |
| Changelog | The existing check of the FAFF-1510 entry finds it by its heading instead of taking the first entry, and a new check finds the FAFF-1540 entry by its heading and checks that it holds the facts above |

The alphabets:

* `decided_by`: `a`, space, `<`, `>`, CR, LF, tab and U+2028.
* `reason` and `decision_ref`: `a`, space, tab, CR, LF, U+2028, U+2029 and U+00A0.
* Wider: `a`, `b`, `Z`, `0`, `@`, `.`, `,`, `-`, `_`, `'`, space, tab, CR, LF, vertical tab, form feed, U+2028, U+2029, U+00A0, U+1680, U+2000, U+200A, U+202F, U+205F, U+3000, U+FEFF, U+0085, NUL, `é`, an emoji (a surrogate pair), a lone surrogate, `<` and `>`. Half of the random `decided_by` strings take the shape name, ` <`, address, `>`, then an optional short tail.

The edge cases, with the result both patterns give today and after the change:

| Field | Values | Result |
|---|---|---|
| `reason`, `decision_ref` | empty; one space; only space, tab and U+00A0; a lone CR; a lone LF; text holding CR or LF; text ending in LF; text ending in CR LF; U+2028 alone; U+2029 alone | Refused |
| `reason`, `decision_ref` | `a`, U+2028, `b`; `a`, U+2029, `b`; `one line with a visible character` | Accepted |
| `decided_by` | `Ada Lovelace <ada@example.com>`; `Lovelace, Ada <ada@example.com>`; a name holding U+2028 | Accepted |
| `decided_by` | empty; spaces only; `Ada Lovelace`; `<ada@example.com>`; `Ada <>`; `Ada<ada@example.com>`; two spaces then `<ada@example.com>`; `Ada <ada @example.com>`; `Ada > Lovelace <ada@example.com>`; `Ada <a@b> <c@d>`; `Ada <ada@example.com> x`; CR or LF in the name; a value ending in LF; U+2028 as the whole name; U+2029 in the address | Refused |

**Design decisions.** Section 6 argues the four larger choices. The smaller ones:

* **Chosen:** the changelog test finds each entry by its heading, as `test/faff-1342-holdout-delegated-schema.test.mjs` finds its entry (line 278). The test reads the first entry today (`test/review-acceptance-schema.test.mjs`, lines 115 and 116), so a new entry at the top would otherwise fail it, and a check by position would fail again when the next entry lands.
* **Chosen:** FAFF-1510's design record and its committed anchor stay as written. The record's completion item that required the "enums and patterns of section 3" (line 376) was met when pull request 1690 merged. This change replaces that pattern text but not the strings it accepts, so the next item, every value of FAFF-1510's accept and reject table giving its result under both validators (line 377), still holds, and the table's test rows stay unchanged. Both files record what was built and checked at that merge, and CI fails an edit to a committed anchor.

## 4. HOW: behaviour

### Why the replacements accept the same strings

JavaScript's `RegExp` with no flags matches `^` and `$` only at the start and the end of the whole value. Both validator copies call it that way, so the argument and the tests use that matching.

```
reason and decision_ref.  R = [^\r\n] (any character but CR and LF), S = \S.  S is inside R.
  current:      R* S R*          accepts: only R characters, at least one of them S
  replacement:  (?=R* S) R*      the lookahead: from the start, R characters then one S
                                 the body: only R characters
                                 together: only R characters, at least one of them S

decided_by.  A = [^\r\n<>], B = [^\s<>], B inside A.
  current:      A* B A* " <" B+ ">"
  replacement:  (?=A* B) A* " <" B+ ">"
  1. Neither A nor B admits "<", so " <" marks the first "<" and the name N is everything before
     the space in front of it. Both patterns require N to be made of A characters, then " <",
     an address of one or more B characters, and ">" as the last character.
  2. The current pattern also requires a B character in N.
  3. The lookahead requires a B character preceded only by A characters. That character comes
     before the first "<", where A stops, and is not the space in front of it, which is not a B
     character, so it lies in N. A B character in N is preceded only by A characters.
  4. So both accept the same values.
```

Two consequences hold for both patterns alike: a value that ends in a line feed is refused, because `$` does not match before a final line feed; and U+2028 and U+2029 are accepted inside a `reason` or `decision_ref` value and inside a `decided_by` name, because `\s` matches them but neither `[^\r\n]` nor `[^\r\n<>]` excludes them; the `decided_by` address, `[^\s<>]+`, refuses them. The writers' one-line rule, `isOneLine` (`evidence.js`, line 919), also excludes only CR and LF.

Prep tested each pair this way through both validator copies: 2,596,861 strings for `decided_by` (3,650 of them accepted) and 499,653 strings each for `reason` and `decision_ref` (103,618 and 103,338 accepted). Each set holds every string over the field's alphabet of up to 7 characters for `decided_by` and up to 6 for the other two, 200,000 seeded random strings, and a list of named edge cases that includes every case in the table above. 72,155 of the strings were also put into the valid record and checked against the whole schema with each set of patterns. No result differed. A `null` `decision_ref` passes with both.

### Why they match in linear time

A lookahead in JavaScript is atomic: once it succeeds, the engine never goes back into it. The lookahead costs at most one pass forward over the value and one back. The body has no two adjacent parts that can share a character except at the ` <` before the address, which can match at one place only, so on failure the body steps back once per character.

| Value | Field | Current pattern | Replacement |
|---|---|---|---|
| 4,000 `a`, then LF | each field | 9.9 to 10.1 ms | 0.007 to 0.008 ms |
| 16,000 `a`, then LF | each field | 153 to 161 ms | 0.028 to 0.030 ms |
| 32,000 `a`, then LF | each field | 621 to 642 ms | 0.057 to 0.061 ms |
| 64,000 `a`, then LF | each field | 2,555 to 2,608 ms | 0.112 to 0.116 ms |
| 64,000 `a`, no address | `decided_by` | 2,548 ms | 0.115 ms |
| 32,000 `a`, ` <`, 32,000 `b`, no `>` | `decided_by` | 2,186 ms | 0.112 ms |
| `a ` repeated to 64,000 characters | `decided_by` | 1,629 ms | 0.162 ms |

Those times are for the pattern alone. Validating the whole record with one 64,000-character field through `contract-engine.js` took 2,573 to 2,587 ms with the current patterns and 0.128 to 0.140 ms with the replacements; `validateAnchorDir` over an anchor holding the record, given a bundle that holds only the manifest entry and the schema, took 2,549 to 2,586 ms and 0.41 to 0.45 ms. `faff evidence validate --json` from this tree, which holds the current patterns, took 78 to 96 ms on the valid example, 230 to 245 ms with a 16,000-character field and 2,575 to 2,687 ms with a 64,000-character field.

### Where a pattern is evaluated

| Where the bundle is validated | Code that evaluates `pattern` | Lookahead |
|---|---|---|
| `faff evidence validate`, the per-PR mint (`faff events anchor`), `validateEvidenceDocument` for writers, `faff evidence --selftest` | `contract-engine.js`, lines 117 to 125: `new RegExp(schema.pattern)`, then `test` | Supported |
| The governance check's head leg, `faff governance-check --require-evidence-schema` | The same module, from the pull request's head | Supported |
| The governance check's base-commit leg (`action.yml`, lines 349 to 398 and 533 to 548) | The base commit's `faff evidence validate`, so the same module from the base commit | Supported |
| Tests: `test/review-acceptance-schema.test.mjs`, `test/evidence-spec.test.mjs`, `test/evidence-v0.4.test.mjs`, `test/validator-extension-sweep.test.mjs` | `plugin/skills/faff/contracts/validate-schema.mjs`, lines 116 to 124, and `contract-engine.js` | Supported |
| The docs build (`.github/workflows/deploy-docs.yml`) | None: it reads only `docs/guide/`, `docs/concept/` and the glossary (`website/docusaurus.config.js`, line 27) | Not applicable |
| `scripts/evidence-v0.3-compose.mjs` | None: it copies the record schema byte for byte into the bundle (line 258) | Not applicable |
| `classifySchemaChange` | None: it compares `pattern` values as strings (line 506) | Not applicable |

Both validator copies already evaluate lookaheads in this bundle: the same schema's `issue` pattern (line 36) and the `spec.path` pattern of `delivery-scope.schema.json` (line 49) use them, and the tests that depend on them pass in CI, for example `issue` refusing `a..b` (`test/review-acceptance-schema.test.mjs`, line 229). Outside the v0.3 and v0.4 trees, the only schema pattern in the repository is v0.1's fixed-length digest.

### Other patterns of the same shape

The v0.4 schemas hold 18 distinct patterns across all `*.schema.json` files under `verification/evidence/v0.4/schema/`, the composed log schemas included. Prep timed each on pumped values: 12 prefixes, 31 repeated units and 11 suffixes, at 1,000 and 4,000 characters. The two current review acceptance patterns took about 15 times longer on the longer value (10 ms), which is quadratic growth; every other pattern took at most 5 times longer and at most 0.04 ms. Read one by one, none of the others has the slow shape, a repeated set of characters on each side of a part that the same set also matches. v0.3 holds 9 distinct patterns, none slow.

### What CI does with this pull request

The base-commit leg judges this pull request's anchors with the base commit's CLI and offers the head's v0.4 bundle as candidate schemas (`action.yml`, lines 369 to 391). `classifySchemaChange` on the schema before and after returns `additive: false`, with the reason `pattern changed` at `/properties/decided_by/pattern`, `/properties/reason/pattern` and `/properties/decision_ref/pattern`, so `resolveSchemaSet` keeps the base schema for that path (`evidence.js`, lines 557 to 563). The leg reports the candidate as `partial` and fails only on the validator's exit code (`action.yml`, lines 449 to 451 and 542 to 546). No anchor holds the record, so the current patterns judge this pull request's anchors correctly, and later pull requests are judged by a base that has the replacements.

### Edge cases

* **Violation messages.** A refusal prints the pattern (`contract-engine.js`, line 124), so a refused value in one of these fields names the replacement pattern after the change. No test asserts those messages for these fields.
* **`null` in `decision_ref`.** `pattern` applies only to strings, so `null` still passes.

### Delivery constraints

* Before starting, and again before opening the pull request, the builder checks that the lines cited here still hold, and re-reads any that a later merge has moved.
* Every new assertion goes in `test/` (`AGENTS.md`, "Tests live in `test/`, not in `--selftest`").

### Anti-patterns

* **Anti-pattern:** a length bound. Why: it changes the accepted strings, which this ticket keeps.
* **Anti-pattern:** rewriting a replacement into a shorter form, such as `^\s*\S[^\r\n]*$`, whose `\s*` also takes a leading line feed, or moving `[^\r\n]*\S` out of the lookahead, which gives back the current pattern. Why: the first accepts different strings and the second brings the quadratic case back.
* **Anti-pattern:** timing the current patterns on 64,000-character values in the test suite. Why: each run takes about 2.6 seconds; the literal current patterns are needed only for the equivalence test's short strings.

## 5. Scenarios

> 2 holdout scenario(s) withheld from this view — evaluated code-blind against the running feature; full spec on the tracker.

```
Given an anchor directory that holds only review-acceptance.json, built from the valid example with reason set to 64,000 copies of the letter a followed by a line feed
When faff evidence validate runs on that directory with --json
Then it exits 1
And the report lists review-acceptance.json with status fail
```

```
Given an anchor directory that holds only review-acceptance.json, built from the valid example with decided_by set to 64,000 copies of the letter a followed by a line feed
When faff evidence validate runs on that directory with --json
Then it exits 1
And the report lists review-acceptance.json with status fail
```

```
Given an anchor directory that holds only review-acceptance.json, copied from the valid example
When faff evidence validate runs on that directory with --json
Then it exits 0
And the report's status is pass
```

```
Given an anchor directory that holds only review-acceptance.json, built from the valid example with reason set to the word first, a U+2028 line separator and the word second
When faff evidence validate runs on that directory with --json
Then it exits 0
```

- `faff evidence validate --json` on an anchor directory that holds only `review-acceptance.json` with `reason` or `decided_by` set to 64,000 copies of the letter a followed by a line feed MUST finish in under 1 second

## 6. Design decision rationale

**Which replacement patterns?**

* The ticket's forms: a lookahead for the visible character, then one pass over the line.
* Forms without a lookahead that split the value at its first visible character: `^[^\S\r\n]*\S[^\r\n]*$` and `^[^\S\r\n]*[^\s<>][^\r\n<>]* <[^\s<>]+>$`.
* A length bound on the current patterns.

**Chosen:** the ticket's lookahead forms. Prep checked them again rather than taking them on trust: they accept the same strings (section 4) and refuse a 64,000-character value in about 0.1 ms. The split forms are also equivalent (no difference over 2,696,338 generated strings) and as fast (at most 0.031 ms at 8,000 characters), but they lose on reading: the lookahead states the rule as the documents page gives it, one line with a visible character, and the same schema's `issue` pattern already uses a lookahead, so lookaheads are not new to the file. A length bound changes the accepted strings.

**Does every validator that reads the bundle accept a lookahead?** (the ticket's second question)

* Yes: keep the lookahead forms.
* No: use the split forms, or a length bound.

**Chosen:** yes. Every place that validates the bundle evaluates `pattern` with JavaScript's `RegExp`, through one of the two validator copies; the docs build, the composer and the classifier evaluate none (section 4). Both copies already run the lookaheads in `issue` and in `delivery-scope`'s `spec.path`, and CI runs them on Node 20 and 24 (`.github/workflows/validate.yml`, lines 46 and 531; `.github/workflows/governance.yml`, line 43). The committed CLI runs on Node 20 or later (`AGENTS.md`, line 56).

**Do other v0.4 schemas hold patterns of the same shape, and does fixing them belong here?** (the ticket's third question)

* Fix any others found in this ticket.
* File them separately.

**Chosen:** there are none, so this ticket changes only the three patterns. The timing sweep and the structure of each pattern agree (section 4), and v0.3 has none either.

**How do the tests check speed and equivalence?**

* In the record's own test file, with a per-validation time bound.
* A new test file, or a check through the CLI only.

**Chosen:** in `test/review-acceptance-schema.test.mjs`, which already holds the record's accept and reject table, with the fastest of three validations under 5 ms. The ticket asks for a refusal "in a few milliseconds"; the measured time is 0.13 to 0.14 ms, so 5 ms leaves room for a slow CI runner while the current patterns take about 2.6 seconds, and taking the fastest of three keeps one pause from failing the test. The exhaustive part of the equivalence check at the sizes in section 3, 898,779 strings, took 0.76 seconds here. The CLI bound in section 5 covers the end-to-end case.

## 7. Open questions and assumptions

**Open questions**

* **Chosen:** land the change in place in v0.4 with a dated changelog entry, not in a new minor version, v0.5. The operator answered "in place" on 28 December 2026 (ratified: human)

  * What the rule says. An additive change to a JSON evidence document lands in place, "The implementation of `classifySchemaChange` determines what qualifies", and "Any other change" needs a new minor version (`verification/evidence/README.md`, lines 45 to 50); the v0.4 README applies that rule to v0.4 (`verification/evidence/v0.4/README.md`, lines 8 to 11). The classifier calls this change non-additive (section 4). Read as written, the rule asks for v0.5.
  * What the rule protects. A change that is not additive can make one copy of v0.4 refuse a document that another copy accepts. ADR 0141, which set the rule and is still Proposed, accepts a cost of that kind only for additive changes (its first consequence). Here every copy judges every string the same (section 4), and no document exists: nothing on `main` writes the record, no committed anchor holds it, and no release carries the schema, since 0.48.1 was released on 25 December 2026, before pull request 1690. Release [pull request 1668](https://github.com/shftwst/faff/pull/1668) (0.49.0), open and pending since 25 December 2026, already lists pull request 1690; if 0.49.0 is published before this change merges, it carries the current patterns.
  * What v0.5 would take. A third pair of trees, `SPEC_VERSION` and the bundle path in `evidence.js` (lines 42 and 43), the composer's version list, every test tied to v0.4, and FAFF-1500's writer, whose spec targets the v0.4 trees. This spec would be redone.
  * Recommendation: in place, with the changelog entry of section 3. This spec is written for that answer.

**Assumptions**

* **Assumes:** FAFF-1500 is not Done and release 0.49.0 (pull request 1668) is not published when this change merges, so nothing on `main` writes `review-acceptance.json` and no release carries the current patterns. Check both before building and before opening the pull request; if either has happened, stop and confirm that the answer to the open question still stands.

## 8. Definition of done

Section 5's scenarios state what the CLI shows; the items below do not repeat them.

### From WHY

- [ ] `git diff --name-only main...HEAD` lists exactly the four files in Appendix A, plus what graft adds itself: this spec under `records/specs/`, the anchor under `.faff/anchors/`, any decision record from an ADR promotion intent and any `docs/decisions.md` entry from a decisions-register intent
- [ ] `git diff main...HEAD` on each schema copy shows exactly three removed and three added lines, each the `pattern` line of `decided_by`, `reason` or `decision_ref`

### From WHAT

- [ ] Both copies hold the replacement patterns of section 3, and `test/evidence-v0.4.test.mjs` passes, so the two v0.4 trees are byte-identical
- [ ] `node scripts/evidence-v0.3-compose.mjs --check` exits 0
- [ ] The changelog list in `verification/evidence/README.md` holds one FAFF-1540 entry, above the FAFF-1510 entry, dated and holding every fact section 3 lists for it
- [ ] `test/review-acceptance-schema.test.mjs` holds the equivalence test of section 3, with the alphabets, lengths, random count and edge cases it names, and the test passes
- [ ] `test/review-acceptance-schema.test.mjs` holds the speed test of section 3, and the test passes
- [ ] The changelog test in `test/review-acceptance-schema.test.mjs` finds the FAFF-1510 and FAFF-1540 entries by their headings, keeps its existing checks of the FAFF-1510 entry and checks the FAFF-1540 entry for the facts of section 3

### From HOW

- [ ] Every row of the accept and reject table in `test/review-acceptance-schema.test.mjs` (lines 227 to 246) passes unchanged, and both record examples give the same results as on `main`
- [ ] `node --test test/review-acceptance-schema.test.mjs test/evidence-spec.test.mjs test/evidence-v0.4.test.mjs test/validator-extension-sweep.test.mjs test/evidence-validate.test.mjs` passes, and no test file other than `test/review-acceptance-schema.test.mjs` changes
- [ ] `faff evidence --selftest` passes; if [FAFF-1419](https://linear.app/shftwst/issue/FAFF-1419) (retire the in-module selftests into `test/`) has retired it by build time, the test that replaced its example check passes
- [ ] No file under `.faff/anchors/` that is on `main` is edited

### Integration smoke test

```
1. Make an anchor directory holding the valid record example as review-acceptance.json
2. faff evidence validate <dir> --json                              -> exit 0, status pass
3. Set decided_by to 64,000 "a" characters and a line feed, repeat step 2 and time it
                                                                     -> exit 1, status fail, under 1 second
4. Repeat step 3 for reason, then for decision_ref                   -> the same
```

## Appendix A: files the build changes

| File | Change |
|---|---|
| `verification/evidence/v0.4/schema/review-acceptance.schema.json` | Three `pattern` values |
| `plugin/skills/faff/contracts/evidence-v0.4/schema/review-acceptance.schema.json` | The same three values |
| `verification/evidence/README.md` | One changelog entry |
| `test/review-acceptance-schema.test.mjs` | The equivalence and speed tests, and the changelog test change |

## Already shipped against this surface

Neither changes these patterns; the premise holds on `main`.

* FAFF-1510 (Done, 28 December 2026) added the schema with the current patterns.
* [FAFF-1256](https://linear.app/shftwst/issue/FAFF-1256) (the v0.3 evidence schemas, manifest and validator; Done, 14 October 2026) added `pattern` to the subset validator.

## Methodology critique

Methodology: faffter-dark-methodology-agile-delivery

* **Right-sized tickets.** One concern, well under a day: three pattern values in two copies, one changelog entry and one test file. No split. It shares a README with FAFF-1539, but each ships on its own, so no merge either.
* **Workstream fit.** The ticket was moved on 28 December 2026 into the project that holds FAFF-1510, FAFF-1500 and FAFF-1539, and it serves FAFF-1500's part of that outcome: the acceptance records that FAFF-1500 writes are checked without a slow refusal. No issues.
* **Surface dependencies.** The order, after FAFF-1510 and before FAFF-1500, is written in the description; the tracker links FAFF-1500 as related, not as blocked. FAFF-1500's pull request merges only after the operator's eval sweep (FAFF-1500's spec, section 8), so the operator holds that order, and the spec's assumption checks it before the build opens its pull request. Release 0.49.0 (pull request 1668), open and pending, already lists pull request 1690; the same assumption checks that it is not published before this change merges. FAFF-1539 edits the same README; whichever lands second rebases its changelog entry.
* **Risk-aware sequencing.** Low risk. Prep measured both the equivalence and the speed, so no spike is needed.

confidence: high
build-tier: complex
admissibility: admissible
spec-review: approve

```faff-contract:spec-readiness
{"confidence":"high","decisions":[{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"assumes"}],"self_review":[{"severity":"major","disposition":"fixed","disposition_rationale":"The new changelog check finds entries by heading, not by position."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Table edge cases added to the equivalence run; rerun, no difference."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Trusted-CLI step range corrected to lines 349 to 398."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Delegated-schema test citation corrected to line 278."},{"severity":"minor","disposition":"fixed","disposition_rationale":"ADR 0141 consequence restated as the ADR gives it."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Lookahead cost stated as one pass forward and one back."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Anti-pattern example names a whole pattern."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Anchor timing names its two-schema bundle; test-cost figure scoped."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Critique cites FAFF-1500's merge condition from its spec."},{"severity":"minor","disposition":"refuted","disposition_rationale":"Versioning is policy: the rule as written asks for v0.5."},{"severity":"minor","disposition":"refuted","disposition_rationale":"Fastest of three under 5 ms; measured 0.13 to 0.14 ms."}]}
```
