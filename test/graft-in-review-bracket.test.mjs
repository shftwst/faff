import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { runCli } from "./helpers/run-cli.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const SKILL_MD = join(HERE, "..", "plugin", "skills", "faff-graft", "SKILL.md");

function inReviewBlock(md) {
  const start = md.indexOf("**In Review transition");
  const end = md.indexOf("### Discovered scope");
  assert.ok(start !== -1, "In Review transition heading not found");
  assert.ok(end > start, "Discovered scope heading not found after In Review transition");
  return md.slice(start, end);
}

test("the skill calls the planner after the live read and leaves the MCP write between both effect records", () => {
  const block = inReviewBlock(readFileSync(SKILL_MD, "utf8"));
  assert.match(block, /Re-read the live status.*through tracker MCP/);
  assert.match(block, /Governed tracker-write record/);
  const order = ["Re-read the live status", "faff pr plan-in-review --checkpoint", "save_issue", "--ack", "unconfirmed-write"];
  let previous = -1;
  for (const operation of order) {
    const at = block.indexOf(operation);
    assert.ok(at > previous, operation);
    previous = at;
  }
  assert.match(block, /including after a declaration failure/);
  assert.match(block, /Pipe JSON `\{pr,head,live_status,review_state\}` \(URL, SHA, name, ID\) to/);
  assert.match(block, /Save stdout to a private `\$plan`/);
  assert.match(block, /Only on confirmed MCP success rerun with `--ack < "\$plan"` unchanged\. Remove the file after use/);
});

test("a fresh In Progress issue produces the same governed declaration and observation around the MCP write", t => {
  const { root, run, plan, facts } = fixture(t);
  const args = ["--run-dir", root, "--issue", "TEST-28", "--step", "tracker-write"];
  const payload = [facts.tracker_transition.effect];
  const result = plan(facts, root);
  assert.deepEqual(result, { action: "write", state: "review-state-id", bracket: { args, payload } });
  const file = join(root, "declared-effects.jsonl");
  assert.equal(existsSync(file), false, "planning writes nothing");

  assert.equal(run(["effects", "declare", ...result.bracket.args], JSON.stringify(result.bracket.payload)).code, 0);
  const saved = () => readFileSync(file, "utf8").trimEnd().split("\n").map(line => JSON.parse(line));
  assert.deepEqual(saved().map(entry => entry.kind_of_entry), ["declare"], "no observation before simulated MCP success");
  assert.equal(run(["effects", "observe", ...result.bracket.args], JSON.stringify(result.bracket.payload)).code, 0);
  assert.deepEqual(saved().map(({kind_of_entry, issue, step, effect}) => ({kind_of_entry, issue, step, effect})), [
    {kind_of_entry: "declare", issue: "TEST-28", step: "tracker-write", effect: payload[0]},
    {kind_of_entry: "observe", issue: "TEST-28", step: "tracker-write", effect: payload[0]},
  ]);
  const check = run(["effects", "check", "--run-dir", root, "--json"]);
  assert.equal(JSON.parse(check.stdout).any_escape, false);
});

test("the planner accepts a live In Progress state object through the same guarded transition", t => {
  const { root, plan, facts } = fixture(t);
  for (const live_status of [{ name: "In Progress" }, { name: "In Progress", id: "state123", type: "started" }]) {
    assert.deepEqual(plan({ ...facts, live_status }, root), plan(facts, root));
  }
  for (const live_status of [{ type: "started" }, { id: "In Progress" }, { name: "Done", type: "started" }, { name: "In Progress", type: "completed" }, { name: "In progress" }]) {
    assert.deepEqual(plan({ ...facts, live_status }, root), { action: "noop" });
  }
});

test("the In Review plan abstains on sparse or changed tracker evidence and keeps ungoverned writes unbracketed", t => {
  const { root, plan, facts } = fixture(t);
  for (const live_status of [null, "Todo", "Backlog", "In Review", "Done", "Cancelled", "Blocked"]) {
    assert.deepEqual(plan({ ...facts, live_status }, root), { action: "noop" });
  }
  assert.deepEqual(plan({ ...facts, review_state: null }, root), { action: "noop" });
  assert.deepEqual(plan(facts), { action: "write", state: "review-state-id", bracket: null });
  assert.deepEqual(plan({ ...facts, review_state: { id: facts.review_state, name: "In Review" } }, root), plan(facts, root));
  for (const review_state of [{ name: "In Review" }, { id: null }, { id: " " }]) {
    assert.deepEqual(plan({ ...facts, review_state }, root), { action: "noop" });
  }
  const tracker_transition = { ...facts.tracker_transition, governed: false };
  assert.deepEqual(plan({ ...facts, tracker_transition }, root), { action: "write", state: "review-state-id", bracket: null });
});

test("the In Review plan refuses a descriptor from another issue or a malformed PR-open receipt", t => {
  const { root, run, facts } = fixture(t);
  const argv = ["pr", "plan-in-review", "--issue", "TEST-28", "--run-dir", root];
  const tracker_transition = { ...facts.tracker_transition, effect: { ...facts.tracker_transition.effect,
    target: "OTHER-9:In Progress->In Review" } };
  for (const body of [{...facts, tracker_transition}, { ...facts, tracker_transition: {} }, null]) {
    const result = run(argv, JSON.stringify(body));
    assert.equal(result.code, 2, result.stderr);
    assert.equal(result.stdout, "");
  }
  assert.equal(existsSync(join(root, "declared-effects.jsonl")), false);
});

test("prepare records the governed declaration before returning the MCP state and observation inputs", t => {
  const {root, run, facts} = fixture(t);
  const args = ["pr", "plan-in-review", "--issue", "TEST-28", "--declare", "--run-dir", root];
  const call = facts => run(args, JSON.stringify(facts));
  const log = join(root, "declared-effects.jsonl");
  assert.equal(JSON.parse(call({...facts, live_status:"Done"}).stdout).action, "noop");
  assert.equal(JSON.parse(call({...facts, tracker_transition:{...facts.tracker_transition, governed:false}}).stdout).bracket, null);
  assert.equal(existsSync(log), false);
  const ready = call(facts);
  assert.equal(ready.code, 0, ready.stderr);
  const {state, bracket} = JSON.parse(ready.stdout);
  assert.equal(state, "review-state-id");
  const entries = () => readFileSync(log, "utf8").trimEnd().split("\n").map(line => JSON.parse(line));
  assert.deepEqual(entries().map(e => e.kind_of_entry), ["declare"]);
  assert.equal(run(["effects", "observe", ...bracket.args], JSON.stringify(bracket.payload)).code, 0);
  assert.deepEqual(entries().map(e => e.kind_of_entry), ["declare", "observe"]);
  const missing = run([...args.slice(0, -1), join(root,"missing")], JSON.stringify(facts));
  assert.equal(missing.code, 0);
  assert.equal(JSON.parse(missing.stdout).action, "write");
  assert.match(missing.stderr, /effects declare failed/);
});

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "faff-review-plan-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const facts = { live_status: "In Progress", review_state: "review-state-id", tracker_transition: {
    to: "In Review", governed: true,
    effect: { kind: "tracker-write", target: "TEST-28:In Progress->In Review", reversible: true },
  } };
  const run = (argv, input) => runCli(argv, { cwd: root, input });
  const plan = (input, runDir) => {
    const args = ["pr", "plan-in-review", "--issue", "TEST-28"];
    if (runDir) args.push("--run-dir", runDir);
    const result = run(args, JSON.stringify(input));
    assert.equal(result.code, 0, result.stderr);
    return JSON.parse(result.stdout);
  };
  return { root, run, plan, facts };
}

test("fresh continuations share one tracker write and recover an acknowledged audit append", async t => {
  const { root, facts } = fixture(t);
  const issue = "TEST-28";
  const head = "a".repeat(40);
  const pr = "https://example.invalid/pull/17";
  const open = {pr_url:pr, head_sha:head, tracker_transition:facts.tracker_transition};
  const { savePostOpen } = createRequire(import.meta.url)("../plugin/skills/faff/bin/lib/pr-open.js");
  savePostOpen(root, issue, open);
  const file = join(root, issue, "post-open.json");
  const opts = ["pr","plan-in-review","--checkpoint","--issue",issue,"--run-dir",root];
  function invoke(payload, ack = false) {
    const child = spawn(process.execPath, [join(HERE,"../plugin/skills/faff/bin/faff"), ...opts, ...(ack ? ["--ack"] : [])],
      {cwd:root,stdio:["pipe","pipe","pipe"]});
    child.stdin.end(JSON.stringify(payload));
    let stdout = "", stderr = "";
    child.stdout.on("data", chunk => { stdout += chunk; });
    child.stderr.on("data", chunk => { stderr += chunk; });
    return new Promise((resolve,reject) => {
      child.on("error",reject);
      child.on("close",code => resolve({code, value:stdout ? JSON.parse(stdout) : null, stderr}));
    });
  }
  const input = {head,pr,...facts};
  for (const wrongIdentity of [17, "#17", "https://other.invalid/pull/17"]) {
    assert.equal((await invoke({...input, pr:wrongIdentity})).code,2);
  }
  const pair = await Promise.all([invoke(input),invoke(input)]);
  assert.deepEqual(pair.map(x=>x.value.action).sort(),["unconfirmed-write","write"]);
  const pending = JSON.parse(readFileSync(file));
  const ack = {issue,pr,head,state:pending.state,operation:pending.operation};
  savePostOpen(root,issue,open);
  assert.throws(()=>savePostOpen(root,issue,{...open,head_sha:"b".repeat(40)}));
  assert.equal((await invoke({...input,live_status:"Done"})).value.action,"unconfirmed-write");
  for (const invalid of [{operation:"other"},{state:"other"},{head:"other"},{issue:"OTHER-1"}]) {
    assert.equal((await invoke({...ack,...invalid},true)).code,2);
  }
  const receipt = pair.find(result => result.value.action === "write").value;
  assert.deepEqual(receipt, {action:"write", ...ack});
  const observed = await Promise.all([invoke(receipt,true),invoke(ack,true)]);
  assert.ok(observed.every(x=>x.value.action==="complete"));
  // Simulate termination after the observation but before completing the checkpoint.
  writeFileSync(file, JSON.stringify({...pending,phase:"acknowledged"}));
  assert.equal((await invoke(input)).value.action,"complete");
  const rows=readFileSync(join(root,"declared-effects.jsonl"),"utf8").trim().split("\n").map(x=>JSON.parse(x));
  assert.deepEqual(rows.map(r=>r.kind_of_entry),["declare","observe"]);
  assert.equal(rows[0].origin, rows[1].origin);
});


test("checkpoint refuses incomplete live facts without completing or writing", t => {
  const { root, run, facts } = fixture(t);
  const { savePostOpen } = createRequire(import.meta.url)("../plugin/skills/faff/bin/lib/pr-open.js");
  const issue = "TEST-28", head = "a".repeat(40), pr = "https://example.invalid/pull/17";
  savePostOpen(root, issue, {pr_url:pr,head_sha:head,tracker_transition:facts.tracker_transition});
  for (const changed of [{review_state:null}, {live_status:null}]) {
    const result = run(["pr","plan-in-review","--checkpoint","--issue",issue,"--run-dir",root], JSON.stringify({head,pr,...facts,...changed}));
    assert.equal(result.code, 2, result.stdout);
    assert.equal(JSON.parse(readFileSync(join(root,issue,"post-open.json"))).phase, "ready");
    assert.equal(existsSync(join(root,"declared-effects.jsonl")),false);
  }
});


test("effects check detects a confirmed governed post-open write whose audit pair is missing", t => {
  const { root,run,facts } = fixture(t);
  const { savePostOpen } = createRequire(import.meta.url)("../plugin/skills/faff/bin/lib/pr-open.js");
  savePostOpen(root,"TEST-28",{pr_url:"https://example.invalid/pull/17",head_sha:"a".repeat(40),tracker_transition:facts.tracker_transition});
  const file = join(root,"TEST-28","post-open.json");
  const saved = JSON.parse(readFileSync(file));
  const check = () => JSON.parse(run(["effects","check","--run-dir",root,"--json"]).stdout);
  assert.equal(check().any_escape,false,"an intent alone proves no write");
  writeFileSync(file,JSON.stringify({...saved,phase:"complete",state:"review-state-id"}));
  const result = check();
  assert.equal(result.any_escape,true);
  assert.equal(result.escapes[0].issue,"TEST-28");
  assert.deepEqual(result.escapes[0].missing_audit,["declare","observe"]);
});
