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
  const specPath = "docs/specs/2026-12-09-KIT-1-split.md";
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
  writeFileSync(join(f.unit,"merge-record.json"),JSON.stringify({merged:true,pr:1,head_sha:f.git("rev-parse","HEAD")}));
  const scope = (id,runId) => resolveDeliveryScope({specText:text,issue:"KIT-1",deliveryId:id,runId,specPath,sourceSha256:hash(text),
    approval:{reference:plan.approval_ref,source_comment_id:"approved",source_sha256:hash(text)}}).scope;
  const liveScope = scope("first","run"), liveBytes=JSON.stringify(liveScope);
  writeFileSync(join(f.unit,"delivery-scope.json"),liveBytes);
  writeFileSync(join(f.unit,"spec-commit.json"),JSON.stringify({issue:"KIT-1",path:specPath,committed_sha256:hash(text),source_sha256:hash(text),delivery_id:"first",delivery_scope_sha256:hash(liveBytes)}));
  writeFileSync(join(f.unit,"ac-checklist.json"),JSON.stringify({schema_version:1,delivery_id:"first",delivery_scope_sha256:hash(liveBytes),all_verified:true,
    criteria:[{ac_id:"kit-1#ac-1",ac:"First behaviour",human_only:false,passed:true,verified:"Live command passed",verifications:[{kind:"command",locator:"true"}]}]}));
  const anchor = (id, mutate = ()=>{}) => {
    const s = scope(id,"run-"+id), bytes=JSON.stringify(s)+"\n";
    const n=id === "first" ? 1 : 2;
    const checklist={schema_version:1,delivery_id:id,delivery_scope_sha256:hash(bytes),all_verified:true,criteria:[
      {ac_id:`kit-1#ac-${n}`,ac:n === 1 ? "First behaviour" : "Second behaviour",human_only:false,passed:true,
        verified:"Fixture command passed",verifications:[{kind:"command",locator:"true"}],
        assessment:{purpose:"delivery",kind:"machine",alignment:"consistent",evidence:"satisfied"}},
    ]};
    const custody={issue:"KIT-1",path:specPath,committed_sha256:hash(text),source_sha256:hash(text),delivery_id:id,delivery_scope_sha256:hash(bytes)};
    const extra=mutate(s,checklist,custody);
    const path=join(".faff","anchors",s.run_id,"KIT-1");
    mkdirSync(join(f.root,path),{recursive:true});
    writeFileSync(join(f.root,path,"delivery-scope.json"),JSON.stringify(s)+"\n");
    writeFileSync(join(f.root,path,"ac-checklist.json"),JSON.stringify(checklist));
    if (!extra?.omitCustody) writeFileSync(join(f.root,path,"spec-commit.json"),JSON.stringify(custody));
    if (extra?.toolEvidence) writeFileSync(join(f.root,path,"ac-tool-evidence.json"),JSON.stringify(extra.toolEvidence));
    f.git("add","-f",path);
  };
  const commit = () => f.git("commit","-qm","delivery receipts");
  const land = () => {commit();f.git("push","-q","origin","HEAD:refs/heads/"+branch);};
  const close = () => {
    const r=f.call("--tracker-mode","connector");
    assert.equal(r.code,0,r.stderr);
    return JSON.parse(r.stdout);
  };
  return {...f,anchor,commit,land,close,text,specPath,scope};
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
  writeFileSync(join(f.unit,"merge-record.json"),JSON.stringify({merged:true,pr:1,head_sha:f.git("rev-parse","HEAD")}));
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

for (const field of ["issue","path","committed_sha256","source_sha256","delivery_id","delivery_scope_sha256"]) {
  test("landed spec custody must match "+field,t=>{
    const f=splitFixture(t);f.anchor("first");f.anchor("second",(_s,_c,custody)=>{custody[field]="wrong";});f.land();
    const r=f.close();
    assert.equal(r.delivery_completion.complete,false);
    assert.deepEqual(r.delivery_completion.pending_delivery_ids,["second"]);
  });
}

test("landed receipt without committed spec custody stays incomplete",t=>{
  const f=splitFixture(t);f.anchor("first");f.anchor("second",()=>({omitCustody:true}));f.land();
  assert.deepEqual(f.close().delivery_completion.pending_delivery_ids,["second"]);
});

for (const missing of ["delivery-scope.json","ac-checklist.json","spec-commit.json"]) test("live scoped closeout requires "+missing,t=>{
  const f=splitFixture(t);rmSync(join(f.unit,missing));
  const r=f.call("--tracker-mode","connector");
  assert.equal(r.code,2,r.stdout);assert.equal(r.stdout,"");
});

test("stripping all scope metadata cannot make a committed split plan unscoped",t=>{
  const f=splitFixture(t);
  for(const name of ["delivery-scope.json","ac-checklist.json","spec-commit.json"])rmSync(join(f.unit,name));
  assert.equal(f.call("--tracker-mode","connector").code,2);
});

test("live scope digest and custody prevent swapping to another valid delivery",t=>{
  const f=splitFixture(t), value=f.scope("second","run"), bytes=JSON.stringify(value);
  writeFileSync(join(f.unit,"delivery-scope.json"),bytes);
  const file=join(f.unit,"ac-checklist.json"), checklist=JSON.parse(readFileSync(file));
  checklist.delivery_id="second";checklist.delivery_scope_sha256=hash(bytes);
  checklist.criteria[0].ac_id="kit-1#ac-2";checklist.criteria[0].ac="Second behaviour";
  writeFileSync(file,JSON.stringify(checklist));
  assert.equal(f.call("--tracker-mode","connector").code,2);
});

test("dispatcher main cwd can validate the independently confirmed feature head",t=>{
  const f=splitFixture(t);f.git("checkout","-q","--detach",f.sha);
  const r=f.close();
  assert.equal(r.tracker_handoff.target_state_category,"started");
  assert.deepEqual(r.delivery_completion.pending_delivery_ids,["first","second"]);
});

for (const kind of ["browser","vision"]) test("committed "+kind+" evidence permits scoped completion and tampering refuses it",t=>{
  const f=splitFixture(t), {prepareToolEvidence}=require("../plugin/skills/faff/bin/lib/ac-tool-evidence.js");
  const artifact=Buffer.alloc(2*1024*1024,65);
  writeFileSync(join(f.unit,"observation.txt"),artifact);
  f.anchor("first");
  f.anchor("second",(_s,c)=>{
    const observation="Tool observed second behaviour";
    const proof=prepareToolEvidence({issue:"KIT-1",builderSha:hash(f.text),acId:"kit-1#ac-2",verified:observation,passed:true,issueDir:f.unit,
      method:{kind:"tool",tool:kind,artifact:"observation.txt",media_type:"text/plain"}});
    c.criteria[0].verified=observation;c.criteria[0].verifications=[proof.method];
    return {toolEvidence:{schema_version:1,issue:"KIT-1",builder_sha256:hash(f.text),entries:[proof.entry]}};
  });
  f.land();
  assert.equal(f.close().delivery_completion.complete,true,"tool envelope exceeds git's default 1 MiB output buffer");
  const file=join(f.root,".faff/anchors/run-second/KIT-1/ac-tool-evidence.json"), envelope=JSON.parse(readFileSync(file));
  envelope.entries[0].artifact.base64=Buffer.from("tampered").toString("base64");
  writeFileSync(file,JSON.stringify(envelope));f.git("add","-f",file);f.land();
  assert.deepEqual(f.close().delivery_completion.pending_delivery_ids,["second"]);
});
