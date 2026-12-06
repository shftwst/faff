"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.IMPLEMENTATION_MERGE = void 0;
exports.finalizeAdrs = finalizeAdrs;
exports.acceptanceState = acceptanceState;
exports.acceptanceTarget = acceptanceTarget;
exports.targetAdrRecords = targetAdrRecords;
exports.adrReadiness = adrReadiness;
// === region:factory — ADR acceptance included in the implementation review ===
const fs = require("node:fs");
const path = require("node:path");
const node_child_process_1 = require("node:child_process");
const fields = require('./fields');
const config = require('./config');
const conventions = require('./conventions');
exports.IMPLEMENTATION_MERGE = 'Implementation merge';
function git(root, args) {
    const r = (0, node_child_process_1.spawnSync)('git', ['-C', root, ...args], { encoding: 'utf8', timeout: 120000, maxBuffer: 16 * 1024 * 1024 });
    if (r.status !== 0)
        throw new Error(`git ${args[0]} failed: ${(r.stderr || r.error?.message || r.stdout).trim()}`);
    return r.stdout;
}
function api() { return require('./adr'); }
function commitRef(root, ref) {
    return git(root, ['rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`]).trim();
}
function contained(root, file) {
    const rel = path.relative(root, file);
    if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel))
        throw new Error('ADR must be inside the worktree');
    for (let p = file; p !== root; p = path.dirname(p)) {
        if (fs.lstatSync(p).isSymbolicLink())
            throw new Error('ADR paths must not traverse symbolic links');
    }
    if (!fs.lstatSync(file).isFile())
        throw new Error('ADR must be a regular file');
    return rel.split(path.sep).join('/');
}
function finalizeAdrs(root, base, issue, check = false) {
    const result = { code: 2, pending: [], accepted: [], head: null, error: null };
    try {
        root = fs.realpathSync(root);
        if (!base || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(issue) || issue.includes('..'))
            throw new Error('--base and a valid --issue are required');
        const head = commitRef(root, 'HEAD');
        const target = commitRef(root, base);
        const fork = git(root, ['merge-base', head, target]).trim();
        const adr = api();
        const dir = adr.adrDir(root);
        const settings = config.loadConfig(root)[0];
        let matched = false;
        const added = new Set(git(root, ['diff', '--name-only', '-z', '--diff-filter=A', '--no-renames', fork, head, '--']).split('\0').filter(Boolean));
        const prefix = path.relative(root, dir).split(path.sep).join('/');
        for (const rel of added) {
            if (path.posix.dirname(rel) !== prefix || !/^\d{4}-.+\.md$/.test(path.posix.basename(rel)))
                continue;
            const body = git(root, ['show', `${head}:${rel}`]);
            if (fields.readField(body, 'Issue') !== issue || fields.readField(body, 'Acceptance') !== exports.IMPLEMENTATION_MERGE)
                continue;
            matched = true;
            const full = path.join(root, rel);
            contained(root, full);
            if (fs.readFileSync(full, 'utf8') !== body || git(root, ['diff', '--cached', '--name-only', '--', rel]).trim())
                throw new Error(`${rel}: commit ADR edits before finalisation`);
            const status = fields.readField(body, 'Status');
            if (/^Proposed\b/i.test(status ?? ''))
                result.pending.push(rel);
            else if (!/^(Accepted|Superseded|Deprecated|Rejected)\b/i.test(status ?? ''))
                throw new Error(`${rel}: invalid implementation ADR status`);
        }
        result.head = head;
        if (matched) {
            const problems = adr.adrValidate(dir, root).concat(adr.adrGitTier(dir, root, settings).fails);
            if (problems.length)
                throw new Error(problems.join('\n'));
        }
        if (check) {
            result.code = result.pending.length ? 1 : 0;
            return result;
        }
        if (!result.pending.length) {
            result.code = 0;
            return result;
        }
        if (git(root, ['diff', '--name-only', 'HEAD', '--']).trim() || git(root, ['diff', '--cached', '--name-only', '--']).trim())
            throw new Error('commit or stash tracked edits before finalising ADRs');
        if (commitRef(root, 'HEAD') !== head)
            throw new Error('HEAD changed during finalisation');
        for (const file of result.pending) {
            const r = adr.adrAccept(dir, path.basename(file));
            if (r.code !== 0)
                throw new Error(r.err);
        }
        git(root, ['add', '--', ...result.pending]);
        const subject = conventions.resolveConvention(root, 'commit_subject', settings).value === 'bare-imperative'
            ? `Accept ${issue} decisions on implementation merge` : `docs(adr): accept ${issue} decisions on implementation merge`;
        git(root, ['commit', '-s', '-m', subject, '--', ...result.pending]);
        const after = adr.adrValidate(dir, root).concat(adr.adrGitTier(dir, root, settings).fails);
        if (after.length)
            throw new Error(after.join('\n'));
        result.head = commitRef(root, 'HEAD');
        result.accepted = result.pending;
        result.pending = [];
        result.code = 0;
    }
    catch (error) {
        result.error = error instanceof Error ? error.message : String(error);
    }
    return result;
}
function acceptanceState(root, file, body, status, target) {
    const state = { recorded_status: status, effective_status: status, acceptance_basis: { kind: 'recorded-status', ref: null } };
    if (!/^Accepted\b/i.test(status ?? ''))
        return state;
    state.effective_status = 'Accepted';
    if (target) {
        const blob = (0, node_child_process_1.spawnSync)('git', ['-C', root, 'show', `${target}:${file}`], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
        if (blob.status === 0 && blob.stdout === body)
            return { ...state, acceptance_basis: { kind: 'target-ref', ref: target } };
        return { ...state, effective_status: 'Pending merge', acceptance_basis: { kind: 'pending-merge', ref: target } };
    }
    if (fields.readField(body, 'Acceptance') === exports.IMPLEMENTATION_MERGE) {
        return { ...state, effective_status: 'Pending merge', acceptance_basis: { kind: 'pending-merge', ref: null } };
    }
    return state;
}
function acceptanceTarget(root, base) {
    if (base)
        return commitRef(root, base);
    const remote = (0, node_child_process_1.spawnSync)('git', ['-C', root, 'symbolic-ref', 'refs/remotes/origin/HEAD'], { encoding: 'utf8' });
    if (remote.status === 0)
        return commitRef(root, remote.stdout.trim());
    for (const ref of ['refs/heads/main', 'refs/heads/master']) {
        try {
            return commitRef(root, ref);
        }
        catch { /* A repository may use another target name. */ }
    }
    return null;
}
function targetAdrRecords(root, dir, target) {
    const prefix = path.relative(root, dir).split(path.sep).join('/');
    const files = git(root, ['ls-tree', '-r', '--name-only', '-z', target, '--', prefix]).split('\0').filter(Boolean);
    return files.filter(file => path.posix.dirname(file) === prefix && /^\d{4}-.+\.md$/.test(path.posix.basename(file)))
        .map(file => ({ file: path.posix.basename(file), text: git(root, ['show', `${target}:${file}`]) }));
}
function adrReadiness(root, base, issue) {
    const remote = (0, node_child_process_1.spawnSync)('git', ['-C', root, 'rev-parse', '--verify', '--end-of-options', `refs/remotes/origin/${base}^{commit}`], { encoding: 'utf8' });
    const r = finalizeAdrs(root, remote.status === 0 ? remote.stdout.trim() : base, issue, true);
    return r.error ?? (r.pending.length ? `finalise implementation ADRs before review: ${r.pending.join(', ')}` : null);
}
