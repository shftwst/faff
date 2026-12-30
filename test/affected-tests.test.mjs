import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { combine, plan } from "../scripts/affected-tests.mjs";
import { env, repo } from "./helpers/gates-budget.mjs";

const tests = ["test/a.test.mjs", "test/b.test.mjs", "test/env.test.mjs", "test/sub/c.test.mjs"];
const tree = "reviewed-base";
const trace20 = { tests, inputs: { "lib.js": [0], "db.js": [2], "shared.js": [0, 1] } };
const trace24 = { tests, inputs: { "lib.js": [1], "test/helpers/fixture.mjs": [3], "shared.js": [1] } };
const map = combine(tree, [trace20, trace24]);
const changed = (...names) => new Map(names.map(name => [name, "M"]));

test("the diagnostic attributes transitive CLI imports and repository reads to the invoking test", t => {
  const probe = "scripts/record-inputs.cjs";
  const dir = repo({
    [probe]: readFileSync(new URL("../" + probe, import.meta.url)),
    "test/first.test.mjs": "import {execFileSync} from 'node:child_process'; execFileSync(process.execPath, ['cli.cjs'])",
    "test/second.test.mjs": "import {readFileSync} from 'node:fs'; readFileSync('doc.md')",
    "cli.cjs": "require('./helper')",
    "helper.js": "const fs = require('node:fs'); fs.readFileSync('data.txt'); fs.writeFileSync('private', ''); fs.readFileSync('private')",
    "data.txt": "value",
    "doc.md": "manual",
  });
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const run = args => execFileSync(process.execPath, args, {
    cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
    env: env({ NODE_OPTIONS: undefined, TEST_INPUT_PARENT: undefined }),
  });
  run(["--test"]);
  assert.ok(!existsSync(dir + "/.git/test-inputs.ndjson"), "ordinary discovery must leave tracing off");
  run(["--require", "./" + probe, "--test", "test/first.test.mjs"]);
  assert.throws(() => run([probe]), /Incomplete test input trace/);
  run(["--require", "./" + probe, "--test", "test/second.test.mjs"]);
  const trace = JSON.parse(run([probe]));
  assert.deepEqual(trace.tests, ["test/first.test.mjs", "test/second.test.mjs"]);
  for (const file of ["cli.cjs", "helper.js", "data.txt"]) assert.deepEqual(trace.inputs[file], [0], file);
  assert.deepEqual(trace.inputs["doc.md"], [1]);
  assert.equal(Object.hasOwn(trace.inputs, "private"), false);
});

test("union the measured inputs of committed and rebuilt tests, including indirect callers", () => {
  const result = plan(changed("lib.js", "shared.js", "test/helpers/fixture.mjs", tests[1]), tree, map);
  assert.deepEqual(result, { mode: "focused", files: [tests[0], tests[1], tests[3]] });
  assert.deepEqual(plan(changed("test/helpers/fixture.mjs"), tree, map).files, [tests[3]]);
  assert.deepEqual(plan(changed(tests[0]), tree, null).files, [tests[0]]);
  const added = new Map([["test/new.test.mjs", "A"]]);
  assert.deepEqual(plan(added, tree, map).files, ["test/new.test.mjs"]);
  assert.equal(plan(new Map(), tree, map).mode, "none");
});

test("a TypeScript source edit includes readers of its committed JavaScript", () => {
  const path = "plugin/skills/faff/bin/lib/example";
  const trace = { ...map, inputs: { [path + ".ts"]: [0], [path + ".js"]: [3] } };
  assert.deepEqual(plan(changed(path + ".ts"), tree, trace).files, [tests[0], tests[3]]);
});

test("global, unknown, deleted, unprofiled and integration inputs require the full runner", () => {
  for (const file of ["package-lock.json", "plugin/skills/faff/tsconfig.json", ".github/workflows/ci.yml",
    "scripts/unit-dagger.mjs", ".dagger/modules/ci/src/index.ts", "test/hermetic-env.mjs"]) {
    const trace = { ...map, inputs: { [file]: [0] } };
    assert.equal(plan(changed(file), tree, trace).mode, "full", file);
  }
  for (const file of ["db.js", tests[2], "__proto__", "unknown.md"]) {
    assert.equal(plan(changed(file, tests[1]), tree, map).mode, "full", file);
  }
  for (const type of ["D", "R", "T", "U"]) {
    assert.equal(plan(new Map([[tests[0], type]]), tree, map).mode, "full");
  }
  assert.equal(plan(changed("lib.js"), "another-tree", map).mode, "full");
  assert.equal(plan(changed("lib.js"), tree, null).mode, "full");
  assert.equal(plan(changed(...Array.from({ length: 200 }, (_, i) => "test/" + i + ".test.mjs")), tree, map).mode, "full");
});

test("reject missing runtimes, mismatched or unsafe inventories and invalid test IDs", () => {
  assert.throws(() => combine(tree, [trace20]));
  for (const inventory of [[], tests.slice(1), [...tests].reverse(), ["test/../escape.test.mjs"]]) {
    assert.throws(() => combine(tree, [trace20, { ...trace24, tests: inventory }]));
  }
  for (const ids of [[4], ["1"], [1.5], [-1], "2"]) {
    assert.throws(() => combine(tree, [trace20, { tests, inputs: { file: ids } }]));
  }
});
