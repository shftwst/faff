import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../plugin/skills/faff/bin/faff", import.meta.url));
const argv = [cli, "discovered-scope-capture", "--facts", "-", "--skill", "beep-boop", "--run", "r1"];
const problem = { title: "Checkpoint lost a write", command: "faff run checkpoint", observed: "No event", expected: "One event" };
const relative = ".faff/runs/r1/orchestrator/discovered-scope.json";
function fixture(t, make = true) {
  const root = mkdtempSync(join(tmpdir(), "scope-capture-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, ".git"));
  if (make) mkdirSync(join(root, ".faff/runs/r1"), { recursive: true });
  return root;
}
const call = (cwd, facts = problem, args = argv) => spawnSync(process.execPath, args, {
  cwd, encoding: "utf8", input: typeof facts === "string" ? facts : JSON.stringify(facts),
});
function capture(cwd, ...args) {
  const r = call(cwd, ...args);
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}
const read = root => JSON.parse(readFileSync(join(root, relative), "utf8"));

test("records a command once, preserving other entries and never touching the ledger", t => {
  const root = fixture(t);
  const receipt = capture(root);
  assert.equal(receipt.path, relative);
  assert.equal(receipt.recorded, true);
  assert.equal(capture(root, { ...problem, observed: "Same command again" }).recorded, false);
  assert.deepEqual(read(root), [{
    title: problem.title, description: "Observed: No event\nExpected: One event",
    relationship: "none", source: "orchestrator", source_ref: problem.command,
    confidence: "concrete", containment: null, gate_defect: false, priority: "low",
  }]);
  capture(root, { ...problem, command: "faff run close" });
  capture(root, { ...problem, title: "Different defect" });
  assert.equal(read(root).length, 3);
  assert.deepEqual(readdirSync(join(root, ".faff/runs/r1")), ["orchestrator"]);
});

test("a step alone or a command without an expectation is vague", t => {
  const root = fixture(t);
  const { command, ...step } = problem;
  capture(root, { ...step, step: "Review handoff" });
  capture(root, { title: problem.title, command, observed: "Intermittent" });
  for (const item of read(root)) {
    assert.equal(item.priority, "absent");
    assert.equal(item.confidence, "vague");
    assert.equal(item.containment, null);
  }
});

test("standalone and missing runs use the calling skill's dated log, without inventing a run", t => {
  const root = fixture(t, false);
  for (const args of [[...argv.slice(0, 5), "tidy"], [...argv.slice(0, 5), "prep", "--run", "missing"]]) {
    const { path } = capture(root, problem, args);
    assert.match(path, /^\.faff\/logs\/\d{4}-\d\d-\d\d\/\d{6}-(tidy|prep)-discovered-scope.json$/);
    assert.equal(JSON.parse(readFileSync(join(root, path)))[0].title, problem.title);
  }
  assert.deepEqual(readdirSync(join(root, ".faff")), ["logs"]);
});

test("retains malformed bytes under the reported receipt path before a fresh append", t => {
  const root = fixture(t);
  const file = join(root, relative);
  mkdirSync(dirname(file));
  const backups = new Set();
  for (const broken of [Buffer.from("[bad"), Buffer.from("{}"), Buffer.from([91, 34, 255, 34, 93])]) {
    writeFileSync(file, broken);
    const { preserved } = capture(root);
    assert.ok(preserved.startsWith(relative + ".malformed-"));
    assert.deepEqual(readFileSync(join(root, preserved)), broken);
    backups.add(preserved);
    assert.equal(read(root).length, 1);
  }
  assert.equal(backups.size, 3);
});

test("rejects unsafe names and invalid facts before writing", t => {
  const root = fixture(t);
  for (const f of ["{", [], null, { ...problem, step: "extra" }, { ...problem, command: "" },
    { ...problem, observed: " " }, { ...problem, priority: "high" }, { ...problem, expected: false }]) {
    assert.equal(call(root, f).status, 2);
  }
  for (const key of ["r/2", "..", ".", "a\\b", "bad\nname", ""]) {
    assert.equal(call(root, problem, [...argv.slice(0, -1), key]).status, 2);
  }
  assert.equal(call(root, problem, [...argv.slice(0, 5), "../bad"]).status, 2);
  assert.deepEqual(readdirSync(join(root, ".faff/runs/r1")), []);
  assert.deepEqual(readdirSync(join(root, ".faff")), ["runs"]);
});

test("refuses symlinks at every destination level and leaves the target untouched", t => {
  for (const dest of [".faff", ".faff/runs", ".faff/runs/r1", ".faff/runs/r1/orchestrator", relative, relative + ".lock", ".faff/logs"]) {
    const root = fixture(t, false);
    const other = join(root, "other");
    const file = join(root, dest);
    mkdirSync(dirname(file), { recursive: true });
    if (dest === relative) writeFileSync(other, "[]");
    else mkdirSync(other);
    symlinkSync(other, file);
    assert.equal(call(root).status, 2, dest);
    if (dest === relative) assert.equal(readFileSync(other, "utf8"), "[]");
    else assert.deepEqual(readdirSync(other), []);
  }
});

test("concurrent append retains distinct defects and coalesces retries", async t => {
  const root = fixture(t);
  const counts = await Promise.all(Array.from({ length: 8 }, (_, index) => new Promise((resolve, reject) => {
    const p = spawn(process.execPath, argv, { cwd: root });
    let out = "", err = "";
    p.stdout.on("data", buf => { out += buf; });
    p.stderr.on("data", buf => { err += buf; });
    p.on("error", reject);
    p.on("close", code => code ? reject(new Error(err)) : resolve(JSON.parse(out).recorded));
    p.stdin.end(JSON.stringify({ ...problem, title: "Problem " + index % 4 }));
  })));
  assert.equal(counts.filter(Boolean).length, 4);
  const rows = read(root);
  assert.equal(rows.length, 4);
  assert.equal(new Set(rows.map(item => item.title)).size, 4);
});


test("reads facts by path and keeps parser diagnostics free of the input", t => {
  const root = fixture(t);
  const file = join(root, "defect.json");
  const args = [...argv];
  args[3] = file;
  writeFileSync(file, '{"title":"PRIVATE_SENTINEL" broken');
  const invalid = call(root, problem, args);
  assert.equal(invalid.status, 2);
  assert.doesNotMatch(invalid.stderr, /PRIVATE_SENTINEL/);
  writeFileSync(file, JSON.stringify(problem));
  const result = capture(root, "", args);
  assert.equal(result.recorded, true);
  assert.equal(read(root)[0].source_ref, problem.command);
});

test("a linked worktree records against the named run in the main checkout", t => {
  const outer = mkdtempSync(join(tmpdir(), "scope-tree-"));
  t.after(() => rmSync(outer, { recursive: true, force: true }));
  const run = (...args) => {
    const r = spawnSync("git", ["-c", "commit.gpgSign=false", "-c", "user.name=Fixture",
      "-c", "user.email=fixture@example.invalid", ...args], { cwd: outer, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
  };
  run("init", "-q", "main");
  run("-C", "main", "commit", "-q", "--allow-empty", "-m", "fixture");
  run("-C", "main", "worktree", "add", "-q", "--detach", "../work");
  const main = join(outer, "main");
  const tree = join(outer, "work");
  mkdirSync(join(main, ".faff/runs/r1"), { recursive: true });
  assert.equal(join(tree, capture(tree).path), join(main, relative));
  assert.equal(join(tree, capture(tree, build, worker).path), join(main, issueFile));
  assert.equal(read(main).length, 1);
});

const build = {
  title: "Repair the batch path", description: "The separate batch API still returns negative counts.",
  source: "build", source_ref: "retry-parity.test.js", confidence: "concrete", relationship: "blocked-by",
};
const worker = [...argv.slice(0, 5), "graft", "--issue", "KIT-17", "--run", "r1"];
const issueFile = ".faff/runs/r1/KIT-17/discovered-scope.json";

test("graft records the observation once without deciding containment or filing", t => {
  const root = fixture(t);
  const r = capture(root, build, worker);
  assert.deepEqual(r, { path: issueFile, recorded: true });
  assert.equal(capture(root, { ...build, gate_defect: false }, worker).recorded, false);
  assert.deepEqual(JSON.parse(readFileSync(join(root, issueFile))), [
    { ...build, gate_defect: false, containment: null, priority: "medium" },
  ]);
  assert.deepEqual(readdirSync(join(root, ".faff/runs/r1")), ["KIT-17"]);
  const run = join(root, ".faff/runs/r1");
  const returned = spawnSync(process.execPath, [cli, "graft", "return-fields", "--issue", "KIT-17", "--run-dir", run],
    { cwd: root, encoding: "utf8" });
  assert.equal(returned.status, 0, returned.stderr);
  const scope = JSON.parse(returned.stdout).discovered_scope;
  assert.equal(scope.concrete, 1);
  assert.equal(scope.vague, 0);
  assert.equal(scope.path, issueFile);
});

test("graft preserves different findings at the same source and computes only concrete priorities", t => {
  const root = fixture(t);
  const examples = [
    [{ relationship: "blocker" }, "high"],
    [{ relationship: "peer" }, "low"],
    [{ source: "review", relationship: "none" }, "medium"],
    [{ source: "ci-triage", relationship: "none" }, "high"],
    [{ source: "post-merge" }, "high"],
    [{ gate_defect: true }, "high"],
    [{ gate_defect: true, confidence: "vague" }, "absent"],
    [{ description: "Batch tests miss a boundary case." }, "medium"],
  ];
  for (const [facts] of examples) assert.equal(capture(root, { ...build, ...facts }, worker).recorded, true);
  const rows = JSON.parse(readFileSync(join(root, issueFile)));
  assert.deepEqual(rows, examples.map(([fields, priority]) => ({ ...build, gate_defect: false, ...fields, containment: null, priority })));
});

test("graft requires an issue and rejects invalid run paths and the orchestrator lane", t => {
  const root = fixture(t);
  for (const id of ["../oops", "..", ".", "x/y", "a\\b", "a\nb", "orchestrator", "ORCHESTRATOR", ""]) {
    assert.equal(call(root, build, [...worker.slice(0, 7), id, "--run", "r1"]).status, 2, id);
  }
  for (const a of [worker.slice(0, 6), [...worker.slice(0, -1), "missing"], [...argv, "--issue", "KIT-17"]]) {
    assert.equal(call(root, a.includes("graft") ? build : problem, a).status, 2);
  }
  assert.deepEqual(readdirSync(join(root, ".faff/runs/r1")), []);
  assert.deepEqual(readdirSync(join(root, ".faff")), ["runs"]);
});

test("graft validates the worker's decisions and rejects filing instructions", t => {
  const root = fixture(t);
  for (const change of [
    { title: " " }, { description: 42 }, { source_ref: null }, { confidence: "maybe" },
    { source: "orchestrator" }, { source: "chain-gap" }, { relationship: "parent" },
    { priority: "high" }, { containment: "contained" }, { gate_defect: "false" }, { command: "other" },
  ]) {
    assert.equal(call(root, { ...build, ...change }, worker).status, 2, JSON.stringify(change));
  }
  assert.equal(call(root, problem, worker).status, 2);
  assert.equal(call(root, build, argv).status, 2);
  assert.deepEqual(readdirSync(join(root, ".faff/runs/r1")), []);
});

test("standalone graft uses the dated issue log and refuses a linked issue directory", t => {
  const root = fixture(t);
  const { path } = capture(root, build, worker.slice(0, -2));
  assert.match(path, /^\.faff\/logs\/\d{4}-\d\d-\d\d\/\d{6}-graft-KIT-17-discovered-scope\.json$/);
  assert.equal(JSON.parse(readFileSync(join(root, path)))[0].source, "build");
  const other = join(root, "other");
  mkdirSync(other);
  symlinkSync(other, join(root, ".faff/runs/r1/KIT-17"));
  assert.equal(call(root, build, worker).status, 2);
  assert.deepEqual(readdirSync(other), []);
});
