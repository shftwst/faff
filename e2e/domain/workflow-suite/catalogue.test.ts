import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { Maybe } from "../../kernel/maybe.ts";
import { type CatalogueError, describeCatalogueError, parseCatalogue } from "./parse-catalogue.ts";
import { parseProfile, selectScenarios } from "./profile.ts";
import { CATALOGUE } from "./testing/scenarios.ts";

const text = (scenarios: readonly object[], more: object = { coverage_gaps: [] }): string => JSON.stringify({ scenarios, ...more });
const errorOf = (json: string): CatalogueError | "parsed" => parseCatalogue("scenarios.json", json).match<CatalogueError | "parsed">({ ok: () => "parsed", err: (error) => error });
const row = (more: object): object => ({ id: "a", kind: "contracts", description: "d", files: ["test/a.test.mjs"], ...more });

test("the catalogue faff ships parses, with every kind of scenario in it", () => {
  const shipped = readFileSync(new URL("../../../test/workflow-suite/scenarios.json", import.meta.url), "utf8");
  const catalogue = parseCatalogue("scenarios.json", shipped).unwrapOr((error) => assert.fail(describeCatalogueError(error)));
  assert.deepEqual([...new Set(catalogue.scenarios.map((scenario) => scenario.kind))], ["contracts", "fixture-tests", "installed"]);
  assert.equal(selectScenarios(catalogue, "quick", []).unwrapOr(() => []).length, 6);
  assert.equal(catalogue.coverageGaps.length > 0, true);
});

test("a scenario keeps its files, what it requires and its mode", () => {
  const parsed = parseCatalogue("c", text([row({ requires: ["lib/a.js"] }), { id: "f", kind: "fixture-tests", description: "d" }, { id: "i", kind: "installed", description: "d", mode: "parallel" }], { coverage_gaps: ["g"] }));
  assert.deepEqual(parsed.unwrapOr(() => assert.fail("not parsed")), {
    scenarios: [
      { id: "a", kind: "contracts", description: "d", files: ["test/a.test.mjs"], requires: ["lib/a.js"] },
      { id: "f", kind: "fixture-tests", description: "d", requires: [] },
      { id: "i", kind: "installed", description: "d", requires: [], mode: "parallel" },
    ],
    coverageGaps: ["g"],
  });
});

test("a catalogue that cannot be run as written is refused, and the error says where", () => {
  assert.deepEqual(errorOf("{"), { kind: "malformed", cause: { kind: "not-json", source: "scenarios.json", detail: (errorOf("{") as { cause: { detail: string } }).cause.detail } });
  assert.deepEqual(errorOf(text([row({})], {})), { kind: "malformed", cause: { kind: "missing-field", source: "scenarios.json", field: "coverage_gaps" } });
  assert.deepEqual(errorOf(text([row({ files: "test/a.test.mjs" })])), { kind: "malformed", cause: { kind: "wrong-type", source: "scenarios.json", field: "scenarios[0].files", expected: "a list of text" } });
  assert.deepEqual(errorOf(text([row({ kind: "smoke" })])), { kind: "unknown-kind", scenario: "a", found: "smoke" });
  assert.deepEqual(errorOf(text([row({ kind: "installed" })])), { kind: "unknown-mode", scenario: "a", found: Maybe.nothing() });
  assert.deepEqual(errorOf(text([row({ kind: "installed", mode: "both" })])), { kind: "unknown-mode", scenario: "a", found: Maybe.some("both") });
  assert.equal(describeCatalogueError({ kind: "unknown-mode", scenario: "a", found: Maybe.nothing() }), "scenario a has no mode; expected one of sequential, parallel");
  assert.equal(describeCatalogueError({ kind: "unknown-mode", scenario: "a", found: Maybe.some("both") }), 'scenario a has mode "both"; expected one of sequential, parallel');
  assert.deepEqual(errorOf(text([row({ files: [] })])), { kind: "no-test-files", scenario: "a" });
  assert.deepEqual(errorOf(text([row({}), row({})])), { kind: "duplicate-id", id: "a" });
  for (const path of ["/etc/passwd", "../outside.test.mjs", "test/../../x", ""]) {
    assert.deepEqual(errorOf(text([row({ files: [path] })])), { kind: "path-outside-repository", scenario: "a", path });
  }
  assert.deepEqual(errorOf(text([row({ requires: ["../x"] })])), { kind: "path-outside-repository", scenario: "a", path: "../x" });
  assert.match(describeCatalogueError({ kind: "unknown-kind", scenario: "a", found: "smoke" }), /contracts, fixture-tests, installed/);
});

const idsOf = (profile: "quick" | "live" | "release", names: readonly string[] = []): readonly string[] | string =>
  selectScenarios(CATALOGUE, profile, names).match<readonly string[] | string>({ ok: (scenarios) => scenarios.map((scenario) => scenario.id), err: (error) => error.kind });

test("quick takes what needs no model, live the installed runs, release both", () => {
  assert.deepEqual(idsOf("quick"), ["reviews", "fixtures"]);
  assert.deepEqual(idsOf("live"), ["sequential-run", "parallel-run"]);
  assert.deepEqual(idsOf("release"), ["reviews", "fixtures", "sequential-run", "parallel-run"]);
  assert.equal(parseProfile("nightly").isNothing(), true);
});

test("named scenarios replace the profile, in the order named, and a wrong name is never dropped", () => {
  assert.deepEqual(idsOf("quick", ["parallel-run", "reviews"]), ["parallel-run", "reviews"]);
  assert.deepEqual(selectScenarios(CATALOGUE, "quick", ["reviews", "missing"]).match({ ok: () => ({}), err: (error) => error }), { kind: "unknown-scenario", name: "missing" });
  assert.deepEqual(selectScenarios(CATALOGUE, "quick", ["reviews", "reviews"]).match({ ok: () => ({}), err: (error) => error }), { kind: "repeated-scenario", name: "reviews" });
  assert.deepEqual(selectScenarios({ scenarios: [], coverageGaps: [] }, "live", []).match({ ok: () => ({}), err: (error) => error }), { kind: "empty-suite", profile: "live" });
});
