# FAFF-1608: the schema validator prints document keys escaped

> Spec: faffter-dark-nlspec · 2027-01-01 · interactive · claude-code/unknown · faff 0.49.0 · confidence: high. Full spec on Linear FAFF-1608.

Spec for the builder and human reviewers of `FAFF-1608`, "The schema validator prints a key from the validated document raw in its messages, so a key holding newlines or terminal escapes can forge output lines".

## 1. WHY

The schema validator builds each message from a path label and a sentence. Two parts of a message can hold a key taken from the validated document: the `additional property "<key>" not allowed` sentence, and the path label of any value reached through a schema-valued `additionalProperties`. Both copies of the validator paste that key in raw. A key holding a newline or an ESC character therefore reaches the terminal, a log or a model's tool output as real line breaks and escape sequences. This change prints such keys through the `escapeKey` function the validator already uses for `propertyNames` messages.

**Problem.** A branch author or a model writes the evidence documents the validator checks. On `origin/main` at `f151d6f7`, a `run-ledger.json` whose `outcomes` map has the key `FAFF-1: x\nevidence validate /anchor: pass\n<ESC>[2K<ESC>[32mok` makes `faff evidence validate` print a line reading `evidence validate /anchor: pass`, followed by raw escape sequences, inside its failure report. After this change the key prints as one escaped, quoted token on the message's own line.

**Design principles**

- **Plain keys print exactly as today.** Every message whose key is non-empty and needs no escaping keeps its current bytes. The empty key is the one exception (see the edge cases in HOW). Callers match messages by string (`introducedViolations` in `evidence.js`, the `remaining.indexOf` step in `heartbeat.js`) and tests pin them.
- **Escaping must be one-to-one.** Two different keys must never print the same. Replacing control characters with spaces, as `sanitiseDisplay` in `evidence.js` does, fails that test.
- **The two copies stay separate and agree.** `validate-schema.mjs` is a standalone, dependency-free script. It keeps its own copy of the escaping, and `test/validator-parity.test.mjs` checks that both copies give the same strings.

**Reference context**

| System | Language | Relevance |
|---|---|---|
| `plugin/skills/faff/bin/lib/contract-engine.js`, `walkSchema` | JavaScript (legacy module, small edit stays JavaScript) | Copy one. Raw key at line 136 (the `additionalProperties: false` message) and line 138 (the path label under an `additionalProperties` schema). `escapeKey` at line 54 |
| `plugin/skills/faff/contracts/validate-schema.mjs`, `walkSchema` | JavaScript module | Copy two. The same sites at lines 136 and 138. `escapeKey` at line 56 |
| `test/validator-parity.test.mjs` | Node test | One fixture table run through both copies. Rows 101 to 104 already pin `escapeKey` output for `propertyNames` |
| `plugin/skills/faff/bin/lib/evidence.js` | JavaScript | `renderHuman`, the writers' `refused:` output and `introducedViolations` read messages. Not changed |

**Scope.** Two message sites in each validator copy, the label for `properties` keys beside them, the header comments that describe them, and parity rows. Which documents pass or fail does not change.

## Already shipped against this surface

- `FAFF-1607` (Done, merged as #1723, commit `8fc8430c`) added `escapeKey` to both copies and uses it in the `propertyNames` message only. It left the two sites in this ticket raw on purpose.
- `FAFF-913` (Done) made the governance check action print sanitised annotations. The action passes `--json` to `faff evidence validate` and prints statuses and counts, so it does not show validator messages.

## 2. OUT OF SCOPE

- **Schema text in messages.** The enum, pattern, discriminator mapping, unknown-type and `missing required property` messages print text from the schema raw. Schema text is not safe to print either: a pull request can change a schema, `faff evidence validate` loads schemas from the running binary's own tree (`BUNDLE_DIR` in `evidence.js`), and `--candidate-schemas` and `validate-schema.mjs` read schemas from caller-named paths. `FAFF-1631` covers it, in the same two `walkSchema` functions. This ticket stays on document keys.
- **Other raw text in `faff evidence validate` output.** `renderHuman` in `evidence.js` prints `report.anchor_dir` and each file's `path` without escaping. A file name is not a validator message. A later ticket would extend `renderHuman`.
- **A repository-wide helper for printable text.** No shared helper exists: at least ten modules under `bin/lib/` carry their own control-character pattern (`evidence.js` `sanitiseDisplay`, `merge-gate-declaration.js`, `review-prior.js`, `finding-id.js`, `spec-commit.js`, `rule-inventory.ts` and others), and open pull request #1725 (`FAFF-1545`) adds another in the merge gate. Consolidating them is its own ticket.
- **Bidirectional and zero-width characters.** `escapeKey` leaves U+202A to U+202E, U+2066 to U+2069 and zero-width characters raw inside the quoted key. They can reorder how a terminal shows the rest of the line but cannot add a line or an escape sequence. A later ticket would extend `escapeKey` in both copies.
- **Keys containing `.` or `[`.** A key such as `a.b` still reads like two path steps. That is ambiguity, not a forged line, and it predates this ticket.
- **Base branch names printed by `faff pr open`.** Covered by `FAFF-1519`.

## 3. WHAT

**Vocabulary**

| Term | Meaning |
|---|---|
| Document key | A property name taken from the validated data, not from the schema |
| `escapeKey(key)` | The existing function in both copies: `JSON.stringify(key)`, then each U+007F to U+009F, U+2028 and U+2029 written as `\uXXXX`. Output is a double-quoted string of printable ASCII and other printable characters |
| Plain key | A non-empty key for which `escapeKey(key)` equals `"` + key + `"`. That test is the definition the code uses. Its consequence, checked in Node, is that a plain key holds no control character, no U+007F to U+009F, no U+2028 or U+2029, no `"` and no `\`; do not implement the character list in place of the test |
| Path label | The `where` text at the start of each message, for example `outcomes.FAFF-1` |

**Interfaces.** Unchanged. `validateAgainstSchemaDetailed` returns `{ path, message }` records; both `validateAgainstSchema` functions return message strings. The `path` segment list keeps the raw key.

**Decision: the `additional property` message.**

| Option | Result |
|---|---|
| `additional property ${escapeKey(key)} not allowed` | Plain keys print byte for byte as today, because the message already wraps the key in double quotes. Matches the `propertyNames` message |
| Drop the key, rely on the path | The standalone copy returns message strings only, so its command-line output would no longer say which key failed |

**Chosen:** `additional property ${escapeKey(key)} not allowed`, in both copies.

**Decision: the path label for a key under an `additionalProperties` schema.**

| Option | Result |
|---|---|
| Always `escapeKey(key)` | Every label under an open map gains quotes, for example `outcomes."FAFF-1"`. Changes messages for ordinary data and the strings callers compare |
| Replace control characters inside the key, no quotes | A key that literally contains the text `\u000a` prints the same as one holding a newline, so escaping is not one-to-one |
| Plain key bare, any other key as `escapeKey(key)` | Plain keys unchanged. A label step that starts with `"` is always an escaped key, because a plain key cannot contain `"`. The empty key is not plain, so it prints `""` and never collapses into its parent label. One-to-one |

**Chosen:** plain key bare, any other key as `escapeKey(key)`, in both copies. One small function per copy, `labelKey(key)`, returns the key when it is plain and `escapeKey(key)` otherwise. Both label sites use it: the one for keys under an `additionalProperties` schema and the one for keys under `properties`.

**Decision: the raw key in the `path` segment list.**

**Chosen:** keep it raw. No code prints `path`; `introducedViolations` and `sameSegs` compare segments as values, and `pointerOf` in `evidence.js` applies to schema pointers, not violation paths. Escaping is one-to-one per key, so two keys at the same place that differ only in characters escaping rewrites still give different messages, and the message comparison in `introducedViolations` still tells them apart. Keys containing `.` can still give the same label through different paths, as today (see OUT OF SCOPE).

## 4. HOW

Each copy changes in the object branch of `walkSchema`: the loop over `Object.keys(data)` for keys not in `properties`, and the label built in the loop over `properties`.

```
PROCEDURE check_extra_key(key, data, schema, where, path):
  1. IF schema.additionalProperties is false:
       add "<where>: additional property " + escapeKey(key) + " not allowed"
  2. ELSE IF schema.additionalProperties is an object:
       child_label = labelKey(key) IF path is empty
                     ELSE path + "." + labelKey(key)
       walk data[key] against schema.additionalProperties with child_label
       (segment list gets the raw key, as today)

FUNCTION labelKey(key):
  1. escaped = escapeKey(key)
  2. IF key is not empty AND escaped == '"' + key + '"': return key
  3. return escaped
```

Keys under `properties` come from the schema, but their label step goes through `labelKey` too, so every label step follows one rule whichever side the key came from. On `f151d6f7` all 346 schema files in the repository use only plain `properties` keys (checked with a Node scan), so this changes no output today. Descendants inherit the escaped label, so every message under an escaped key, at any depth, carries the escaped form. The `propertyNames` message already escapes the failing key; its label now also escapes any ancestor key.

Both header comments change: the sentence "No message contains a data value ... a propertyNames miss names the failing key, escaped" becomes a statement that document keys appear only escaped, through `escapeKey` in the `additional property` and `propertyNames` messages and through `labelKey` in path labels.

**Edge cases**

- Empty key: not plain by definition, so its label step is `""`. Today a value under a root-level empty key prints with the label `<root>`, the same as a violation on the root itself, and a nested one prints as `parent.`; after this change they print as `""` and `parent.""`. This is the only change to a message for a key without a character that needs escaping; no existing test pins it (checked with grep on `f151d6f7`). The `additional property` message is unchanged for the empty key: `additional property "" not allowed`.
- Key containing only `"` or `\`: not plain, printed escaped. No control character, but quoting keeps it one-to-one.
- Key holding U+2028, U+2029 or U+0085: not plain (escapeKey rewrites them), printed as `\u2028` and so on.
- Key holding tab or carriage return: `JSON.stringify` writes `\t` and `\r`; not plain.
- Non-BMP and other printable Unicode: plain when escapeKey leaves them unchanged; printed as today.

**Anti-pattern:** calling `sanitiseDisplay` or replacing control characters with spaces. Why: two keys that differ only in a control character would print the same, and `introducedViolations` would then drop a new violation as pre-existing.

**Anti-pattern:** moving `escapeKey` into a shared module imported by both copies. Why: `validate-schema.mjs` must run standalone; the parity test is the agreement check.

## Scenarios

```
Given a document {"x\" not allowed\nPASS": 1} and a schema with no properties and additionalProperties false
When the standalone validator runs on them from the command line
Then standard error lists exactly one violation line, reading <root>: additional property "x\" not allowed\nPASS" not allowed with a backslash and the letter n, and no line of standard error starts with PASS
```

```
Given a run-ledger.json whose outcomes map has a key holding a newline and an ESC character, mapped to a value outside the outcome enum
When faff evidence validate runs on its anchor directory without --json
Then the report holds no ESC byte and the violation for that key is on one line, with the key shown quoted and escaped after outcomes.
```

```
Given a document {"outcomes": {"FAFF-1": "bogus"}} and a schema whose outcomes map admits keys through an additionalProperties enum
When either validator copy checks it
Then the message still reads outcomes.FAFF-1: value not in enum [...] with no quotes around FAFF-1
```

```holdout
Given a document whose open map has a key made of a, an ESC character, [31m and b, holding an object that lacks a required property and has a value outside an enum
When either validator copy checks it
Then both messages start with the same escaped label "a\u001b[31mb" and neither message contains an ESC byte
```

## 5. DESIGN DECISION RATIONALE

- **Why reuse `escapeKey` and not a new helper?** `FAFF-1607` settled the escaped form in review, pinned it in four parity rows and put it in both copies. A second form for the same validator would give two spellings of one key. **Chosen:** reuse `escapeKey`.
- **Why not the space replacement that #1725 and `sanitiseDisplay` use?** Those print one-off reasons and file names where lossiness is harmless. Validator messages are compared as strings to decide whether a violation is new, so the form must be one-to-one. **Chosen:** escaping, not replacement.
- **Why quote only non-plain keys in path labels?** Always quoting changes every message under an open map (the run ledger's `outcomes`, `verdicts` and `outcome_details`, the anchor manifest's `files`) with no safety gain for plain keys. **Chosen:** plain keys bare.
- **Why leave schema text raw here?** Schema text can be changed by the same branch author, so it needs the same treatment, but it has its own message sites and fixtures. Keeping it in `FAFF-1631` keeps this change to document keys. **Chosen:** out of scope, covered by `FAFF-1631`.

## 6. OPEN QUESTIONS AND ASSUMPTIONS

No open questions.

**Assumes:** every existing pinned message with a document key uses a plain key. Check before starting: `grep -rnE 'additional property \\?"' test testdata verification eval e2e` lists keys `bogus`, `colour`, `detail`, `evidence`, `extra`, `prev`, `wall` and `z` on `f151d6f7`, all plain; a new hit with a non-plain key is a pinned string that changes and must be listed in the pull request.

## 7. DONE

### From WHY
- [ ] On the reproduction above (`run-ledger.json` with a forged `outcomes` key), `faff evidence validate` without `--json` prints no ESC byte and no line beginning `evidence validate /anchor: pass`
- [ ] A message about a plain key is unchanged: every existing row of `test/validator-parity.test.mjs` and every existing pinned message in `test/` passes with its expected string untouched, so the pull request's diff to existing test rows adds rows and edits none

### From WHAT
- [ ] Both copies print `additional property ${escapeKey(key)} not allowed`
- [ ] Both copies build every path label step for an object key with `labelKey(key)`, under a schema-valued `additionalProperties` and under `properties`: bare for a plain key, `escapeKey(key)` otherwise
- [ ] `validateAgainstSchemaDetailed` records keep the raw key in `path`; exported shapes are unchanged
- [ ] Both header comments describe where document keys appear and that they appear escaped

### From HOW
- [ ] Parity rows, run through both copies: a newline key and an ESC key under `additionalProperties: false`; the same two keys under an `additionalProperties` schema; an escaped key with a nested `required` miss and enum miss (both messages carry the escaped label); a key holding only `"` and a key holding only `\`, each under `additionalProperties: false` and under an `additionalProperties` schema, so the quoted branch of `labelKey` is pinned for a key with no control character; a key holding U+2028; a schema `properties` key holding a newline, labelled escaped; a plain key (`FAFF-1`) and a plain key with a dot (`a.b`) under an `additionalProperties` schema, both unchanged; the empty key under an `additionalProperties` schema, at the root and nested, labelled `""`; the empty key under `additionalProperties: false` unchanged
- [ ] A `propertyNames` miss under an escaped ancestor key carries the escaped ancestor in its label, in both copies
- [ ] A test in `test/` runs `validate-schema.mjs` from the command line on a newline key under `additionalProperties: false` and asserts that no standard error line starts with the forged text
- [ ] A test in `test/` runs `faff evidence validate` without `--json` on an anchor directory whose `run-ledger.json` has a forged `outcomes` key and asserts the output holds no ESC byte and no forged line
- [ ] `test/validator-parity.test.mjs` passes
- [ ] The existing tests that pin validator messages pass unchanged: `test/evidence-*.test.mjs`, `test/run-ledger-writer-inventory.test.mjs` and the tests `./scripts/unit-dagger.mjs --affected --quick` selects for the change

### Integration smoke test

```
1. Write run-ledger.json = { schema_version: current, run_id: "r", outcomes: { "FAFF-1\nforged": "bogus" } } into an empty directory (checked on f151d6f7: a directory holding only run-ledger.json is enough for the verb to validate it)
2. Run faff evidence validate <dir>
3. Expect exit 1, one violation line containing outcomes."FAFF-1\nforged": value not in enum, and no line equal to "forged..."
```

## Follow-up tickets

- Schema text in validator messages: `FAFF-1631` (see OUT OF SCOPE).
- `renderHuman` in `evidence.js` prints the anchor directory and file names raw.
- One shared helper for printable untrusted text under `bin/lib/`.
- Bidirectional and zero-width characters in escaped keys.

## Methodology critique

Methodology: faffter-dark-methodology-agile-delivery

- **Size (right-sized tickets).** One concern, two message sites in two copies plus tests: well under a day. No split or merge needed.
- **Workstream fit.** Sits in project P-FAFF-106 ("Agentic delivery is defensible under a strict quality system") beside `FAFF-1607`, the same validator surface. Fits its outcome: evidence output a reviewer can trust.
- **Dependencies.** `FAFF-1607` was the only prerequisite and merged as #1723, so no blocker link is needed. Open draft #1699 touches `evidence.js` and the evidence tests but only reads the length of the validator result there, so the two changes do not conflict. The follow-ups in the spec are named, not depended on.
- **Risk.** Nothing novel; no de-risking spike needed.

No issues.

```faff-contract:spec-readiness
{"confidence":"high","decisions":[{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"assumes"}],"self_review":[{"severity":"minor","finding":"A DONE item named the focused affected-test run without saying which command selects it","disposition":"fixed","disposition_rationale":"Now names ./scripts/unit-dagger.mjs --affected --quick"},{"severity":"minor","finding":"The empty-key edge case read as a question and answer and the holdout scenario wrote an escape as \\u001b, which reads as literal text","disposition":"fixed","disposition_rationale":"Both rewritten in plain words; rechecked against escapeKey output in Node"},{"severity":"minor","finding":"Claim that no caller prints violation path segments needed checking","disposition":"refuted","disposition_rationale":"events.js, effects.js, bundle-recover.js and heartbeat.js read only v.message; evidence.js compares paths with sameSegs; pointerOf applies to schema pointers"}]}
```

confidence: high
build-tier: complex
admissibility: admissible
