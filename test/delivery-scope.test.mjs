import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {resolveDeliveryScope,validateDeliveryScope,readDeliveryPlan,extractDoneIds,extractDoneCriteria,hasDeliveryPlan}=require('../plugin/skills/faff/bin/lib/delivery-scope.js');
const {dodClassify}=require('../plugin/skills/faff/bin/lib/admissibility.js');
const sha=s=>createHash('sha256').update(s).digest('hex');
const plan=()=>({schema_version:1,issue:'EX-3',approval_ref:'tracker-comment:approval-1',deliveries:[
 {id:'first',title:'First increment',reason:'Deliver API first',ac_ids:['ex-3#ac-7'],depends_on:[]},
 {id:'second',title:'Second increment',reason:'Deliver UI next',ac_ids:['ex-3#done:2'],depends_on:['first']}
]});
const spec=(p=plan(),body='## DONE\n- [ ] [ac-7] API returns 200\n- [ ] needs-human: UI feels balanced')=>`# Example\n\n${body}\n\n\`\`\`faff-contract:delivery-plan\n${JSON.stringify(p)}\n\`\`\`\n\nspec-review: approve\n`;
const input=(text=spec())=>({specText:text,issue:'EX-3',deliveryId:'first',runId:'run-20261209-first',specPath:'docs/specs/example-design.md',sourceSha256:sha(text),approval:{reference:'tracker-comment:approval-1',source_comment_id:'approval-1',source_sha256:sha(text)}});
const copy=v=>JSON.parse(JSON.stringify(v));
const checklist=s=>({delivery_id:s.delivery_id,criteria:[{ac_id:'ex-3#ac-7',ac:'API returns 200',human_only:false,passed:true}]});

test('resolves source-derived partition, stable IDs, deferred ownership and exact builder hash',()=>{
 const text=spec(),{scope,plan:p,delivery}=resolveDeliveryScope(input(text));
 assert.equal(scope.schema_version,1);assert.equal(scope.issue,'EX-3');assert.equal(scope.run_id,'run-20261209-first');
 assert.equal(scope.delivery_id,'first');assert.equal(scope.spec.path,'docs/specs/example-design.md');assert.equal(scope.spec.sha256,sha(text));
 assert.deepEqual(scope.included_ac_ids,['ex-3#ac-7']);
 assert.deepEqual(scope.deferred,[{ac_id:'ex-3#done:2',delivery_id:'second',title:'Second increment',reason:'Deliver UI next'}]);
 assert.deepEqual(p,plan());assert.equal(delivery.id,'first');assert.deepEqual(readDeliveryPlan(text,'EX-3'),plan());
 assert.deepEqual(validateDeliveryScope(scope,text,checklist(scope)),[]);
 const negative=checklist(scope);negative.criteria[0].passed=false;assert.deepEqual(validateDeliveryScope(scope,text,negative),[],'coverage validation never grants verification');
});
test('DONE extraction matches existing classification, including malformed authored IDs and fences',()=>{
 for(const body of [
  '## 8. DONE\n- [ ] [ac-7] First\n- [x] Second',
  '### DONE\n- [ ] [ac-1] One\n- [ ] [ac-1] Duplicate\n- [ ] [AC-2] Near miss',
  '```md\n## DONE\n- [ ] Ignore\n```\n## 8. DONE\n- [ ] A\n### Details\n* [X] needs-human: B\n```md\n- [ ] Ignore\n```\n## Other\n- [ ] Ignore',
  '## DONE\n- [ ] needs-human:\n- [ ] holdout: Literal\n- [ ] [ac-4] needs-human: Check visual balance'
 ]){
  const text='# Spec\n'+body;
  const expected=dodClassify(text,{issue:'EX-3'}).criteria.filter(r=>r.source==='done').map(r=>({ac_id:r.ac_id,text:r.text,human_only:r.human_only}));
  assert.deepEqual(extractDoneCriteria(text,'EX-3'),expected);
  assert.deepEqual(extractDoneIds(text,'EX-3'),expected.map(r=>r.ac_id));
 }
});
test('plan ownership must be nonempty, disjoint, exhaustive and canonical',()=>{
 const mutations=[p=>p.deliveries.pop(),p=>p.deliveries[1].ac_ids=[],p=>p.deliveries[1].ac_ids=['ex-3#ac-7'],p=>p.deliveries[1].ac_ids.push('ex-3#ac-90'),p=>p.deliveries[0].ac_ids=['EX-3#ac-7'],p=>p.deliveries[0].ac_ids=['other-3#ac-7'],p=>p.deliveries[0].ac_ids.push('ex-3#ac-7'),p=>p.deliveries[0].title=' ',p=>p.deliveries[0].reason='',p=>p.issue='EX-4',p=>p.extra=true,p=>p.deliveries[0].extra=true];
 for(const mutate of mutations){const p=plan();mutate(p);assert.throws(()=>resolveDeliveryScope(input(spec(p))));}
});
test('delivery dependency graph refuses unknown/self/duplicate edges and cycles',()=>{
 for(const deps of [['absent'],['first'],['second','second'],['second']]){
  const p=plan();p.deliveries[0].depends_on=deps;assert.throws(()=>resolveDeliveryScope(input(spec(p))));
 }
 const p=plan();p.deliveries[1].id='first';assert.throws(()=>resolveDeliveryScope(input(spec(p))));
});
test('requires exactly one top-level plan fence and an unfenced approved source marker',()=>{
 const good=spec();
 for(const text of [good.replace('faff-contract:delivery-plan','json'),good+'\n'+good,good.replace('spec-review: approve','spec-review: revise'),good.replace('spec-review: approve','```md\nspec-review: approve\n```'),good.replace('spec-review: approve','spec-review: approve\nspec-review: revise'),good.replace('spec-review: approve',''),good.replace('```faff-contract:delivery-plan','```md\n```faff-contract:delivery-plan')])assert.throws(()=>resolveDeliveryScope(input(text)));
});
test('approval reference and confirmed-source binding are explicit, not inferred from plan approval words',()=>{
 for(const mutate of [i=>i.approval.reference='other',i=>i.approval.source_comment_id='',i=>i.approval.source_sha256='a'.repeat(64),i=>i.sourceSha256='bad',i=>i.deliveryId='missing',i=>i.issue='ex-3',i=>i.runId='../run',i=>i.specPath='../spec.md',i=>i.specPath='/tmp/spec.md',i=>i.specPath='docs\\spec.md']){
  const i=input();mutate(i);assert.throws(()=>resolveDeliveryScope(i));
 }
 const i=input();i.sourceSha256='b'.repeat(64);i.approval.source_sha256=i.sourceSha256;
 assert.equal(resolveDeliveryScope(i).scope.spec.source_sha256,i.sourceSha256,'full captured source may differ from builder bytes');
});
test('receipt validation rejects stale specs, forged identity, fields, partition, plan digest and approval',()=>{
 const text=spec(),{scope}=resolveDeliveryScope(input(text));
 for(const mutate of [s=>s.schema_version=2,s=>s.extra=true,s=>s.issue='EX-4',s=>s.run_id='../bad',s=>s.delivery_id='second',s=>s.spec.sha256='a'.repeat(64),s=>s.spec.source_sha256='c'.repeat(64),s=>s.plan_sha256='b'.repeat(64),s=>s.included_ac_ids=[],s=>s.deferred[0].reason='different',s=>s.approval.reference='other',s=>s.approval.source_comment_id='',s=>s.spec.path='../escape']){
  const s=copy(scope);mutate(s);assert.ok(validateDeliveryScope(s,text).length,JSON.stringify(s));
 }
 assert.ok(validateDeliveryScope(scope,text.replace('API returns 200','API returns 201')).length);
});
test('checklist is exact to selected source IDs, source text and source human flag',()=>{
 const text=spec(),{scope}=resolveDeliveryScope(input(text));
 const mutations=[d=>d.delivery_id='second',d=>delete d.delivery_id,d=>d.criteria=[],d=>d.criteria.push(copy(d.criteria[0])),d=>d.criteria[0].ac_id='ex-3#done:2',d=>d.criteria[0].ac='Different requirement',d=>d.criteria[0].human_only=true,d=>delete d.criteria[0].human_only];
 for(const mutate of mutations){const d=checklist(scope);mutate(d);assert.ok(validateDeliveryScope(scope,text,d).length);}
 const second=resolveDeliveryScope({...input(text),deliveryId:'second'}).scope;
 assert.deepEqual(validateDeliveryScope(second,text,{delivery_id:'second',criteria:[{ac_id:'ex-3#done:2',ac:'UI feels balanced',human_only:true,passed:false}]}),[]);
 assert.ok(validateDeliveryScope(scope,text,null).length);
});
test('plan digest is canonical across JSON object key order but preserves plan content',()=>{
 const a=plan(), b={deliveries:a.deliveries,approval_ref:a.approval_ref,issue:a.issue,schema_version:1};
 const sa=resolveDeliveryScope(input(spec(a))).scope,sb=resolveDeliveryScope(input(spec(b))).scope;
 assert.equal(sa.plan_sha256,sb.plan_sha256);assert.notEqual(sa.spec.sha256,sb.spec.sha256);
});


test('plan detection ignores mentions and nested examples, but retains malformed actual fences',()=>{
 assert.equal(hasDeliveryPlan('Document the `faff-contract:delivery-plan` syntax.'),false);
 assert.equal(hasDeliveryPlan('````md\n```faff-contract:delivery-plan\n{}\n```\n````'),false);
 assert.equal(hasDeliveryPlan('```faff-contract:delivery-plan\n{bad json}\n```'),true);
 assert.equal(hasDeliveryPlan('```faff-contract:delivery-plan\n'),true);
});
