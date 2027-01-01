# FAFF-1559: read a reviewer's answer for what it says

> Spec: faffter-dark-nlspec · 2026-12-31 · interactive · claude-code/unknown · faff 0.49.0 · confidence: high. Full spec on Linear FAFF-1559.

> Revised on 2026-12-31 after spec review rounds 1 to 10, the operator's answers of 30 December 2026 and the operator's decisions of 31 December 2026 (the severity re-ask, one pull request, and this repair after the build: the shape gate, the FAFF-1560 link and six minor points; two from round 10, five from round 11). On 31 December 2026, after the build, the test-table and load-check items in DONE were corrected as matters of fact; after round 12, two facts and the admission digest's scope were added, and no review round has seen this revision.

This spec is for the builder and for the people reviewing the change. It covers FAFF-1559 (a spec review round was thrown away and the ticket parked because the methodology reviewer wrote an explanation after its `revise-spec` keyword). Line numbers are on `main` at `edb136e0`.

A note on examples: house style bars the em dash character in prose, so examples in this spec write it as `(em dash)`. Tests and fixtures use the real character.

## WHY

Faff reads fixed values out of a reviewer's free-text answer: a severity word in a finding heading, field names in bullets, and a remediation keyword. Each reading site holds its own regular expression, and what it captures goes straight to the verdict contract, written to check faff's own output. So a reviewer's extra word is treated as faff breaking its own contract, and the round is deleted and parked. This change puts one reader between "what the model wrote" and "the value the contract checks", makes every fixed-value field in the spec review pass through it, and keeps a record of every round that ran.

Problem statement. In round 3 of the review of the first FAFF-1561 spec (the spec for reviewer attribution in review records), all four reviewers answered with 3 major and 5 minor findings, but the methodology reviewer wrote `revise-spec (em dash) convert ...`. The parser kept the whole line as the remediation (`plugin/skills/faffter-dark-spec-review/parse-refutation.mjs` line 232), the contract's enum check failed (`plugin/skills/faff/contracts/spec-review-verdict.schema.json` line 20), and `spec-review-round.ts` lines 599 to 601 deleted the round record and parked with the fixed cause `spec-review contract not satisfied (exit 2)`, naming no field. The same thing happened on 29 December in round 1 of the review of the FAFF-1544 spec (faff records the `build-start` event itself when it prepares a build dispatch).

### Why the fault keeps coming back

The earlier tickets each widened one pattern at one site:

| Ticket | What it changed | Where |
|---|---|---|
| FAFF-746 (the exact "No <lens> objection." sentences accepted as a clean pass) | One closed set of sentences | `review-call.mjs` `normaliseCleanRefutation` |
| FAFF-927 (a clean pass wrapped in a decorative header accepted) | Header tolerance | `review-call.mjs` |
| FAFF-938 (the first parser for the spec reviewer's finding fields) | A parser that fails on a missing field | `parse-refutation.mjs` |
| FAFF-990 (a truncated reviewer answer used to park the ticket as a config fault) | Only `claim` required; truncation holds | `parse-refutation.mjs`, `fan-out.mjs` |
| FAFF-1056 (reasoning headings with no severity voided the lens) | Severity-less prose sections skipped; parser faults made model-transient | `parse-refutation.mjs` |
| FAFF-1222 (near-miss answer formats from another reviewer family) | Trailing prose after a clean sentence accepted | `review-call.mjs`, `refute-*.md` |
| FAFF-1223, FAFF-1238, FAFF-1240, FAFF-1053, FAFF-1154 | More single-pattern fixes: severity-less findings, indented guards, value extent, preamble, trailing prose | the same two files |
| Pull request #1462 (6 December) | Added `remediation`, read raw and checked by the contract | `parse-refutation.mjs`, `contract-defs-review.js`, schema |

What this table shows:

- Each fix widened one regular expression at one site for one observed pattern.
- The grammar is copied in six places (`SEVERITY_HEADING_RE` in `parse-refutation.mjs` line 42 and `review-call.mjs` line 600, `SEVERITY_LIKE_HEADING_RE` line 731, `MID_LINE_SEVERITY_RE` line 733, `BULLET_RE` in `parse-refutation.mjs` line 49, `FINDING_BULLET_RE` in `review-call.mjs` line 738). Drift tests keep them equal (`test/adversarial-call.test.mjs` line 4210); nothing shares them.
- Nothing sits between what the model wrote and the value the contract checks.
- The contract treats a model's word as faff's own producer breaking (the schema description says "faff's own producer emits it").
- A new fixed-value field starts with no tolerance. `remediation` arrived in December and was read raw.
- The failure is all-or-nothing: one unread word voids the lens, or here the whole round.

So this ticket adds the missing step, not one more pattern.

### Design principles

- Read, never guess. Faff removes decoration, case and separators, and takes a leading keyword. It never picks between two keywords and never maps an unknown word to a near one.
- Never read a value as less severe than written. An unreadable severity is re-asked and then takes the highest word, `critical`. It is never mapped to `observation` and never dropped.
- A format fault never parks or stops for a person. A value still unreadable after one re-ask takes a documented default, and the warning says so.
- Keep what was written. Whenever the value faff read differs from the text, or the text could not be read, the verbatim text stays on the record.
- Name every reading. Each changed or failed reading appears in the round result's `warnings`.
- A round that ran leaves a record, even when the contract refuses it.

### Reference context

| System | Language | Relevance |
|---|---|---|
| `plugin/skills/faffter-dark-spec-review/parse-refutation.mjs` | JavaScript (ES module) | The spec review parser; reads severity, bullet keys and remediation |
| `plugin/skills/faffter-dark-adversarial-review/review-call.mjs` | JavaScript (ES module) | The review transport; its shape gate decides whether an answer is findings-shaped before the parser sees it. Shared with code review |
| `plugin/skills/faffter-dark-spec-review/aggregate.mjs` | JavaScript (ES module) | Rolls lens answers into the verdict block; `carryTriple` copies objection fields |
| `plugin/skills/faff/bin/lib/contract-defs-review.js` | JavaScript (CommonJS) | `computeSpecReviewVerdict`, the verdict contract |
| `plugin/skills/faff/contracts/spec-review-verdict.schema.json` | JSON Schema | Objection properties, `additionalProperties: false` |
| `plugin/skills/faff/bin/lib/spec-review-round.ts` | TypeScript | `runRound`: writes the round record, runs the contract, parks |
| `plugin/skills/faff/bin/lib/spec-review-dispatch.ts` | TypeScript | `faff spec-review dispatch`: one fan-out per round under the turn budget |
| `plugin/skills/faff/bin/lib/spec-review-results.ts` | TypeScript | Parses each lens, writes transcripts, aggregates |
| `plugin/skills/faff/bin/lib/spec-review-window.js`, `spec-review-convergence.js` | JavaScript (CommonJS) | `nextRoundNumber`, `roundFilesInDir` |
| `plugin/skills/faff/bin/lib/evidence-collate.js` | JavaScript (CommonJS) | `collateSpecReviewRounds` refuses a gap in round numbers |
| `plugin/skills/faff/bin/lib/spec-review-admission.ts` | TypeScript | `reviewBinding` hashes the round files for a person's admission |
| `plugin/skills/faffter-noon-evaluate/evaluate-call.mjs` lines 43 to 48 | JavaScript (ES module) | Precedent: a skill script loads `../faff/bin/lib/*.js` with `createRequire` |

Scope statement: the change sits in the spec review path, from the transport's shape gate to the round record, plus one line of reviewer instructions; the other places faff reads a model's formatted answer are surveyed and listed, not fixed.

## Operator decisions of 30 December 2026

These were settled by the operator, in the ticket and in answers given on 30 December 2026. They are not reopened here.

### A format fault alone never parks a ticket and never stops for a person

**Chosen:** A reviewer's answer is read for what it says; extra words, different punctuation or decoration around a recognizable value do not make it invalid, and a format fault alone is never a contract failure that parks. (ratified: human)

### The remediation keyword

**Chosen:** The parser takes the leading keyword and keeps the rest as text; a keyword written in backticks is read as the keyword; a remediation that names neither keyword is a fault of that answer, repaired or routed conservatively, not a contract failure. (ratified: human)

### Round records

**Chosen:** A round that ran always leaves a record. (ratified: human)

### A value that cannot be read: one re-ask, then a documented default

**Chosen:** The reader runs first. If a value is still unreadable, the same reviewer is asked once more, for that value only. If the answer is still unreadable, faff applies the documented default for that field and writes a warning in the round record saying the value was unreadable, what the reviewer wrote, and that the default was applied. For remediation the default is `revise-spec`: the spec is revised and reviewed again, so a reviewer that meant `reslice` can say so readably in the next round, and the round limit bounds the loop. No path sends a ticket to a person or to re-planning because a value could not be read. The default is a documented rule, not a guess about what the reviewer meant. Severity is still never read lower than written. (ratified: human)

### Where the kept text goes

**Chosen:** An optional `as_written` object on the objection holds the reviewer's verbatim text for each field faff read differently or could not read. (ratified: human)

### What a severity re-ask accepts (decided 31 December 2026)

**Chosen:** A severity re-ask counts only when the reply is `critical`, `major` or `minor`. Any other reply, `observation` included, is not a readable severity, and the documented default `critical` applies. A finding written as a finding is never downgraded by the re-ask. (ratified: human)

### How far this ticket goes

**Chosen:** This ticket fixes the spec review path. The other places in the survey are listed and described as five follow-ups, not filed, with the code review answers first. (ratified: human)

## OUT OF SCOPE

| Item | Why it is out | Where a future ticket would extend it |
|---|---|---|
| The remediation vocabulary (`revise-spec`, `reslice`) | Settled by the ticket | `review-vocab.js` `SPEC_REVIEW_REMEDIATIONS` |
| How a round routes once a value is read | Settled by the ticket; `routeRejectApproach` is unchanged for read values. Its one change is that a defaulted severity never sends a round to plot (see "Re-ask and documented defaults") | `spec-review.js` lines 46 to 66 |
| The other parsers in the survey (code review verdict, spec readiness, holdout verdict, judge verdict blocks, PRD readiness) | Operator decision of 30 December 2026: listed and described with sizes below, not filed | Each passes its field through `answer-reading.ts` |
| `as_written` in collated evidence, the evidence-v0.4 schema and the review findings table | FAFF-1560 (the table of review findings on the ticket), which FAFF-1559 blocks: it reads `as_written` and `round-<n>.rejected.json`, added here, and renders `as_written` as untrusted text | `evidence-collate.js` `collatedItem`, FAFF-1560 |
| The build judge's missing verdict block | FAFF-1285 (open: the build judge parks with `no-verdict-block` when phase 2 returns no block) | `adversarial-judge-scrub.js` |
| `aggregate.mjs` `mapSeverity` mapping an unknown word to non-gating `null` | Unreachable once the parser only emits the four words; a test proves that | `aggregate.mjs` lines 19 to 22 |
| Rewriting a non-canonical heading to the canonical form in the transport | Not needed: both readers use the same rule | `review-call.mjs` `splitFindings` |
| The outage retry and hold limits | Unchanged; they apply only to a lens with no readable finding at all, or a truncated answer | `spec-review-round.ts` `decideRound` |
| Running the eval sweep for the reviewer instruction change, including `refutation-spec-018` and `-019` against the new line | Human-supervised: the pre-merge run is the operator's step; the change is a format instruction, not an autonomous-posture change | `eval/cases/refutation-spec-018.json`, `-019.json` |

## WHAT

### Vocabulary

| Term | Meaning |
|---|---|
| fixed-value field | A field whose value must come from a closed list: severity, remediation, and the bullet field names |
| vocabulary | The closed list of words a field accepts, plus its aliases |
| alias | A listed word that reads as a vocabulary word. One alias exists: severity `blocker` reads as `critical` |
| reading | The result of reading one fixed value: read exactly, read with changes, or unreadable |
| as written | The reviewer's verbatim text for a field, kept when the reading changed it or failed |
| rest | Text after a leading keyword, kept as text |
| finding-shaped section | A `### ` section whose body carries at least one recognized field bullet |
| re-ask | Asking the backend that served a lens once more, in the same dispatch, for one unreadable value only |
| documented default | The fixed value a field takes when it is still unreadable after the re-ask: remediation `revise-spec`, severity `critical`, claim the heading title |
| rejected round record | `round-<n>.rejected.json`: the record of a round the contract refused |

### The reader module

A new TypeScript module, `plugin/skills/faff/bin/lib/answer-reading.ts`, with its committed `.js` emit, an entry in `plugin/skills/faff/tsconfig.json` `include`, and its hashes in `build-manifest.json` (written by `npm run build`). Region `factory`, header in the same form as `spec-review-round.ts` line 2. It is pure and does no I/O. It is the only place the reading rule lives.

```
ENUM ReadingStatus: exact | changed | unreadable

ENUM UnreadableReason:
  empty               # nothing after trimming
  no-word-at-start    # a vocabulary word appears, but not at the start
  several-words       # a second vocabulary word offered as an alternative ("or reslice", "/ reslice", a qualifier)
  negated             # a negation word comes before the vocabulary word
  unknown-word        # no vocabulary word or alias anywhere
  no-separator        # a known key or severity word with no accepted separator after it

RECORD Vocabulary:            # immutable
  words: List<String>         # canonical spellings
  aliases: Map<String,String> # alias -> canonical word; keys and values non-empty

RECORD Reading:               # immutable
  status: ReadingStatus
  value: String | none        # a canonical word; present iff status != unreadable
  as_written: String          # the input with outer whitespace removed
  rest: String | none         # text after the keyword and its boundary; none when empty
  reason: UnreadableReason | none   # present iff status == unreadable

RECORD HeadingReading:
  severity: Reading           # status unreadable when the heading names no severity
  title: String               # text after the severity separator; the whole heading text when unreadable

RECORD FieldLine:             # result of reading one bullet line
  key: String                 # a canonical key
  value: String               # text after the separator (a colon, a dash or =)
  as_written: String          # the line, trimmed

CONSTANT REVIEW_SEVERITY: Vocabulary = { words: REVIEW_SEVERITIES from review-vocab.js, aliases: { "blocker": "critical" } }
CONSTANT REMEDIATION: Vocabulary = { words: SPEC_REVIEW_REMEDIATIONS from review-vocab.js, aliases: {} }
CONSTANT FINDING_KEYS: Vocabulary = { words: ["claim", "evidence", "predicted_consequence", "spec_anchor", "remediation"], aliases: {} }

INTERFACE answer-reading:
  readKeyword(text, vocabulary, options { requireSeparator: Boolean, label: String | none, prefix: Boolean, checkRest: Boolean, commaOffers: Boolean }) -> Reading
  readSeverityHeading(line, options { anyLevel: Boolean, strict: Boolean }) -> HeadingReading | none   # none: not a heading line
  readFieldLine(line, keys, options { strict: Boolean }) -> FieldLine | none                          # none: not a field line
  # strict: accept only today's forms, for code review (see "Strict reading" below)
```

The two lists come from `plugin/skills/faff/bin/lib/review-vocab.js`, required as `./review-vocab` (`SPEC_REVIEW_REMEDIATIONS` at line 14, `REVIEW_SEVERITIES` at line 17), so no list is copied and the dependency stays in faff's library. The alias map lives only in `answer-reading.ts`.

The `.mjs` callers load the emit with `createRequire(import.meta.url)`, as `evaluate-call.mjs` line 43 does: `requireLib("../faff/bin/lib/answer-reading.js")`. Two facts make this work: `code-review.mjs` lines 9 to 13, beside `review-call.mjs`, already imports `../faff/bin/lib/*.js`, so the skills sit beside `faff` wherever they are installed; and the TypeScript build emits CommonJS (`tsconfig.json`, `"module": "commonjs"`). No `.mjs` file loads a TypeScript-emitted module today, so before wiring the callers the builder loads it with one scratch script from the source tree and from an install-layout copy of `plugin/skills/` outside the repository.

### The objection, with `as_written`

The objection gains two optional fields. Everything else is unchanged.

```
RECORD Objection (round record and verdict block):
  lens: String
  severity: String                 # in the verdict block and round record: blocker | major | minor, after aggregate.mjs maps critical to blocker
                                   # in the parser's entry: critical | major | minor | observation
  claim, evidence, predicted_consequence, spec_anchor: String   # optional, as today
  remediation: "revise-spec" | "reslice"                         # optional; never any other value
  as_written: Map<FieldName, String>   # optional; present only when at least one entry exists, never as {}
    # FieldName is "severity", "remediation" or "claim": the fields that decide the vote or the route;
    # a dash or = reading of evidence, predicted_consequence or spec_anchor is named only in the warnings
    # "severity": the heading line as written, present when the severity was read with changes or was unreadable
    # "remediation": the remediation text as written, present when it was read with changes or was unreadable
    # "claim": the claim line as written, present when the claim was read through a dash or = separator
    # each value is one line, control characters replaced by a space, cut to 500 characters with "..."
  defaulted: List<FieldName>           # optional; the fields whose value is a documented default

  CONSTANT a field in defaulted has its documented default as its value, and as_written holds what the reviewer wrote, when anything was written
```

Example, read with changes: `{"lens":"methodology","severity":"major","remediation":"revise-spec","as_written":{"remediation":"revise-spec (em dash) convert the two assumptions ..."}}`.

Example, unreadable after the re-ask: `{"lens":"methodology","severity":"major","remediation":"revise-spec","as_written":{"remediation":"none (advisory)"},"defaulted":["remediation"]}`.

Lens and verdict are set by faff: the lens from the `--lens` argument, the verdict from `aggregate()`. `spec_anchor` is free text that consumers re-derive with `headingSlug` (`spec-judge-casefile.js` lines 92 and 261). These three stay as they are.

### The parser's result

`parseRefutation` keeps its shape and adds reading notes:

```
RECORD ReadingNote:
  lens: String
  title: String          # the finding heading's title
  field: "severity" | "remediation" | "claim" | FieldName of a field line read through a dash or = separator
  as_written: String
  value: String | none   # present for a changed reading
  reason: UnreadableReason | none

RefutationEntry gains:   readings: List<ReadingNote>    # may be empty
ParseFault gains:        readings: List<ReadingNote>, as_written: String | none
```

The reading notes do not change `aggregate()`, which reads only `lens`, `outcome`, `objections` and `kind`.

## HOW

### The reading rule

`readKeyword` reads one fixed value. Reading removes outer whitespace, decoration, case and separators inside a word, and takes a leading keyword. It stops there.

```
CONSTANT DECORATION = backtick, "*", "_", straight double and single quotes, curly quotes (U+201C, U+201D, U+2018, U+2019), "[", "]", "(", ")"
CONSTANT WORD_SEPARATORS = space, "-", "_"
CONSTANT BOUNDARY = end of text, whitespace, or one of: U+2014 (em dash), U+2013 (en dash), ":", ",", ".", ";", "(", "/", "|"
                    and "-" only when whitespace or end of text follows it
CONSTANT NEGATIONS = "not", "no", "never", "without", "don't", "do not"

FUNCTION compact(s): lower case of s with every space, "-" and "_" removed

PROCEDURE readKeyword(text, vocabulary, options):
  1. written := text with outer whitespace removed
  2. IF written is empty: RETURN unreadable(written, empty)
  3. s := written
     IF options.label is set AND s starts with the label (any case), optional DECORATION, then ":":
       remove that prefix and any following whitespace and DECORATION
     IF options.prefix is set AND s starts with a list number (digits then "." or ")") or the word "Finding" and a number,
       followed by ":", ".", ")", U+2014, U+2013 or " - ": remove that prefix and the whitespace after it
  4. Remove leading DECORATION and whitespace from s
  5. runs := the first three runs of letters at the start of s, each pair joined by exactly one WORD_SEPARATORS character
  6. FOR k := 3 down to 1:
       a. IF compact(first k runs) does not equal compact(w) for any w in vocabulary.words or vocabulary.aliases keys: continue
       b. after := s after the k-th run, with leading closing DECORATION removed
       c. IF options.checkRest AND offersAlternative(after, vocabulary, options.commaOffers): RETURN unreadable(written, several-words)
          # checked before the separator rule, so "### minor or major: t" reports several-words, not no-separator
          IF options.requireSeparator AND after starts with whitespace that is not followed by a BOUNDARY character:
            remember that a word matched at the start with no separator; continue
       d. IF after is not at a BOUNDARY: remember that a word matched at the start with no separator; continue
       e. value := w, or aliases[w] when w is an alias
       f. rest := after with leading BOUNDARY punctuation, DECORATION and whitespace removed (repeat until none); none if empty
       g. status := exact IF written equals value ELSE changed
       h. RETURN Reading { status, value, as_written: written, rest }
  7. IF step 6c or 6d remembered a match: RETURN unreadable(written, no-separator)
  8. No vocabulary word at the start:
       IF a vocabulary word or alias appears later in s AND the word before it is in NEGATIONS: RETURN unreadable(written, negated)
       IF a vocabulary word or alias appears later in s: RETURN unreadable(written, no-word-at-start)
       RETURN unreadable(written, unknown-word)

PROCEDURE offersAlternative(after, vocabulary, commaOffers):
  RETURN true IF after, past leading whitespace, DECORATION and one optional ",", starts with "or", "and/or", "/" or "|" followed by
  optional whitespace and DECORATION and then a vocabulary word or alias at a boundary ("or reslice", "/reslice", ", or reslice")
  ALSO RETURN true IF commaOffers AND after starts with "," followed directly (past whitespace and DECORATION) by a vocabulary word at a boundary
  # commaOffers is set for severity only ("### minor, major: t" must not read as the lower word); for remediation a comma starts
  # an explanation ("revise-spec, reslice is overkill here" reads as revise-spec)
  # A vocabulary word later in the explanation ("revise-spec (em dash) the scope is sound, so no reslice") is kept as text, not a second choice
```

Notes on the rule:

- Decoration need not be balanced: `revise-spec**`, `"revise-spec` and `**revise-spec**` read as `revise-spec`.
- Separators inside a word are ignored, so `revise spec`, `revise_spec`, `Revise-Spec` read as `revise-spec`, and `re-slice`, `re slice` read as `reslice`. `revise-specification` does not read: its letter runs are `revise` and `specification`, which compact to `revisespecification`, not `revisespec`, so no vocabulary word matches and the reason is `unknown-word`.
- `revise-spec or reslice`, `revise-spec/reslice` and the heading `### observation (could be major): t` are unreadable (several words): the second word is offered as an alternative, and faff never picks one. A vocabulary word that appears later in the explanation is part of the kept text: `revise-spec (em dash) the scope is sound, so no reslice is needed` reads as `revise-spec`. This follows the operator decision that the parser takes the leading keyword and keeps the rest as text.
- `none`, `n/a`, `High` and `either revise-spec or reslice` are unreadable.
- Whitespace-only differences are exact; any other difference (case, decoration, separators, a rest) is a change.

Anti-pattern: mapping an unknown word to the nearest vocabulary word (`High` to `major`, `fix` to `revise-spec`). Why: that is guessing, and a guessed remediation changes the route.

Anti-pattern: taking the first of two keywords. Why: `revise-spec or reslice` does not say which; the value is re-asked, then takes the documented default.

### Severity headings

`readSeverityHeading` reads a finding heading. Both the parser and the transport call it, so the two can no longer disagree about what counts as a finding (FAFF-1056 was that disagreement).

```
PROCEDURE readSeverityHeading(line, options):
  0. IF options.strict: RETURN the strict reading below
  1. IF options.anyLevel: the line must start with one to six "#" then whitespace
     ELSE: the line must start with exactly "###" then whitespace (a fourth "#" means not a finding boundary)
     Otherwise RETURN none
  2. h := the text after the hashes and whitespace
  3. r := readKeyword(h, REVIEW_SEVERITY, { requireSeparator: true, label: "Severity", prefix: true, checkRest: true, commaOffers: true })
     # checkRest refuses a second severity offered as an alternative after the word ("### minor, major: t", "### minor or major: t"),
     # the same rule as a remediation; a title that merely mentions a severity word later ("### major: minor typo") is kept
  4. IF r is unreadable: RETURN { severity: r, title: h trimmed }
  5. tail := r.rest
     IF the text right after the word and any closing DECORATION, after optional whitespace, began with "(":
       qualifier := text up to the matching ")"
       IF qualifier, after leading whitespace, starts with "or", "and/or", "/", "could be", "maybe", "possibly" or "might be",
          followed by a severity word or alias at a boundary: RETURN { severity: unreadable(h, several-words), title: h }
       # Any other qualifier is kept as text, even one that mentions a severity word ("also blocks the minor cleanup"),
       # the same rule as a remediation explanation
       tail := text after ")", with a leading separator (":", U+2014, U+2013, " - ") and whitespace removed
  6. status := exact IF the line is "### " + value + ":" followed by whitespace or end, with value in lower case and no label, decoration or qualifier
               ELSE changed
  7. RETURN { severity: Reading { status, value: r.value, as_written: line trimmed }, title: tail or "" }
```

Heading forms and what they read as:

| Heading | Severity | Title |
|---|---|---|
| `### major: t` | `major`, exact | `t` |
| `### Major: t` | `major`, changed | `t` |
| `### MAJOR (em dash) t` | `major`, changed | `t` |
| `### [major]: t` | `major`, changed | `t` |
| `### **major**: t` | `major`, changed | `t` |
| `### **major:** t` | `major`, changed | `t` |
| `` ### `major`: t `` | `major`, changed | `t` |
| `### major (sequencing): t` | `major`, changed | `t` |
| `### Severity: major (em dash) t` | `major`, changed | `t` |
| `### blocker: t` | `critical`, changed | `t` |
| `### major. t` | `major`, changed | `t` |
| `### Major rework of X` | unreadable (no-separator) | `Major rework of X` |
| `### major t` | unreadable (no-separator) | `major t` |
| `### 1. major: t` | `major`, changed | `t` |
| `### Finding 1 (em dash) major: t` | `major`, changed | `t` |
| `### Note on major: t` | unreadable (no-word-at-start) | `Note on major: t` |
| `### High: t` | unreadable (unknown-word) | `High: t` |
| `### major (could be minor): t` | unreadable (several-words) | whole heading |
| `### minor, major: t` or `### minor or major: t` | unreadable (several-words) | whole heading |
| `### minor / major: t` | unreadable (several-words) | whole heading |
| `### major (also blocks the minor cleanup): t` | `major`, changed | `t` |
| `### major: minor typo in the table` | `major`, exact | `minor typo in the table` (the title is not checked) |

A heading word with no separator after it is not read as a severity, so a title that starts with a severity word (`### Major rework of X`) is not a rating: in step 3 `requireSeparator` makes whitespace alone not a boundary, and `readKeyword` returns `no-separator`.

### Strict reading

With `strict: true` the reader accepts exactly what today's regular expressions accept, and nothing else:

```
readSeverityHeading(line, { strict: true }):
  the line is "###", optional whitespace, an optional "[", one of critical | major | minor | observation in any case,
  an optional "]", optional whitespace, then ":", "-" or U+2014; the title is the rest, trimmed
  (today's SEVERITY_HEADING_RE, review-call.mjs line 600). Any other line gives severity unreadable.
readFieldLine(line, keys, { strict: true }):
  the line starts at column zero with "-", optional whitespace, an optional "*", "**", "_" or "__", one of the four keys
  claim | evidence | predicted_consequence | spec_anchor in any case, the same optional emphasis, optional whitespace, then ":"
  (today's FINDING_BULLET_RE, review-call.mjs line 738). Any other line gives none.
```

No prefix, label, alias, dash separator or indentation is read in strict mode, and `remediation` is not a key. A test runs both readers over the existing transport test cases and asserts strict mode decides each exactly as the old regular expressions did.

### Field lines

`readFieldLine` reads a bullet line in a finding section.

```
PROCEDURE readFieldLine(line, keys, options):
  0. IF options.strict: RETURN the strict reading above
  1. The line must start with zero to three spaces, then a bullet marker ("-", "*", "+", or one or more digits followed by "." or ")"),
     then optional whitespace. Otherwise RETURN none
  2. s := the text after the marker
  3. r := readKeyword(s, keys, { requireSeparator: true, label: none, checkRest: false })
     # for field lines BOUNDARY also includes "=", so "- claim = C" reaches step 6 below
     IF r is unreadable: RETURN none
  4. after := s after the key word and any closing DECORATION, with whitespace removed
  5. IF after starts with ":":
       value := text after ":", with leading closing DECORATION and whitespace removed
       RETURN FieldLine { key: r.value, value, as_written: line trimmed }
  6. IF after starts with U+2014, U+2013, "-" or "=":
       value := text after that separator, with leading DECORATION and whitespace removed
       RETURN FieldLine { key: r.value, value, as_written: line trimmed }   # different punctuation, same reading
  7. RETURN none
```

Field line forms:

| Line | Reads as |
|---|---|
| `- claim: C` | `claim` = `C` |
| `- **claim:** C`, `- **claim**: C`, `- _claim_: C`, `` - `claim`: C `` | `claim` = `C` |
| `* claim: C`, `+ claim: C`, `1. claim: C`, `  - claim: C` | `claim` = `C` |
| `- Claim : C`, `- claim:C` | `claim` = `C` |
| `- spec anchor: x`, `- spec-anchor: x` | `spec_anchor` = `x` |
| `- Claim (em dash) C`, `- claim = C` | `claim` = `C` |
| `- remediation - revise-spec` | `remediation` = `revise-spec` |
| `- remedy: revise-spec` | not a field line |
| `- claims are weak` | not a field line |

The field value extent rules of FAFF-1240 (a single line for `spec_anchor` and `remediation`; continuation lines for the other three, up to the first blank line after content) are unchanged.

### The parser adopts the reader

In `parse-refutation.mjs`:

1. Load the reader with `createRequire`. Remove the local `SEVERITY_HEADING_RE` (line 42) and `BULLET_RE` (line 49). Keep `BULLET_RE` as an export only if a test outside this change imports it; the drift test that imports it today is replaced (below). Update the header comment at lines 20 to 23, which says the module imports nothing.
2. `splitSections` calls `readSeverityHeading(line, { anyLevel: false })`. A section's `severity` is the read value, or null when unreadable. Its `title` is the returned title. It keeps the heading reading for notes.
3. `parseBullets` calls `readFieldLine(line, FINDING_KEYS)`. A field line read through a dash or `=` separator gives a `read:` note. An indented field line (one to three spaces) counts only in a section that has no field line at column zero, so a quoted `  - claim:` inside an `evidence` value cannot start a new field.
4. Severity:
   - A section whose severity was read with changes yields an objection with `as_written.severity` = the heading line, and a note.
   - A section whose severity is unreadable and which is finding-shaped is an unread value: it is re-asked, then takes the documented default `critical` (see "Re-ask and documented defaults"). It no longer faults the lens. `as_written.severity` keeps the heading.
   - A section whose severity is unreadable and which is not finding-shaped is skipped as prose, as today (FAFF-1056).
5. Remediation, replacing line 232: when the `remediation` key was read, call `readKeyword(value, REMEDIATION, { requireSeparator: false, label: none, checkRest: true })`.
   - exact: `remediation` = the value.
   - changed: `remediation` = the value, `as_written.remediation` = the text as written, and a note.
   - unreadable: an unread value. `as_written.remediation` keeps the text as written; the value comes from the re-ask, or the documented default `revise-spec`, and a note.
   - An empty value (`- remediation:` with nothing after it) is unreadable (empty), an unread value.
6. A gating section with no readable `claim` is an unread value: the claim comes from the re-ask, or the documented default (the heading title). It no longer faults the lens.
7. `faultMessage` (line 265) adds `as_written=<JSON string>` and `reading=<reason>` when present.
8. `classifyRefutation` (line 273) takes an optional fourth argument, the resolutions from the re-ask (none means every unread value takes its default), and returns `readings` beside `entry` and `diagnostic`: the entry's notes on success, the fault's notes on a fault. The only faults left are an answer with no finding section (none with a readable severity, none finding-shaped) and the truncated answer. The fault entry it builds (`{ lens, outcome: "unavailable", kind, objections: [] }`) is unchanged. The `Tools.classifyRefutation` type in `spec-review-results.ts` line 23 gains `readings: List<ReadingNote>`.

The parser never emits a severity outside `critical`, `major`, `minor` and `observation`.

### The transport adopts the reader

In `review-call.mjs`, which code review also uses. The lenient reading applies only when the caller asks for it: the spec review requests built by `build-lens-requests.mjs` pass `--answer-reading lenient`; without the flag the transport reads with `{ strict: true }`, exactly today's forms (`SEVERITY_HEADING_RE` line 600, `FINDING_BULLET_RE` line 738), so code review's guard and shape decisions do not change. Both modes use the one reader, and steps 2 to 5 pass `strict` accordingly.

1. Load the reader with `createRequire`. The precedent for this skill importing faff library code is `code-review.mjs` lines 9 to 13 and `review-spawn.mjs` line 33. Four comments in `review-call.mjs` say it imports no faff library code ("Zero-dependency: node:http(s)/node:fs only", line 15; "no faff CommonJS imports", lines 1045, 1256 and 2615). Reword them to say it imports `answer-reading.js` and nothing else from faff; the three local mirrors they describe stay.
2. `splitFindings` (line 602) calls `readSeverityHeading(line, { anyLevel: false, strict })` in place of `SEVERITY_HEADING_RE` (line 600). Section boundaries do not change: `splitFindings` already starts a section at every `### ` line (`HEADING_LINE_RE`, line 599), and a heading without a recognized severity is already a section with `severity: null`. Only the severity read from the heading changes. `validateFindingsShape` (line 668) calls an answer `garbled` when no section has a severity (lines 672 to 676). In lenient mode it also accepts a finding-shaped section (a body line that `readFieldLine(line, FINDING_KEYS)` reads), the parser's own test for a finding. So `### Major rework of the cache layer` with a claim bullet reaches the parser and its severity re-ask instead of exiting 10. An answer with neither, such as `### Analysis` prose, stays `garbled` in both modes; strict mode is unchanged. A body whose every heading is `### **major**: t` becomes findings-shaped. The clean-pass reading in `normaliseCleanRefutation` (FAFF-927, FAFF-1053, FAFF-1154, FAFF-1222, FAFF-1238) is unchanged apart from the two guard tests in steps 3 to 5.

3. `SEVERITY_LIKE_HEADING_RE` (line 731) becomes `readSeverityHeading(line, { anyLevel: true, strict })` returning a readable severity. It is used at lines 756 and 761.
4. `MID_LINE_SEVERITY_RE` (line 733), used at line 818: true when any run of one to six `#` in the remainder, followed by whitespace, starts text that `readSeverityHeading` with `{ anyLevel: true, strict }` reads as a severity.
5. `FINDING_BULLET_RE` (line 738), used at lines 828 and 832: true when `readFieldLine(line, FINDING_KEYS, { strict })` returns a field line. In lenient mode this adds `remediation` to the key set the guard sees, so a clean sentence followed by `- remediation: x` is no longer a clean pass.
6. The auto-refute and fixture-cap rewrites (lines 1021 and 1242) keep writing canonical headings from `s.title`, which keeps its meaning (the text after the severity separator). They act only on a section with a read severity, so an unread one reaches the parser as written.

The parity test `FAFF-1223 FINDING_BULLET_RE stays in parity with parse-refutation BULLET_RE` (`test/adversarial-call.test.mjs` line 4210) is replaced by a test that both files' field-line and heading decisions come from `answer-reading.js`. Its assertion at line 4229 that an indented `  - claim:` is not a field line is reversed.

Effects on the shared transport: with `--answer-reading lenient`, guard decisions become stricter and the shape gate more lenient, for spec review only. Code review keeps the strict reading, so its downstream parsers (survey below) see no newly accepted form until the code review follow-up.

### `aggregate.mjs` and the contract carry `as_written`

1. `aggregate.mjs` `carryTriple` (line 53) copies `as_written` from the source objection when it is an object, and `defaulted` when it is a list. Observations are still dropped by `mapSeverity` (line 74), so an observation's `as_written` does not reach the block; its note still reaches the warnings.
2. `computeSpecReviewVerdict` (`contract-defs-review.js` around line 213) keeps `as_written` and `defaulted` when present and not null, as given, with no violation. A mistyped value then fails the schema check, following the FAFF-1267 precedent at lines 232 to 235 (collated-evidence fields kept as written so a mistyped one fails the schema instead of vanishing).
3. `spec-review-verdict.schema.json` objection properties gain `"as_written": { "type": "object", "propertyNames": { "enum": ["severity", "remediation", "claim"] }, "additionalProperties": { "type": "string" } }` and `"defaulted": { "type": "array", "items": { "enum": ["severity", "remediation", "claim"] }, "uniqueItems": true }`, and the description gains one sentence naming FAFF-1559 and the field and saying its values are the reviewer's own untrusted text, never faff's reading.
4. `contract-defs-describe.js` gains field rows for `objections[].as_written` and `objections[].defaulted` beside the remediation row at line 382.
5. `runRound` writes the block's objections, `as_written` included, into `round-<n>.json` as today. Cap, churn and convergence read only lens, severity, claim and anchor, so they are unaffected. `spec-judge-evidence.js` passes standing objections whole (line 304), so `as_written` reaches the spec judge's evidence bundle as data, one bounded line per field. The judge's case file is built from named fields only (`spec-judge-casefile.js` lines 92 to 95 and 178 to 181), so `as_written` never reaches the judge's prompt. A test pins that.
6. `evidence-collate.js` `collatedItem` (line 71) copies named fields only, so `as_written` does not reach collated evidence. That is intended (see OUT OF SCOPE).

### Severity is never read more leniently than written

An unreadable severity on a finding-shaped section is never mapped to `observation` and never dropped. It goes through the re-ask below, and if the re-ask does not give a readable severity, the documented default is `critical`, the highest word in the vocabulary, so a finding is never recorded lower than the reviewer could have meant. `aggregate.mjs` `mapSeverity` would map an unknown word to non-gating `null` (lines 19 to 22); that path stays unreachable from reviewer text because the parser emits only the four words. A test asserts this over every row of the reader's table.

### Re-ask and documented defaults

This section implements the operator decision "A value that cannot be read: one re-ask, then a documented default".

A value needs a re-ask when the lens's answer was served (transport exit 0) and one of these holds after the reader:

| Value | Re-ask question | Documented default if still unreadable |
|---|---|---|
| Severity of a finding-shaped section | Reply with one word: `critical`, `major` or `minor` (operator decision of 31 December 2026) | `critical` (the highest; never lower than written) |
| Remediation of a methodology finding at any gating severity | Reply with one word: `revise-spec` or `reslice` | `revise-spec` |
| Claim of a gating section that has no readable `claim` | Reply with the claim in one sentence | The section's heading title, as written |

An unreadable remediation on an observation is not re-asked: observations are dropped before the verdict (`aggregate.mjs` line 74), so it never reaches routing. Its `as_written` and an `unread:` note are kept.

How the re-ask works:

1. `parse-refutation.mjs` exports `unreadValues(stdout, lens) -> List<UnreadValue>`, where `UnreadValue = { lens, section: Integer, title, field: "severity" | "remediation" | "claim", as_written }`. It uses the same reader and changes nothing.
2. `spec-review-dispatch.ts`, after the fan-out and before recording, collects the unread values of every served lens.
3. For each value it sends one request to the backend that served that lens: the chain entry at the index named in the lens's provenance header (`servingAttribution`, `parse-refutation.mjs` line 137, on the chain in `descriptor.backends_path`). That is the same reviewer, not the next backend in the chain. The request goes through `review-call.mjs` with `--backends-json` holding that one entry, `--expect contract` (raw output, no findings-shape gate; the FAFF-940 mode at line 1963), `--max-tokens 64`, a `--system` file written by the dispatch from a fixed template held in `spec-review-dispatch.ts`, the body as a `--diff` file with `--diff-kind prose` holding the finding's heading, its claim (or its first 20 lines when there is no claim) and the question from the table. No new prompt file is added. The header is the transport's: `ensureHeader` (`review-call.mjs` line 915) replaces the first header line before any finding heading with one built from the serving backend, and `servingAttribution` reads that line, so reviewer text cannot pick the target. When `servingAttribution` returns null (for example a header with `host: default`), or its index is outside the prepared chain, or the model it names is not the model of that chain entry (the same check `captureServed` makes, `spec-review-results.ts` lines 85 to 91), no re-ask runs and the value takes its default with the reason `serving backend unknown`.
4. The re-asks of one round run in parallel, each bounded by the time left in the turn budget. They never return 124: a re-ask cut short by the deadline counts as unanswered. At most 8 re-asks are sent per lens per round, in section order; any further unread value of that lens takes its default with the reason `re-ask limit`, so a reviewer cannot multiply calls by writing many unreadable findings.
5. The reply is read with the same reader: `readKeyword` for severity and remediation, and for the claim any non-empty first line after outer whitespace and decoration are removed. For severity and remediation the reply counts only when it is the bare word: a reading with any rest, or more than one line of text, is unreadable and the default applies. So the reply cannot carry a reason or an instruction, only the one word the question asks for. The reply read is the trimmed stdout of `--expect contract`, which has no header: that mode skips `ensureHeader` (`review-call.mjs` lines 2784 to 2789).

   A severity reply counts only when it is `critical`, `major` or `minor`; `observation` or any other word is unreadable and `critical` applies, so the re-ask never downgrades a finding to a non-gating one. What the re-ask cannot do either is hide a change: the `re-ask:` warning names the original text and the reply, and `as_written` keeps the original on the record.
6. The dispatch passes the results to the recorder as resolutions: `Resolution = { lens, section, field, value, via: "re-ask" | "default", reply: String | none }`. `classifyRefutation(stdout, lens, truncated, resolutions)` applies each resolution to that section. A value read from the reply has `via: "re-ask"`; a value still unreadable, a re-ask that failed, was cut short, or was not run because no budget was left, has `via: "default"` and takes the table's default.
7. Standalone `faff spec-review record-results` runs no re-ask: every unread value takes its default, with a note that no re-ask ran.

The rest of the recording is unchanged: the lens votes with its findings, the round records, and the round routes on what was read or defaulted.

The objection keeps the record of what happened, in two fields:

- `as_written` keeps what the reviewer first wrote for that field, as for any reading.
- `defaulted` is an optional list of the field names whose value is a documented default, for example `["remediation"]`.

A defaulted severity never sends the round to plot. `routeRejectApproach` (`spec-review.js` lines 59 to 61) leaves out of its plot scope any methodology objection whose `defaulted` list holds `severity`; a defaulted remediation reads as `revise-spec` there as everywhere. A methodology severity read as `critical` still routes to plot as today. So an unread severity or remediation leads to a spec revision and a new round, never to a person or re-planning; the reviewer can write `critical` or `reslice` readably next round, and the round limit (`appetite` cap) bounds the loop. Routing of read values is unchanged.

`spec-review-results.ts` writes each re-ask's request and reply as `round-<n>-<lens>.reask-<k>.md`, beside the lens transcript, with the same `.retry-<j>` suffix rule when the name exists. The request kept is the fixed system template plus the body, never the backend chain entry. These transcripts are evidence beside the round record, outside the admission digest (`reviewBinding`): the value read from a reply is on the round record, with `as_written` keeping what the reviewer first wrote and `defaulted` naming any default.

Two cases stay outside this rule, because no single value is unreadable:

- An answer with no section that has a readable severity or is finding-shaped, and no clean pass (`no recognised finding section`), stays a fault of that lens, as today. That includes a clean sentence followed by a field bullet, as with `- claim:` today. The shape gate sends it to the next backend (exit 10, `review-call.mjs` lines 668 to 676); if every backend answers so, the chain exits 5 (`chainTerminalExit`, line 2043) and the lens is recorded unavailable, `infra-configured` (`spec-review-results.ts` line 134). Interactive prep surfaces the outage (`surface-outage`) for the operator to retry or park; autonomous prep retries, then holds.
- A truncated answer stays the FAFF-990 hold (`infra-configured`).

These are a reviewer that did not answer, not a format fault in an answer.

### Warnings name every reading

`cmdRecordResults` collects the reading notes of every lens (the `readings` that `classifyRefutation` returns) and the dispatch's re-ask notes, and passes them to the round:

- `ReviewOutput` gains a third argument: `(text, served, notes: List<String>)`.
- `RoundOpts` gains `extraWarnings: List<String>`, appended to `warnings` before window governance runs.
- Standalone `faff spec-review record-results` writes each note to stderr, one per line.
- The transcript's `## Parser diagnostics` section lists that lens's notes.

Every value taken from a reviewer (a title, an as-written text, a reply, a claim excerpt) is written as a JSON string (`JSON.stringify`), after every control character is replaced by one space and the text is cut to 80 characters with `...`. A quote inside it is escaped, and each note is one line, so reviewer text cannot add a line or a fake note to the warnings, the prep log or stderr. In the formats below, `<json ...>` marks such a JSON string:

```
read: <lens> <json title> <field> <json as written> as <value>
unread: <lens> <json title> <field> <json as written> (<reason>)
re-ask: <lens> <json title> <field> answered <json reply> as <value>
default: <lens> <json title> <field> <json as written> unreadable after re-ask (<why>); documented default <value> applied
contract: <objection reference> (<lens>, <severity>, <json claim excerpt>) <json contract error text>
```

`<why>` is one of `reply unreadable`, `re-ask failed: <status>`, `re-ask cut short by the turn budget`, `no turn budget left`, `serving backend unknown`, `re-ask limit` or `no re-ask in standalone record-results`.

Example from the FAFF-1561 round: `read: methodology "the build waits on a chain the spec records as prose, not ..." remediation "revise-spec (em dash) convert the two assumptions into explicit blocked-by links ..." as revise-spec`.

Example of a default: `default: methodology "the slice has no owner" remediation "none" unreadable after re-ask (reply unreadable); documented default revise-spec applied`.

Prep already copies the round's `warnings` into its log; `faff-prep/SKILL.md` does not change.

### A round that ran always leaves a record

In `spec-review-round.ts` `runRound`, every path that parks with `CAUSE.contract2` or `CAUSE.contract1` leaves `round-<n>.rejected.json` in place of deleting the record:

| Path today | Line | New behaviour |
|---|---|---|
| No single parseable block | 584 | Write `round-<n>.rejected.json`: `{ verdict: null, objections: [], rejected: { cause, error: "expected one spec-review-verdict block, found <k>" or "the block is not valid JSON" } }` |
| Block with no verdict or no objections array | 587 | Write it with the block's verdict and objections and `error: "verdict or objections missing"` |
| Contract fail-loud | 599 to 601 | Write `round-<n>.rejected.json` atomically (`writeJsonAtomic`) with the verdict, objections and `rejected.error` = the fail-loud text, then remove `round-<n>.json` |
| Contract not conformant | 603 to 605 | The same, with `rejected.error` = the violations joined with "; " |

`rejected` also carries `at` (ISO time). The cause strings in `CAUSE` (line 118) stay as they are; tests pin them (`test/spec-review-round.test.mjs` lines 696 and 697).

The contract's error text goes into the decision's `warnings` as `contract: ...` lines, and into `rejected.error` in the record, each written as a JSON string like every other value. For each `objections[<i>]` or `objection[<i>]` reference in the text, the warning names that objection's lens, severity and the first 60 characters of its claim. Example: `contract: objections[0] (methodology, major, "The slice cannot start until ...") remediation: value not in enum [revise-spec, reslice]`.

Round numbering and readers:

- `spec-review-convergence.js` exports `rejectedRoundFilesInDir(dir)`, matching `^round-(\d+)\.rejected\.json$`. `roundFilesInDir` (line 146) is unchanged.
- `nextRoundNumber` (`spec-review-window.js` lines 50 to 62) takes the maximum over both lists, so a rejected round's number is never reused and `decision-<n>.json` is never overwritten.
- Cap, churn, convergence, `round_recorded` and the spec judge keep reading only `round-<n>.json` through `roundFilesInDir`. A rejected round never counts as a review round.
- `collateSpecReviewRounds` (`evidence-collate.js` line 88) treats a number held by a rejected record as present for the gap check at line 102, adds the rejected file's name to `skipped`, and never reads a verdict from it. `rounds` and `rounds_total` count usable rounds only. A number held by both a record and a rejected record is a crash between the two writes: the rejected record wins and `round-<n>.json` is ignored and named in `skipped`.
- `cmdCollateEvidence` (`spec-review.js` line 125) prints a rejected name as `skipped round-<n>.rejected.json (a round that ran and could not be used: <cause>)`.
- `spec-review-admission.ts` `reviewBinding` (lines 39 to 49) builds its digest from `round-1.json` to `round-<rounds_total>.json`, assuming no gaps. With a rejected round in the middle that opens a file that does not exist, and a person's admission fails. Change it to hash, in number order, every file the collation saw: each usable `round-<n>.json` from `collated.rounds` and each rejected file from `collated.skipped`. Its `round` stays `rounds_total`. A directory with no rejected record yields the same digest as today, so stored admissions stay valid.
- `outageAttempt` (`spec-review-round.ts` line 218) stops counting `unavailable` records at a missing number, so a rejected round ends an outage count; harmless, because a rejected round already parks.
- `nextRoundNumber` is also called for build review directories (`resume-store.js` lines 242 and 311). Those never hold a rejected record, so their numbering does not change.
- `collateSpecReviewRounds` returns an empty `skipped` today (line 105), so rejected records are its first entries.
- `prepareApprovedAttachment` already sends any non-empty `skipped` to its `manual` status (`reviewed-attachment.js` line 116), so a loop with a rejected round never gets an automatic approved attachment.

The park on a contract failure stays. With the reader in place, every value the contract checks is read into its vocabulary or absent, and lens and verdict come from faff, so a contract failure can only come from a faff defect. A format fault never parks; a broken contract still stops, and now names the field.

Anti-pattern: keeping a refused record as `round-<n>.json`. Why: cap, churn, convergence and collation would count a non-conformant record; `evidence-collate.js` refuses the whole collation on a remediation outside the vocabulary (lines 113 to 115).

### Reviewer instruction wording

The only prose change. `plugin/skills/faffter-dark-spec-review/refute-methodology.md` line 34 becomes one line that asks for the keyword alone first:

```
- remediation: write the keyword alone first, `revise-spec` or `reslice`; put any reason after it, after " (em dash) " or on the next line (for example `- remediation: revise-spec (em dash) add the blocking link`). Use `revise-spec` for missing dependency links or ordering metadata fixable within this slice; `reslice` for unsound scope, value or sequencing requiring a different increment. Keep the objection and severity; remediation only chooses the repair route. Critical findings always require re-slicing.
```

In the file the example uses the real em dash, which is what reviewers already write. One line changed, no lines added, no `SKILL.md` file touched.

### Errors

| Situation | Retryable | What the caller sees |
|---|---|---|
| A value read with changes | Not an error | The round routes; a `read:` warning |
| An unreadable value, answered readably on re-ask | Not an error | An `unread:` and a `re-ask:` warning; the round routes on the answer |
| An unreadable remediation, still unreadable after re-ask | Not an error | `revise-spec` applied, `defaulted: ["remediation"]`, a `default:` warning; the spec is revised and reviewed again |
| An unreadable severity, still unreadable after re-ask | Not an error | `critical` applied, `defaulted: ["severity"]`, a `default:` warning; the round routes to a spec revision, never to plot |
| A gating section with no claim, still none after re-ask | Not an error | The heading title used as the claim, `defaulted: ["claim"]`, a `default:` warning |
| A re-ask that failed, was cut short or had no budget | Not an error | The documented default, with the reason in the `default:` warning |
| An unreadable remediation on an observation | Not an error | No re-ask; `as_written` and an `unread:` warning; the observation is dropped from the verdict as today |
| A clean sentence followed by a field bullet, from every backend in the chain | Yes, as an outage | No readable finding: lens `unavailable` (`infra-configured`); interactive surfaces it, autonomous retries then holds |
| An answer with no readable finding at all, or a truncated answer | Yes, as an outage | Lens `unavailable` (`model-transient` or `infra-configured`), as today |
| A contract failure | No: a faff defect | `park` with the existing cause, `contract:` warnings naming the field, `round-<n>.rejected.json` |

### Failure modes

- A reviewer that keeps writing unreadable values makes every round take a default and revise. Sign: `default:` warnings in consecutive rounds from one lens. Proceed; the round limit ends the loop with the existing cap park, a park on repeated objections, not on one format fault. If it happens often, change the reviewer.
- The `critical` default makes a lens vote to reject. A design lens's `critical` routes to a prep revision; a defaulted methodology `critical` is kept out of the plot route. Sign: `default: ... severity` warnings. Proceed; the next round reads the real severity.
- A keyword the reviewer did not mean is read, for example `revise-spec` followed by text arguing for a new increment. Sign: the `read:` warning shows the rest of the line, and `as_written` keeps it. Proceed: the reviewer chose the keyword.
- An answer offering both keywords (`revise-spec or reslice`) is unreadable; an explanation that only mentions the other keyword later is read by its leading keyword. Sign: `unread: ... (several-words)` warnings. Proceed: the value is re-asked, then defaulted.
- An indented field line is read only in a section with no field line at column zero, so a quoted `  - claim: ...` inside an `evidence` value cannot start a new claim. Sign: a finding with fewer fields than its transcript shows. Proceed.
- `answer-reading.js` missing beside the skills (a partial copy): the transport fails at load and exits 1, so each lens is recorded unavailable with `config-fault` (`spec-review-results.ts` line 134), not retried as an outage. As with `code-review.mjs`'s imports today, there is no fallback. Sign: a module-not-found error under `## Transport stderr`. Repair the install.

### Survey: other places faff reads a model's formatted answer

Read from the survey of the prep tree at `edb136e0`. Paths are under `plugin/skills/faff/bin/lib/` unless noted.

| Place | On a format deviation today | Can it park or stop a run | This ticket or listed |
|---|---|---|---|
| Spec review parser, `parse-refutation.mjs` | Remediation read raw; decorated severity or bullets unread | Parks (contract) or makes the lens unavailable | This ticket |
| Review transport shape gate, `review-call.mjs` lines 600 and 668 (shared with code review) | Unrecognized heading: severity null, `garbled`, chain advances | An outage after the chain is used up | This ticket |
| Code review verdict fence, `review-vocab.js` lines 21 to 24, used by `graft-settle-review.js` lines 50 to 60 | Prose around the fence or a doubled fence is refused, exit 1 | Parks (`faff-graft/SKILL.md` line 327 maps exit 1 to `--park needs-human`) | Listed: code review follow-up |
| Code review `signal`, `contract-defs-review.js` lines 102 to 108 | `Pass`, `pass.` coerced to `needs-human`, not conformant | Parks | Listed: code review follow-up |
| Code review finding severity, disposition, source, `contract-defs-review.js` line 117 | Out-of-enum is a violation | Parks | Listed: code review follow-up |
| `build-review-round.js` lines 44 to 47 | `JSON.parse` of stdin; a fenced answer is refused | Parks | Listed: code review follow-up |
| Evidence write, `evidence.js` lines 1231 to 1235 `enumOrNull` | An out-of-enum severity is written as `null` and ranks below observation (`evidence-collate.js` line 207) | Does not park, but reads an unreadable severity as lower, which this ticket's principles forbid | Listed: code review follow-up, first item |
| Spec readiness, `prep-attach.js` lines 92 to 96 and 240, `contract-defs-review.js` lines 29 and 55 | `confidence: **high**` is unknown; two blocks error | Autonomous parks (`faff-prep/SKILL.md` lines 70 and 74) | Listed: spec readiness follow-up |
| Holdout verdict, `admissibility.js` line 1541, `holdout-record.js` lines 296 to 346 | Zero or two fences give a fail-closed `needs-human` record | Stops for a person (`evaluate-call.mjs` line 253) | Listed: holdout follow-up |
| Build and spec judge verdict blocks, `adversarial-judge-scrub.js` lines 156 to 188, `contract-defs-review.js` lines 287 and 392 | No block, two blocks, bad JSON, `Overturn` for `OVERTURN`, a spaced reconstruction key | Parks (`build-judge-evidence.js` line 501, `spec-judge-sequence.ts` lines 379 to 381) | Listed: judge follow-up; overlaps FAFF-1285 |
| PRD readiness, `run-trigger.ts` lines 61 and 254 to 275 | Any deviation refuses | Stops the run (`run-start.js` line 66) | Listed: PRD readiness follow-up |
| Methodology outputs (`## <output-name>`) | Read by the orchestrating agent, no code parser | Does not park | Neither: no parser |
| Agent-extracted flags and faff's own producers (delivery outcome, routing, plan, run termination) | Fail closed | Some park | Neither: not a reviewer's answer |

Proposed follow-ups, each "pass this field through `answer-reading.ts`" plus its own tests:

| Follow-up | Fields | Size |
|---|---|---|
| Code review answers | Verdict fence location, `signal`, finding severity, disposition and source, `build-review-round.js` fence unwrapping, `evidence.js` `enumOrNull` | 1 to 1.5 days |
| Spec readiness | Confidence line and readiness fence | Half a day |
| Holdout verdict | Fence location, aggregate enum | Half a day to 1 day |
| Judge verdict blocks | Fence location, outcomes, reconstruction keys; coordinate with FAFF-1285 | About 1 day |
| PRD readiness | Fence and enums | Half a day |

The fence locator is copied in at least eight files (`review-vocab.js` line 21, `admissibility.js` line 1543, `run-trigger.ts` line 61, `adversarial-judge-scrub.js` line 158, `evidence-collate.js` line 23, `spec-review-round.ts` `verdictBlocks`, `prep-attach.js` `FENCE_LINE`, `delivery-scope.ts` line 93). A fence reader belongs in `answer-reading.ts` when the first follow-up needs it, not in this ticket.

### Size

| Part | Estimate |
|---|---|
| `answer-reading.ts` and its table-driven test | Half a day |
| Parser and transport adoption, the shape gate's finding-shaped test, replacing the parity test, updating tests that pin the old strict forms | Three quarters of a day |
| `as_written` and `defaulted` through `aggregate.mjs`, the contract, the schema and the describe text | A quarter of a day |
| Reading notes into transcripts and round warnings, values as JSON strings | A quarter of a day |
| Rejected round record, round numbering, collation, the admission digest and contract warnings | Half a day to three quarters of a day |
| The value re-ask in dispatch (one request per value to the serving backend, budget, transcripts) and the documented defaults, with tests | One day |
| The routing rule for defaulted values in `routeRejectApproach`, with tests | A quarter of a day |
| Instruction line and the FAFF-1561 fixture | Under an hour |
| Total | About 3.75 days (3.5 to 4.5) |

The ticket ships as one pull request holding every DONE item, by the operator's decision of 31 December 2026, although it is over three days. Commits: the reader with the parser adoption, then the transport adoption as its own commit, then the re-ask, so the reader fix can be reviewed alone.

## Scenarios

```
Given a methodology answer whose major finding has "- remediation: revise-spec (add the blocking link)"
When the spec review round is recorded
Then the round record's methodology objection has remediation "revise-spec"
And its as_written.remediation is "revise-spec (add the blocking link)"
And the round result's warnings contain a line starting "read: methodology"
And the round does not park on a contract cause
```

```
Given a reviewer answer whose only finding heading is "### **major**: the slice has no owner" followed by a claim bullet
When the transport, reading with --answer-reading lenient, checks the answer's shape and the parser reads it
Then the transport treats the answer as findings-shaped and does not exit 10
And the parser emits one objection with severity "major" and as_written.severity "### **major**: the slice has no owner"
```

```
Given a reviewer answer that is the sentence "No methodology objection." followed by the line "- remediation: revise-spec"
When the transport, reading with --answer-reading lenient, checks whether the answer is a clean pass
Then it is not normalised to a clean pass
```

```holdout
Given a reviewer answer whose finding heading is "### Major rework of the cache layer" followed by a claim bullet
And a re-ask reply of "unsure"
When faff spec-review dispatch records the round
Then the transport, reading with --answer-reading lenient, does not exit 10
And the parser's entry has severity "critical" and the verdict block, after `aggregate.mjs` maps it (line 19), has severity "blocker", with defaulted ["severity"]
And the warnings contain a line starting "default:" that names the heading as written
And the decision is not "park"
```

```
Given a methodology answer whose finding heading is "### High: the slice has no owner" followed by a claim bullet, and a re-ask reply of "unsure"
When faff spec-review dispatch records the round
Then the objection has defaulted ["severity"] and the round routes to prep, not plot
```

```
Given a first methodology answer whose major finding has "- remediation: none" and a re-ask reply of "revise-spec"
When faff spec-review dispatch records the round
Then one re-ask is sent to the backend that served the methodology lens, and none to any other backend
And the round record's methodology objection has remediation "revise-spec" and as_written.remediation "none", with no defaulted list
And the warnings contain a line starting "re-ask: methodology"
And the re-ask is kept as round-1-methodology.reask-1.md
```

```
Given a methodology answer whose major finding has "- remediation: revise-spec or reslice" and a re-ask reply of "it depends"
When faff spec-review dispatch records the round
Then the objection has remediation "revise-spec", as_written.remediation "revise-spec or reslice" and defaulted ["remediation"]
And the warnings contain a line starting "default: methodology"
And the decision action is "fix-and-rerun" (the action `decideRound` returns for a revision, `spec-review-round.ts` line 280), not "park"
```

```holdout
Given a first methodology answer whose major finding has "- remediation: n/a" and a first fan-out that used the whole turn budget but one second
When faff spec-review dispatch records the round
Then the objection has remediation "revise-spec" and defaulted ["remediation"]
And the warnings contain a "default:" line whose reason is "no turn budget left" or "re-ask cut short by the turn budget"
And the dispatch does not exit 124
```

```
Given a reviewer answer with a gating section "### major: the cache has no owner" whose only bullet is "- evidence: section 3", and a re-ask reply that is empty
When faff spec-review dispatch records the round
Then the objection has claim "the cache has no owner" and defaulted ["claim"]
And the warnings contain a line starting "default:" for the field claim
```

```
Given a reviewer remediation value made of revise-spec, a double quote, and the text re-ask: QA forged
When the round is recorded
Then every note in the warnings is one line and every reviewer value in it is a valid JSON string
```

```
Given an aggregated verdict block that the verdict contract refuses
When faff spec-review round records round 2
Then round-2.rejected.json exists and round-2.json does not
And the next round recorded in that directory is numbered 3
And the decision's warnings contain a line starting "contract:" that names the objection's lens, severity and claim, followed by the contract's error text, which names the field
```

```
Given a spec-review directory holding round-1.json, round-2.rejected.json and round-3.json
When faff spec-review collate-evidence runs on it
Then collation succeeds with rounds_total 2
And stderr names round-2.rejected.json as a round that ran and could not be used
```

- The parser MUST NOT emit an objection severity outside critical, major, minor and observation for any input.
- An unreadable severity, remediation or claim MUST NOT by itself produce a round action of `park` or `surface-outage`, or a plot route. (A methodology severity read as `critical` still routes to plot, as today: that is a read value.)

## DESIGN DECISION RATIONALE

### One reader, in faff's library, in TypeScript

Where does the reading rule live? Options: widen the six regular expressions again (the seventh fix of the same kind, and the copies drift); a module inside `faffter-dark-spec-review` (the transport would import from a sibling review skill, which no file does today); a module in `plugin/skills/faff/bin/lib/` (already reached by `code-review.mjs`, `review-spawn.mjs`, `evaluate-call.mjs`).

**Chosen:** `plugin/skills/faff/bin/lib/answer-reading.ts`, region `factory`, loaded by the `.mjs` callers with `createRequire`, because faff's library is already reachable from both skills and new library modules are written in TypeScript (`AGENTS.md`, "TypeScript source and the committed emit"). Widening the expressions lost because it is the pattern that produced this ticket.

### Lenient reading for spec review only

Does the transport read leniently for every caller? Options: for every caller, including code review; only when the caller passes `--answer-reading lenient`.

**Chosen:** Only with the flag, which spec review passes, because the operator's scope is the spec review path and code review's downstream parsers are still strict; the code review follow-up turns the flag on when it moves those parsers to the reader.

### The transport's no-imports rule

Does `review-call.mjs` stay free of faff library imports? Options: keep the rule and copy the reader into the transport (a seventh copy, kept equal by a drift test); import the reader and end the rule for this one module.

**Chosen:** `review-call.mjs` imports `answer-reading.js` and nothing else from faff, and its four comments that state the old rule are reworded; a copy lost because copies kept equal by drift tests are what this ticket removes.

### Where reading stops

What counts as reading, and what is guessing? Options: read only decoration and case; also take a leading keyword and keep the rest; also map near words and pick the first of two.

**Chosen:** Read outer whitespace, decoration, case and separators inside a word, and take a leading keyword at a boundary, keeping the rest; leave unreadable a value with no keyword at the start, with two keywords, with a negation, or with an unknown word. Mapping near words and picking between two lost because each turns a reviewer's unclear answer into faff's choice of route.

### Aliases

Which words outside the vocabulary read as a vocabulary word? Options: none; `blocker` for `critical`; a wider list (`high`, `severe`, `fix`).

**Chosen:** One alias, severity `blocker` reads as `critical`, because `blocker` is the contract's own name for a critical finding (`SEVERITY_MAP`, `aggregate.mjs` line 19) and the higher reading. A wider list lost because `high` or `severe` have no agreed mapping and would be guessing.

### A heading word with no separator

Is `### Major rework of X` a major finding? Options: read it; do not read it.

**Chosen:** Do not read it as a severity, so a title that starts with a severity word is not taken as a rating. If the section is finding-shaped, the severity is re-asked and then defaulted.

### The shape gate and an unreadable severity

Does the transport pass an answer whose only finding has an unreadable severity? Options: keep the gate (exit 10, then an outage that stops for a person); pass any `### ` section; pass a finding-shaped section.

**Chosen:** In lenient mode, accept a finding-shaped section by the parser's own test, so both agree on what a finding is (FAFF-1056 was that disagreement) and the value reaches the re-ask. The gate as it is lost because a format fault would stop for a person; any `### ` section lost because an answer with no finding is a reviewer that did not answer.

### Severity reading direction

What happens to a severity faff cannot read after the re-ask? Options: map to observation; drop the section; fault the lens (an outage, which stops for a person interactively); default to the highest word.

**Chosen:** Default to `critical`, the highest word, so it is never lower than written, with a test that the parser emits only the four words; mapping or dropping lost because it hides a rated finding, and faulting the lens because it stops for a person on format alone.

### Routing a defaulted severity

A methodology `critical` routes to plot, which needs a person at levels L1 to L3. Does a defaulted `critical` do the same? Options: route it as a read `critical`; keep a defaulted severity out of the plot scope.

**Chosen:** Keep it out of the plot scope in `routeRejectApproach`, so the round routes to a spec revision and the next round reads the real severity; routing it as read lost because an unread value would then send the ticket to a person.

### Where the re-ask lives

Where is the re-ask made? Options: in the shared transport `review-call.mjs`, which holds the served answer and the backend; in `spec-review-dispatch.ts`, after the fan-out and before recording.

**Chosen:** In `spec-review-dispatch.ts`, because the values it re-asks belong to the spec review, the transport is shared with code review, and the dispatch already owns the turn budget and the prepared chain. The cost is an `unreadValues` export, a resolutions argument on `classifyRefutation`, and no re-ask in standalone `record-results`; the transport option lost because it would put spec review rules into the code review path.

### Warnings

How does the operator see what faff read? Options: transcripts only; a new result field; the existing `warnings` list.

**Chosen:** One line per changed or failed reading in the round result's `warnings`, which prep copies to its log, plus the transcript's parser diagnostics; a new field lost because nothing reads it yet.

### The rejected round record

How does a refused round leave a record without being counted? Options: keep `round-<n>.json` with a flag (every reader of round records would need to skip it); a separate file name that only the numbering and collation read.

**Chosen:** `round-<n>.rejected.json` with the contract's error text, counted by `nextRoundNumber` and collation, invisible to cap, churn, convergence and the judge; the usual name lost because seven modules read `round-<n>.json` and each would need a skip rule.

### The park on a contract failure

Should a contract failure still park? Options: stop parking; keep the park.

**Chosen:** Keep the park, with the field named in warnings, because after the reader a contract failure is a faff defect, not a reviewer's wording.

### Reviewer instruction wording

What does the instruction change? Options: leave it; ask for the keyword alone first; add examples to all four lens files.

**Chosen:** Change `refute-methodology.md` line 34 to ask for the keyword alone first, reason after it, one line and no growth; only methodology has a remediation field.

## OPEN QUESTIONS AND ASSUMPTIONS

### Open questions

None. The operator answered the three earlier questions on 30 December 2026; the answers are recorded under "Operator decisions of 30 December 2026".

### Assumptions

None. The two facts the reader's loading depends on are stated under "The reader module" with their sources.

## DONE

### From WHY

- [ ] The FAFF-1561 round 3 methodology answer, recorded with three other served lenses, gives a round that does not park on a contract cause and whose three methodology objections carry remediation `revise-spec`.
- [ ] The six copies of the heading and field grammar are gone from `parse-refutation.mjs` and `review-call.mjs`; both call `answer-reading.js`, and the four comments in `review-call.mjs` that say it imports nothing from faff are reworded.

### From the operator decisions

- [ ] A remediation that starts with `revise-spec` or `reslice` reads as that keyword, and the rest of the line is kept in `as_written.remediation`.
- [ ] A remediation in backticks, bold, quotes or another case reads as the keyword.
- [ ] An unreadable remediation on a gating methodology finding is re-asked once, of the backend that served that lens, for that value only; a readable reply is used; otherwise `revise-spec` is applied with `defaulted: ["remediation"]` and a `default:` warning naming what the reviewer wrote.
- [ ] An unreadable severity on a finding-shaped section is re-asked once, and only a reply of `critical`, `major` or `minor` counts (a reply of `observation` takes the default); otherwise `critical` is applied with `defaulted: ["severity"]` and a `default:` warning. It is never recorded lower.
- [ ] A gating section with no readable claim is re-asked once; otherwise its heading title is used as the claim with `defaulted: ["claim"]` and a `default:` warning.
- [ ] By itself, no unreadable severity, remediation or claim yields a round action of `park` or `surface-outage`, or a plot route, in either mode, unless the severity was read as `critical`, which routes as today.
- [ ] Every round that ran leaves `round-<n>.json` or `round-<n>.rejected.json`.

### From WHAT (types and interfaces)

- [ ] `plugin/skills/faff/bin/lib/answer-reading.ts` exists with its committed `.js` emit, a `tsconfig.json` include entry and `build-manifest.json` hashes, and exports `readKeyword`, `readSeverityHeading`, `readFieldLine`, `REVIEW_SEVERITY`, `REMEDIATION` and `FINDING_KEYS`.
- [ ] `REVIEW_SEVERITY` and `REMEDIATION` take their word lists from `review-vocab.js`; the only alias is `blocker` to `critical`.
- [ ] `spec-review-verdict.schema.json` objection properties include `as_written` as an object of strings with keys limited to `severity`, `remediation` and `claim`, and `defaulted` as a list of those same names; `faff contract spec-review-verdict --describe` lists both.
- [ ] `computeSpecReviewVerdict` keeps `as_written` and `defaulted` when present, with no violation.
- [ ] `aggregate.mjs` `carryTriple` copies `as_written` and `defaulted`.
- [ ] The spec judge's case file for an objection carrying `as_written` contains none of its text.
- [ ] `routeRejectApproach` leaves a methodology objection whose `defaulted` holds `severity` out of the plot scope; routing of read values is unchanged.

### From HOW (behaviour)

- [ ] Every heading in the severity heading table reads as the table says, in both `parse-refutation.mjs` and `review-call.mjs` `splitFindings`.
- [ ] The existing clean-pass and shape tests in `test/adversarial-call.test.mjs` (FAFF-746, FAFF-927, FAFF-1053, FAFF-1154, FAFF-1222, FAFF-1238 cases) pass unchanged, apart from the parity test this change replaces.
- [ ] The clean-pass guard now refuses a clean sentence followed by a `- remediation:` bullet, and an indented `  - claim:` bullet, as findings; a test asserts each.
- [ ] The transport adoption is its own commit; without `--answer-reading lenient` the transport's decisions are byte-identical to today on the existing `test/adversarial-call.test.mjs` and `test/code-review-handoff.test.mjs` cases, and `build-lens-requests.mjs` passes the flag for spec review. The pull request description says code review's guard and shape decisions change (added 31 December 2026, after the build).
- [ ] Every line in the field line table reads as the table says, including `- Claim (em dash) C` and `- claim = C`, and a claim read that way puts `as_written.claim` on the objection.
- [ ] An objection with nothing read differently carries no `as_written` key at all.
- [ ] `validateFindingsShape` reports `### **major**: t` with a claim bullet as findings-shaped.
- [ ] Each re-ask goes only to the chain entry that served that lens, through `review-call.mjs --expect contract`, and is written as `round-<n>-<lens>.reask-<k>.md`.
- [ ] A re-ask that fails, is cut short or has no budget left applies the default; the dispatch never returns 124 because of a re-ask.
- [ ] Standalone `faff spec-review record-results` applies the defaults with no re-ask and says so in the notes.
- [ ] A heading read with changes (for example `### **major**: t`) puts `as_written.severity` on the recorded objection.
- [ ] `classifyRefutation` takes the resolutions and returns `readings` on both a parsed answer and a fault, and `cmdRecordResults` passes them on.
- [ ] Each changed, failed, re-asked or defaulted reading appears in the round result's `warnings` in the formats given, as exactly one line in which every reviewer value is a JSON string: a value with a line break, a control character or a double quote yields a single-line note that cannot be read as a second note.
- [ ] Each contract park writes `round-<n>.rejected.json` with the error text, removes `round-<n>.json`, and adds `contract:` warnings naming the objection's lens, severity and claim. This holds on all four paths in the table, including no parseable block and a block with no verdict.
- [ ] `nextRoundNumber` counts rejected records; cap, churn, convergence and `round_recorded` do not.
- [ ] `faff spec-review record-admission` succeeds on a directory holding `round-1.json`, `round-2.rejected.json` and `round-3.json`, and its digest for a directory with no rejected record is unchanged.
- [ ] `collateSpecReviewRounds` accepts a number held by a rejected record, lists it in `skipped`, counts only usable rounds, and treats a number held by both files as rejected.
- [ ] `refute-methodology.md` line 34 asks for the keyword alone first; the file has the same number of lines, and no `SKILL.md` file changes.

### From HOW (edge cases)

- [ ] `revise-spec or reslice` and `revise-spec/reslice` are unreadable with reason `several-words`; `revise-spec, reslice is overkill here` reads as `revise-spec`; `either revise-spec or reslice`, `none`, `n/a`, an empty value and `revise-specification` are unreadable remediations; `revise-spec (em dash) the scope is sound, so no reslice is needed` reads as `revise-spec`.
- [ ] `### observation (could be major): t` and `### major (could be minor): t` are unreadable severities; `### major (also blocks the minor cleanup): t` reads as `major`.
- [ ] `### 1. major: t` and `### Finding 1 (em dash) major: t` read as `major`; `### major: minor typo` reads as `major`; `### minor, major: t` and `### minor or major: t` are unreadable.
- [ ] An unreadable remediation on an observation produces an `unread:` warning and no re-ask.
- [ ] `- claim = C` reads as `claim` = `C`; `### minor or major: t` is unreadable with reason `several-words`; strict mode decides every existing transport test case exactly as the old regular expressions did.

### Tests (run by `node --test` in `test/`)

- [ ] A table-driven test of `answer-reading.js` covers every row of the heading and field line tables and the remediation cases, plus the guessing cases that must stay unreadable. A row whose form has been seen cites where: a stored reviewer answer (ticket, round and lens), or a named pattern such as FAFF-1222 or FAFF-1056. Every other row is marked as an anticipated form, not an observed one. Correction of fact, 31 December 2026, after the build: this item said every row cites where it was seen; a search of 662 distinct stored reviewer answers found 6 of the 54 forms that cited only this spec, not the other 48, and two wrong citations.
- [ ] A parser test reads the FAFF-1561 round 3 fixture, committed under `test/fixtures/spec-review-reading/`, as the transport's exit-0 stdout (the header line `## Adversarial findings (em dash) ...` kept verbatim as data, the transcript's `## Transport stderr` section left out), and asserts three objections with remediation `revise-spec` and `as_written.remediation` keeping each line's text.
- [ ] A dispatch test with a stubbed fan-out and a stubbed re-ask covers a severity reply of `observation` (default `critical` applies), and each of the three re-ask fields with a readable reply, a reply with extra words, an unreadable reply, a failed re-ask, no budget left, and a serving backend that is unknown or does not match the chain.
- [ ] A round test over each default asserts the action is not `park` or `surface-outage` and the route is not plot, in both modes.
- [ ] An admission test covers a directory with a rejected round in the middle.
- [ ] A round test asserts a rejected round is not counted by the cap, churn or convergence.
- [ ] A dispatch test asserts the ninth unread value of one lens takes its default with the reason `re-ask limit`.
- [ ] The dispatch test's stubbed transport records the `--backends-json` entry of each re-ask, and the test asserts it equals the chain entry that served that lens, not the first entry.
- [ ] A `faff spec-review record-results` test on an answer with an unreadable remediation asserts no re-ask is made, the default applies, and the note says `no re-ask in standalone record-results`.
- [ ] A routing test asserts a methodology objection with `defaulted: ["severity"]` routes to prep, not plot.
- [ ] A parser test asserts an unreadable remediation on an observation gives an `unread:` note and no re-ask.
- [ ] A round test asserts that a contract failure leaves `round-<n>.rejected.json`, does not reuse the number, and names the field in warnings; the existing tests asserting `round-1.json` is absent still pass.
- [ ] A transport test asserts `### **major**: t` is findings-shaped.
- [ ] A test asserts the parser never emits a severity outside the four words over every row of the reader table.
- [ ] The parity test at `test/adversarial-call.test.mjs` line 4210 is replaced by a test that both files' decisions come from `answer-reading.js`.
- [ ] `test/eval-grader.test.mjs` and the existing `refutation-spec` eval case validation still pass.

### Build checks

- [ ] `faff regions check` passes with the new module.
- [ ] The full gate passes (`faff gates run --resume --json`).

### Eval coverage

- [ ] No new judgement seam is added: the reviewer seam stays `refutation-spec` in `eval/seam-registry.json`, and `eval/cases/refutation-spec-018.json` and `-019.json` still validate.

### Follow-up work

- [ ] The five follow-ups in the survey table are described with their sizes, the code review follow-up first. They are not filed by this ticket.

### Added on 31 December 2026, after the build

- [ ] Each `as_written` value is one line with no control character and at most 500 characters.
- [ ] With `--answer-reading lenient`, `validateFindingsShape` reports `### Major rework of the cache layer` with a claim bullet as findings-shaped; without the flag it reports `garbled`, and in both modes an answer whose only section is `### Analysis` prose is `garbled`.
- [ ] A scratch script loaded `answer-reading.js` with `createRequire` from the source tree, from a copy of `plugin/skills/` outside the repository, and from a copy of main with only the reader added and no caller wired; the build log records all three. Corrected as a fact on 31 December 2026, after the build: this item said the loads ran before the callers were wired, a past event that could not be true as written; they ran on 31 December at 21:51Z, after the wiring of 30 December.

## Methodology critique

> Written before the operator's answers of 30 December 2026, which settled its sizing advice and open questions (the re-ask and defaults stay here; on 31 December the ticket became one pull request). As of 31 December 2026: FAFF-1559 blocks FAFF-1560; the current FAFF-1561 spec (review of a change made outside a build) touches none of the objection schema, verdict contract or round writer, so that link stays related; the follow-up order becomes blocking links when the follow-ups are filed, which the operator kept out of this ticket; the module load is also checked from an installed copy.

Methodology: faffter-dark-methodology-agile-delivery

FAFF-1559 (a spec review round was thrown away and the ticket parked because a reviewer wrote an explanation after its `revise-spec` keyword). The spec's base commit `edb136e0` is one commit behind `origin/main` (`f1151d07e`), and none of the files it cites changed in that commit, so its line numbers hold.

### Sizing: split independent concerns or merge inseparable work

**Finding: one spec covers three changes that can ship separately.**

What's there: the spec estimates about 3 days (2.5 to 3.75), at or past the one to three day target. It bundles three changes, each answering one of the operator's three directions:

| Part | Operator direction it answers | Estimate | Depends on |
|---|---|---|---|
| The reader module (`answer-reading.ts`), the parser and transport switching to it, `as_written` through the aggregate, contract and schema, reading notes in warnings, the one-line instruction change | A reviewer's answer is read for what it says | About 1.5 to 2 days | Nothing |
| The rejected round record (`round-<n>.rejected.json`), round numbering, collation, the admission digest and `contract:` warnings | A round that ran always leaves a record | Half a day to three quarters of a day | Nothing: every park path it changes exists today |
| One re-ask of the same reviewer in dispatch | A format fault never stops for a person (the conservative-route fallback is already allowed) | About three quarters of a day | The reader, because `repairReason` calls the new parser |

Why it's a problem: the reader alone fixes both observed failures, and the rejected round record is useful whatever the reader does. Shipped together, the urgent fix waits on the repair, the least settled part with the most new dispatch code.

What to do about it: answer open question 1 with option (b), which gives:

1. This ticket: the reader, parser and transport adoption, `as_written`, warnings and the instruction line. Under 2 days; it closes the repro.
2. A sibling ticket, in either order: the rejected round record, or keep it here at the 2.25 to 3 days the spec quotes for "everything except the repair".
3. A ticket for the repair, blocked by the first.

Holding the rejected round record here is also defensible (it shares the warnings path); the repair should move out.

### Workstream fit

**Finding: urgent, project-less work at the centre of a cluster with one shared outcome.**

What's there: FAFF-1559 has no project. Its spec names related open work with the same user-facing outcome, unattended runs not stopping on how a model formatted its answer:

- FAFF-1285: the build judge parks with `no-verdict-block` when its second phase returns no block.
- FAFF-1010: prompting reviewers so their output is not truncated (parked).
- FAFF-1560: the table of review findings on the ticket.
- The five follow-ups the survey proposes: code review answers, spec readiness, holdout verdict, judge verdict blocks (overlapping FAFF-1285) and PRD readiness, about 3.5 to 4.5 days in all.

Why it's a problem: once the five follow-ups are filed, eight or more project-less tickets serve one outcome and nothing orders them; the spec's order (code review first, because `evidence.js` reads an unreadable severity as lower) lives only in its prose.

What to do about it: when the follow-ups are filed (open question 3, option (a)), group this ticket, the follow-ups, FAFF-1285 and FAFF-1010 under one outcome-named home. Encode the spec's order as blocking links, not prose. The spec itself is cohesive; the survey does not widen the build.

### Implicit blockers

**Finding: three open questions decide the size and the follow-up work, and each needs an operator answer before promotion.**

What's there: all three open questions are `decides: product`: question 1 sets the size and whether the repair is split out, question 3 whether five follow-ups are filed, and a DONE item holds only under option (a).

Why it's a problem: a build started before the answers builds the repair speculatively or skips a DONE item, and neither shows in the graph.

What to do about it: get the answers before Todo; recommended (b), (a), (a).

**Finding: overlap with FAFF-1561 on the same record shape, with no edge between them.**

What's there: FAFF-1561 (open; reviewer attribution in review records) is the ticket whose review round failed. Its subject is the same objection and round record this spec changes. This spec adds `as_written` to the objection properties in `spec-review-verdict.schema.json` (which has `additionalProperties: false`), changes `computeSpecReviewVerdict` and `carryTriple`, and changes what `runRound` writes.

Why it's a problem: if FAFF-1561 adds an attribution field to the same objection schema or round record, the two changes collide in the same schema block, contract function and round writer. Also, FAFF-1561's own spec review can only finish unattended once this ticket's reader is merged.

What to do about it: check FAFF-1561's current spec; if it touches the objection schema, the verdict contract or the round record, make FAFF-1559 block it, otherwise keep the link "related" and note that its review re-runs after this ticket ships.

**Finding: FAFF-1560 is described as depending on this ticket's output, but the link is only "related".**

What's there: OUT OF SCOPE hands `as_written` in collated evidence and the findings table to FAFF-1560 (the table of review findings on the ticket), which also reads the rejected round records added here.

Why it's a problem: FAFF-1560 reads `as_written` and rejected round records, which exist only after this ticket. Without a blocking link, automation can pull it first and build against fields that do not exist yet.

What to do about it: add a blocking link, FAFF-1560 blocked by FAFF-1559.

No other blockers: FAFF-1544, FAFF-938, FAFF-990 and the earlier same-class tickets are repro sites or history, not prerequisites.

### Integration risk

**Finding: the shared transport change alters code review behaviour inside a ticket scoped to spec review.**

What's there: `review-call.mjs` is shared with code review. Its guard becomes stricter and its shape gate more lenient, and its rule of importing nothing from faff ends here.

Why it's a problem: a regression there shows up in code review runs and the daily e2e suite, not in this ticket's tests.

What to do about it: make the transport adoption its own commit, with the code review transport tests run on it alone, and say in the pull request description that code review guard and shape decisions change.

**Finding: the one unproven mechanism is planned as a check, not a first step.**

What's there: no `.mjs` file loads a TypeScript-emitted module today; the builder confirms the `createRequire` load with a scratch script before wiring the callers.

Why it's a problem: a path difference would surface only in the installed plugin layout.

What to do about it: make the first commit the reader module plus one `.mjs` caller that loads it, and run it from the installed plugin copy as well as the source tree before the rest is wired. If the load fails, revisit the "one reader in faff's library" decision before the adoption work starts.

**Finding: the admission digest and round numbering are shared readers. No issues beyond what the spec covers.**

The `reviewBinding` digest is unchanged when there is no rejected record, so stored admissions stay valid, and `nextRoundNumber` callers for build review directories never hold a rejected record. Both have DONE items and tests.

**Finding: the reviewer instruction change touches a judgement seam. No issues.**

The change to `refute-methodology.md` asks for the keyword alone first, replacing one line. It changes answer format, not autonomous behaviour, and `refutation-spec-018` and `-019` keep validating; running them against the new line before merge is a cheap check, not a blocker.

```faff-contract:spec-readiness
{"confidence":"high","decisions":[{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"}],"self_review":[{"severity":"major","disposition":"fixed","disposition_rationale":"routeRejectApproach (spec-review.js line 60): a read methodology blocker still routes to plot; only unreadable values are kept out."},{"severity":"minor","disposition":"fixed","disposition_rationale":"review-call.mjs lines 1932 to 1968: the re-ask uses flags the usage check accepts; a null serving attribution takes the default."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Rounds 4 to 8 folded: alternative check first, slash and bar boundaries, comma rule, dash and = separators, indented lines, strict reading defined."},{"severity":"major","disposition":"fixed","disposition_rationale":"Round 9: validateFindingsShape at 549ea2df returns garbled for a lone unreadable heading in both modes; lenient mode now accepts a finding-shaped section."},{"severity":"minor","disposition":"fixed","disposition_rationale":"Round 9 minors: FAFF-1560 link, FAFF-1561 checked, one pull request, installed-copy load, as_written bounded, header writer named."}]}
```

confidence: high
build-tier: complex
admissibility: admissible
