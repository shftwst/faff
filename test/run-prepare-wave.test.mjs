import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCli } from "./helpers/run-cli.mjs";

const issue = (id, extra = {}) => ({ id, files: [], directories: [], surfaces: [], scope_tags: [], blocked_by: [], ...extra });
const facts = (issues, sibling_states = {}) => ({ issues, inferred: [], non_blocking: [], uncertain_collisions: [], sibling_states });
function fixture(t, level = "L4") {
  const root = mkdtempSync(join(tmpdir(), "faff-wave-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const run = join(root, ".faff", "runs", "run-1");
  mkdirSync(run, { recursive: true });
  const ledger = join(run, "run-ledger.json");
  const baseline = join(run, "sibling-baseline.json");
  const report = join(run, "summary-facts.json");
  const write = (path, value) => writeFileSync(path, JSON.stringify(value));
  const admit = (...admitted) => write(ledger, {
    level, run_id: "run-1", admitted, outcomes: {}, owner: { status: "running", started_at: "2026-12-12T00:00:00Z" },
  });
  const prepare = (value, file = "-") => runCli(["run", "prepare-wave", "--run-dir", run, "--facts", file],
    { cwd: root, input: JSON.stringify(value) });
  const observations = (states) => write(report, { format: 2, tracker: { supersession_ticket_states: {},
    sibling_end_states: Object.fromEntries(Object.entries(states).map(([id, terminal]) => [id, { end_state_terminal: terminal }])) } });
  const reconcile = (states = {}) => {
    observations(states);
    return runCli(["run", "reconcile", "--run-dir", run, "--level", level, "--facts", report, "--root", root, "--json"], { cwd: root });
  };
  const summary = () => runCli(["run", "summary", "--run-dir", run, "--facts", report], { cwd: root });
  return { root, ledger, run, admit, baseline, prepare, write, reconcile, summary, read: () => JSON.parse(readFileSync(baseline, "utf8")) };
}

function result(r, code = 0) {
  assert.equal(r.code, code, r.stderr + r.stdout);
  return JSON.parse(r.stdout);
}
const classes = (r) => result(r, 1).divergences.map(d => [d.class, d.issue]);

test("the same partition, including collisions and dependencies, also captures this wave's observations", t => {
  const f = fixture(t);
  f.admit("A-1", "A-2", "A-3");
  const ledgerBefore = readFileSync(f.ledger);
  const input = facts([issue("A-2", { blocked_by: ["A-1"] }), issue("A-1", { files: ["x"] }),
    issue("A-3", { files: ["x"] })], { "EXT-5": false });
  const standalone = result(runCli(["build-queue-partition", "--facts", "-"], { cwd: f.root, input: JSON.stringify(input) }));
  const file = join(f.root, "input.json");
  f.write(file, input);
  assert.deepEqual(result(f.prepare(null, file)), standalone);
  assert.deepEqual(readFileSync(f.ledger), ledgerBefore, "the command must not change the custody baseline");
  assert.equal(statSync(f.baseline).mode & 0o077, 0);
  assert.deepEqual(f.read().admitted.sort(), ["A-1", "A-2", "A-3"]);
  assert.deepEqual(classes(f.reconcile({ "EXT-5": true })), [["unowned-sibling-mutation", "EXT-5"]]);
});

for (const level of ["L3", "L4"]) {
  test(level + " refuses an old empty proof as soon as another issue enters the run", t => {
    const f = fixture(t, level);
    f.admit("A-1");
    result(f.prepare(facts([issue("A-1")])));
    assert.equal(result(f.reconcile()).disposition, "pass");
    f.admit("A-1", "A-2");
    const stale = result(f.reconcile(), 1);
    assert.equal(stale.disposition, level === "L4" ? "needs-human" : "warn");
    assert.deepEqual(stale.divergences.map(row => row.class), ["sibling-check-unproven"]);
    assert.match(stale.warnings.join("\n"), /admission/i);
    const summary = f.summary();
    assert.equal(summary.code, 0, summary.stderr);
    assert.match(readFileSync(join(f.run, "summary.md"), "utf8"), /sibling-check-unproven/);
    result(f.prepare(facts([issue("A-2")], { "NEXT-7": false })));
    assert.deepEqual(classes(f.reconcile({ "NEXT-7": true })), [["unowned-sibling-mutation", "NEXT-7"]]);
  });
}

test("first observation wins on retry and across waves, including a terminal sibling that reopens", t => {
  const f = fixture(t);
  f.admit("A-1");
  result(f.prepare(facts([issue("A-1")], { "B-4": false, "B-5": true, "A-2": false })));
  const first = readFileSync(f.baseline);
  result(f.prepare(facts([issue("A-1")], { "B-4": true, "B-5": false })));
  assert.deepEqual(readFileSync(f.baseline), first);
  f.admit("A-1", "A-2");
  result(f.prepare(facts([issue("A-2")], { "B-4": true, "B-5": false, "A-1": false, "C-3": false })));
  assert.deepEqual(classes(f.reconcile({ "B-4": true, "B-5": true, "C-3": true })),
    [["unowned-sibling-mutation", "B-4"], ["unowned-sibling-mutation", "C-3"]]);
  assert.equal(result(f.reconcile({ "B-4": false, "B-5": true, "C-3": false })).disposition, "pass");
});

test("unavailable is distinct from a known empty set and survives retry until the issue is admitted", t => {
  const f = fixture(t);
  f.admit("A-1");
  const input = facts([issue("A-1")], { "EXT-1": null, "EXT-2": false });
  result(f.prepare(input));
  result(f.prepare(facts([issue("A-1")], { "EXT-1": true })));
  const failure = classes(f.reconcile({ "EXT-1": true, "EXT-2": true }));
  assert.ok(failure.some(([type]) => type === "sibling-check-unproven"));
  assert.ok(failure.some(([type, id]) => type === "unowned-sibling-mutation" && id === "EXT-2"));
  f.admit("A-1", "EXT-1");
  result(f.prepare(facts([issue("EXT-1")])));
  assert.equal(result(f.reconcile({ "EXT-2": false })).disposition, "pass");
});

test("a subsequent wave cannot silently cover an interrupted earlier wave", t => {
  const f = fixture(t);
  f.admit("A-1");
  result(f.prepare(facts([issue("A-1")], { "B-4": false })));
  f.admit("A-1", "A-2", "A-3");
  result(f.prepare(facts([issue("A-3")])));
  const failures = classes(f.reconcile({ "B-4": true }));
  assert.ok(failures.some(([kind]) => kind === "sibling-check-unproven"));
  assert.ok(failures.some(([kind, id]) => kind === "unowned-sibling-mutation" && id === "B-4"));
});

test("replaced admission of equal count, foreign run and malformed evidence cannot attest coverage", t => {
  const f = fixture(t);
  f.admit("A-1");
  result(f.prepare(facts([issue("A-1")])));
  const saved = f.read();
  f.admit("A-2");
  assert.deepEqual(classes(f.reconcile()), [["sibling-check-unproven", null]]);
  f.admit("A-1");
  for (const change of [{ run_id: "other" }, { admitted: ["A-1", "A-1"] }, { sibling_states: { "B-1": "false" } }, { version: 999 }]) {
    f.write(f.baseline, { ...saved, ...change });
    const before = readFileSync(f.baseline);
    assert.deepEqual(classes(f.reconcile()), [["sibling-check-unproven", null]]);
    assert.equal(f.prepare(facts([issue("A-1")])).code, 2);
    assert.deepEqual(readFileSync(f.baseline), before);
  }
});

test("invalid inputs and failed partitions publish neither a snapshot nor a plan", t => {
  const f = fixture(t);
  f.admit("A-1");
  const valid = facts([issue("A-1")]);
  result(f.prepare(valid));
  const before = readFileSync(f.baseline);
  for (const input of [facts([]), facts([issue("OUT-1")]), facts([issue("A-1", { files: ["../bad"] })]),
    { ...valid, sibling_states: undefined }, { ...valid, sibling_states: [] },
    facts([issue("A-1")], { "B-1": "Done" }), facts([issue("A-1")], { "../bad": false })]) {
    const r = f.prepare(input);
    assert.equal(r.code, 2);
    assert.equal(r.stdout, "");
    assert.deepEqual(readFileSync(f.baseline), before);
  }
  assert.equal(runCli(["run", "prepare-wave", "--facts", "-"], { cwd: f.root, input: "{}" }).code, 2);
  assert.equal(runCli(["run", "prepare-wave", "--run-dir", f.run], { cwd: f.root }).code, 2);
});

test("an old array stays readable and a later wave preserves its observations without claiming missing coverage", t => {
  const f = fixture(t);
  f.admit("A-1");
  f.write(f.baseline, [{ issue: "EXT-4", start_state_terminal: false }]);
  assert.equal(result(f.reconcile({ "EXT-4": false })).disposition, "pass");
  f.admit("A-1", "A-2");
  result(f.prepare(facts([issue("A-2")])));
  const missing = classes(f.reconcile({ "EXT-4": true }));
  assert.ok(missing.some(([kind]) => kind === "sibling-check-unproven"));
  assert.ok(missing.some(([kind, id]) => kind === "unowned-sibling-mutation" && id === "EXT-4"));
});

test("a symlink cannot supply the baseline or change an unrelated file", t => {
  const f = fixture(t);
  f.admit("A-1");
  const other = join(f.root, "other");
  f.write(other, []);
  symlinkSync(other, f.baseline);
  assert.equal(f.prepare(facts([issue("A-1")])).code, 2);
  assert.equal(readFileSync(other, "utf8"), "[]");
  assert.deepEqual(classes(f.reconcile()), [["sibling-check-unproven", null]]);
});

test("a bad legacy row keeps a valid transition visible and leaves the original evidence intact", t => {
  const f = fixture(t);
  f.admit("A-1");
  const rows = [{ issue: "EXT-1", start_state_terminal: false }, { issue: "EXT-2", start_state_terminal: "invalid" }];
  f.write(f.baseline, rows);
  const actual = classes(f.reconcile({ "EXT-1": true }));
  assert.ok(actual.some(([kind]) => kind === "sibling-check-unproven"));
  assert.ok(actual.some(([kind, id]) => kind === "unowned-sibling-mutation" && id === "EXT-1"));
  assert.equal(f.prepare(facts([issue("A-1")])).code, 2);
  assert.deepEqual(f.read(), rows);
});

test("a stopped run or a ledger from another run cannot get a new snapshot", t => {
  const f = fixture(t);
  f.admit("A-1");
  const ledger = JSON.parse(readFileSync(f.ledger, "utf8"));
  for (const fields of [{ stop_reason: "budget" }, { run_id: "other" }, { owner: { status: "aborted-resumable" } }]) {
    f.write(f.ledger, { ...ledger, ...fields });
    assert.equal(f.prepare(facts([issue("A-1")])).code, 2);
  }
});

test("a snapshot with no admissions cannot prove a wave and missing end states remain unproven", t => {
  const f = fixture(t);
  f.admit("A-1");
  result(f.prepare(facts([issue("A-1")], { "EXT-2": false })));
  assert.deepEqual(classes(f.reconcile()), [["sibling-check-unproven", null]]);
  f.write(f.baseline, { ...f.read(), admitted: [] });
  assert.deepEqual(classes(f.reconcile({ "EXT-2": false })), [["sibling-check-unproven", null]]);
});

test("a corrupt observation in a run-bound snapshot cannot hide a separately proven change", t => {
  const f = fixture(t);
  f.admit("A-1");
  result(f.prepare(facts([issue("A-1")], { "EXT-1": false })));
  const saved = f.read();
  for (const change of [{ "EXT-2": 1 }, { "../bad": true }]) {
    const bad = { ...saved, sibling_states: { ...change, ...saved.sibling_states } };
    f.write(f.baseline, bad);
    const actual = classes(f.reconcile({ "EXT-1": true }));
    assert.ok(actual.some(([kind]) => kind === "sibling-check-unproven"));
    assert.ok(actual.some(([kind, id]) => kind === "unowned-sibling-mutation" && id === "EXT-1"));
    assert.equal(f.prepare(facts([issue("A-1")])).code, 2);
    assert.deepEqual(f.read(), bad);
  }
});

test("capture requires the active owner and an ordinary ledger in this directory", t => {
  const f = fixture(t);
  f.admit("A-1");
  const ledger = JSON.parse(readFileSync(f.ledger, "utf8"));
  for (const owner of [undefined, null, {}, { status: "done" }]) {
    f.write(f.ledger, { ...ledger, owner });
    assert.equal(f.prepare(facts([issue("A-1")])).code, 2);
  }
  const other = join(f.root, "other");
  f.write(other, ledger);
  rmSync(f.ledger);
  symlinkSync(other, f.ledger);
  assert.equal(f.prepare(facts([issue("A-1")])).code, 2);
});

test("a real second admission invalidates an empty snapshot without a second ledger write", t => {
  const f = fixture(t);
  const call = (args, body) => runCli([...args, "--root", f.root], { cwd: f.root, input: JSON.stringify(body) });
  f.admit();
  const start = call(["events", "append", "--run", "run-1"], { phase: "run", type: "run-start" });
  assert.equal(start.code, 0, start.stderr);
  const text = [
    "## Scenarios", "", "```", "Given a retry", "When the count is negative", "Then return zero", "```",
    "", "## 8. DONE", "", "- [ ] The retry count MUST stay nonnegative.", "- [ ] The CLI MUST exit 0.",
    "", "**Integration smoke test.**", "```", "node --test", "```", "",
  ].join("\n");
  for (const [id, wave] of [["A-1", "1"], ["A-2", "2"]]) {
    const row = result(call(["graft", "admit", "--run-dir", f.run, "--mode", "autonomous", "--wave", wave,
      "--facts", "-", "--record-admitted", "--json"], {
      issue: id, status: "todo", labels: ["faff-automate"], spec: { found: true, confidence: "high", text },
      externally_blocked: false, claimed_at: null, tracker: { mode: "tracker", configured: true, pinned: false, reachable: true },
    }));
    assert.equal(row.disposition, "proceed");
    if (wave === "2") assert.deepEqual(classes(f.reconcile()), [["sibling-check-unproven", null]]);
    const ledger = readFileSync(f.ledger);
    result(f.prepare(facts([issue(id)])));
    assert.equal(result(f.reconcile()).disposition, "pass");
    assert.deepEqual(readFileSync(f.ledger), ledger);
  }
});
