// Fills the placeholders of a journey's texts with the places of the run it is in. A name in braces
// that no place answers to is left as it is and listed, so the runner can say the journey could not
// be set up.

import { mapText } from "../json/document-value.ts";
import type { Document, DocumentValue } from "../json/document.ts";
import type { Action, Check, Expectation, FieldTest, FileTest, Injection, RunStep, TextTest, ValueTest } from "./journey.ts";

export type Places = ReadonlyMap<string, string>;

/** The places every journey has, from the folder it runs in and the plugin under test. */
export const placesOf = (folder: string, plugin: string): Places =>
  new Map([
    ["folder", folder],
    ["repo", `${folder}/repo`],
    ["runs", `${folder}/repo/.faff/runs`],
    ["origin", `${folder}/origin.git`],
    ["home", `${folder}/home`],
    ["plugin", plugin],
  ]);

export const withPlace = (places: Places, name: string, value: string): Places => new Map(places).set(name, value);

const PLACEHOLDER = /\{([a-z][a-z0-9-]*)\}/g;

export interface Filled<T> {
  readonly value: T;
  /** The placeholder names that no place answered to. */
  readonly unknown: readonly string[];
}

type Fill = (text: string) => string;

/** Runs `write` with a function that fills one text, and gives what it wrote with every name that was not known. */
const filling = <T>(places: Places, write: (fill: Fill) => T): Filled<T> => {
  const unknown: string[] = [];
  const fill: Fill = (text) =>
    text.replace(PLACEHOLDER, (whole, name: string) => {
      const place = places.get(name);
      if (typeof place === "string") return place;
      unknown.push(name);
      return whole;
    });
  return { value: write(fill), unknown };
};

const textTest = (test: TextTest, fill: Fill): TextTest => (test.kind === "matches" ? test : { ...test, text: fill(test.text) });

const valueTest = (test: ValueTest, fill: Fill): ValueTest => {
  if (test.kind === "equals" || test.kind === "differs") return { ...test, value: mapText(test.value, fill) };
  if (test.kind === "text") return { ...test, test: textTest(test.test, fill) };
  if (test.kind === "items") return { ...test, where: test.where.map((each) => fieldTest(each, fill)) };
  return test;
};

const fieldTest = (test: FieldTest, fill: Fill): FieldTest => ({ path: test.path.map(fill), test: valueTest(test.test, fill) });

const fileTest = (test: FileTest, fill: Fill): FileTest => {
  if (test.kind === "text") return { ...test, test: textTest(test.test, fill) };
  if (test.kind === "json") return { ...test, field: fieldTest(test.field, fill) };
  if (test.kind === "lines") return { ...test, where: test.where.map((each) => fieldTest(each, fill)) };
  return test;
};

const check = (given: Check, fill: Fill): Check => {
  if (given.kind === "output") return { ...given, test: textTest(given.test, fill) };
  if (given.kind === "output-json") return { ...given, field: fieldTest(given.field, fill) };
  if (given.kind === "file") return { ...given, path: fill(given.path), test: fileTest(given.test, fill) };
  return given;
};

const expectation = (given: Expectation, fill: Fill): Expectation => ({ claim: given.claim, check: check(given.check, fill) });

const injection = (given: Injection, fill: Fill): Injection => (given.kind === "stop-at-write" ? { ...given, pathEndsWith: fill(given.pathEndsWith) } : given);

const document = (given: Document, fill: Fill): Document => Object.fromEntries(Object.entries(given).map(([key, value]): readonly [string, DocumentValue] => [key, mapText(value, fill)]));

export const fillRunStep = (step: RunStep, places: Places): Filled<RunStep> =>
  filling(places, (fill) => ({
    ...step,
    args: step.args.map(fill),
    env: Object.fromEntries(Object.entries(step.env).map(([name, value]) => [name, fill(value)])),
    stdin: step.stdin.map(fill),
    cwd: fill(step.cwd),
    injection: step.injection.map((given) => injection(given, fill)),
    expect: step.expect.map((given) => expectation(given, fill)),
  }));

export const fillExpectations = (expectations: readonly Expectation[], places: Places): Filled<readonly Expectation[]> =>
  filling(places, (fill) => expectations.map((given) => expectation(given, fill)));

export const fillAction = (action: Action, places: Places): Filled<Action> =>
  filling(places, (fill): Action => {
    if (action.kind === "write-file") return { ...action, path: fill(action.path), text: fill(action.text) };
    if (action.kind === "set-json") return { ...action, path: fill(action.path), value: mapText(action.value, fill) };
    if (action.kind === "run") return { ...action, args: action.args.map(fill), cwd: fill(action.cwd) };
    if (action.kind === "tracker-call") return { ...action, arguments: document(action.arguments, fill) };
    return { ...action, path: fill(action.path) };
  });
