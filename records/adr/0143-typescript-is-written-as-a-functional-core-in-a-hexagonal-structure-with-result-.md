# ADR 0143 — TypeScript is written as a functional core in a hexagonal structure, with Result and Maybe in place of exceptions and nulls

- **Status:** Proposed
- **Provenance:** human
- **Date:** 2026-12-30

## Context

faff's TypeScript has grown module by module out of JavaScript, and its style varies with each conversion. The end-to-end harnesses under `e2e/` are the first TypeScript in the repository written from nothing, which makes them the place to fix one style before more code follows it. A first attempt translated the Python harnesses file for file and was rejected as scripts in TypeScript syntax.

Three faults in the Python harnesses show what the rules are for:

- A broad `except` turned any exception into a failed check, so a malformed record and a real faff fault read the same.
- Checks opened files and started processes themselves, so testing one needed a real repository.
- `None` moved through the scorer unannounced and surfaced far from its cause as an `AttributeError`.

The operator set the rules below on 2026-12-30 and intends them to apply to the whole repository in time.

## Decision

New TypeScript follows these rules. They apply to `e2e/` now. Each other area adopts them when it is next converted or substantially rewritten.

### Structure

1. **Functional core, imperative shell.** Decisions are pure functions over immutable data. Input, output, time and randomness happen only in the shell.
2. **Classes give the program its structure; operations inside them are pure.** Adapters, use cases and the value types below are classes. A class holds its dependencies and no changing state.
3. **Hexagonal layers, with imports pointing inward only.**

   | Layer | Holds | May import |
   |---|---|---|
   | `kernel/` | `Result`, `Maybe`, `Defect`, and the small helpers that turn a thrown value into an error value | nothing |
   | `domain/` | types and pure rules | `kernel/` |
   | `application/ports/inbound/` | what the application offers: one interface per use case | `kernel/`, `domain/` |
   | `application/ports/outbound/` | what the application needs: processes, files, clock, external services | `kernel/`, `domain/` |
   | `application/use-cases/` | classes that implement inbound ports using outbound ports | the layers above |
   | `adapters/inbound/` | callers of inbound ports, such as a command line | `application/`, `kernel/`, `domain/` |
   | `adapters/outbound/` | implementations of outbound ports | `application/ports/outbound/`, `kernel/`, `domain/` |

   A use case is written only where there is something to orchestrate. One composition root builds the adapters and hands them to the use cases.

### Values and failure

4. **`Maybe` in place of `null` and `undefined`.** `Some` and `Nothing` are classes with `map`, `andThen`, `filter`, `orElse`, `match`, `unwrapOr` and `toResult`. A nullable value from outside (JSON, a Node API, an index into an array) becomes a `Maybe` at the boundary through `Maybe.fromNullable`.
5. **`Result` in place of thrown exceptions.** `Ok` and `Err` are classes with `map`, `mapErr`, `andThen`, `andThenAsync`, `orElse`, `match`, `unwrapOr` and `toMaybe`. Every operation with a side effect, and every operation that can fail in an expected way, returns one.
6. **Expected failures are values with detail.** An error type is a tagged union that carries what the caller needs to recover or report. A process that timed out returns the output it had produced.
7. **Exceptions are never control flow.** The only `throw` is `Defect`, which marks a bug in the code itself. An adapter that calls an API which throws catches at that call and returns an `Err`.
8. **Immutability.** Fields are `readonly`, collections are `readonly T[]`, `ReadonlyMap` or `ReadonlySet`, and value objects are frozen when built. A state change is a function from the old state to a new one.

### Compiler

9. **The strictest settings.** `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noPropertyAccessFromIndexSignature`, `noImplicitOverride`, `noImplicitReturns`, `noFallthroughCasesInSwitch`, `noUnusedLocals`, `noUnusedParameters`, `allowUnreachableCode: false`, `allowUnusedLabels: false`, `useUnknownInCatchVariables`, `verbatimModuleSyntax`, `isolatedModules`, `erasableSyntaxOnly`, and `skipLibCheck: false`.
10. **No escape hatches outside the boundary.** No `any`, no type assertion with `as` (`as const` is allowed), no non-null `!`, and no `@ts-ignore` or `@ts-expect-error`, outside `kernel/` and `adapters/`. Unknown input is narrowed by a parser that returns a `Result`.

### Enforcement

- `e2e/tsconfig.json` carries rule 9.
- A test in `e2e/` fails on a breach of rules 4, 7 and 10 by scanning the sources, and on an import that points outward (rule 3).
- Rules 1, 2, 6 and 8 are held in review.

## Consequences

- `e2e/` is built to these rules from its first commit. The file-for-file translation of the Python harnesses is kept only as a working reference under a looser configuration and is removed as each part is rebuilt.
- `plugin/skills/faff/bin/lib/` does not meet these rules today and is not changed by this record. Its `result.ts` (FAFF-1180) exposes `Ok` and `Err` as plain interfaces with the same `ok`, `value` and `error` fields, so values of the two shapes read alike; the class form replaces it when that code is converted. Its modules stay CommonJS with a committed `.js` emit (ADR 0132), which these rules do not touch.
- Extending the rules to another area is a change of its own, with its own ticket: the area's `tsconfig` takes the flags in rule 9, the enforcement test's scope grows to cover it, and this record is updated to name the area.
- A check in a test harness gains a third outcome beside pass and fail: the evidence was missing or malformed. Under rule 5 that case is a value, so it can no longer be mistaken for a failure of the thing under test.
- Code written to these rules is longer at its boundaries, where each nullable or throwing call is converted once. That cost is accepted.
