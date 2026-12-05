import bundle from "../plugin/skills/faff/bin/lib/bundle.js";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
  return {call,unit,root,sha};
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
