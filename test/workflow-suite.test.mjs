import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

test('workflow suite runner rejects incomplete evidence and checks real process failures', () => {
  const cwd=fileURLToPath(new URL('..',import.meta.url));
  const result=spawnSync('python3',['-m','unittest','discover','-s','test/workflow-suite'],{cwd,encoding:'utf8',timeout:30000});
  assert.equal(result.status,0,result.stderr || result.error?.message);
  assert.match(result.stderr,/\bOK\b/);
});
