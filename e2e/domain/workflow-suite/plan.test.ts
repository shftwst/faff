import assert from "node:assert/strict";
import { test } from "node:test";
import { Maybe } from "../../kernel/maybe.ts";
import { caseEnvironment, planSuite } from "./plan.ts";
import { type OptionsError, type SuiteOptions, checkOptions, requestedRevisions, revisionNames, runStamp } from "./suite-options.ts";
import { contracts, fixtureTests, installed } from "./testing/scenarios.ts";

const ONE_ARM = { arms: ["candidate"], models: ["model-a"], repeat: 1, timeoutMs: 5000 };

test("a contracts scenario runs its files with node's test runner in the arm's snapshot, once", () => {
  const plan = planSuite([contracts("reviews", { files: ["test/a.test.mjs", "test/b.test.mjs"], requires: ["lib/reviews.js"] })], { ...ONE_ARM, repeat: 3, models: ["model-a", "model-b"] });
  assert.deepEqual(plan.cases, [
    {
      scenario: "reviews",
      arm: "candidate",
      model: Maybe.nothing(),
      trial: 1,
      folder: "cases/reviews/0/1/candidate",
      needs: [
        { folder: "candidate", path: "lib/reviews.js", missingMeans: "revision-lacks-support" },
        { folder: "harness", path: "test/a.test.mjs", missingMeans: "scenario-tests-missing" },
        { folder: "harness", path: "test/b.test.mjs", missingMeans: "scenario-tests-missing" },
      ],
      step: {
        kind: "test-run",
        reader: "node-tap",
        program: "node",
        args: ["--import", "./test/hermetic-env.mjs", "--test", "--test-reporter=tap", "test/a.test.mjs", "test/b.test.mjs"],
        workingFolder: "candidate",
        testFiles: ["test/a.test.mjs", "test/b.test.mjs"],
      },
      timeoutMs: 5000,
    },
  ]);
  assert.equal(plan.scope, "deterministic checks only; installed model workflows are untested");
});

test("the fixture tests run with Python's unittest in the harness snapshot", () => {
  const [only] = planSuite([fixtureTests("fixtures")], ONE_ARM).cases;
  assert.deepEqual(only?.step, { kind: "test-run", reader: "python-unittest", program: "python3", args: ["-m", "unittest", "discover", "-s", "test/beep-boop-e2e"], workingFolder: "harness", testFiles: [] });
  assert.deepEqual(only?.needs, []);
});

test("an installed scenario runs for each model and trial, and later trials take the arms in the opposite order", () => {
  const plan = planSuite([installed("wave", "parallel")], { arms: ["candidate", "baseline"], models: ["model-a", "model-b"], repeat: 2, timeoutMs: 9000 });
  assert.deepEqual(
    plan.cases.map((planned) => planned.folder),
    ["cases/wave/0/1/candidate", "cases/wave/0/1/baseline", "cases/wave/0/2/baseline", "cases/wave/0/2/candidate", "cases/wave/1/1/candidate", "cases/wave/1/1/baseline", "cases/wave/1/2/baseline", "cases/wave/1/2/candidate"],
  );
  assert.deepEqual(plan.cases[2]?.step, { kind: "installed-run", mode: "parallel", model: "model-a", snapshotFolder: "baseline", harnessFolder: "harness", artefactsFolder: "cases/wave/0/2/baseline/artifacts" });
  assert.deepEqual(plan.cases[4]?.model, Maybe.some("model-b"));
  assert.equal(plan.scope, "installed workflows plus deterministic checks");
});

test("scenarios run in the order selected, each arm in turn", () => {
  const plan = planSuite([contracts("a"), fixtureTests("b")], { ...ONE_ARM, arms: ["candidate", "baseline"] });
  assert.deepEqual(plan.cases.map((planned) => `${planned.scenario}:${planned.arm}`), ["a:candidate", "a:baseline", "b:candidate", "b:baseline"]);
});

test("a case's command inherits the host's environment, with its own scratch folder, signing off and no enclosing test run", () => {
  const environment = caseEnvironment(new Map([["PATH", "/bin"], ["NODE_TEST_CONTEXT", "child-v8"], ["TMPDIR", "/tmp"]]), "/scratch/1");
  assert.deepEqual(environment, { PATH: "/bin", TMPDIR: "/scratch/1", GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "commit.gpgSign", GIT_CONFIG_VALUE_0: "false" });
});

const OPTIONS: SuiteOptions = { profile: "quick", scenarioNames: [], candidate: "HEAD", baseline: Maybe.nothing(), models: ["model-a"], repeat: 1, timeoutSeconds: 60 };
const refusal = (more: Partial<SuiteOptions>): OptionsError | "accepted" => checkOptions({ ...OPTIONS, ...more }).match<OptionsError | "accepted">({ ok: () => "accepted", err: (error) => error });

test("options that cannot be run are refused, each with its reason", () => {
  assert.equal(refusal({}), "accepted");
  assert.deepEqual(refusal({ candidate: "--upload-pack=x" }), { kind: "invalid-revision", arm: "candidate", revision: "--upload-pack=x" });
  assert.deepEqual(refusal({ baseline: Maybe.some("") }), { kind: "invalid-revision", arm: "baseline", revision: "" });
  assert.deepEqual(refusal({ models: ["model-a", " "] }), { kind: "invalid-model", model: " " });
  assert.deepEqual(refusal({ models: ["-m"] }), { kind: "invalid-model", model: "-m" });
  assert.deepEqual(refusal({ models: ["model-a", "model-a"] }), { kind: "repeated-model", model: "model-a" });
  assert.deepEqual(refusal({ repeat: 0 }), { kind: "not-positive", option: "repeat", value: 0 });
  assert.deepEqual(refusal({ timeoutSeconds: 0 }), { kind: "not-positive", option: "timeout", value: 0 });
});

test("a release number is also tried as faff's release tag, and the baseline is the second arm", () => {
  assert.deepEqual(revisionNames("0.45.0"), ["0.45.0", "faff--v0.45.0"]);
  assert.deepEqual(revisionNames("v1.2.3-rc.1"), ["v1.2.3-rc.1", "faff--v1.2.3-rc.1"]);
  assert.deepEqual(revisionNames("main"), ["main"]);
  assert.deepEqual(requestedRevisions({ ...OPTIONS, baseline: Maybe.some("0.45.0") }), [{ arm: "candidate", revision: "HEAD" }, { arm: "baseline", revision: "0.45.0" }]);
});

test("a run folder's name is its UTC time to the millisecond", () => {
  assert.equal(runStamp(Date.UTC(2026, 11, 30, 9, 5, 7, 42)), "20261230T090507042Z");
});
