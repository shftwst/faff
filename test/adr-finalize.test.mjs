import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, chmodSync, renameSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { defaultDeps, runPrOpen } = require('../plugin/skills/faff/bin/lib/pr-open.js');

const BIN = fileURLToPath(new URL('../plugin/skills/faff/bin/faff', import.meta.url));
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'faff-adr-finalize-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  function git(...args) {
    const r = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr + r.stdout);
    return r.stdout.trim();
  }
  function adr(...args) { return spawnSync(process.execPath, [BIN, 'adr', ...args], { cwd: root, encoding: 'utf8' }); }
  function record(n, { status = 'Proposed', issue = 'EX-1', marked = true } = {}) {
    const file = `docs/adr/${n}-decision.md`;
    writeFileSync(join(root, file), `# ADR ${n} - Decision\n\n- **Status:** ${status}\n- **Date:** 2026-12-06\n- **Issue:** ${issue}\n${marked ? '- **Acceptance:** Implementation merge\n' : ''}\n## Context\nA need.\n\n## Decision\nUse a queue.\n\n## Consequences\nRetry work.\n`);
    return file;
  }
  git('init', '-b', 'main');
  git('config', 'user.name', 'Test Operator'); git('config', 'user.email', 'operator@example.test');
  git('config', 'commit.gpgSign', 'false');
  mkdirSync(join(root, 'docs/adr'), { recursive: true });
  writeFileSync(join(root, 'README'), 'base\n');
  git('add', '.'); git('commit', '-m', 'Base');
  return { root, git, adr, record };
}
test('implementation ADR is committed before review, human merge makes it governing', t => {
  const f = fixture(t);
  f.git('checkout', '-b', 'feature');
  const file = f.record('0001');
  f.git('add', '.'); f.git('commit', '-m', 'Implement queue');
  const before = f.git('rev-parse', 'HEAD');
  const check = f.adr('finalize', '--base', 'main', '--issue', 'EX-1', '--check');
  assert.equal(check.status, 1, check.stderr);
  assert.equal(f.git('rev-parse', 'HEAD'), before);
  const r = f.adr('finalize', '--base', 'main', '--issue', 'EX-1');
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(readFileSync(join(f.root, file), 'utf8'), /Status:\*\* Accepted/);
  assert.match(f.git('log', '-1', '--format=%B'), /Signed-off-by: Test Operator <operator@example.test>/);
  assert.equal(f.adr('validate').status, 0);
  const accepted = f.git('rev-parse', 'HEAD');
  assert.equal(f.adr('finalize', '--base', 'main', '--issue', 'EX-1').status, 0);
  assert.equal(f.git('rev-parse', 'HEAD'), accepted, 'replay makes no extra commit');
  const pending = JSON.parse(f.adr('live-decisions', '--base', 'main').stdout)[0];
  assert.equal(pending.recorded_status, 'Accepted');
  assert.equal(pending.effective_status, 'Pending merge');
  f.git('checkout', 'main'); f.git('merge', '--ff-only', 'feature');
  const merged = JSON.parse(f.adr('live-decisions', '--base', 'main').stdout)[0];
  assert.equal(merged.effective_status, 'Accepted');
  assert.equal(merged.acceptance_basis.kind, 'target-ref');
});
test('only new marked records for this issue change, standalone and historical proposals remain', t => {
  const f = fixture(t);
  const old = f.record('0001');
  f.git('add', '.'); f.git('commit', '-m', 'Historical proposal');
  f.git('checkout', '-b', 'feature');
  const ordinary = f.record('0002', { marked: false });
  const peer = f.record('0003', { issue: 'EX-2' });
  const rejected = f.record('0004', { status: 'Rejected' });
  const selected = f.record('0005');
  f.git('add', '.'); f.git('commit', '-m', 'Implementation');
  const r = f.adr('finalize', '--base', 'main', '--issue', 'EX-1');
  assert.equal(r.status, 0, r.stderr + r.stdout);
  for (const file of [old, ordinary, peer]) assert.match(readFileSync(join(f.root, file), 'utf8'), /Status:\*\* Proposed/);
  assert.match(readFileSync(join(f.root, rejected), 'utf8'), /Status:\*\* Rejected/);
  assert.match(readFileSync(join(f.root, selected), 'utf8'), /Status:\*\* Accepted/);
  assert.deepEqual(f.git('diff-tree', '--no-commit-id', '--name-only', '-r', 'HEAD').split('\n'), [selected]);
});
test('dirty work and unresolved bases refuse before changing status', t => {
  const f = fixture(t); f.git('checkout', '-b', 'feature');
  const file = f.record('0001'); f.git('add', '.'); f.git('commit', '-m', 'Implementation');
  const before = f.git('rev-parse', 'HEAD');
  writeFileSync(join(f.root, 'README'), 'unrelated change\n'); f.git('add', 'README');
  assert.equal(f.adr('finalize', '--base', 'main', '--issue', 'EX-1').status, 2);
  assert.match(readFileSync(join(f.root, file), 'utf8'), /Status:\*\* Proposed/);
  f.git('reset', '--hard', 'HEAD');
  assert.equal(f.adr('finalize', '--base', 'missing', '--issue', 'EX-1').status, 2);
  assert.equal(f.git('rev-parse', 'HEAD'), before);
});

test('PR opening uses the real readiness guard, in attended and unattended runs', t => {
  for (const unattended of [false, true]) {
    const f = fixture(t); f.git('checkout', '-b', 'feature');
    f.record('0001'); f.git('add', '.'); f.git('commit', '-m', 'Implementation');
    f.git('remote', 'add', 'origin', 'https://example.invalid/project.git');
    const draft = join(f.root, 'draft.md'); writeFileSync(draft, 'Implementation');
    const deps = defaultDeps(f.root);
    deps.readReviewVerdict = () => 'pass';
    deps.unattendedFor = () => unattended;
    let external = 0;
    deps.faff = () => { external++; throw new Error('external operation must not run'); };
    deps.gh = () => { external++; throw new Error('forge must not run'); };
    const r = runPrOpen({runDir: '/unused', issue: 'EX-1', base: 'main', title: 'Implementation', bodyFile: draft, specReviewEvidence: null}, deps);
    assert.equal(r.cause, 'adr-finalization-required');
    assert.equal(external, 0);
  }
});

test('uncommitted edits cannot hide a pending marker or invent an Accepted head', t => {
  const f = fixture(t); f.git('checkout', '-b', 'feature');
  const file = f.record('0001'); f.git('add', '.'); f.git('commit', '-m', 'Implementation');
  const full = join(f.root, file); const before = readFileSync(full, 'utf8');
  for (const body of [before.replace('Proposed', 'Accepted'), before.replace('- **Acceptance:** Implementation merge\n', '')]) {
    writeFileSync(full, body);
    const r = f.adr('finalize', '--base', 'main', '--issue', 'EX-1', '--check');
    assert.equal(r.status, 2, r.stdout);
  }
});

test('reader retains proposals as pending and omits terminal historical decisions', t => {
  const f = fixture(t);
  f.record('0001'); f.record('0002', { status: 'Rejected' }); f.record('0003', { status: 'Deprecated' });
  const r = f.adr('live-decisions', '--base', 'main');
  assert.equal(r.status, 0, r.stderr);
  const rows = JSON.parse(r.stdout);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, 'Proposed');
  assert.equal(rows[0].recorded_status, 'Proposed');
  assert.equal(rows[0].effective_status, 'Proposed');
  assert.equal(f.adr('live-decisions', '--base', 'missing').status, 2);
});

test('target decision continues to govern until a supersession or body edit merges', t => {
  const f = fixture(t);
  const file = f.record('0001', { status: 'Accepted' });
  f.git('add', '.'); f.git('commit', '-m', 'Approve original decision');
  f.git('checkout', '-b', 'feature');
  const full = join(f.root, file); const original = readFileSync(full, 'utf8');
  writeFileSync(full, original.replace('Use a queue.', 'Use direct calls.'));
  let rows = JSON.parse(f.adr('live-decisions', '--base', 'main').stdout);
  assert.equal(rows.length, 2);
  assert.equal(rows.find(row => row.source === 'target').decision, 'Use a queue.');
  assert.equal(rows.find(row => row.source === 'target').effective_status, 'Accepted');
  assert.equal(rows.find(row => row.source === 'working-tree').effective_status, 'Pending merge');
  writeFileSync(full, original.replace('Status:** Accepted', 'Status:** Superseded by ADR-0002'));
  f.record('0002', { status: 'Accepted' });
  const replacement = join(f.root, 'docs/adr/0002-decision.md');
  writeFileSync(replacement, readFileSync(replacement, 'utf8') + '\n- **Supersedes:** ADR-0001\n');
  f.git('add', '.'); f.git('commit', '-m', 'Propose supersession');
  rows = JSON.parse(f.adr('live-decisions', '--base', 'main').stdout);
  assert.equal(rows.find(row => row.adr === '0001').effective_status, 'Accepted');
  assert.equal(rows.find(row => row.adr === '0002').effective_status, 'Pending merge');
  f.git('checkout', 'main'); f.git('merge', '--ff-only', 'feature');
  rows = JSON.parse(f.adr('live-decisions', '--base', 'main').stdout);
  assert.deepEqual(rows.map(row => row.adr), ['0002']);
  assert.equal(rows[0].effective_status, 'Accepted');
});
test('scaffolding opts into merge acceptance explicitly, leaving ordinary new ADRs unchanged', t => {
  const f = fixture(t);
  const standalone = f.adr('new', '--title', 'Proposal');
  assert.equal(standalone.status, 0);
  assert.doesNotMatch(readFileSync(standalone.stdout.trim(), 'utf8'), /Acceptance:/);
  const r = f.adr('new', '--title', 'Settled decision', '--issue', 'EX-1', '--accept-on-merge');
  assert.equal(r.status, 0, r.stderr);
  assert.match(readFileSync(r.stdout.trim(), 'utf8'), /Acceptance:\*\* Implementation merge/);
  assert.equal(f.adr('new', '--title', 'Missing issue', '--accept-on-merge').status, 2);
});

test('custom ADR directory keeps the acceptance scope', t => {
  const f = fixture(t);
  mkdirSync(join(f.root, '.faff'));
  writeFileSync(join(f.root, '.faff/config.yaml'), 'tracking:\n  adr_docs_path: records/architecture\n');
  mkdirSync(join(f.root, 'records/architecture'), { recursive: true });
  f.git('add', '.'); f.git('commit', '-m', 'Configure records'); f.git('checkout', '-b', 'feature');
  const r = f.adr('new', '--title', 'Settled decision', '--issue', 'EX-1', '--accept-on-merge');
  assert.equal(r.status, 0, r.stderr);
  const full = r.stdout.trim();
  f.git('add', '.'); f.git('commit', '-m', 'Implementation');
  const done = f.adr('finalize', '--base', 'main', '--issue', 'EX-1');
  assert.equal(done.status, 0, done.stderr + done.stdout);
  const result = JSON.parse(done.stdout);
  assert.deepEqual(result.pending, []);
  assert.deepEqual(result.accepted, ['records/architecture/0001-settled-decision.md']);
});

test('failed commits refuse handoff, preserving edits for inspection', t => {
  const f = fixture(t); f.git('checkout', '-b', 'feature');
  const file = f.record('0001'); f.git('add', '.'); f.git('commit', '-m', 'Implementation');
  const head = f.git('rev-parse', 'HEAD');
  const hook = join(f.root, '.git/hooks/pre-commit');
  writeFileSync(hook, '#!/bin/sh\nexit 1\n'); chmodSync(hook, 0o755);
  f.git('config', 'core.hooksPath', join(f.root, '.git/hooks'));
  const r = f.adr('finalize', '--base', 'main', '--issue', 'EX-1');
  assert.equal(r.status, 2, r.stdout);
  assert.equal(f.git('rev-parse', 'HEAD'), head);
  assert.match(readFileSync(join(f.root, file), 'utf8'), /Status:\*\* Accepted/);
  assert.equal(f.adr('finalize', '--base', 'main', '--issue', 'EX-1', '--check').status, 2);
});

test('malformed records and symlink replacement refuse before acceptance', t => {
  const f = fixture(t); f.git('checkout', '-b', 'feature');
  const file = f.record('0001'); const full = join(f.root, file);
  const original = readFileSync(full, 'utf8');
  writeFileSync(full, original.replace('- **Date:** 2026-12-06\n', ''));
  f.git('add', '.'); f.git('commit', '-m', 'Malformed implementation');
  const r = f.adr('finalize', '--base', 'main', '--issue', 'EX-1');
  assert.equal(r.status, 2, r.stdout);
  assert.match(readFileSync(full, 'utf8'), /Status:\*\* Proposed/);
  renameSync(full, join(f.root, 'outside.md'));
  symlinkSync(join(f.root, 'outside.md'), full);
  assert.equal(f.adr('finalize', '--base', 'main', '--issue', 'EX-1', '--check').status, 2);
});
