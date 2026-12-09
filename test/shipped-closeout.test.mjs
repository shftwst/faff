import bundle from "../plugin/skills/faff/bin/lib/bundle.js";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { runCli } from "./helpers/run-cli.mjs";

function fixture(t, testCommand = "true") {
  const root = mkdtempSync(join(tmpdir(),"shipped-closeout-"));
  t.after(() => rmSync(root,{recursive:true,force:true}));
  const git = (...args) => execFileSync("git",args,{cwd:root,encoding:"utf8"}).trim();
  git("init","-q");
  git("config","user.name","Fixture");
  git("config","user.email","test@example.invalid");
  git("config","commit.gpgsign","false");
  writeFileSync(join(root,"package.json"),JSON.stringify({scripts:{test:testCommand}}));
  git("add","package.json");
  git("-c","user.name=Fixture","-c","user.email=test@example.invalid","-c","commit.gpgsign=false","commit","-qm","fixture");
  const sha=git("rev-parse","HEAD"), dir=join(root,"run"), unit=join(dir,"KIT-1");
  mkdirSync(unit,{recursive:true});
  writeFileSync(join(unit,"merge-record.json"),JSON.stringify({merged:true,pr:1,head_sha:sha}));
  const call=(...extra)=>runCli(["shipped-closeout","--issue","KIT-1","--pr","1","--run-dir",dir,...extra],{cwd:root});
  return {call,unit,root,sha,git,dir};
}

test("a retry releases only the lease held by this issue and session", t => {
  const {root,call}=fixture(t);
  writeFileSync(join(root,".faffrc.yaml"),"bundle_store: local\npost_merge:\n  check: off\n");
  const identity={issue:"KIT-1"};
  const store=bundle.buildClaimStore(root);
  const owner={status:"running",epoch:1,session_id:"dispatcher",pid:1,started_at:new Date().toISOString(),
    last_heartbeat:new Date().toISOString(),machine_id:"fixture",heartbeating:true};
  const first=store.acquire(identity,owner);
  assert.ok(first.acquired,JSON.stringify(first));
  const close=(session) => {
    const r=call("--claim-sha",first.sha,"--session-id",session);
    assert.equal(r.code,0,r.stderr);
    return JSON.parse(r.stdout);
  };
  assert.equal(close("other").lease.reason,"different-session");
  assert.equal(close("dispatcher").lease.released,true);
  assert.equal(close("dispatcher").lease.reason,"missing");
  const next=store.acquire(identity,owner);
  assert.ok(next.acquired);
  assert.equal(close("dispatcher").lease.reason,"superseded");
  assert.equal(store.readHolder(identity).sha,next.sha);
});

test("only an unchanged dispatcher-held verification can be replayed", t => {
  const {call,unit}=fixture(t);
  const initial=call();
  assert.equal(initial.code,0,initial.stderr);
  const first=JSON.parse(initial.stdout);
  assert.equal(first.verification.verdict,"verified-ok");
  assert.equal(first.lease.reason,"no-returned-lease");
  const file=join(unit,"post-merge-verification.json"), original=readFileSync(file,"utf8");
  assert.deepEqual(JSON.parse(call("--verified-receipt-sha256",first.verification_receipt_sha256).stdout),first);
  assert.equal(readFileSync(file,"utf8"),original);
  writeFileSync(file,original.replace("verified-ok","verified-fail"));
  assert.equal(JSON.parse(call("--verified-receipt-sha256",first.verification_receipt_sha256).stdout).verification.verdict,"verified-ok");
});

test("a regression stays visible and a different PR or malformed lease is refused", t => {
  const {call,unit}=fixture(t,"exit 1");
  assert.equal(JSON.parse(call().stdout).verification.verdict,"verified-fail");
  assert.equal(call("--claim-sha","invalid").code,2);
  writeFileSync(join(unit,"merge-record.json"),JSON.stringify({merged:true,pr:2,head_sha:"1".repeat(40)}));
  assert.equal(call().code,2);
});

test("tracker handoff uses configured labels and leaves connector access to the caller", t => {
  const {call,root}=fixture(t);
  writeFileSync(join(root,".faffrc.yaml"),"tracking:\n  control_labels:\n    claimed: team-building\npost_merge:\n  check: off\n");
  const response=call("--tracker-mode","connector");
  assert.equal(response.code,0,response.stderr);
  const {tracker_handoff:handoff}=JSON.parse(response.stdout);
  assert.equal(handoff.issue,"KIT-1");
  assert.equal(handoff.target_state_category,"completed");
  assert.equal(handoff.label_op.label,"team-building");
  assert.equal(handoff.label_op.action,"remove");
  assert.equal(JSON.parse(call("--tracker-mode","git-only").stdout).tracker_handoff,null);
  assert.equal(call("--tracker-mode","typo").code,2);
  writeFileSync(join(root,".faffrc.yaml"),"tracking:\n  control_labels:\n    claimed: faff-automate\n");
  assert.equal(call("--tracker-mode","connector").code,2);
});

test("a malformed split-delivery receipt cannot close the ticket", t => {
  const {call,unit,root}=fixture(t);
  writeFileSync(join(root,".faffrc.yaml"),"post_merge:\n  check: off\n");
  for (const value of [null,[],{final:true}]) {
    writeFileSync(join(unit,"delivery-scope.json"),JSON.stringify(value));
    const r=call("--tracker-mode","connector");
    assert.equal(r.code,2,r.stdout);
    assert.equal(r.stdout,"");
  }
});

const require = createRequire(import.meta.url);
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
function splitFixture(t, branch = "main") {
  const f = fixture(t);
  const {resolveDeliveryScope} = require("../plugin/skills/faff/bin/lib/delivery-scope.js");
  f.git("branch","-M",branch);
  writeFileSync(join(f.root,".faffrc.yaml"),"post_merge:\n  check: off\n");
  const plan = {schema_version:1,issue:"KIT-1",approval_ref:"tracker-comment:approved",deliveries:[
    {id:"first",title:"First",reason:"API first",ac_ids:["kit-1#ac-1"],depends_on:[]},
    {id:"second",title:"Second",reason:"UI second",ac_ids:["kit-1#ac-2"],depends_on:["first"]},
  ]};
  const text = '# Split spec\n\n## DONE\n- [ ] [ac-1] First behaviour\n- [ ] [ac-2] Second behaviour\n\n```faff-contract:delivery-plan\n'+JSON.stringify(plan)+'\n```\n\nspec-review: approve\n';
  const specPath = "docs/specs/split.md";
  mkdirSync(join(f.root,"docs/specs"),{recursive:true});
  writeFileSync(join(f.root,specPath),text);
  f.git("add",specPath);
  f.git("commit","-qm","source spec");
  const remote = mkdtempSync(join(tmpdir(),"delivery-origin-"));
  t.after(()=>rmSync(remote,{recursive:true,force:true}));
  execFileSync("git",["init","--bare","-q","-b",branch,remote]);
  f.git("remote","add","origin",remote);
  f.git("push","-q","origin","HEAD:refs/heads/"+branch);
  f.git("checkout","-qb","feature");
  const scope = (id,runId) => resolveDeliveryScope({specText:text,issue:"KIT-1",deliveryId:id,runId,specPath,sourceSha256:hash(text),
    approval:{reference:plan.approval_ref,source_comment_id:"approved",source_sha256:hash(text)}}).scope;
  writeFileSync(join(f.unit,"delivery-scope.json"),JSON.stringify(scope("first","run")));
  const anchor = (id, mutate = ()=>{}) => {
    const s = scope(id,"run-"+id), bytes=JSON.stringify(s)+"\n";
    const n=id === "first" ? 1 : 2;
    const checklist={schema_version:1,delivery_id:id,delivery_scope_sha256:hash(bytes),all_verified:true,criteria:[
      {ac_id:`kit-1#ac-${n}`,ac:n === 1 ? "First behaviour" : "Second behaviour",human_only:false,passed:true,
        verified:"Fixture command passed",verifications:[{kind:"command",locator:"true"}],
        assessment:{purpose:"delivery",kind:"machine",alignment:"consistent",evidence:"satisfied"}},
    ]};
    mutate(s,checklist);
    const path=join(".faff","anchors",s.run_id,"KIT-1");
    mkdirSync(join(f.root,path),{recursive:true});
    writeFileSync(join(f.root,path,"delivery-scope.json"),JSON.stringify(s)+"\n");
    writeFileSync(join(f.root,path,"ac-checklist.json"),JSON.stringify(checklist));
    f.git("add","-f",path);
  };
  const commit = () => f.git("commit","-qm","delivery receipts");
  const land = () => {commit();f.git("push","-q","origin","HEAD:refs/heads/"+branch);};
  const close = () => {
    const r=f.call("--tracker-mode","connector");
    assert.equal(r.code,0,r.stderr);
    return JSON.parse(r.stdout);
  };
  return {...f,anchor,commit,land,close,text,specPath};
}

test("a partial delivery stays In Review even when feature HEAD has all receipt files", t => {
  const f=splitFixture(t);
  f.anchor("first");f.land();
  f.anchor("second");f.commit();
  f.git("push","-q","origin","HEAD:refs/heads/feature");
  f.git("update-ref","refs/remotes/origin/main",f.git("rev-parse","HEAD"));
  const r=f.close();
  assert.equal(r.tracker_handoff.target_state_category,"started");
  assert.equal(r.tracker_handoff.target_state_name,"In Review");
  assert.equal(r.delivery_completion.complete,false);
  assert.deepEqual(r.delivery_completion.landed_delivery_ids,["first"]);
  assert.deepEqual(r.delivery_completion.pending_delivery_ids,["second"]);
  assert.match(r.delivery_completion.instructions,/before marking Done/);
  assert.equal(f.call("--landed-ref","HEAD").code,2,"a caller cannot substitute feature HEAD for the observed base");
});

test("all scoped deliveries complete only after their verified receipts reach the observed remote default branch", t => {
  const f=splitFixture(t,"trunk");
  f.anchor("first");f.anchor("second");f.commit();
  assert.equal(f.close().delivery_completion.complete,false);
  f.git("push","-q","origin","HEAD:refs/heads/trunk");
  const r=f.close();
  assert.equal(r.delivery_completion.complete,true);
  assert.deepEqual(r.delivery_completion.pending_delivery_ids,[]);
  assert.deepEqual(r.delivery_completion.landed_delivery_ids,["first","second"]);
  assert.equal(r.delivery_completion.landed_ref,"refs/heads/trunk");
  assert.equal(r.delivery_completion.landed_sha,f.git("rev-parse","HEAD"));
  assert.equal(r.tracker_handoff.target_state_category,"completed");
  writeFileSync(join(f.root,f.specPath),"uncommitted replacement");
  assert.equal(f.close().delivery_completion.complete,true,"source binding reads committed blobs rather than mutable files");
  f.git("add",f.specPath);f.git("commit","-qm","changed source");
  assert.equal(f.call("--tracker-mode","connector").code,2,"stale scope cannot bind a changed committed source");
});

for (const [label,mutate] of [
  ["scope digest mismatch",(_s,c)=>{c.delivery_scope_sha256="f".repeat(64);}],
  ["failed criterion",(_s,c)=>{c.criteria[0].passed=false;c.all_verified=false;}],
  ["forged all_verified",(_s,c)=>{c.criteria[0].passed=false;}],
  ["missing observation",(_s,c)=>{delete c.criteria[0].verified;}],
  ["unknown verification method",(_s,c)=>{c.criteria[0].verifications=[{kind:"claimed"}];}],
  ["contradictory assessment",(_s,c)=>{c.criteria[0].assessment.evidence="unavailable";}],
  ["wrong checklist namespace",(_s,c)=>{c.delivery_id="first";}],
  ["stale source digest",s=>{s.spec.sha256="f".repeat(64);}],
  ["stale original source",s=>{s.spec.source_sha256="f".repeat(64);}],
  ["stale plan",s=>{s.plan_sha256="f".repeat(64);}],
  ["invented final flag",s=>{s.final=true;}],
]) test("landed "+label+" cannot complete a split issue",t=>{
  const f=splitFixture(t);f.anchor("first");f.anchor("second",mutate);f.land();
  const r=f.close();
  assert.equal(r.delivery_completion.complete,false);
  assert.deepEqual(r.delivery_completion.pending_delivery_ids,["second"]);
  assert.equal(r.tracker_handoff.target_state_category,"started");
});

test("an unreachable origin does not fall back to locally complete feature receipts",t=>{
  const f=splitFixture(t);f.anchor("first");f.anchor("second");f.commit();
  f.git("remote","remove","origin");
  const r=f.close();
  assert.equal(r.delivery_completion.complete,false);
  assert.deepEqual(r.delivery_completion.pending_delivery_ids,["first","second"]);
  assert.equal(r.tracker_handoff.target_state_category,"started");
});


test("a claimed final delivery cannot override the source plan",t=>{
  const f=splitFixture(t);f.anchor("first");f.land();
  const file=join(f.unit,"delivery-scope.json");
  const value=JSON.parse(readFileSync(file,"utf8"));
  value.final=true;
  writeFileSync(file,JSON.stringify(value));
  assert.equal(f.call("--tracker-mode","connector").code,2);
});
