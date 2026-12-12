import {test} from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {spawn} from "node:child_process";
import {appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {faffBin, runCli} from "./helpers/run-cli.mjs";

const hash = data => createHash("sha256").update(data).digest("hex");
const first = "KIT-17";
const second = "KIT-18";

function fixture(t, more = {}) {
  const root = mkdtempSync(join(tmpdir(), "faff-return-"));
  t.after(() => rmSync(root, {recursive:true, force:true}));
  const id = "run-20991231-000000-beepboop-full-test";
  const dir = join(root, ".faff", "runs", id);
  mkdirSync(dir, {recursive:true});
  const file = join(dir, "run-ledger.json"), log = join(dir, "events.jsonl");
  writeFileSync(file, JSON.stringify({schema_version:1, run_id:id, level:"L3",
    admitted:[first, second], outcomes:{}, owner:{status:"running"}, ...more}));
  const env = {...process.env, CLAUDE_CONFIG_DIR:join(root, "cfg"), CLAUDE_CODE_SESSION_ID:"absent"};
  const cli = (args, input) => runCli(args, {cwd:root, env, input});
  const success = r => {
    assert.equal(r.code, 0, r.stderr + r.stdout);
    return JSON.parse(r.stdout);
  };
  const start = cli(["events", "append", "--run", id, "--root", root], JSON.stringify({phase:"run", type:"run-start"}));
  assert.equal(start.code, 0, start.stderr);
  const snap = () => success(cli(["integrity-digest","snapshot","--run-dir",dir,"--events"]));
  const verify = b => cli(["integrity-digest","verify","--run-dir",dir,"--events","--manifest","-"], JSON.stringify(b));
  const initial = snap();
  const args = (issue, token, extra = []) => ["dispatch", "record-return", "--run-dir", dir,
    "--issue",issue,"--outcome",token,"--rework-turns","2",...extra];
  const record = (issue = first, token = "shipped", baseline = initial, extra) =>
    cli(args(issue, token, extra), JSON.stringify(baseline));
  const ledger = () => JSON.parse(readFileSync(file));
  const events = () => readFileSync(log, "utf8").trim().split("\n").map(line => JSON.parse(line));
  return {root, dir, file, log, env, cli, success, snap, verify, initial, args, record, ledger, events};
}

test("dispatch records each terminal bucket and keeps the last member's owner live", t => {
  const f = fixture(t);
  const a = f.success(f.record());
  assert.equal(a.bucket, "shipped");
  assert.deepEqual(a.baseline, f.snap());
  assert.equal(a.event_seq, f.events().at(-1).seq);
  assert.equal(f.verify(a.baseline).code, 0);
  assert.equal(a.baseline.members["run-ledger.json"].sha256, hash(readFileSync(f.file)));
  const b = f.success(f.record(second, "landing-resumable", a.baseline, ["--gate","ci"]));
  assert.equal(f.verify(b.baseline).code, 0);
  assert.deepEqual(f.ledger().outcomes, {[first]:"shipped", [second]:"pr-open"});
  assert.deepEqual(f.ledger().landing_resumable, [second]);
  assert.equal(f.ledger().owner.status, "running");
  const events = f.events();
  assert.deepEqual(events.map(e => e.type), ["run-start", "ledger-write", "issue-outcome", "ledger-write", "issue-outcome"]);
  assert.deepEqual(events.at(-1).data, {outcome:"pr-open", rework_turns:2, gate:"ci", tokens_source:"estimate", tokens:null});
  assert.equal(events.at(-2).data.ledger_sha256, hash(readFileSync(f.file)));
  assert.equal(f.cli(["events","verify","--run-dir",f.dir]).code, 0);
});

test("outcome and token delta share a single ledger write and the next event sees its checkpoint", t => {
  const f = fixture(t, {budget:{tokens_at_start_by_class:{input:2, output:1}}});
  const sid = "session-test";
  const project = join(f.env.CLAUDE_CONFIG_DIR,"projects",f.root.replaceAll("/", "-"));
  mkdirSync(project,{recursive:true});
  const add = () => appendFileSync(join(project, sid + ".jsonl"),JSON.stringify({
    type:"assistant", sessionId:sid, message:{usage:{input_tokens:10,output_tokens:3,cache_read_input_tokens:25}}
  })+"\n");
  add();
  const other = join(f.root, "alternate-checkout");
  mkdirSync(other);
  const a = f.success(runCli(f.args(first, "shipped", ["--root",f.root,"--session-id",sid]), {
    cwd:other, env:f.env, input:JSON.stringify(f.initial),
  }));
  assert.equal(f.events().length,3);
  const {data} = f.events().at(-1);
  assert.equal(data.tokens_source, "transcript");
  assert.equal(data.tokens.input, 8);
  assert.equal(data.tokens.output, 2);
  assert.equal(data.tokens.cache_read, 25);
  assert.equal(data.ledger_sha256_before, f.initial.members["run-ledger.json"].sha256);
  assert.equal(data.ledger_sha256_after, a.baseline.members["run-ledger.json"].sha256);
  add();
  const b = f.success(f.record(second, "retry-later", a.baseline, ["--session-id",sid]));
  assert.equal(f.verify(b.baseline).code, 0);
  assert.equal(f.events().at(-1).data.tokens.input,10);
  assert.equal(f.ledger().budget.tokens_at_last_event.input,20);
  assert.deepEqual(f.ledger().review_outage_pending,[second]);
});

test("a verified repeat is a no-op and conflicting outcomes are refused", t => {
  const f = fixture(t);
  const firstWrite = f.success(f.record(first,"built-but-not-admitted"));
  const before = readFileSync(f.file);
  const repeated = f.success(f.record(first, "built-but-not-admitted", firstWrite.baseline));
  assert.equal(repeated.replayed, true);
  assert.equal(repeated.event_seq, firstWrite.event_seq);
  assert.equal(f.record(first, "shipped", firstWrite.baseline).code,2);
  assert.equal(f.record(first, "parked", firstWrite.baseline).code,2);
  assert.deepEqual(readFileSync(f.file),before);
  assert.equal(f.events().length,3);
});

test("invalid, handoff, and pre-admission returns leave both files alone", t => {
  const f = fixture(t);
  const before = readFileSync(f.file);
  for (const token of ["pr-ready","claimed-by-peer","ineligible","blocked","inadmissible","unknown"]) {
    assert.equal(f.record(first,token).code,2,token);
  }
  assert.equal(f.record("KIT-19").code,2);
  assert.equal(f.record(first,"shipped",f.initial,["--gate","ci"]).code,2);
  assert.equal(f.record(first,"parked",f.initial,["--gate","made-up"]).code,2);
  assert.equal(f.record(first,"shipped",{}).code,2);
  assert.deepEqual(readFileSync(f.file),before);
  assert.equal(f.events().length,1);
});

test("tampering or a broken event tail cannot be adopted as the next baseline", t => {
  for (const name of ["run-ledger.json","events.jsonl","corrective","torn"]) {
    const f = fixture(t);
    if (name === "run-ledger.json") appendFileSync(f.file, " ");
    if (name === "events.jsonl") writeFileSync(f.log,"{}\n");
    if (name === "corrective") {
      mkdirSync(join(f.dir,"corrective"));
      writeFileSync(join(f.dir,"corrective","other.json"),"{}");
    }
    if (name === "torn") appendFileSync(f.log, "{");
    const before = readFileSync(f.file);
    const r = f.record();
    assert.notEqual(r.code,0,name);
    assert.equal(JSON.parse(r.stdout).baseline,undefined);
    assert.deepEqual(readFileSync(f.file),before);
  }
});

test("two callers sharing one held baseline cannot both commit the same return", async t => {
  const f = fixture(t);
  function attempt() {
    return new Promise((resolve,reject) => {
      const child = spawn(process.execPath,[faffBin, ...f.args(first,"shipped")],{cwd:f.root,env:f.env});
      let stdout = "";
      child.stdout.on("data",chunk => { stdout += chunk; });
      child.once("error",reject);
      child.once("close",code => resolve({code,stdout}));
      child.stdin.end(JSON.stringify(f.initial));
    });
  }
  const results = await Promise.all([attempt(),attempt()]);
  const success = results.filter(r => r.code === 0);
  assert.equal(success.length,1);
  assert.equal(f.events().filter(e => e.type === "issue-outcome").length,1);
  assert.equal(f.verify(JSON.parse(success[0].stdout).baseline).code,0);
});

test("unmatched, incomplete and invalid existing records cannot become successful retries", t => {
  for (const bad of [
    {outcomes:{[first]:"shipped"}},
    {landing_resumable:[first]},
    {review_outage_pending:"invalid"},
    {owner:{status:"done"}},
    {run_id:"other-run"},
    {admitted:[second]},
  ]) {
    const f = fixture(t,bad);
    const before = readFileSync(f.file);
    const r = f.record();
    assert.equal(r.code,2,r.stdout);
    assert.deepEqual(readFileSync(f.file),before);
    assert.equal(JSON.parse(r.stdout).baseline,undefined);
    assert.equal(f.events().length,1);
  }
});

test("every terminal outcome agrees with the read-only planner and preserves other annotations", t => {
  for (const token of ["shipped","superseded-done","pr-open-for-human","needs-human","retry-later",
    "built-but-not-admitted","landing-resumable","parked","errored"]) {
    const f = fixture(t, {review_outage_pending:[second]});
    const plan = f.success(f.cli(["run","return-map","--outcome",token]));
    const result = f.success(f.record(first,token));
    assert.equal(result.bucket,plan.bucket);
    assert.equal(result.annotation,plan.annotation);
    assert.equal(f.events().at(-1).data.outcome,plan.bucket);
    assert.deepEqual(f.ledger().outcomes, {[first]:plan.bucket});
    assert.equal(f.ledger().review_outage_pending[0],second);
    if (plan.annotation) assert.equal(f.ledger()[plan.annotation].at(-1),first);
  }
});

test("invalid quality fields, missing inputs and stale baselines never advance custody", t => {
  const f = fixture(t);
  const args = f.args(first,"shipped");
  const held = JSON.stringify(f.initial);
  for (const bad of ["-1","1.1","oops","9007199254740992"]) {
    assert.equal(f.cli([...args.slice(0,-1),bad],held).code,2);
  }
  assert.equal(f.cli([...args,"--bogus"],held).code,2);
  assert.equal(f.cli(args,"").code,2);
  assert.equal(f.cli(args,f.file).code,2);
  assert.equal(f.record(first,"shipped",{...f.initial,members:{}}).code,2);
  assert.equal(f.events().length,1);
  f.success(f.record());
  const stale = f.record(second);
  assert.equal(stale.code,1);
  assert.deepEqual(JSON.parse(stale.stdout).tampered_paths,["run-ledger.json"]);
  assert.equal(JSON.parse(stale.stdout).baseline,undefined);
  assert.deepEqual(f.ledger().outcomes,{[first]:"shipped"});
});

test("a failed event append after the ledger write exposes the gap and returns no baseline", async t => {
  const f = fixture(t);
  const script = `
    const events = require(process.argv[1] + "/events");
    const append = events.appendEventRecord;
    events.appendEventRecord = (...args) => {
      if (args[2].type === "issue-outcome") throw Error("event append unavailable");
      return append(...args);
    };
    process.exitCode = require(process.argv[1] + "/dispatch-record").cmdRecordReturn(process.argv.slice(2));
  `;
  const child = spawn(process.execPath,["-e",script,join(faffBin,"..","lib"),...f.args(first,"shipped").slice(2)],
    {cwd:f.root,env:f.env});
  let stdout = "", stderr = "";
  child.stdout.on("data",chunk => {stdout += chunk;});
  child.stderr.on("data",chunk => {stderr += chunk;});
  child.stdin.end(JSON.stringify(f.initial));
  const status = await new Promise((resolve,reject) => {
    child.once("error",reject);
    child.once("close",resolve);
  });
  assert.equal(status,2,stderr);
  const receipt = JSON.parse(stdout);
  assert.equal(receipt.ledger_written,true);
  assert.equal(receipt.baseline,undefined);
  assert.deepEqual(f.events().map(e => e.type),["run-start","ledger-write"]);
  assert.equal(f.record(first, "shipped", f.snap()).code,2);
});


test("the returned baseline covers the outcome row as well as the ledger-write", t => {
  const f = fixture(t);
  const {baseline} = f.success(f.record());
  const events = f.events();
  events.at(-1).data.rework_turns = 0;
  writeFileSync(f.log, events.map(row => JSON.stringify(row)).join("\n") + "\n");
  assert.equal(f.verify(baseline).code, 1);
  const result = f.record(second, "shipped", baseline);
  assert.equal(result.code, 1);
  assert.equal(JSON.parse(result.stdout).baseline, undefined);
});

test("a pre-existing unmetered event is not a successful record-return retry", t => {
  const f = fixture(t, {outcomes:{[first]:"shipped"}});
  const event = {phase:"build", type:"issue-outcome", issue:first, data:{outcome:"shipped", rework_turns:2}};
  const result = f.cli(["events","append","--run",f.ledger().run_id,"--root",f.root], JSON.stringify(event));
  assert.equal(result.code,0,result.stderr);
  const before = f.snap();
  const refusal = f.record(first, "shipped", before);
  assert.equal(refusal.code,2);
  assert.equal(JSON.parse(refusal.stdout).baseline,undefined);
  assert.deepEqual(f.snap(),before);
});

test("a measured retry can use the current baseline after a second issue completed", t => {
  const f = fixture(t);
  const firstWrite = f.success(f.record());
  const next = f.success(f.record(second,"needs-human",firstWrite.baseline,["--gate","adversarial"]));
  const repeated = f.success(f.record(first,"shipped",next.baseline));
  assert.equal(repeated.replayed,true);
  assert.equal(repeated.event_seq,firstWrite.event_seq);
  assert.deepEqual(repeated.baseline,next.baseline);
  assert.equal(f.events().length,5);
});
