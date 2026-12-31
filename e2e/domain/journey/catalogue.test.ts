// Holds the journeys themselves to the rules the runner cannot check until it runs them: a mark
// that names a step the journey has, placeholders that something before them gives a value,
// patterns that compile.

import assert from "node:assert/strict";
import { test } from "node:test";
import { JOURNEYS } from "./catalogue.ts";
import type { Check, Expectation, FieldTest, Journey, Step, TextTest, ValueTest } from "./journey.ts";
import { type Places, fillAction, fillExpectations, fillRunStep, placesOf, withPlace } from "./places.ts";

const expectationsOf = (step: Step): readonly Expectation[] => (step.kind === "world" ? [] : step.expect);

const textTestsOfValue = (test: ValueTest): readonly TextTest[] => {
  if (test.kind === "text") return [test.test];
  return test.kind === "items" ? test.where.flatMap(textTestsOfField) : [];
};
const textTestsOfField = (test: FieldTest): readonly TextTest[] => textTestsOfValue(test.test);
const textTestsOf = (check: Check): readonly TextTest[] => {
  if (check.kind === "output") return [check.test];
  if (check.kind === "output-json") return textTestsOfField(check.field);
  if (check.kind !== "file") return [];
  if (check.test.kind === "text") return [check.test.test];
  if (check.test.kind === "json") return textTestsOfField(check.test.field);
  return check.test.kind === "lines" ? check.test.where.flatMap(textTestsOfField) : [];
};

/** The names a step gives a value, for the steps after it. */
const capturedBy = (step: Step): readonly string[] => {
  if (step.kind === "run") return step.capture.map((capture) => capture.name);
  if (step.kind === "world" && (step.action.kind === "run" || step.action.kind === "tracker-call")) return step.action.capture.match({ some: (name) => [name], nothing: () => [] });
  return [];
};

const unknownIn = (step: Step, places: Places): readonly string[] => {
  if (step.kind === "run") return fillRunStep(step, places).unknown;
  if (step.kind === "look") return fillExpectations(step.expect, places).unknown;
  return fillAction(step.action, places).unknown;
};

test("there is at least one journey, and every name is its own, in lower-case words joined by hyphens", () => {
  assert.ok(JOURNEYS.length > 0);
  const names = JOURNEYS.map((journey) => journey.name);
  assert.deepEqual(names.filter((name, index) => names.indexOf(name) !== index), []);
  assert.deepEqual(names.filter((name) => !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name)), []);
});

test("every journey says what it proves and holds faff to at least one expectation", () => {
  for (const journey of JOURNEYS) {
    assert.ok(journey.proves.length > 20, journey.name);
    assert.ok(journey.steps.flatMap(expectationsOf).length > 0, `${journey.name} expects nothing`);
    assert.deepEqual(journey.steps.flatMap(expectationsOf).filter((expectation) => expectation.claim.trim() === ""), [], journey.name);
  }
});

test("the steps of a journey have names of their own", () => {
  for (const journey of JOURNEYS) {
    const names = journey.steps.map((step) => step.name);
    assert.deepEqual(names.filter((name, index) => names.indexOf(name) !== index), [], journey.name);
  }
});

test("a mark names a ticket, a catalogue fork or says the fault was found here, says what the fault is, and points at a step of its journey that expects something", () => {
  const marked = JOURNEYS.flatMap((journey) => journey.waitsOn.match({ some: (fault) => [[journey, fault] as const], nothing: () => [] }));
  assert.ok(marked.length > 0);
  for (const [journey, fault] of marked) {
    assert.match(fault.ticket, /^(FAFF-\d+|an unfiled fault \((catalogue fork [a-z0-9.-]+|found while writing this journey)\))$/, journey.name);
    assert.ok(fault.fault.length > 20, journey.name);
    const step = journey.steps.find((each) => each.name === fault.step);
    assert.ok(step, `${journey.name} is marked at "${fault.step}", which is not one of its steps`);
    assert.ok(expectationsOf(step).length > 0, `${journey.name} is marked at a step that expects nothing`);
  }
});

test("every placeholder is a place of the journey or was given a value by an earlier step", () => {
  const check = (journey: Journey): readonly string[] => {
    let places = placesOf("/folder", "/plugin");
    const unknown: string[] = [];
    for (const step of journey.steps) {
      unknown.push(...unknownIn(step, places).map((name) => `${journey.name}: step "${step.name}" names {${name}}`));
      for (const name of capturedBy(step)) places = withPlace(places, name, "value");
    }
    return unknown;
  };
  assert.deepEqual(JOURNEYS.flatMap(check), []);
});

test("every pattern is a regular expression", () => {
  for (const journey of JOURNEYS) {
    for (const test of journey.steps.flatMap(expectationsOf).flatMap((expectation) => textTestsOf(expectation.check))) {
      if (test.kind === "matches") assert.doesNotThrow(() => new RegExp(test.pattern, "s"), `${journey.name}: ${test.pattern}`);
    }
  }
});

test("a journey that calls the tracker or the forge starts from the fixture that has them", () => {
  for (const journey of JOURNEYS) {
    const needsFakes = journey.steps.some((step) => (step.kind === "world" && step.action.kind === "tracker-call") || (step.kind === "run" && step.program === "gh"));
    if (needsFakes) assert.equal(journey.fixture, "timer-kit", journey.name);
  }
});
