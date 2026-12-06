import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const target = new URL('../plugin/skills/faff/bin/lib/spec-review-admission.js', import.meta.url);
const api = existsSync(target) ? require(target.pathname) : {};
const { collateSpecReviewRounds } = require('../plugin/skills/faff/bin/lib/evidence-collate.js');
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'spec-review-admission-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, '.faff', 'spec-review', 'EX-1');
  mkdirSync(dir, { recursive: true });
  const specPath = join(root, 'spec.md'), decisionPath = join(root, 'human-decision.json');
  writeFileSync(specPath, '# Exact spec\n\n## DONE\n- [ ] Actual task\n');
  const decision = { decision: 'accept', decided_by: 'linear:user-123', rationale: 'Product owner explicitly accepts the storage tradeoff.', decision_ref: 'linear:comment-456' };
  writeFileSync(decisionPath, JSON.stringify(decision));
  const round = { verdict: 'reject-approach', conformant: true, objections: [{ lens: 'architectural', severity: 'major', claim: 'Storage choice requires revision.' }] };
  writeFileSync(join(dir, 'round-1.json'), JSON.stringify(round));
  return { root, dir, specPath, decisionPath, mode: 'interactive', issue: 'EX-1', decision, round, file: join(dir, 'admission.json') };
}
const record = f => collateSpecReviewRounds(f.dir).record;
const read = f => api.readAdmission({ file: f.file, specPath: f.specPath, record: record(f), issue: f.issue });
test('human admission is explicit provenance bound to the exact spec and raw reviewer record', t => {
  assert.equal(typeof api.recordHumanAdmission, 'function');
  const f = fixture(t);
  const result = api.recordHumanAdmission(f);
  assert.equal(result.decision, 'accepted');
  assert.equal(result.source, 'human');
  assert.equal(result.issue, f.issue);
  assert.equal(result.decided_by, f.decision.decided_by);
  assert.equal(result.decision_ref, f.decision.decision_ref);
  assert.equal(result.rationale, f.decision.rationale);
  assert.equal(result.round, 1);
  assert.match(result.spec_sha256, /^[a-f0-9]{64}$/);
  assert.match(result.review_sha256, /^[a-f0-9]{64}$/);
  assert.deepEqual(read(f), result);
  assert.equal(statSync(f.file).mode & 0o777, 0o600);
  assert.equal(record(f).final_verdict, 'reject-approach');
});
for (const invalid of ['autonomous', 'explicit-run', 'ambient-run', 'run-layout', 'no-decision', 'inferred-risk', 'missing-actor', 'missing-ref', 'missing-reason']) {
  test('human admission refuses ' + invalid, t => {
    const f = fixture(t);
    const old = process.env.FAFF_RUN_DIR;
    t.after(() => old === undefined ? delete process.env.FAFF_RUN_DIR : process.env.FAFF_RUN_DIR = old);
    delete process.env.FAFF_RUN_DIR;
    const opts = { ...f };
    if (invalid === 'autonomous') opts.mode = 'autonomous';
    if (invalid === 'explicit-run') opts.runDir = join(f.root, 'unreadable-run');
    if (invalid === 'ambient-run') { process.env.FAFF_RUN_DIR = join(f.root, 'run'); opts.runDir = ''; }
    if (invalid === 'run-layout') { opts.dir = join(f.root, '.faff', 'runs', 'r1', f.issue, 'spec-review'); mkdirSync(opts.dir, { recursive: true }); }
    const input = { ...f.decision };
    if (invalid === 'no-decision') delete input.decision;
    if (invalid === 'inferred-risk') input.decision = 'accepted-risk';
    if (invalid === 'missing-actor') input.decided_by = ' ';
    if (invalid === 'missing-ref') input.decision_ref = '';
    if (invalid === 'missing-reason') input.rationale = '';
    writeFileSync(f.decisionPath, JSON.stringify(input));
    assert.throws(() => api.recordHumanAdmission(opts));
    assert.equal(existsSync(f.file), false);
  });
}
for (const drift of ['spec-newline', 'round-bytes', 'new-round', 'wrong-issue', 'caller-record', 'bad-admission']) {
  test('admission rejects ' + drift, t => {
    const f = fixture(t);
    api.recordHumanAdmission(f);
    if (drift === 'spec-newline') writeFileSync(f.specPath, readFileSync(f.specPath, 'utf8').trimEnd());
    if (drift === 'round-bytes') writeFileSync(join(f.dir, 'round-1.json'), JSON.stringify(f.round, null, 2));
    if (drift === 'new-round') writeFileSync(join(f.dir, 'round-2.json'), JSON.stringify(f.round));
    if (drift === 'wrong-issue') f.issue = 'EX-2';
    if (drift === 'bad-admission') { const value = JSON.parse(readFileSync(f.file)); value.decided_by = ''; writeFileSync(f.file, JSON.stringify(value)); }
    assert.throws(() => drift === 'caller-record' ? api.readAdmission({ file: f.file, specPath: f.specPath, record: { ...record(f), final_verdict: 'approve' }, issue: f.issue }) : read(f));
  });
}
test('ratified and accepted-risk markers alone never create admission provenance', t => {
  const f = fixture(t);
  writeFileSync(join(f.dir, 'ratified-1.json'), JSON.stringify({ round: 1, comment_id: 'repost', ts: new Date().toISOString() }));
  const before = { ...record(f), objections: record(f).objections.map(o => ({ ...o, disposition: 'accepted-risk' })) };
  assert.equal(api.readAdmission({ file: f.file, specPath: f.specPath, record: before, issue: f.issue }), null);
});


test('human metadata is redacted while raw review hashes remain bound to the unredacted records', t => {
  const f = fixture(t);
  const secret = 'test-secret-12345678';
  writeFileSync(join(f.root, '.faffrc.yaml'), 'andon:\n  token: ' + secret + '\n');
  const round = { ...f.round, objections: f.round.objections.map(o => ({ ...o, claim: 'Check ' + secret })) };
  writeFileSync(join(f.dir, 'round-1.json'), JSON.stringify(round));
  writeFileSync(f.decisionPath, JSON.stringify({ ...f.decision, rationale: 'Explicit rationale ' + secret }));
  const result = api.recordHumanAdmission(f);
  assert.equal(result.rationale, 'Explicit rationale [REDACTED]');
  assert.ok(!readFileSync(f.file, 'utf8').includes(secret));
  const redacted = collateSpecReviewRounds(f.dir, [secret]).record;
  assert.deepEqual(api.readAdmission({ file: f.file, dir: f.dir, specPath: f.specPath, record: redacted, issue: f.issue }), result);
  writeFileSync(join(f.dir, 'round-1.json'), JSON.stringify({ ...round, objections: [{ ...round.objections[0], claim: 'Check [REDACTED]' }] }));
  assert.throws(() => api.readAdmission({ file: f.file, dir: f.dir, specPath: f.specPath, record: redacted, issue: f.issue }), /stale/);
});

test('read admission refuses a sidecar copied outside its named canonical review directory', t => {
  const f = fixture(t);
  api.recordHumanAdmission(f);
  const wrong = join(f.root, 'admission.json');
  writeFileSync(wrong, readFileSync(f.file));
  assert.throws(() => api.readAdmission({ file: wrong, dir: f.dir, specPath: f.specPath, record: record(f), issue: f.issue }), /canonical/);
});
