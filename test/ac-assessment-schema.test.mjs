import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateAgainstSchema } from '../plugin/skills/faff/contracts/validate-schema.mjs';
const schema = JSON.parse(readFileSync(new URL('../verification/evidence/v0.4/schema/ac-checklist.schema.json',import.meta.url)));
const doc = assessment => ({schema_version:1,all_verified:false,criteria:[{ac:'The literal grep returns no hits.',verified:'A hit is excluded by scope section 2.',passed:false,assessment}]});
test('assessment schema records explicit evidence and scope conflict independently of human QA', () => {
  const a={purpose:'delivery',kind:'machine',alignment:'conflict',evidence:'violated',conflict:{requirement_ref:'DONE 2',scope_ref:'Scope 2'}};
  assert.deepEqual(validateAgainstSchema(doc(a),schema),[]);
  for (const bad of [{...a,evidence:'human'},{...a,purpose:'unknown'},{...a,conflict:{scope_ref:'Scope 2'}},{...a,extra:true}]) {
    assert.ok(validateAgainstSchema(doc(bad),schema).length);
  }
});
test('assessment is optional for historical checklist documents', () => {
  const d=doc(undefined);delete d.criteria[0].assessment;
  assert.deepEqual(validateAgainstSchema(d,schema),[]);
});

test('conflict reference nonemptiness uses classifier-supported patterns with minLength-one semantics', () => {
  const a={purpose:'delivery',kind:'machine',alignment:'conflict',evidence:'violated',conflict:{requirement_ref:'DONE 2',scope_ref:'Scope 2'}};
  const fields=schema.properties.criteria.items.properties.assessment.properties.conflict.properties;
  for(const name of ['requirement_ref','scope_ref']) {
    assert.equal(Object.hasOwn(fields[name],'minLength'),false);
    for(const value of ['', ' ', '\n', 'Section 2']) {
      const candidate={...a,conflict:{...a.conflict,[name]:value}};
      assert.equal(validateAgainstSchema(doc(candidate),schema).length===0,value.length>0);
    }
  }
});
