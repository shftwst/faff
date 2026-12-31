import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { plan, workingGraph } from "../scripts/affected-tests.mjs";
import { dependencyGraph } from "../scripts/affected-graph.mjs";
import { syntaxCache } from "../scripts/affected-cache.mjs";
import { resolveTypescript } from "../scripts/check-no-boundary-cast.mjs";

const bin = "plugin/skills/faff/bin/";
const lib = bin + "lib/";
const cli = bin + "faff";
const coverage = lib + "lint-cli-coverage.js";
const changed = (...names) => new Map(names.map(name => [name, "M"]));
const compiler = { skip: !resolveTypescript() && "requires the plugin build tools" };

function example(overrides = {}, cachePath) {
  const sources = {
    [cli]: "const { cmdFoo } = lazy(() => require('./lib/foo'), ['cmdFoo']); const COMMANDS = { foo: cmdFoo };",
    [coverage]: "const TEST_FILE_COVERAGE = { foo: ['test/declared.test.mjs'] };",
    [lib + "foo.js"]: "function cmdFoo() { if (false) require('./leaf'); } function other() {} module.exports = {cmdFoo, other};",
    [lib + "leaf.ts"]: "export const x = 42;",
    [lib + "leaf.js"]: "throw new Error('must not execute while planning');",
    "test/declared.test.mjs": "runIndirectly();",
    "test/child.test.mjs": "runCli(['foo', '--json']);",
    "test/other.test.mjs": "const { other: alias } = require('../plugin/skills/faff/bin/lib/foo');",
    "test/caller.test.mjs": "const f = require('../plugin/skills/faff/bin/lib/foo'); f.cmdFoo();",
    ...overrides,
  };
  return () => dependencyGraph(new Set(Object.keys(sources)), { sourceText: file => sources[file], addInputs() {}, cachePath });
}

test("changed and untracked tests work without a compiler or a previous run", () => {
  const build = () => assert.fail("should not need the graph");
  const changes = new Map([["test/b.test.mjs", "M"], ["test/sub/new.test.mjs", "A"]]);
  assert.deepEqual(plan(changes, { build, quick: true }).files, [...changes.keys()]);
  const reader = "test/lint-cli-coverage.test.mjs";
  const files = new Set([...changes.keys(), reader]);
  const withoutTools = flags => dependencyGraph(files, { ...flags, ts: null });
  assert.deepEqual(plan(changes, { build: withoutTools }).files, [...files].sort());
  assert.equal(plan(new Map(), { build }).mode, "none");
  assert.throws(() => plan(changed("test/../bad.test.mjs"), { build, quick: true }), /repository-relative/);
});

test("conditional imports, committed emit, named handlers, subprocesses and declared coverage", compiler, () => {
  const result = plan(changed(lib + "leaf.ts"), { build: example() });
  assert.deepEqual(result.files, ["test/caller.test.mjs", "test/child.test.mjs", "test/declared.test.mjs"]);
  assert.deepEqual(result.reasons[1], [lib + "leaf.ts", lib + "leaf.js", lib + "foo.js#cmdFoo", "faff foo", "test/child.test.mjs"]);
  assert.ok(plan(changed(lib + "foo.js"), { build: example() }).files.includes("test/other.test.mjs"));
});

test("quick feedback can follow an explicit subcommand guard without losing broader callers in normal feedback", compiler, () => {
  const build = example({
    [lib + "foo.js"]: "function cmdFoo(args) { if (args[0] === 'record') return require('./leaf').run() } module.exports = {cmdFoo};",
    "test/record.test.mjs": "runCli(['foo', 'record'])",
    "test/report.test.mjs": "runCli(['foo', 'report'])",
  });
  const edits = changed(lib + "leaf.js");
  const quick = plan(edits, { build, quick: true });
  assert.deepEqual(quick.files, ["test/record.test.mjs"]);
  assert.ok(quick.reasons[0].includes("faff foo record"));
  const normal = plan(edits, { build });
  for (const name of ["record", "report", "declared", "caller"]) assert.ok(normal.files.includes("test/" + name + ".test.mjs"));
});

test("internal use of a lazy handler also affects callers of its sibling export", compiler, () => {
  const build = example({
    [lib + "foo.js"]: "function cmdFoo() { require('./leaf'); } function other(){ cmdFoo() } module.exports = {cmdFoo, other};",
  });
  assert.ok(plan(changed(lib + "leaf.js"), { build }).files.includes("test/other.test.mjs"));
});

test("follow transitive helper imports through cycles and combine independent edits", compiler, () => {
  const a = "test/helpers/a.mjs", b = "test/helpers/b.mjs";
  const build = example({
    [a]: "export * from './b.mjs';",
    [b]: "import './a.mjs';",
    "test/sub/first.test.mjs": "if (false) await import('../helpers/a.mjs');",
    "test/second.test.mjs": "import './helpers/b.mjs';",
    "test/unrelated.test.mjs": "// import './helpers/b.mjs';",
  });
  const result = plan(changed(b, "test/child.test.mjs"), { build });
  assert.deepEqual(result.files, ["test/child.test.mjs", "test/second.test.mjs", "test/sub/first.test.mjs"]);
  assert.deepEqual(result.reasons[2], [b, a, "test/sub/first.test.mjs"]);
});

test("malformed source, a changed registry shape or an unresolved import selects the full suite", compiler, () => {
  for (const edit of [
    { [lib + "foo.js"]: "function bad(" },
    { [cli]: "const COMMANDS = loadCommands()" },
    { [coverage]: "const TEST_FILE_COVERAGE = { foo: dynamically() }" },
    { "test/other.test.mjs": "import './missing.mjs'" },
    { [lib + "foo.js"]: "require(process.env.UNKNOWN)" },
  ]) assert.equal(plan(changed(lib + "leaf.js"), { build: example(edit) }).mode, "full");
});

test("unknown, shared, live, removed or broad changes cannot be hidden by a focused match", () => {
  const direct = "test/known.test.mjs";
  for (const file of ["package-lock.json", "plugin/skills/faff/tsconfig.json", ".github/workflows/ci.yml",
    "scripts/unit-dagger.mjs", "scripts/affected-graph.mjs", ".dagger/modules/ci/src/index.ts", "test/hermetic-env.mjs",
    "test/env.test.mjs", "test/helpers/unknown.mjs", "__proto__", "unknown.md", cli, coverage]) {
    assert.equal(plan(changed(direct, file), { build: () => new Map() }).mode, "full", file);
  }
  for (const status of ["A", "D", "R", "T", "U"]) {
    assert.equal(plan(new Map([[lib + "module.js", status]])).mode, "full");
  }
  assert.equal(plan(new Map([[direct, "D"]])).mode, "full");
  const many = Array.from({ length: 200 }, (_, i) => "test/" + i + ".test.mjs");
  assert.equal(plan(changed(...many), { quick: true }).mode, "full");
  const missing = plan(changed(lib + "foo.js"), { build: () => dependencyGraph(new Set(), { ts: null }) });
  assert.equal(missing.mode, "full");
  assert.match(missing.reason, /npm ci/);
});

test("quick feedback defers scans only where a more specific path covers that edit", () => {
  const input = lib + "foo.js", prompt = "plugin/skills/demo/SKILL.md";
  const build = () => new Map([
    [input, ["library scans", "test/foo.test.mjs"]],
    ["library scans", ["test/all.test.mjs"]],
    [prompt, ["skill prose"]],
    ["skill prose", ["test/read-skills.test.mjs"]],
  ]);
  const edits = changed(input, prompt);
  assert.equal(plan(edits, { build }).files.length, 3);
  const quick = plan(edits, { build, quick: true });
  assert.deepEqual(quick.files, ["test/foo.test.mjs", "test/read-skills.test.mjs"]);
  assert.equal(quick.deferred, 1);
  const live = () => new Map([...build(), ["library scans", ["test/env.test.mjs"]]]);
  assert.equal(plan(edits, { build: live, quick: true }).mode, "full");
});

test("syntax reuse spans Node minor releases but stops at a major or compiler change", t => {
  const dir = mkdtempSync(join(tmpdir(), "faff-syntax-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = "test/consumer.test.mjs";
  let parses = 0;
  function analyse(node, compilerVersion = "5.9.2") {
    const cache = syntaxCache(join(dir, "syntax"), [file], compilerVersion, "cli", node);
    cache.get(file, "import './input.mjs'", () => {
      parses++;
      return [["test/input.mjs", file]];
    });
    cache.save();
    return parses;
  }
  assert.equal(analyse("v26.0.0"), 1);
  assert.equal(analyse("v26.15.1"), 1);
  assert.equal(analyse("v24.12.0"), 2);
  assert.equal(analyse("v24.12.1", "5.9.3"), 3);
});

test("the parser cache follows source bytes and registry changes, and recovers from corruption", compiler, t => {
  const dir = mkdtempSync(join(tmpdir(), "faff-syntax-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "syntax");
  const edits = { [lib + "bar.js"]: "module.exports = {};" };
  const run = () => example(edits, path)();
  const original = run();
  assert.deepEqual(run(), original);
  assert.ok(!readFileSync(path, "utf8").includes("must not execute"), "no source bodies");
  edits["test/child.test.mjs"] = "runCli(['bar', '--json']);"; // same length
  const changed = run();
  assert.notDeepEqual(changed, original);
  assert.deepEqual(changed, example(edits)());
  edits[cli] = "const {cmdFoo} = require('./lib/bar'); const COMMANDS = { foo: cmdFoo };";
  assert.deepEqual(run(), example(edits)());
  writeFileSync(path, "truncated");
  assert.deepEqual(run(), example(edits)());
  assert.deepEqual(example(edits, join(dir, "missing", "cache"))(), example(edits)());
});

test("actual inputs include copied control-parity fixtures and CLI calls hidden behind wrappers", compiler, () => {
  const graph = workingGraph();
  const select = input => plan(changed(input), { build: () => graph });
  assert.ok(select("test/spec-review-admission.test.mjs").files.includes("test/lint-cli-coverage.test.mjs"));
  const fixture = select("eval/control-parity/fixtures/review-comments.json");
  assert.equal(fixture.mode, "focused", fixture.reason);
  assert.ok(fixture.files.includes("test/control-parity-run.test.mjs"), "cpSync copies the raw JSON");
  assert.ok(fixture.files.includes("test/control-parity-tracker.test.mjs"));
  const dispatch = lib + "dispatch-record.ts";
  assert.ok(select(dispatch).files.includes("test/dispatch-record.test.mjs"));
  const quick = plan(changed(dispatch), { quick: true, build: () => graph });
  assert.ok(quick.files.includes("test/dispatch-record.test.mjs"));
  assert.ok(!quick.files.includes("test/dispatch-config.test.mjs"));
  assert.ok(select("docs/guide/cli.md").files.includes("test/worktree-refusals.test.mjs"));
  assert.ok(select("test/helpers/gates-budget.mjs").files.includes("test/gates-dagger-runner.test.mjs"));
  assert.equal(select(lib + "shared-infra.js").mode, "full");
});
