import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, readFileSync, renameSync, statSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { runCli } from "./helpers/run-cli.mjs";

const key = "gk-20261120-abc123";
const tracker = ["--queue", '{"queue_empty":true,"all_parked":false}'];
const clear = { breached: [], outcome: "none" };
function setup(t) {
  const root = mkdtempSync(path.join(tmpdir(), "faff-wave-consult-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, ".faff", "runs", "run-test");
  mkdirSync(dir, { recursive: true });
  const ledger = path.join(dir, "run-ledger.json");
  writeFileSync(ledger, JSON.stringify({ level: "L3", no_progress_waves: 4, outcomes: { [key]: "parked" } }));
  const call = (args, budget = clear) => runCli(["run", "wave-consult", "--root", root, "--run-dir", dir,
    "--wave", "4", "--budget", JSON.stringify(budget), ...args], {cwd:root});
  const result = (args, budget) => {
    const r = call(args, budget);
    assert.equal(r.code, 0, r.stderr);
    return JSON.parse(r.stdout);
  };
  return {root, dir, ledger, call, result};
}
test("tracker facts preserve the floor and the methodology ladder, without writing the stall counter", t => {
  const {ledger, result} = setup(t);
  const start = readFileSync(ledger);
  assert.equal(result([...tracker, "--no-prd"]).reason, "drained");
  const policy = ["--policy", '{"ladder":[{"test":"clean-complete","verdict":"continue"}]}'];
  assert.equal(result([...tracker, "--no-prd", ...policy]).verdict, "continue");
  assert.equal(result([...tracker, "--coverage", '{"satisfied":false}', ...policy]).reason, "product-incomplete");
  assert.equal(result([...tracker, "--coverage", '{"satisfied":false}'], {outcome:"escalate",breached:["tokens"]}).reason, "budget-escalated(tokens)");
  assert.equal(result([...tracker, "--no-prd", "--non-convergence"]).reason, "non-convergence");
  assert.deepEqual(readFileSync(ledger), start);
  writeFileSync(ledger, '{"admitted":["pending"]}');
  assert.equal(result([...tracker, "--no-prd"]).reason, "undispatched-ledger");
});
test("git-only inputs use the run outcomes and checklist and distinguish missing coverage from out-of-scope", t => {
  const {root, ledger, result} = setup(t);
  const specs = path.join(root, ".faff", "specs");
  mkdirSync(specs);
  writeFileSync(path.join(specs, key + ".md"), "spec");
  const check = ["--git-only", "--prd", "check list.md"];
  assert.deepEqual(result(check).warnings, ["coverage-unavailable"]);
  const file = path.join(root, "check list.md");
  writeFileSync(file, "- [ ] incomplete\n");
  assert.equal(result(check).reason, "product-incomplete");
  writeFileSync(file, "- [x] done\n");
  assert.equal(result(check).reason, "all-parked");
  assert.deepEqual(result(["--git-only", "--no-prd"]).warnings, []);
  writeFileSync(ledger, "{");
  const bad = result(["--git-only", "--no-prd"]);
  assert.equal(bad.reason, "work-remaining");
  assert.deepEqual(bad.warnings, ["queue-unavailable","ledger-unavailable"]);
});
test("a consult emits a compact receipt; only a later action actually taken joins the chosen wave", t => {
  const {root, dir, result} = setup(t);
  writeFileSync(path.join(root, ".faffrc.yaml"), "capture:\n  decision_kernel: on\n");
  const start = runCli(["events", "append", "--run", "run-test", "--root", root], {cwd:root, input:'{"phase":"run","type":"run-start"}'});
  assert.equal(start.code, 0, start.stderr);
  const decision = result(["--git-only", "--no-prd"]);
  assert.deepEqual(Object.keys(decision).sort(), ["correlation_id","reason","verdict","warnings"]);
  assert.equal(decision.correlation_id, "run-test/__run__/run-done/4");
  const events = () => readFileSync(path.join(dir, "events.jsonl"), "utf8").trim().split("\n").map(JSON.parse);
  assert.deepEqual(events().slice(1).map(e => [e.type,e.data.kernel]), [["decision-capture","queue-state"],["decision-capture","run-done"]]);
  const r = runCli(["decision-capture","action","--run",dir,"--root",root,"--issue","__run__","--kernel","run-done",
    "--correlates",decision.correlation_id,"--action",decision.verdict], {cwd:root});
  assert.equal(r.code, 0, r.stderr);
  const action = events().at(-1);
  assert.equal(action.type, "decision-capture-action");
  assert.ok(JSON.stringify(action.data).includes(decision.correlation_id));
});
test("rejects mixed modes, fabricated queue facts, invalid checkpoint and ambiguous PRD inputs", t => {
  const {call, result} = setup(t);
  for (const bad of [[...tracker,"--git-only","--no-prd"],[...tracker,"--prd","x"],["--git-only","--coverage","{}"],
    [...tracker,"--no-prd","--coverage","{}"],["--queue",'{"queue_empty":true}',"--no-prd"],
    [...tracker,"--coverage",'{"satisfied":1}'], [...tracker, "--no-prd","--wave","0"]]) {
    const r = call(bad); assert.equal(r.code, 2, JSON.stringify(bad)); assert.equal(r.stdout, "");
  }
  assert.equal(call([...tracker, "--no-prd"], {outcome:"",breached:[]}).code, 2);
  assert.deepEqual(result([...tracker, "--no-prd"], null).warnings, ["budget-unavailable"]);
});
test("a consult writes wave-N/run-done.json for run-complete, continue and escalate, with capture off", t => {
  const {dir, ledger, result} = setup(t);
  const file = n => path.join(dir, "wave-" + n, "run-done.json");
  const read = n => JSON.parse(readFileSync(file(n), "utf8"));
  const digest = read => read.ledger_digest;
  const done = result([...tracker, "--no-prd"]);
  const rec = read(4);
  assert.deepEqual(Object.keys(rec).sort(), ["correlation_id","ledger_digest","reason","run_id","stop_reason","verdict","wave"]);
  assert.deepEqual([rec.run_id, rec.wave, rec.verdict, rec.reason, rec.stop_reason, rec.correlation_id],
    ["run-test", 4, "run-complete", "drained", "converged/both-dry", done.correlation_id]);
  assert.match(digest(rec), /^[0-9a-f]{64}$/);
  assert.equal(statSync(file(4)).mode & 0o077, 0);
  const keep = ["--policy", '{"ladder":[{"test":"clean-complete","verdict":"continue"}]}'];
  result([...tracker, "--no-prd", ...keep]);
  assert.deepEqual([read(4).verdict, read(4).stop_reason], ["continue", null]);
  result([...tracker, "--no-prd"], {outcome:"escalate",breached:["tokens"]});
  assert.deepEqual([read(4).verdict, read(4).stop_reason], ["escalate", "budget-escalated(tokens)"]);
  writeFileSync(ledger, "{");
  result([...tracker, "--no-prd"]);
  assert.equal(read(4).ledger_digest, null);
});
test("an unwritable wave directory adds run-done-record-unwritable and keeps exit 0", t => {
  const {dir, result} = setup(t);
  writeFileSync(path.join(dir, "wave-4"), "not a directory");
  const out = result([...tracker, "--no-prd"]);
  assert.deepEqual(out.warnings, ["run-done-record-unwritable"]);
  assert.equal(out.verdict, "run-complete");
});

test("the admitted-work consult applies the configured backstop once per wave", t => {
  const {root, dir, ledger, result, call} = setup(t);
  mkdirSync(path.join(root, ".faff"), {recursive:true});
  writeFileSync(path.join(root, ".faff", "config.yaml"), "convergence:\n  max_waves: 3\n");
  const prior = {schema_version:1, run_id:"run-test", no_progress_waves:2, discovered_scope_filed:7};
  writeFileSync(ledger, JSON.stringify(prior));
  const dry = [...tracker, "--no-prd", "--admitted-work", "no"];
  const atCap = result(dry);
  assert.equal(atCap.reason, "non-convergence");
  assert.equal(atCap.progress.no_progress_waves, 3);
  assert.ok(atCap.progress.ledger_sha256_after);
  const saved = readFileSync(ledger);
  assert.equal(result(dry).progress.ledger_sha256_after, null);
  assert.equal(call([...tracker, "--no-prd", "--admitted-work", "yes"]).code, 2);
  assert.deepEqual(readFileSync(ledger), saved);
  const later = (wave, value) => runCli(["run","wave-consult","--root",root,"--run-dir",dir,"--wave",wave,
    "--budget",JSON.stringify(clear),...tracker,"--no-prd","--admitted-work",value], {cwd:root});
  assert.equal(later("3","no").code, 2);
  assert.equal(later("6","no").code, 2);
  const reset = later("5","yes");
  assert.equal(reset.code, 0, reset.stderr);
  assert.equal(JSON.parse(reset.stdout).reason, "drained");
  assert.deepEqual(JSON.parse(readFileSync(ledger)), {...prior, no_progress_waves:0, last_progress_wave:5});
  assert.equal(later("5","yes").code, 0);
  assert.equal(later("6","true").code, 2);
  assert.equal(call([...dry, "--non-convergence"]).code, 2);
});

test("missing configuration uses six dry waves; invalid configuration and closed runs refuse writes", t => {
  const {root, ledger, call, result} = setup(t);
  const base = {schema_version:1, run_id:"run-test", no_progress_waves:5};
  const dry = [...tracker, "--no-prd", "--admitted-work", "no"];
  writeFileSync(ledger, JSON.stringify(base));
  assert.equal(result(dry).reason, "non-convergence");
  writeFileSync(ledger, JSON.stringify({...base,stop_reason:"queue-drained"}));
  const closed = readFileSync(ledger);
  assert.equal(call(dry).code, 2);
  assert.deepEqual(readFileSync(ledger), closed);
  writeFileSync(ledger, JSON.stringify(base));
  writeFileSync(path.join(root, ".faff", "config.yaml"), "convergence:\n  max_waves: 0\n");
  assert.equal(call(dry).code, 2);
  assert.deepEqual(JSON.parse(readFileSync(ledger)), base);
});

const dryFold = [...tracker, "--no-prd", "--admitted-work", "no"];

function receipts(t, ledgerFields = {}) {
  const fixture = setup(t);
  const {root, dir, ledger} = fixture;
  const run = path.basename(dir);
  writeFileSync(ledger, JSON.stringify({schema_version:1, run_id:run, level:"L3", admitted:[], outcomes:{}, ...ledgerFields}));
  function command(args, input) {
    const r = runCli(args, {cwd:root, input, env:{...process.env, FAFF_RUN_DIR:dir}});
    assert.equal(r.code, 0, r.stderr);
  }
  const event = (type, fields = {}) => command(["events", "append", "--root", root, "--run", run],
    JSON.stringify({phase:"run", type, ...fields}));
  event("run-start");
  command(["run", "wave-mode", "--converge", "--root", root, "--run-dir", dir]);
  const file = (id, source = "discovered") => command(["intake-record", id, "--root", root, "--via", "jot",
    "--initiated", "autonomous", "--created-in-run", dir, "--containment", "contained", "--creation-source", source]);
  return {...fixture, event, file, log:path.join(dir, "events.jsonl"),
    marker:id=>path.join(root,".faff","provenance",id+".json"), read:()=>JSON.parse(readFileSync(ledger))};
}

test("a wave accounts for distinct acknowledged discoveries without admitting them or replaying a write", t => {
  const f = receipts(t);
  f.file("FAFF-31");
  f.file("FAFF-31");
  f.file("FAFF-32", "split");
  f.file("FAFF-33", "chain-gap");
  f.file("FAFF-34");
  const before = readFileSync(f.ledger);
  const log = readFileSync(f.log);
  f.result([...tracker, "--no-prd"]);
  assert.deepEqual(readFileSync(f.ledger), before);
  const result = f.result(dryFold);
  assert.equal(f.read().discovered_scope_filed, 2);
  assert.equal(result.progress.discovered_scope_filed, 2);
  assert.deepEqual(f.read().admitted, []);
  assert.deepEqual(f.read().outcomes, {});
  assert.equal(f.read().no_progress_waves, 1);
  const hash = bytes => createHash("sha256").update(bytes).digest("hex");
  assert.equal(result.progress.ledger_sha256_before, hash(before));
  const saved = readFileSync(f.ledger);
  assert.equal(result.progress.ledger_sha256_after, hash(saved));
  assert.equal(f.result(dryFold).progress.ledger_sha256_after, null);
  assert.deepEqual(readFileSync(f.ledger), saved);
  const after = readFileSync(f.log);
  assert.deepEqual(after.subarray(0, log.length), log);
  const row = JSON.parse(after.subarray(log.length));
  assert.equal(row.type, "ledger-write");
  assert.equal(row.data.ledger_sha256, hash(saved));
});

test("a smaller positive count catches up, while higher manual totals survive", t => {
  for (const [initial, total] of [[0, 2], [1, 2], [2, 2], [7, 7]]) {
    const f = receipts(t, {discovered_scope_filed:initial});
    f.file("FAFF-31");
    f.file("FAFF-32");
    f.result(dryFold);
    assert.equal(f.read().discovered_scope_filed, total);
  }
});

test("a discovery requires a matching receipt and provenance for this active run", t => {
  for (const change of [
    f => rmSync(f.marker("FAFF-31")),
    f => writeFileSync(f.log, "{", {flag:"a"}),
    f => writeFileSync(f.log, readFileSync(f.log,"utf8").replace("run-start","run-other")),
    f => f.event("run-end"),
    f => f.event("run-start"),
    f => writeFileSync(path.join(f.dir, "chain-head.json"), JSON.stringify({head_sha256:"0".repeat(64)})),
    f => writeFileSync(f.marker("FAFF-31"), "{"),
    f => {
      const folder = path.dirname(f.marker("FAFF-31"));
      const target = path.join(f.root, "other-markers");
      renameSync(folder, target);
      symlinkSync(target, folder, "dir");
    },
    f => rmSync(path.join(f.dir,"wave-mode.json")),
    f => {
      const file = f.marker("FAFF-31");
      const doc = JSON.parse(readFileSync(file));
      doc.created_in_run.run_id = "other-run";
      writeFileSync(file, JSON.stringify(doc));
    },
    f => {
      const file = f.marker("FAFF-31");
      const target = path.join(f.root,"other.json");
      renameSync(file,target);
      symlinkSync(target,file);
    },
  ]) {
    const f = receipts(t);
    f.file("FAFF-31");
    change(f);
    f.result(dryFold);
    assert.equal(f.read().discovered_scope_filed, undefined);
  }
});

test("an event alone, outward filing, split or gap supplies no discovery count", t => {
  const f = receipts(t);
  f.file("FAFF-31", "split");
  f.file("FAFF-32", "chain-gap");
  f.event("discovered-scope-filed", {issue:"FAFF-33", data:{source:"contained"}});
  f.event("discovered-scope-filed", {issue:"FAFF-34", data:{source:"outward-self-intake"}});
  f.result(dryFold);
  assert.equal(f.read().discovered_scope_filed, undefined);
});
