import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {execFileSync,spawnSync} from 'node:child_process';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync,existsSync,symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve,basename} from 'node:path';
import {fileURLToPath} from 'node:url';

const require=createRequire(import.meta.url);
const ROOT=resolve(fileURLToPath(new URL('..',import.meta.url)));
const lib=name=>require(join(ROOT,'plugin/skills/faff/bin/lib',name+'.js'));
const CLI=join(ROOT,'plugin/skills/faff/bin/faff');
const {readDeliveryScopeAgainstSpec}=lib('delivery-scope-reader');
const {resolveDeliveryScope,extractDoneCriteria}=lib('delivery-scope');
const {readAcFloor}=lib('merge-gate-floor');
const {emitGenesisRunStart}=lib('events');
const ISSUE='EX-3';
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const read=path=>JSON.parse(readFileSync(path,'utf8'));
const write=(path,value)=>writeFileSync(path,JSON.stringify(value,null,2)+'\n');
const copy=value=>structuredClone(value);
const git=(cwd,...args)=>execFileSync('git',['-C',cwd,...args],{encoding:'utf8'}).trim();
const plan=()=>({schema_version:1,issue:ISSUE,approval_ref:'tracker-comment:approval-1',deliveries:[
  {id:'first',title:'First command',reason:'Deliver the first verified command',ac_ids:['ex-3#ac-1'],depends_on:[]},
  {id:'second',title:'Later command',reason:'Deliver the remaining command separately',ac_ids:['ex-3#ac-2'],depends_on:['first']}
]});
const source=()=>`# Command delivery\n\n## WHY\nDeliver two independently checked commands.\n\n## DONE\n- [ ] [ac-1] The first command exits zero.\n- [ ] [ac-2] The later command prints READY.\n\n## Delivery partition\n\n\`\`\`faff-contract:delivery-plan\n${JSON.stringify(plan())}\n\`\`\`\n\nspec-review: approve\n`;

function cli(f,args,input){
  return spawnSync(process.execPath,[CLI,...args],{cwd:f.repo,encoding:'utf8',input,env:{...process.env,GIT_CONFIG_COUNT:'1',GIT_CONFIG_KEY_0:'commit.gpgSign',GIT_CONFIG_VALUE_0:'false'}});
}
function success(result){assert.equal(result.status,0,result.stderr+result.stdout);return JSON.parse(result.stdout);}
function fixture(t){
  const root=mkdtempSync(join(tmpdir(),'faff-delivery-reader-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
  const repo=join(root,'repo');mkdirSync(repo);
  git(repo,'init','-q','-b','feature-ex-3-delivery-first');
  for(const [key,value] of [['user.name','Fixture'],['user.email','fixture@example.invalid'],['commit.gpgSign','false'],['core.hooksPath','/dev/null']])git(repo,'config',key,value);
  mkdirSync(join(repo,'docs/specs'),{recursive:true});writeFileSync(join(repo,'docs/specs/.gitkeep'),'');
  writeFileSync(join(repo,'.gitignore'),'/.faff/\n');
  git(repo,'add','.');git(repo,'commit','-qm','Seed fixture');
  mkdirSync(join(repo,'.faff/prep'),{recursive:true});
  writeFileSync(join(repo,'.faff/config.yaml'),'tracking:\n  tracker: linear\n  spec_docs_path: docs/specs/\n');
  const text=source(),spec=join(root,'captured-spec.md'),sourceHash=hash(text);
  writeFileSync(spec,text);writeFileSync(join(repo,'.faff/prep',ISSUE+'.confirmed.md'),text);
  write(join(repo,'.faff/prep',ISSUE+'.json'),{attached:true,confirmed_source:true,spec_sha256:sourceHash,comment_id:'approval-1'});
  const runDir=join(repo,'.faff/runs/run-reader-first'),issueDir=join(runDir,ISSUE);
  const f={root,repo,spec,runDir,issueDir,text};
  const committed=success(cli(f,['spec','commit','--issue',ISSUE,'--title','Command delivery','--spec',spec,'--worktree',repo,'--run-dir',runDir,'--prep-root',repo,'--delivery','first','--json']));
  assert.equal(committed.token,'committed');
  const recordPath=join(issueDir,'spec-commit.json'),scopePath=join(issueDir,'delivery-scope.json'),checklistPath=join(issueDir,'ac-checklist.json');
  const record=read(recordPath),scope=read(scopePath);
  assert.deepEqual(scope,resolveDeliveryScope({specText:text,issue:ISSUE,deliveryId:'first',runId:basename(runDir),specPath:record.path,sourceSha256:sourceHash,approval:{reference:plan().approval_ref,source_comment_id:'approval-1',source_sha256:sourceHash}}).scope);
  const verified=success(cli(f,['spec','verify','--issue',ISSUE,'--spec',spec,'--worktree',repo,'--run-dir',runDir,'--delivery','first','--criteria','--json']));
  assert.deepEqual(verified.criteria.map(row=>row.ac_id),['ex-3#ac-1']);
  assert.equal(spawnSync(process.execPath,['-e','process.exit(0)']).status,0);
  const grades=verified.criteria.map(row=>({ac_id:row.ac_id,passed:true,verified:'First command exited zero',verifications:[{kind:'command',locator:'node -e "process.exit(0)"'}]}));
  const graded=cli(f,['graft','record-criteria','--issue',ISSUE,'--spec',spec,'--worktree',repo,'--run-dir',runDir,'--delivery','first','--builder-sha',verified.builder_sha256],JSON.stringify(grades));
  assert.equal(graded.status,0,graded.stderr+graded.stdout);
  const checklist=read(checklistPath),context={cwd:repo,headSha:git(repo,'rev-parse','HEAD')};
  Object.assign(f,{recordPath,scopePath,checklistPath,record,scope,checklist,context});
  return f;
}
function restore(f){write(f.recordPath,f.record);write(f.scopePath,f.scope);write(f.checklistPath,f.checklist);}
function problems(f,doc=read(f.checklistPath),context=f.context){return readDeliveryScopeAgainstSpec(f.issueDir,doc,ISSUE,context);}
function blocked(f,label){assert.ok(problems(f).length,label);assert.equal(readAcFloor(f.runDir,ISSUE,null,f.context).complete,false,label);}
function changedScope(f,change){
  const scope=copy(f.scope);change(scope);write(f.scopePath,scope);
  const digest=hash(readFileSync(f.scopePath));
  write(f.recordPath,{...f.record,delivery_scope_sha256:digest});
  write(f.checklistPath,{...f.checklist,delivery_scope_sha256:digest});
}

test('real spec commit, resolver and command-only grading make the current subset complete',t=>{
  const f=fixture(t);
  assert.deepEqual(problems(f),[]);
  assert.deepEqual(readAcFloor(f.runDir,ISSUE,null,f.context),{complete:true,called_out:[]});
  assert.equal(f.checklist.criteria.length,1);assert.equal(f.checklist.all_verified,true);
  assert.deepEqual(f.scope.deferred.map(row=>row.ac_id),['ex-3#ac-2']);
  assert.equal(existsSync(join(f.issueDir,'ac-tool-evidence.json')),false);
});

test('implicit Git context resolves committed paths from the nested issue directory',t=>{
  const f=fixture(t);
  assert.deepEqual(readDeliveryScopeAgainstSpec(f.issueDir,f.checklist,ISSUE),[]);
  assert.equal(readAcFloor(f.runDir,ISSUE,null).complete,true);
});

test('selected checklist must include exactly the source criteria without rewriting text or human flags',t=>{
  const f=fixture(t),deferred=extractDoneCriteria(f.text,ISSUE)[1];
  for(const change of [
    doc=>doc.criteria=[],
    doc=>doc.criteria.push({ac_id:deferred.ac_id,ac:deferred.text,human_only:false,passed:true,verified:'Not in this delivery',verifications:[{kind:'command',locator:'true'}]}),
    doc=>doc.criteria.push(copy(doc.criteria[0])),
    doc=>doc.criteria[0].ac='The first command may exit nonzero.',
    doc=>doc.criteria[0].human_only=true,
    doc=>delete doc.criteria[0].human_only,
    doc=>doc.delivery_id='second'
  ]){
    const doc=copy(f.checklist);change(doc);write(f.checklistPath,doc);blocked(f,change.toString());restore(f);
  }
});

test('raw scope digest and mandatory receipt files are checked before the passing floor fast path',t=>{
  const f=fixture(t);
  writeFileSync(f.scopePath,readFileSync(f.scopePath,'utf8')+' ');blocked(f,'changed raw bytes');restore(f);
  rmSync(f.scopePath);blocked(f,'missing scope receipt');restore(f);
  rmSync(f.recordPath);blocked(f,'missing spec custody');restore(f);
  const doc=copy(f.checklist);delete doc.delivery_id;write(f.checklistPath,doc);blocked(f,'missing delivery binding');
});

test('rebound receipt mutations cannot alter source partition, plan or approval bindings',t=>{
  const f=fixture(t);
  for(const change of [
    scope=>scope.plan_sha256='a'.repeat(64),
    scope=>scope.included_ac_ids=[],
    scope=>scope.included_ac_ids.push(scope.included_ac_ids[0]),
    scope=>scope.deferred[0].ac_id='ex-3#ac-1',
    scope=>scope.deferred[0].reason='A different deferral',
    scope=>scope.approval.reference='tracker-comment:not-approved',
    scope=>scope.approval.source_sha256='b'.repeat(64),
    scope=>scope.spec.source_sha256='c'.repeat(64)
  ]){
    changedScope(f,change);blocked(f,change.toString());restore(f);
  }
});

test('issue, run, delivery and spec custody identify the observed delivery',t=>{
  const f=fixture(t);
  for(const change of [scope=>scope.issue='EX-4',scope=>scope.run_id='run-other',scope=>scope.delivery_id='second',scope=>scope.spec.path='../spec.md',scope=>scope.spec.sha256='d'.repeat(64)]){
    changedScope(f,change);blocked(f,change.toString());restore(f);
  }
  const record=copy(f.record);record.delivery_id='second';write(f.recordPath,record);blocked(f,'changed spec-commit identity');restore(f);
  assert.ok(problems(f,f.checklist,{...f.context,headSha:'main'}).length,'unresolved observed refs are refused');
});

test('spec verification reads the pinned Git blob instead of current working bytes',t=>{
  const f=fixture(t),path=join(f.repo,f.record.path);
  writeFileSync(path,f.text.replace('The first command exits zero.','The first command exits nonzero.'));
  assert.deepEqual(problems(f),[],'uncommitted bytes do not replace the observed head');
  git(f.repo,'add',f.record.path);git(f.repo,'commit','-qm','Change committed acceptance');
  assert.deepEqual(problems(f),[],'an explicitly observed earlier commit remains immutable');
  const current={cwd:f.repo,headSha:git(f.repo,'rev-parse','HEAD')};
  assert.ok(problems(f,f.checklist,current).length,'a new head cannot use the old spec digest');
  assert.equal(readAcFloor(f.runDir,ISSUE,null,current).complete,false);
});

test('stripping every scope marker cannot turn a committed split plan into whole-issue completion',t=>{
  const f=fixture(t),doc=copy(f.checklist),record=copy(f.record);
  delete doc.delivery_id;delete doc.delivery_scope_sha256;
  delete record.delivery_id;delete record.delivery_scope_sha256;
  write(f.checklistPath,doc);write(f.recordPath,record);rmSync(f.scopePath);
  assert.match(problems(f).join(';'),/committed split plan requires delivery scope/);
  assert.match(readDeliveryScopeAgainstSpec(f.issueDir,doc,ISSUE).join(';'),/committed split plan requires delivery scope/);
  assert.equal(readAcFloor(f.runDir,ISSUE,null,f.context).complete,false);
});

test('scope and custody symlinks are refused',t=>{
  const f=fixture(t);
  for(const path of [f.scopePath,f.recordPath]){
    const real=join(f.root,'outside-'+basename(path));writeFileSync(real,readFileSync(path));
    rmSync(path);symlinkSync(real,path);blocked(f,'symlink '+basename(path));
    rmSync(path);restore(f);
  }
});

test('events anchor copies scoped command evidence and validates it against the committed feature spec',t=>{
  const f=fixture(t);emitGenesisRunStart(f.runDir,{level:'L2'});
  write(join(f.issueDir,'review-verdict.json'),{schema_version:1,signal:'pass',rounds_total:1,round_history:'terminal-only',findings:[]});
  const dest=join(f.repo,'.faff/anchors',basename(f.runDir),ISSUE);
  const minted=cli(f,['events','anchor','--run-dir',f.runDir,'--issue',ISSUE,'--dest',dest]);
  const diagnostic=minted.status===0?'':cli(f,['events','anchor','--run-dir',f.runDir,'--issue',ISSUE,'--dest',dest,'--check','--json']);
  assert.equal(minted.status,0,minted.stderr+minted.stdout+(diagnostic.stdout || '')+(diagnostic.stderr || ''));
  for(const file of ['delivery-scope.json','spec-commit.json','ac-checklist.json'])assert.deepEqual(readFileSync(join(dest,file)),readFileSync(join(f.issueDir,file)),file);
  const doc=read(join(dest,'ac-checklist.json'));
  assert.deepEqual(readDeliveryScopeAgainstSpec(dest,doc,ISSUE,f.context),[]);
  assert.deepEqual(readDeliveryScopeAgainstSpec(dest,doc,ISSUE),[]);
  assert.deepEqual(readAcFloor(dest,'.',null,f.context),{complete:true,called_out:[]});
  assert.deepEqual(readAcFloor(join(f.repo,'.faff/anchors',basename(f.runDir)),ISSUE,null,f.context),{complete:true,called_out:[]});
});
