import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const require = createRequire(import.meta.url);
const { dodClassify, admissibleVerdict } = require('../plugin/skills/faff/bin/lib/admissibility.js');
const { readAcFloor } = require('../plugin/skills/faff/bin/lib/merge-gate-floor.js');

test('reported PR facts, entry conditions and approvals have distinct verification stages', () => {
  const rows = [
    ['The PR description records the schema-diff commands, pg_dump version, full source SHA, both dumps line counts and an empty baseline diff.', 'pr-content'],
    ['The PR description lists the five literal changes and the applicable reviewed-not-tested rules.', 'pr-content'],
    ['The PR description cites the product owner who already approved the exact boundary edit.', 'pr-content'],
    ['Before the branch started, EX-2 blocks EX-3 and EX-2 was merged to main.', 'entry'],
    ['The PR must describe the API changes.', 'pr-content'],
    ['Before starting the branch, the dependency must be merged.', 'entry'],
    ['needs-human: Legal sign-off is required before merge.', 'approval'],
    ['needs-human: approval: The designated maintainer permits this boundary edit.', 'approval'],
    ['needs-human: the product owner confirms the boundary edit when approving.', 'approval'],
    ['needs-human: Checkout controls are usable on a mobile viewport.', 'build'],
    ['needs-human: The operator confirms the checkout looks right on mobile.', 'build'],
    ['The API returns 200.', 'build'],
  ];
  for (const [text, expected] of rows) {
    const row = dodClassify(`# Example\n\n## DONE\n- [ ] ${text}\n`, { issue: 'EX-3' }).criteria[0];
    assert.equal(row.verification_stage, expected, text);
  }
});

test('an unattended human-only receipt cannot waive explicit approval or checkable PR facts', t => {
  const root = mkdtempSync(join(tmpdir(), 'faff-ac-policy-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'EX-3'));
  const human = { unattended: true, ids: ['ex-3#done:2'] };
  const checked = { ac_id: 'ex-3#done:1', ac: 'Tests pass', passed: true, human_only: false, verifications: [{kind:'command',locator:'npm test'}] };
  const grade = text => {
    writeFileSync(join(root, 'EX-3/ac-checklist.json'), JSON.stringify({schema_version:1, all_verified:false,
      criteria:[checked,{ac_id:'ex-3#done:2',ac:text,passed:false,human_only:true,verifications:[{kind:'human'}]}]}));
    return readAcFloor(root, 'EX-3', human);
  };
  assert.equal(grade('The product owner confirms the boundary edit when approving.').complete, false);
  assert.equal(grade('The PR description records the full commit SHA and dump line counts.').complete, false);
  assert.equal(grade('Before the branch started, EX-2 was merged to main.').complete, false);
  assert.equal(grade('The PR must describe the API changes.').complete, false);
  assert.equal(grade('Before starting the branch, the dependency must be merged.').complete, false);
  assert.equal(grade('Legal sign-off is required before merge.').complete, false);
  assert.equal(grade('The checkout looks right on a mobile viewport.').complete, true, 'genuine later QA remains supported');
  assert.equal(grade('The operator confirms the checkout looks right on mobile.').complete, true);
});

test('prep asks for repair instead of silently stripping a false human marker or mixed approval', () => {
  for (const text of [
    'needs-human: The PR description records the dump commands and full commit SHA.',
    'needs-human: Before starting the branch, the dependency must be merged.',
    'The PR description lists the changes. needs-human: the product owner confirms the boundary edit when approving.',
  ]) {
    const result = admissibleVerdict(`# Example\n\n## DONE\n- [ ] ${text}\n`, true);
    assert.equal(result.checks.find(check => check.id === 'R2f.verification-boundary').pass, false, text);
  }
});
