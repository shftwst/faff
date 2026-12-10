import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
const require=createRequire(import.meta.url);
const {assessmentViolation}=require('../plugin/skills/faff/bin/lib/verification-assessment.js');
import { tmpdir } from 'node:os';
const CLI = new URL('../plugin/skills/faff/bin/faff',import.meta.url).pathname;
const base = {purpose:'delivery',kind:'machine',alignment:'consistent',evidence:'satisfied'};
const run = input => spawnSync(process.execPath,[CLI,'verification','assess'],{encoding:'utf8',input:JSON.stringify(input)});
test('the shared decision distinguishes evidence failure, absence, conflicts, consent and workflow', () => {
  const cases = [
    [base,'passed','continue'],
    [{...base,evidence:'violated'},'failed','fix-work'],
    [{...base,evidence:'unavailable'},'unverified','obtain-evidence'],
    [{...base,alignment:'conflict',evidence:'violated',conflict:{requirement_ref:'DONE 2: grep prints nothing',scope_ref:'Scope 2: keep estate prefix'}},'spec-conflict','revise-spec'],
    [{...base,kind:'approval',evidence:'unavailable'},'approval-pending','obtain-approval'],
    [{...base,kind:'human-qa',evidence:'unavailable'},'qa-pending','defer-qa'],
    [{...base,purpose:'workflow'},'workflow-obligation','record-workflow'],
    [{...base,kind:'approval',evidence:'violated'},'failed','fix-work'],
  ];
  for (const [input,status,action] of cases) {
    const result=run(input);assert.equal(result.status,0,result.stderr);
    const got=JSON.parse(result.stdout);assert.equal(got.status,status);assert.equal(got.action,action);assert.equal(got.passed,status==='passed');
  }
});
test('invalid assessment and unsupported conflict claims fail closed', () => {
  for (const input of [{...base,evidence:'needs-human'},{...base,alignment:'conflict'},{...base,extra:true},{...base,kind:'human'},{...base,conflict:{requirement_ref:'DONE 2',scope_ref:'Scope 2'}}]) {
    assert.equal(run(input).status,2,JSON.stringify(input));
  }
});

test('prep and spec-review use the same conflict decision before attachment or round writes', t => {
  const root=mkdtempSync(join(tmpdir(),'faff-assessment-design-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
  const file=join(root,'assessment.json');
  writeFileSync(file,JSON.stringify([{...base,alignment:'conflict',evidence:'violated',conflict:{requirement_ref:'DONE 2',scope_ref:'Scope 2'}}]));
  const commands=[['prep','attach','--issue','EX-3','--spec',join(root,'not-attached.md'),'--mode','autonomous'],
    ['spec-review','round','--issue','EX-3','--dir',join(root,'review'),'--verdict-file',join(root,'not-read.json'),'--mode','autonomous','--occupant','single-pass']];
  for (const args of commands) {
    const result=spawnSync(process.execPath,[CLI,...args,'--assessment',file,'--json'],{encoding:'utf8'});
    assert.equal(result.status,1,result.stderr);
    const body=JSON.parse(result.stdout);assert.equal(body.action,'revise');assert.equal(body.assessments[0].status,'spec-conflict');
  }
  assert.equal(existsSync(join(root,'review')),false);
});

test('assessment facts cannot forge a pass, waive consent or invent source QA', () => {
  const row={passed:false,verified:'Actual observation',verifications:[]};
  assert.match(assessmentViolation({...row,passed:true,assessment:{...base,evidence:'violated'}}),/contradicts/);
  assert.match(assessmentViolation({...row,assessment:{...base,kind:'human-qa',evidence:'unavailable'}}),/source criterion/);
  assert.match(assessmentViolation({...row,assessment:{...base,evidence:'unavailable'},verifications:[{kind:'human'}]}),/human method/);
  assert.equal(assessmentViolation({...row,human_only:true,assessment:{...base,kind:'human-qa',evidence:'unavailable'}}),null);
  const result=run([{...base}, {...base,evidence:'invented'}]);
  assert.equal(result.status,2);assert.equal(result.stdout,'');
});
