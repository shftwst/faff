// Judges one expectation against what a step left behind. Everything a check reads is gathered
// first (how the program ended, what it printed, the files the checks name), so judging is a pure
// function and gives the same answer for the same evidence.
//
// A file a check names is evidence faff was to leave. When it is absent, or does not hold what the
// check reads, the expectation is unmet: in a journey the absence is the thing being tested for
// (ADR 0144, rule 8). A file that is there and cannot be read at all never reaches this code; the
// runner reports the journey as not run.

import { Maybe, Nothing, Some } from "../../kernel/maybe.ts";
import { unreachable } from "../../kernel/defect.ts";
import { Result } from "../../kernel/result.ts";
import { documentValueOf, fieldOf } from "../json/document-value.ts";
import { type DocumentValue, isList } from "../json/document.ts";
import { COMPACT, jsonText } from "../json/json-text.ts";
import { parseJson } from "../json/parse.ts";
import type { Check, CountTest, Expectation, FieldTest, FileTest, TextTest, ValueTest } from "./journey.ts";

/** How a step's program ended. `stopped-at-fault` is the stop a stop-at-write injection makes, and `no-program` a step that only looks at files. */
export type Ending = { readonly kind: "exited"; readonly code: number } | { readonly kind: "stopped-at-fault" } | { readonly kind: "no-program" };

/** What a step that runs nothing has to show: no exit code and no output. */
export const NOTHING_RAN: StepObservation = { ending: { kind: "no-program" }, stdout: "", stderr: "" };

export interface StepObservation {
  readonly ending: Ending;
  readonly stdout: string;
  readonly stderr: string;
}

/** What is at a path after the step. */
export type Entry = { readonly kind: "absent" } | { readonly kind: "folder" } | { readonly kind: "file"; readonly text: string };

export type Judgement = { readonly kind: "met" } | { readonly kind: "unmet"; readonly seen: string };

const MET: Judgement = { kind: "met" };
const unmet = (seen: string): Judgement => ({ kind: "unmet", seen });

const SHOWN = 600;

/** The end of a long text, which is where a program says what went wrong. */
const clipped = (text: string): string => (text.length <= SHOWN ? text : `... ${text.slice(-SHOWN)}`);

const quoted = (text: string): string => (text.trim() === "" ? "nothing" : JSON.stringify(clipped(text.trim())));

/** The paths of the files the checks of a step read. */
export const filesNamedBy = (expectations: readonly Expectation[]): readonly string[] => [
  ...new Set(expectations.flatMap(({ check }) => (check.kind === "file" ? [check.path] : []))),
];

// --- texts -------------------------------------------------------------------------------------------

const passesText = (test: TextTest, text: string): Result<boolean, string> => {
  switch (test.kind) {
    case "contains":
      return Result.ok(text.includes(test.text));
    case "lacks":
      return Result.ok(!text.includes(test.text));
    case "matches":
      return Result.attempt(() => new RegExp(test.pattern, "s").test(text)).mapErr(() => `the journey's pattern ${JSON.stringify(test.pattern)} is not a regular expression`);
    default:
      return unreachable(test, "passesText");
  }
};

const describeTextTest = (test: TextTest): string => {
  switch (test.kind) {
    case "contains":
      return `to contain ${JSON.stringify(test.text)}`;
    case "lacks":
      return `not to contain ${JSON.stringify(test.text)}`;
    case "matches":
      return `to match /${test.pattern}/`;
    default:
      return unreachable(test, "describeTextTest");
  }
};

const AROUND = 120;

/** What was seen of a text that failed its test. For a text that holds what it should lack, the place it holds it. */
const seenOf = (test: TextTest, text: string): string => {
  if (test.kind !== "lacks") return `was ${quoted(text)}`;
  const at = text.indexOf(test.text);
  return `holds it here: ${JSON.stringify(text.slice(Math.max(0, at - AROUND), at + test.text.length + AROUND))}`;
};

const judgeText = (test: TextTest, text: string, what: string): Judgement =>
  passesText(test, text).match({
    ok: (passes) => (passes ? MET : unmet(`${what} was expected ${describeTextTest(test)} and ${seenOf(test, text)}`)),
    err: unmet,
  });

// --- values ------------------------------------------------------------------------------------------

/** A JSON null is read as Nothing, and a value wrapped in Some as the value. */
const present = (value: DocumentValue): Maybe<DocumentValue> => {
  if (value instanceof Some) return present(value.value);
  return value instanceof Nothing ? Maybe.nothing() : Maybe.some(value);
};

const LIST_INDEX = /^\d+$/;

const step = (value: DocumentValue, part: string): Maybe<DocumentValue> => {
  if (typeof value === "object" && !(value instanceof Some) && !(value instanceof Nothing) && isList(value)) {
    return LIST_INDEX.test(part) ? Maybe.fromNullable(value[Number(part)]).andThen(present) : Maybe.nothing();
  }
  return fieldOf(value, part).andThen(present);
};

/** The value a path leads to, or Nothing when a part of it is not there or is null. */
export const valueAt = (root: DocumentValue, path: readonly string[]): Maybe<DocumentValue> =>
  path.reduce<Maybe<DocumentValue>>((found, part) => found.andThen((value) => step(value, part)), present(root));

const shown = (value: Maybe<DocumentValue>): string => value.match({ some: (found) => clipped(jsonText(found, COMPACT)), nothing: () => "absent" });

const sameValue = (left: DocumentValue, right: DocumentValue): boolean => jsonText(left, { ...COMPACT, sortKeys: true }) === jsonText(right, { ...COMPACT, sortKeys: true });

const passesCount = (test: CountTest, count: number): boolean => (test.kind === "exactly" ? count === test.count : count >= test.count);

const describeCount = (test: CountTest): string => (test.kind === "exactly" ? `exactly ${test.count}` : `at least ${test.count}`);

const describePath = (path: readonly string[]): string => (path.length === 0 ? "the document" : path.join("."));

const describeValueTest = (test: ValueTest): string => {
  switch (test.kind) {
    case "equals":
      return `to be ${jsonText(test.value, COMPACT)}`;
    case "differs":
      return `not to be ${jsonText(test.value, COMPACT)}`;
    case "absent":
      return "to be absent";
    case "present":
      return "to be present";
    case "text":
      return describeTextTest(test.test);
    case "items":
      return `to hold ${describeCount(test.count)} item(s) where ${test.where.map(describeFieldTest).join(" and ")}`;
    default:
      return unreachable(test, "describeValueTest");
  }
};

const describeFieldTest = (test: FieldTest): string => `${describePath(test.path)} is expected ${describeValueTest(test.test)}`;

const passesValue = (test: ValueTest, value: Maybe<DocumentValue>): Result<boolean, string> => {
  switch (test.kind) {
    case "equals":
      return Result.ok(value.match({ some: (found) => sameValue(found, test.value), nothing: () => false }));
    case "differs":
      return Result.ok(value.match({ some: (found) => !sameValue(found, test.value), nothing: () => true }));
    case "absent":
      return Result.ok(value.isNothing());
    case "present":
      return Result.ok(value.isSome());
    case "text":
      return value
        .andThen((found) => (typeof found === "string" || typeof found === "number" || typeof found === "boolean" ? Maybe.some(String(found)) : Maybe.nothing()))
        .match({ some: (text) => passesText(test.test, text), nothing: () => Result.ok(false) });
    case "items":
      return value
        .filter((found) => typeof found === "object" && isList(found))
        .match({
          nothing: () => Result.ok(false),
          some: (list) => Result.all(itemsOfList(list).map((item) => passesEvery(test.where, item))).map((passed) => passesCount(test.count, passed.filter(Boolean).length)),
        });
    default:
      return unreachable(test, "passesValue");
  }
};

const itemsOfList = (value: DocumentValue): readonly DocumentValue[] => (typeof value === "object" && !(value instanceof Some) && !(value instanceof Nothing) && isList(value) ? value : []);

const passesField = (test: FieldTest, root: DocumentValue): Result<boolean, string> => passesValue(test.test, valueAt(root, test.path));

const passesEvery = (tests: readonly FieldTest[], root: DocumentValue): Result<boolean, string> => Result.all(tests.map((test) => passesField(test, root))).map((each) => each.every(Boolean));

const judgeField = (test: FieldTest, root: DocumentValue, where: string): Judgement =>
  passesField(test, root).match({
    ok: (passes) => (passes ? MET : unmet(`in ${where}, ${describeFieldTest(test)} and was ${shown(valueAt(root, test.path))}`)),
    err: unmet,
  });

const documentIn = (source: string, text: string): Result<DocumentValue, string> =>
  parseJson(source, text)
    .map(documentValueOf)
    .mapErr(() => `${source} is not JSON: ${quoted(text)}`);

// --- files -------------------------------------------------------------------------------------------

const judgeLines = (test: Extract<FileTest, { readonly kind: "lines" }>, path: string, text: string): Judgement => {
  const lines = text.split("\n").filter((line) => line.trim() !== "");
  const documents = Result.all(lines.map((line, index) => documentIn(`line ${index + 1} of ${path}`, line)));
  return documents
    .andThen((each) => Result.all(each.map((document) => passesEvery(test.where, document))))
    .match({
      ok: (passed) => {
        const count = passed.filter(Boolean).length;
        return passesCount(test.count, count) ? MET : unmet(`${path} was expected to hold ${describeCount(test.count)} line(s) where ${test.where.map(describeFieldTest).join(" and ")} and holds ${count} of ${lines.length}`);
      },
      err: unmet,
    });
};

const judgeFile = (test: FileTest, path: string, entry: Entry): Judgement => {
  if (test.kind === "absent") return entry.kind === "absent" ? MET : unmet(`${path} was expected to be absent and is there`);
  if (entry.kind === "absent") return unmet(`${path} is absent`);
  if (test.kind === "present") return MET;
  if (entry.kind === "folder") return unmet(`${path} is a folder, not a file`);
  switch (test.kind) {
    case "text":
      return judgeText(test.test, entry.text, path);
    case "json":
      return documentIn(path, entry.text).match({ ok: (document) => judgeField(test.field, document, path), err: unmet });
    case "lines":
      return judgeLines(test, path, entry.text);
    default:
      return unreachable(test, "judgeFile");
  }
};

// --- one expectation ---------------------------------------------------------------------------------

const describeEnding = (observation: StepObservation): string => {
  switch (observation.ending.kind) {
    case "exited":
      return `it exited with ${observation.ending.code}; standard error was ${quoted(observation.stderr)}`;
    case "stopped-at-fault":
      return "it was stopped at the injected fault before it could exit";
    case "no-program":
      return "the step ran no program";
    default:
      return unreachable(observation.ending, "describeEnding");
  }
};

const NO_OUTPUT = "the step ran no program, so there is no output to read";

const judgeCheck = (check: Check, observation: StepObservation, entries: ReadonlyMap<string, Entry>): Judgement => {
  switch (check.kind) {
    case "exit-code":
      return observation.ending.kind === "exited" && check.oneOf.includes(observation.ending.code)
        ? MET
        : unmet(`the exit code was expected to be ${check.oneOf.join(" or ")}; ${describeEnding(observation)}`);
    case "output":
      if (observation.ending.kind === "no-program") return unmet(NO_OUTPUT);
      return judgeText(check.test, check.stream === "stdout" ? observation.stdout : observation.stderr, check.stream === "stdout" ? "standard output" : "standard error");
    case "output-json":
      if (observation.ending.kind === "no-program") return unmet(NO_OUTPUT);
      return documentIn("standard output", observation.stdout).match({ ok: (document) => judgeField(check.field, document, "standard output"), err: unmet });
    case "file":
      return judgeFile(check.test, check.path, Maybe.fromNullable(entries.get(check.path)).unwrapOr({ kind: "absent" }));
    default:
      return unreachable(check, "judgeCheck");
  }
};

export const judge = (expectation: Expectation, observation: StepObservation, entries: ReadonlyMap<string, Entry>): Judgement => judgeCheck(expectation.check, observation, entries);

/** The text or number a path leads to in a JSON text, for a capture. */
export const capturedFrom = (text: string, path: readonly string[]): Maybe<string> =>
  documentIn("standard output", text)
    .toMaybe()
    .andThen((document) => valueAt(document, path))
    .andThen((value) => (typeof value === "string" || typeof value === "number" ? Maybe.some(String(value)) : Maybe.nothing()));
