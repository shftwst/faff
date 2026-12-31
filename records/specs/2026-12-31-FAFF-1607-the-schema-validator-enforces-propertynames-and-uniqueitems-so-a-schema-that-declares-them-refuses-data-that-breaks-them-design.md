# Spec: FAFF-1607, the schema validator enforces propertyNames and uniqueItems

> Spec: faffter-dark-nlspec · 2026-12-31 · interactive · claude-code/unknown · faff 0.49.0 · confidence: high. Full spec on Linear FAFF-1607.

For the builder of FAFF-1607 and its human reviewers.

## 1. WHY: problem and principles

faff checks contract and evidence data with its own small JSON Schema validator. It enforces a fixed list of keywords and silently ignores every other keyword. `propertyNames` and `uniqueItems` are not on the list, so a schema can declare either one and the validator still accepts data that breaks it. This change teaches both copies of the validator the two keywords.

**Problem statement.** The `FAFF-1559` build (a spec review reads a reviewer's answer when it is not in the exact format asked for) adds `as_written` with `propertyNames` and `defaulted` with `uniqueItems: true` to `spec-review-verdict.schema.json`. On that branch `faff contract spec-review-verdict` accepts `as_written: {"evidence": "x"}` and `defaulted: ["claim", "claim"]` as conformant, so that spec's completion item on the two fields cannot be graded as passed. After this change both inputs are refused, with no change to the FAFF-1559 spec.

**Design principles.**

- **Both copies agree exactly.** `contract-engine.js` and `contracts/validate-schema.mjs` return the same messages in the same order for every input. `test/validator-parity.test.mjs` is the guard.
- **No message prints a data value.** The existing rule in `contract-engine.js`: messages name the schema and the path, never a value. The `propertyNames` message names the failing key, and prints it escaped, so that key cannot add a line or a terminal control sequence to the validator's output. Ancestor keys in the path label print as they do today (see OUT OF SCOPE).
- **A declared rule is enforced or reported.** A keyword this ticket adds is never silently skipped: a malformed keyword value is reported as a schema error, the way an invalid `pattern` is today, and a key that breaks the `propertyNames` rule is reported even when the same subschema also has a schema error.
- **Control flow never reads message text.** Whether a violation is a schema error is a flag set where the violation is created, not a substring of its message.

**Reference context.**

| System | Language | Relevance |
|---|---|---|
| `plugin/skills/faff/bin/lib/contract-engine.js` | JavaScript (CommonJS) | Validator copy used by `schemaCheck` (every `faff contract <name>`), `evidence.js` and `holdout-record.js`. Returns `{ path, message }` records from `validateAgainstSchemaDetailed` |
| `plugin/skills/faff/contracts/validate-schema.mjs` | JavaScript (ES module) | Standalone copy and CLI (`node validate-schema.mjs <data.json> <schema.json>`, exit 0 valid, 1 violations). Returns message strings |
| `test/validator-parity.test.mjs` | JavaScript | One table of cases run through both copies; asserts equal output, the exact expected messages and that a sentinel value never appears in a message |
| `plugin/skills/faff/bin/lib/evidence.js` | JavaScript | `SUBSET_KEYWORDS` and `closedSubschema`: the separate allowlist for additive evolution of the evidence schemas. Unchanged here |
| `plugin/skills/faff/legacy-js-modules.json` | JSON | Lists `contract-engine.js` as legacy JavaScript, so a small edit stays JavaScript |

**Scope statement.** The change sits in the two validator copies and their tests; every caller of the validator gains the two keywords without edits.

## Already shipped against this surface

- `FAFF-1283` (schema validator supports `maxItems`, Done): added one keyword to both copies, the parity table and `SUBSET_KEYWORDS`. Same surface, different keyword; it does not cover this work. This spec follows its pattern for the two copies and the parity table.

## 2. OUT OF SCOPE

- **Other ignored JSON Schema keywords** (`const`, `minLength`, `oneOf`, `$ref` and the rest). No schema on `origin/main` uses one: a scan of all 346 schema files found only the ten supported keywords plus annotations. A future ticket extends the same two validator functions.
- **Refusing or reporting any unknown keyword in a schema.** A wider guard against silent ignoring changes behaviour for annotations and third-party schemas; it belongs in `validateAgainstSchemaDetailed` and its `.mjs` twin as its own ticket.
- **`SUBSET_KEYWORDS` in `evidence.js`.** No evidence schema uses either keyword. A schema change that adds one stays non-additive, which fails closed. The additive direction for these keywords is decided when an evidence schema first needs one (for example `FAFF-1560`, the review findings table, if it carries `as_written` into the evidence-v0.4 schemas), in `walkSchemaChange` and `closedSubschema`.
- **The FAFF-1559 spec, schema and tests.** That branch picks up this change when it rebases.
- **Keys printed raw by existing messages.** The `additional property "<key>" not allowed` message, and path labels built from data keys under an `additionalProperties` schema, print keys unescaped today. Changing them changes existing messages that tests and readers rely on; a later ticket would apply the escaped-key form in the same two validator functions.
- **`faff contract <name> --describe`.** `renderEnvelopeLines` in `contract-defs-describe.js` lists top-level properties only and does not render keywords; unchanged.
- **The stale comment in `manifest.js`** that says the validator has no `pattern`. Unrelated file.

## 3. WHAT

**Vocabulary.**

| Term | Meaning |
|---|---|
| Validator copy | One of the two implementations: `validateAgainstSchemaDetailed` in `contract-engine.js` (with `validateAgainstSchema` mapping it to messages) and `validateAgainstSchema` in `validate-schema.mjs` |
| `where` | The existing path label each copy prints: the dotted path, or `<root>` at the top |
| Internal walk | The recursive function inside each copy that does the checking. It returns flagged violation records; the exported functions map them to today's shapes |
| Schema-error flag | A boolean on each internal violation record, true only for a violation that reports a broken schema |
| Escaped key | The key written as a JSON string literal (the output of `JSON.stringify(key)`), with each character in U+007F to U+009F, U+2028 and U+2029 then replaced by its `\uXXXX` escape in lowercase hex |
| JSON equality | Two JSON values are equal when they have the same kind and: equal strings, numbers or booleans; both null; arrays of the same length with equal items in order; objects with the same key set and equal values per key, in any key order |

**Keyword `propertyNames`.** Applies when the data is a JSON object, whatever the schema's `type` says.

```
IF data is an object AND schema has propertyNames:
  IF schema.propertyNames is true: no check
  ELSE IF schema.propertyNames is false:
    FOR each key in Object.keys(data), in that order:
      add ONE violation at path [...node path, key], schema-error flag false:
        "<where>: property name <escaped key> does not match propertyNames"
  ELSE IF schema.propertyNames is not a plain object (array, string, number, null):
    add violation at node path, schema-error flag true:
      "<where>: schema error: propertyNames must be a schema object"
  ELSE FOR each key in Object.keys(data), in that order:
    run the internal walk on the string key against schema.propertyNames, with the node's own path label <where>
    a. split the returned records by their schema-error flag
    b. add each flagged record at node path, unchanged and still flagged, unless a record with an
       equal message was already added for this node by an earlier key
    c. IF at least one unflagged record was returned:
         add ONE violation at path [...node path, key], schema-error flag false:
           "<where>: property name <escaped key> does not match propertyNames"
```

For each key, its new schema-error records come before its per-key violation. A broken `propertyNames` subschema, such as an invalid `pattern` or an unknown type name in a union, is reported once as the schema error it is, not as a failure of every key. A key that also breaks a working part of the same subschema, such as an `enum` beside the invalid `pattern`, still gets its per-key violation.

**Schema-error flag.** Each copy's internal walk sets the flag to true at every place that reports a broken schema, and only there:

- an unknown type name in a `type` union (existing);
- an invalid `pattern` (existing);
- a malformed `propertyNames` (new);
- a malformed `uniqueItems` (new).

The exported functions keep today's return shapes: `validateAgainstSchemaDetailed` returns `{ path, message }` records and both `validateAgainstSchema` functions return message strings. The flag never reaches a caller.

**Keyword `uniqueItems`.** Applies when the data is an array, whatever the schema's `type` says.

```
IF data is an array AND schema has uniqueItems:
  IF schema.uniqueItems is true:
    find the first equal pair: the smallest j that has an earlier JSON-equal item,
      and for that j the smallest i < j with data[i] JSON-equal to data[j]
    IF found: add ONE violation at node path, schema-error flag false:
      "<where>: expected unique items, items <i> and <j> are equal"
  ELSE IF schema.uniqueItems is not false:
    add violation at node path, schema-error flag true:
      "<where>: schema error: uniqueItems must be a boolean"
```

**Message order.** In each copy the new checks run at fixed points so both copies emit the same order:

- `propertyNames` runs after the existing object checks (`required`, `additionalProperties`, `properties`) and before `discriminator`.
- `uniqueItems` runs after `minItems` and `maxItems` and before `items`.

**Header comments.** The keyword list in the header comment of both copies names every enforced keyword: `type`, `required`, `properties`, `enum`, `additionalProperties`, `items`, `minItems`, `maxItems`, `pattern`, `discriminator`, `propertyNames`, `uniqueItems`.

**Design decisions.**

- **Apply by data kind or only with a declared `type`?** **Chosen:** by data kind, as JSON Schema 2020-12 defines both keywords. The existing `properties` and `minItems` checks run only when `type` names `object` or `array`; following that here would leave a schema that declares `propertyNames` without `type` unenforced, which is the fault this ticket removes. Every schema that uses the keywords today (only the FAFF-1559 one) declares the type, so both rules give the same result there.
- **One violation per failing key, or the subschema's own messages?** **Chosen:** one violation per failing key, naming the key, at the key's own path. The nested messages would carry a path to a string that is not a property and would differ in shape from `additionalProperties`; one message per key reads like the `additional property "<key>" not allowed` message readers already see.
- **Print the key escaped, or leave it out and rely on the path?** **Chosen:** print the escaped key. The standalone copy returns message strings only and its CLI prints only messages, so without the key a reader of that output cannot tell which key failed; the path exists only in `validateAgainstSchemaDetailed`. Escaping keeps the key readable while every line break, quote, backslash and control character in it is printed as an escape sequence, so a key such as `"a\nPASS"` cannot forge a line. `JSON.stringify` alone leaves U+007F to U+009F, U+2028 and U+2029 raw, so those are escaped too. A plain key prints exactly as before: `"evidence"`. A value is never printed, so the sentinel check in the parity test still holds for values.
- **How to tell a schema error from a data violation inside `propertyNames`?** **Chosen:** a schema-error flag on each internal violation record, set where the violation is created. Matching the text `: schema error: ` would make message wording control behaviour, and the path label is built from data keys, so a key containing that text could turn a data violation into a supposed schema error. The flag stays internal so no caller of either copy sees a new field.
- **Report a key's data violation when the same subschema also has a schema error?** **Chosen:** yes. The schema error and the key's violation are different facts; dropping the key's violation would hide a real data fault until the schema is fixed.
- **One `uniqueItems` violation per array or per duplicate?** **Chosen:** one per array, naming the first equal pair by index. Indexes carry no data value, and one message is enough to refuse the document.
- **Malformed keyword values?** **Chosen:** report a schema error, as an invalid `pattern` does, including a schema error inside the `propertyNames` subschema, which passes through once per node. `uniqueItems: false` is valid and checks nothing. `propertyNames: true` allows every name and `propertyNames: false` allows none, as boolean schemas do in JSON Schema 2020-12.
- **Shared equality helper or one per copy?** **Chosen:** one small JSON-equality helper inside each copy. The `.mjs` copy imports nothing from `bin/lib`, and `contract-engine.js` should not gain a dependency for this.
- **Change `SUBSET_KEYWORDS`?** **Chosen:** no. See OUT OF SCOPE.

## 4. HOW

Two small edits to existing JavaScript files, the same in both copies, plus tests. No new module, so no TypeScript source and no emit rebuild.

- **`contract-engine.js`.** Move the body of `validateAgainstSchemaDetailed` into an internal walk that returns flagged records; the exported function maps them to `{ path, message }`, and `validateAgainstSchema` keeps mapping to messages. Mark the two existing schema errors with the flag. Add the two checks at the points named above. Add the JSON-equality and escaped-key helpers beside `describeKind`. Update the header comment.
- **`validate-schema.mjs`.** The same: an internal walk returning flagged records, the exported `validateAgainstSchema` mapping them to strings, the two checks with character-identical messages, and the same helpers. Update the header comment. Its `--selftest` block is left as it is.
- **Tests.** Add rows to the `CASES` table in `test/validator-parity.test.mjs`, which runs every row through both copies. Add one test that runs the standalone CLI on a schema with the FAFF-1559 shape and the two refused inputs.

**Edge cases.**

- An empty object passes any `propertyNames`; an empty or one-item array passes `uniqueItems: true`.
- `[1, 1.0]` holds two equal numbers in JavaScript and fails `uniqueItems`.
- `[{"a":1,"b":2}, {"b":2,"a":1}]` fails `uniqueItems` (key order does not matter); `[[1,2],[2,1]]` passes (array order matters); `[null, null]` fails; `[1, "1"]` passes.
- `propertyNames` with a `pattern` subschema enforces the pattern on each key, through the existing `pattern` check.
- A `propertyNames` failure and an `additionalProperties: false` failure on the same key both report; each is its own rule.
- Nested use: a `propertyNames` or `uniqueItems` inside `properties`, `items` or a `discriminator` mapping is enforced through the existing recursion.
- `propertyNames: { pattern: "(", enum: ["claim"] }` on `{"claim": "x", "evidence": "y"}` reports the invalid-pattern schema error once, then one per-key violation for `evidence` only.
- A key containing a newline, an ESC character (U+001B), a double quote, a backslash, U+009B or U+2028 appears in the `propertyNames` message as escape sequences, and the message stays on one line.
- An ancestor key containing the text `: schema error: ` does not change how a nested `propertyNames` classifies its results: the per-key violation is still reported.

**Anti-pattern:** editing one copy only, or the two copies with different wording. Why: the parity test fails, and `faff contract` and the standalone validator would disagree.

**Anti-pattern:** printing an item value or the `propertyNames` subschema's nested messages. Why: values must not appear in messages, and the nested path points at a key, not a property.

**Anti-pattern:** deciding anything from message text, such as searching for `schema error`. Why: wording becomes behaviour, and data keys reach the text through the path label.

**Anti-pattern:** adding the schema-error flag to the records the exported functions return. Why: `evidence.js`, `holdout-record.js`, `schemaCheck` and the tests read those records and strings; this ticket changes no exported shape.

**Anti-pattern:** a new `--selftest` block. Why: tests live in `test/` (`AGENTS.md`).

## Scenarios

> 1 holdout scenario(s) withheld from this view — evaluated code-blind against the running feature; full spec on the tracker.

```
Given a schema whose object node declares propertyNames with enum ["severity", "remediation", "claim"] and string values
When the standalone validator checks the object {"evidence": "x"} against it
Then it exits 1 and prints a violation naming the property "evidence" and propertyNames
```

```
Given the same schema
When the standalone validator checks the object {"claim": "x", "severity": "major"}
Then it exits 0 and prints PASS
```

```
Given a schema whose array node declares items with enum ["severity", "remediation", "claim"] and uniqueItems true
When the standalone validator checks the array ["claim", "claim"]
Then it exits 1 and prints "expected unique items, items 0 and 1 are equal"
```

```
Given an array node with uniqueItems true
When either validator copy checks [{"a": 1, "b": 2}, {"b": 2, "a": 1}]
Then both copies report the same single violation naming items 0 and 1
```

```
Given an array node with uniqueItems true
When either validator copy checks [[1, 2], [2, 1]] and then [1, "1"]
Then both copies report no violation for either array
```

```
Given a schema whose object node declares propertyNames with enum ["claim"]
When the standalone validator checks an object whose only key is "x", a newline, then "PASS"
Then it exits 1, the key appears in the violation with the newline written as \n, and no output line starts with PASS
```

```
Given a schema whose object node declares propertyNames with pattern "(" and enum ["claim"]
When the standalone validator checks the object {"claim": "x", "evidence": "y"}
Then it exits 1 and prints the invalid-pattern schema error once and one violation naming "evidence", and no violation naming "claim"
```

## 5. Design decision rationale

- **By data kind or by declared type?** Options: follow the siblings (`properties`, `minItems`), which run only with a declared type; or follow JSON Schema 2020-12, which applies both keywords by data kind. The siblings' rule would leave the fault in place for a schema without `type`. **Chosen:** by data kind.
- **Message shape for `propertyNames`.** Options: one message per key; pass through the nested messages. Nested messages print a path to a key as if it were a property, and their wording depends on the subschema. **Chosen:** one message per failing key.
- **Message shape for `uniqueItems`.** Options: one per duplicate; one per array; print the duplicate value. Printing values breaks the no-value rule; one per duplicate adds noise without changing the outcome. **Chosen:** one per array, by index.
- **Malformed keyword values.** Options: ignore silently; report a schema error. Ignoring repeats the fault this ticket fixes. Folding a schema error inside the `propertyNames` subschema into the per-key message would report a broken schema as bad data on every key. **Chosen:** report, as `pattern` does, and pass subschema schema errors through once per node.
- **Printing the key.** Options: print it raw; print it escaped; leave it out and rely on the path. Raw lets a key with a newline or terminal escape forge output lines. Leaving it out hides the failing key from the standalone CLI, whose messages carry no path. **Chosen:** print the escaped key.
- **Telling schema errors apart.** Options: match `: schema error: ` in the message; a flag on the internal record; a flag on the exported record. Text matching ties behaviour to wording and can be fooled through a data key in the path label; an exported flag changes the shape every caller sees. **Chosen:** a flag on the internal record.
- **A key's data violation beside a schema error.** Options: drop it while the subschema has a schema error; report it. Dropping hides a real fault and contradicts "a declared rule is enforced or reported". **Chosen:** report it.
- **`SUBSET_KEYWORDS`.** Options: add both keywords with an additive direction now; leave unchanged. No evidence schema uses either keyword, so a direction chosen now would be untested by real use, and leaving it out makes such a change non-additive, which fails closed. **Chosen:** leave unchanged.

## 6. Open questions and assumptions

**Open questions.** None.

**Assumptions.** None. Every fact above was checked on `origin/main` at `cf6e1589` and on the FAFF-1559 branch at `549ea2df`.

## 7. DONE: definition of done

### From WHY

- [ ] An objection schema with the FAFF-1559 shape for `as_written` and `defaulted` refuses `as_written: {"evidence": "x"}` and `defaulted: ["claim", "claim"]` and accepts `as_written: {"claim": "x"}` with `defaulted: ["claim"]`, through both validator copies.

### From WHAT (`propertyNames`)

- [ ] Both copies report `<where>: property name <escaped key> does not match propertyNames` for each key whose check returns at least one data violation, at the key's own path in `validateAgainstSchemaDetailed`, and nothing for keys that pass.
- [ ] The escaped key is `JSON.stringify(key)` with U+007F to U+009F, U+2028 and U+2029 also written as lowercase `\uXXXX`; a key with a newline, ESC, double quote, backslash, U+009B or U+2028 produces a one-line message with those characters escaped, and a plain key prints as `"<key>"`.
- [ ] Both copies apply `propertyNames` to object data whether or not the schema declares `type`.
- [ ] Both copies report `<where>: schema error: propertyNames must be a schema object` when the keyword value is an array, string, number or null and the data is an object; `propertyNames: true` reports nothing and `propertyNames: false` reports every key.
- [ ] A schema error inside the `propertyNames` subschema (for example an invalid `pattern`) is reported once per node, unchanged; a key whose check returns only that schema error gets no per-key message, and a key whose check also returns a data violation gets its per-key message after it.
- [ ] Schema errors are told apart by a flag set where each is created (unknown union type, invalid pattern, malformed `propertyNames`, malformed `uniqueItems`); neither copy tests message text to decide anything.
- [ ] The exported functions keep their return shapes: `validateAgainstSchemaDetailed` returns `{ path, message }` records with no new field, and both `validateAgainstSchema` functions return strings.

### From WHAT (`uniqueItems`)

- [ ] With `uniqueItems: true`, both copies report one `<where>: expected unique items, items <i> and <j> are equal` for the first JSON-equal pair, and nothing for an array with no equal items.
- [ ] JSON equality ignores object key order and respects array order, as in the edge cases above.
- [ ] `uniqueItems: false` checks nothing; any other non-boolean value reports `<where>: schema error: uniqueItems must be a boolean` when the data is an array.
- [ ] Both copies apply `uniqueItems` to array data whether or not the schema declares `type`.

### From WHAT (order and comments)

- [ ] `propertyNames` violations come after the existing object checks and before `discriminator`; `uniqueItems` violations come after `minItems` and `maxItems` and before `items`, in both copies.
- [ ] The header comment of each copy lists all twelve enforced keywords, `maxItems` included.

### From HOW (tests)

- [ ] `test/validator-parity.test.mjs` has rows for: a failing key, passing keys, an empty object, `propertyNames` with a `pattern` subschema, `propertyNames` without `type`, a malformed `propertyNames`, `propertyNames: true`, `propertyNames: false`, an invalid `pattern` inside `propertyNames` with two keys, an invalid `pattern` beside an `enum` inside `propertyNames` with one passing and one failing key, a key with a newline and an ESC character, a key with a double quote and a backslash, a key with U+009B and U+2028, a nested `propertyNames` under an ancestor key containing `: schema error: `, a duplicate string, `uniqueItems` without `type`, `[1, 1.0]`, objects equal in another key order, arrays in another order, `[null, null]`, `[1, "1"]`, `uniqueItems: false`, a malformed `uniqueItems`, and a nested use inside `properties`; every row passes through both copies with the sentinel check.
- [ ] A test runs `validate-schema.mjs` as a CLI on the FAFF-1559-shaped schema and asserts exit 1 for each refused input and exit 0 for a conformant one.
- [ ] No `--selftest` block is added or extended.
- [ ] The existing suites that use the validator pass unchanged, including `test/validator-parity.test.mjs`, `test/contract-defs.test.mjs` and the evidence tests.

### From HOW (files)

- [ ] The change edits `contract-engine.js` and `validate-schema.mjs` in place as JavaScript; no new `bin/lib` module, and `faff regions check` passes.
- [ ] `evidence.js` is unchanged.

### Integration smoke test

```
GIVEN a schema file with an object node { type: object, propertyNames: { enum: [a, b] } } and an array node { type: array, uniqueItems: true }
WHEN node plugin/skills/faff/contracts/validate-schema.mjs runs on data with key "c" and array [1, 1]
THEN it exits 1 and prints both violations
AND contract-engine's validateAgainstSchema returns the same two messages for the same inputs
```

## Methodology critique

Methodology: faffter-dark-methodology-agile-delivery

- **Size: no issues.** Two small edits to existing JavaScript files plus parity rows and one CLI test: well under the one to three days the lens sets for a ticket, and one pull request covers every completion item.
- **Workstream fit: no issues.** The ticket sits in P-FAFF-106 (agentic delivery is defensible under a strict quality system): it lets a completion item be graded against real behaviour instead of a schema the validator does not read.
- **Dependencies: linked.** The ticket blocks `FAFF-1559`, and the link is on the tracker. The FAFF-1559 branch at `549ea2df` uses `defaulted` lists with no repeated name and `as_written` keys from the allowed three, apart from what look like deliberate refusal cases (`["evidence"]`, `[5]`), so its rebase should not break on this change. One dependency to surface later: if `FAFF-1560` (the review findings table) adds `as_written` to an evidence schema, its additive-evolution check will treat `propertyNames` as outside `SUBSET_KEYWORDS`; that decision belongs to that ticket's prep.
- **De-risking spike: not needed.** The behaviour is defined by JSON Schema 2020-12 and pinned by the parity table.

```faff-contract:spec-readiness
{"confidence":"high","decisions":[{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"},{"marker":"chosen"}],"self_review":[{"severity":"minor","finding":"The uniqueItems pseudocode did not define which equal pair is the first one, so the two copies could name different indexes.","disposition":"fixed","disposition_rationale":"The pseudocode now defines the first pair as the smallest j with an earlier equal item, then the smallest i for that j."},{"severity":"minor","finding":"The forged-line scenario and decision quoted the CLI pass line with its dash, which the house style forbids in prose.","disposition":"fixed","disposition_rationale":"The example key is now x, a newline, then PASS, which tests the same thing."},{"severity":"minor","finding":"The anti-pattern on exported shapes said callers compare the records; evidence.js and schemaCheck read them, and only the tests compare.","disposition":"fixed","disposition_rationale":"The anti-pattern now names the callers that read the records."}]}
```

confidence: high
build-tier: complex
admissibility: admissible
spec-review: approve
