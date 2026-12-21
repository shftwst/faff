import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, writeFileSync, mkdirSync, symlinkSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const file = new URL('../plugin/skills/faff/bin/lib/ac-tool-evidence.js', import.meta.url);
const api = existsSync(file) ? require(file.pathname) : {};
const issue = 'EX-1', builderSha = 'a'.repeat(64), acId = 'ex-1#ac-1', verified = 'Clicked Save and observed the confirmation message.';
function fixture(t) {
  const issueDir = mkdtempSync(join(tmpdir(), 'ac-tool-proof-'));
  t.after(() => rmSync(issueDir, { recursive: true, force: true }));
  writeFileSync(join(issueDir, 'browser.json'), '{"url":"http://localhost/","message":"Saved"}\n');
  const method = { kind: 'tool', tool: 'browser', artifact: 'browser.json', media_type: 'application/json' };
  return { issue, builderSha, acId, verified, method, issueDir };
}
function prepared(t) {
  const f = fixture(t), { entry, method } = api.prepareToolEvidence(f);
  const envelope = { schema_version: 1, issue, builder_sha256: builderSha, entries: [entry] };
  const checklist = { all_verified: true, criteria: [{ ac_id: acId, ac: 'The form saves.', human_only: true, passed: true, verified, verifications: [method] }] };
  return { f, entry, method, envelope, checklist };
}
test('tool proof retains exact artifact bytes with a content-bound immutable reference', t => {
  assert.equal(typeof api.prepareToolEvidence, 'function');
  const { f, entry, method, envelope, checklist } = prepared(t);
  assert.equal(Buffer.from(entry.artifact.base64, 'base64').toString(), '{"url":"http://localhost/","message":"Saved"}\n');
  assert.equal(entry.ac_id, acId);
  assert.equal(entry.observation, verified);
  assert.match(entry.digest, /^[a-f0-9]{64}$/);
  assert.deepEqual(method, { kind: 'tool', locator: 'ac-tool-evidence.json#' + entry.digest });
  assert.deepEqual(api.validateToolEvidence(checklist, envelope, issue, builderSha), []);
  writeFileSync(join(f.issueDir, 'ac-tool-evidence.json'), JSON.stringify(envelope));
  assert.deepEqual(api.readToolEvidenceForChecklist(f.issueDir, checklist, issue, builderSha), []);
});
for (const bad of ['escape', 'absolute', 'symlink-leaf', 'symlink-directory', 'empty', 'missing', 'directory', 'bad-json', 'wrong-image', 'mime', 'blank-observation']) {
  test('prepare refuses ' + bad + ' artifact proof', t => {
    const f = fixture(t);
    if (bad === 'escape') f.method.artifact = '../secret.txt';
    if (bad === 'absolute') f.method.artifact = join(f.issueDir, 'browser.json');
    if (bad === 'symlink-leaf') { symlinkSync('browser.json', join(f.issueDir, 'link')); f.method.artifact = 'link'; }
    if (bad === 'symlink-directory') { mkdirSync(join(f.issueDir, 'sub')); symlinkSync(f.issueDir, join(f.issueDir, 'sub', 'link')); f.method.artifact = 'sub/link/browser.json'; }
    if (bad === 'empty') writeFileSync(join(f.issueDir, 'browser.json'), '');
    if (bad === 'missing') f.method.artifact = 'absent';
    if (bad === 'directory') { mkdirSync(join(f.issueDir, 'directory')); f.method.artifact = 'directory'; }
    if (bad === 'bad-json') writeFileSync(join(f.issueDir, 'browser.json'), '{');
    if (bad === 'wrong-image') f.method.media_type = 'image/png';
    if (bad === 'mime') f.method.media_type = 'image/svg+xml';
    if (bad === 'blank-observation') f.verified = ' ';
    assert.throws(() => api.prepareToolEvidence(f));
  });
}
for (const bad of ['artifact-bytes', 'artifact-hash', 'entry-hash', 'noncanonical-base64', 'empty-bytes', 'wrong-ac', 'builder', 'issue', 'duplicate-entry', 'duplicate-reference', 'missing-envelope', 'missing-reference', 'observation', 'unchecked-tool']) {
  test('validation refuses ' + bad, t => {
    const { envelope, checklist, entry } = prepared(t);
    let supplied = envelope, expected = builderSha;
    if (bad === 'artifact-bytes') entry.artifact.base64 = Buffer.from('different').toString('base64');
    if (bad === 'artifact-hash') entry.artifact.sha256 = 'f'.repeat(64);
    if (bad === 'entry-hash') entry.digest = 'f'.repeat(64);
    if (bad === 'noncanonical-base64') entry.artifact.base64 += '\n';
    if (bad === 'empty-bytes') entry.artifact.base64 = '';
    if (bad === 'wrong-ac') entry.ac_id = 'ex-1#ac-2';
    if (bad === 'builder') expected = 'b'.repeat(64);
    if (bad === 'issue') envelope.issue = 'EX-2';
    if (bad === 'duplicate-entry') envelope.entries.push({ ...entry });
    if (bad === 'duplicate-reference') checklist.criteria[0].verifications.push({ ...checklist.criteria[0].verifications[0] });
    if (bad === 'missing-envelope') supplied = null;
    if (bad === 'missing-reference') checklist.criteria[0].verifications[0].locator = 'ac-tool-evidence.json#' + 'b'.repeat(64);
    if (bad === 'observation') checklist.criteria[0].verified = 'Unrelated observation';
    if (bad === 'unchecked-tool') { checklist.criteria[0].passed = false; checklist.all_verified = false; }
    assert.ok(api.validateToolEvidence(checklist, supplied, issue, expected).length > 0, bad);
  });
}
test('pending human rows retain their classification and need no invented tool or human proof', t => {
  const f = fixture(t);
  const checklist = { all_verified: false, criteria: [{ ac_id: acId, passed: false, human_only: true, verifications: [{ kind: 'human' }] }] };
  assert.deepEqual(api.validateToolEvidence(checklist, null, issue, builderSha), []);
  assert.deepEqual(api.readToolEvidenceForChecklist(f.issueDir, checklist, issue, builderSha), []);
});
test('fixed envelope symlinks fail closed', t => {
  const { f, envelope, checklist } = prepared(t);
  writeFileSync(join(f.issueDir, 'source.json'), JSON.stringify(envelope));
  symlinkSync('source.json', join(f.issueDir, 'ac-tool-evidence.json'));
  assert.ok(api.readToolEvidenceForChecklist(f.issueDir, checklist, issue, builderSha).length > 0);
});


test('vision PNG and interaction text retain their tool identity and original artifact bytes', t => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a7V8AAAAASUVORK5CYII=', 'base64');
  for (const [tool, media_type, bytes] of [['vision', 'image/png', png], ['interaction', 'text/plain', Buffer.from('Clicked Submit → Saved\n')]]) {
    const f = fixture(t);
    writeFileSync(join(f.issueDir, 'proof'), bytes);
    const result = api.prepareToolEvidence({ ...f, method: { kind: 'tool', tool, media_type, artifact: 'proof' } });
    assert.equal(result.entry.tool, tool);
    assert.deepEqual(Buffer.from(result.entry.artifact.base64, 'base64'), bytes);
    const envelope = { schema_version: 1, issue, builder_sha256: builderSha, entries: [result.entry] };
    const checklist = { all_verified: true, criteria: [{ ac_id: acId, passed: true, verified, verifications: [result.method] }] };
    assert.deepEqual(api.validateToolEvidence(checklist, envelope, issue, builderSha), []);
  }
});


test('demonstrated failure retains anchored tool proof and never becomes a human skip', t => {
  const f = fixture(t);
  const observed = 'Clicked Save and observed an error instead of confirmation.';
  const { entry, method } = api.prepareToolEvidence({ ...f, passed: false, verified: observed });
  assert.equal(entry.passed, false);
  const envelope = { schema_version: 1, issue, builder_sha256: builderSha, entries: [entry] };
  const checklist = { all_verified: false, criteria: [{ ac_id: acId, passed: false, human_only: true, verified: observed, verifications: [method] }] };
  assert.deepEqual(api.validateToolEvidence(checklist, envelope, issue, builderSha), []);
  const run = join(f.issueDir, 'run'); mkdirSync(join(run, issue), { recursive: true });
  writeFileSync(join(run, issue, 'ac-checklist.json'), JSON.stringify(checklist));
  writeFileSync(join(run, issue, 'ac-tool-evidence.json'), JSON.stringify(envelope));
  const { readAcComplete, readAcFloor } = require('../plugin/skills/faff/bin/lib/merge-gate-floor.js');
  assert.equal(readAcComplete(run, issue), false);
  assert.equal(readAcFloor(run, issue, { unattended: true, ids: [acId] }).complete, false);
  checklist.criteria[0].passed = true;
  assert.ok(api.validateToolEvidence(checklist, envelope, issue, builderSha).length > 0);
});

test('ordinary and zero-AC writes need no pre-existing evidence directory; tool rows still require proof', t => {
  const { f, checklist } = prepared(t);
  const missing = join(f.issueDir, 'not-created-yet');
  assert.deepEqual(api.readToolEvidenceForChecklist(missing, { all_verified: true }, issue, builderSha), []);
  assert.deepEqual(api.readToolEvidenceForChecklist(missing, { all_verified: true, criteria: [{ ac_id: acId, passed: true, verifications: [{ kind: 'command', locator: 'node check.js' }] }] }, issue, builderSha), []);
  assert.match(api.readToolEvidenceForChecklist(missing, checklist, issue, builderSha).join('; '), /missing/);
});

test('a present malformed envelope is refused even when no checklist row uses tools', t => {
  const f = fixture(t);
  writeFileSync(join(f.issueDir, 'ac-tool-evidence.json'), '{');
  assert.ok(api.readToolEvidenceForChecklist(f.issueDir, { all_verified: true }, issue, builderSha).length > 0);
});
