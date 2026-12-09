import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {validateAgainstSchema} from '../plugin/skills/faff/contracts/validate-schema.mjs';

const require=createRequire(import.meta.url);
const {validateEvidenceDocument,classifySchemaChange}=require('../plugin/skills/faff/bin/lib/evidence.js');
const root=new URL('../',import.meta.url);
const source='verification/evidence/v0.4/';
const json=path=>JSON.parse(readFileSync(new URL(path,root),'utf8'));
const schema=name=>json(source+'schema/'+name+'.schema.json');
const hash='a'.repeat(64);
const valid=()=>({schema_version:1,issue:'EX-3',run_id:'run-ex3',delivery_id:'first-slice',
  spec:{path:'records/specs/EX-3-first.md',sha256:hash,source_sha256:hash},plan_sha256:hash,
  approval:{reference:'tracker approval comment',source_comment_id:'comment-42',source_sha256:hash},
  included_ac_ids:['ex-3#ac-1'],deferred:[{ac_id:'ex-3#done:2',delivery_id:'follow-up',title:'Second delivery',reason:'Explicitly assigned to the next delivery'}]});
const rejects=value=>assert.ok(validateAgainstSchema(value,schema('delivery-scope')).length,JSON.stringify(value));

test('optional delivery scope is registered and read through the packaged evidence validator',()=>{
  assert.deepEqual(json(source+'anchor-manifest.json').files['delivery-scope.json'],{
    schema:'schema/delivery-scope.schema.json',format:'json',versioned_by:'field'});
  assert.deepEqual(validateAgainstSchema(valid(),schema('delivery-scope')),[]);
  assert.equal(validateEvidenceDocument('delivery-scope.json',valid()).ok,true);
  assert.equal(validateEvidenceDocument('delivery-scope.json',{...valid(),schema_version:2}).ok,false);
  const whole=valid();whole.deferred=[];
  assert.deepEqual(validateAgainstSchema(whole,schema('delivery-scope')),[]);
});

test('scope schema closes every nested object and requires all binding fields',()=>{
  for(const key of Object.keys(valid())){
    const doc=valid();delete doc[key];rejects(doc);
  }
  for(const path of [[],['spec'],['approval'],['deferred',0]]){
    const doc=valid();let object=doc;
    for(const key of path)object=object[key];
    object.unrecognised=true;rejects(doc);
  }
  for(const [path,key] of [[['spec'],'path'],[['spec'],'sha256'],[['spec'],'source_sha256'],[['approval'],'reference'],[['approval'],'source_comment_id'],[['approval'],'source_sha256'],[['deferred',0],'ac_id'],[['deferred',0],'delivery_id'],[['deferred',0],'title'],[['deferred',0],'reason']]){
    const doc=valid();let object=doc;
    for(const part of path)object=object[part];
    delete object[key];rejects(doc);
  }
});

test('delivery scope rejects malformed identity, paths, digests and empty claims',()=>{
  for(const issue of ['ex-3','EX-0','EX-3/other',''])rejects({...valid(),issue});
  for(const delivery_id of ['First','first_slice','first--slice','../first',''])rejects({...valid(),delivery_id});
  for(const included_ac_ids of [[],['EX-3#ac-1'],['ex-3#ac-0'],['ex-3'],['']])rejects({...valid(),included_ac_ids});
  for(const value of ['', ' ', '\n']){
    rejects({...valid(),run_id:value});
    for(const key of ['reference','source_comment_id']){
      const doc=valid();doc.approval[key]=value;rejects(doc);
    }
    for(const key of ['title','reason']){
      const doc=valid();doc.deferred[0][key]=value;rejects(doc);
    }
  }
  for(const path of ['', '/tmp/spec.md','C:/spec.md','C:\\spec.md','../spec.md','records/../spec.md','./spec.md','records/./spec.md','records//spec.md','records\\spec.md','records/']){
    const doc=valid();doc.spec.path=path;rejects(doc);
  }
  for(const path of [['plan_sha256'],['spec','sha256'],['spec','source_sha256'],['approval','source_sha256']]){
    for(const value of ['x'.repeat(64),'A'.repeat(64),'a'.repeat(63),'']){
      const doc=valid();let object=doc;
      for(const key of path.slice(0,-1))object=object[key];
      object[path.at(-1)]=value;rejects(doc);
    }
  }
});

test('included and deferred collections require typed entries and a nonempty included set',()=>{
  for(const deferred of [null,{},['ex-3#ac-2'],[{ac_id:'EX-3#ac-2',delivery_id:'later',title:'Later',reason:'Deferred'}]])rejects({...valid(),deferred});
  for(const included_ac_ids of [null,{},[3],[]])rejects({...valid(),included_ac_ids});
});

test('optional checklist, spec commit and custody bindings preserve legacy documents',()=>{
  const legacy={
    'ac-checklist':{schema_version:1,all_verified:true},
    'spec-commit':{issue:'EX-3',path:'records/specs/EX-3.md',committed_sha256:hash},
    'run-ledger':{schema_version:1,run_id:'run-ex3',evidence_persisted:[{issue:'EX-3',ac_sha256:'historical-digest'}]}
  };
  for(const [name,doc] of Object.entries(legacy)){
    const path=source+'schema/'+name+'.schema.json';
    const before=JSON.parse(execFileSync('git',['show','HEAD:'+path],{cwd:root,encoding:'utf8'}));
    const after=schema(name);
    assert.deepEqual(validateAgainstSchema(doc,before),[]);
    assert.deepEqual(validateAgainstSchema(doc,after),[]);
    // Existing assessment minLength keywords already fall outside the classifier
    // subset; this extension must introduce no additional rejection reasons.
    assert.deepEqual(classifySchemaChange(before,after).reasons,classifySchemaChange(before,before).reasons,name);
    const properties=name==='run-ledger'?after.properties.evidence_persisted.items.properties:after.properties;
    const keys=name==='run-ledger'?['delivery_scope_sha256','spec_commit_sha256']:['delivery_id','delivery_scope_sha256'];
    const empty={type:'object',additionalProperties:false,properties:{}};
    const extended={...empty,properties:Object.fromEntries(keys.map(key=>[key,properties[key]]))};
    assert.equal(classifySchemaChange(empty,extended).additive,true,name);
    const current=structuredClone(doc);
    const target=name==='run-ledger'?current.evidence_persisted[0]:current;
    target.delivery_scope_sha256=hash;
    if(name==='run-ledger')target.spec_commit_sha256=hash;
    else target.delivery_id='first-slice';
    assert.deepEqual(validateAgainstSchema(current,after),[],name);
    target.delivery_scope_sha256='bad-digest';
    assert.ok(validateAgainstSchema(current,after).length,name);
    target.delivery_scope_sha256=hash;
    if(name==='run-ledger')target.spec_commit_sha256='bad-digest';
    else target.delivery_id='Wrong-Slug';
    assert.ok(validateAgainstSchema(current,after).length,name);
  }
});
