"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.dependencyStackEnabled = dependencyStackEnabled;
exports.dependencyPrs = dependencyPrs;
exports.usableDependencyPrs = usableDependencyPrs;
exports.selectedDependencyBase = selectedDependencyBase;
exports.stackAnchorPath = stackAnchorPath;
exports.dependencyHandoff = dependencyHandoff;
exports.carryDependencyHandoff = carryDependencyHandoff;
exports.dependencyAnchor = dependencyAnchor;
// === region:factory — classify live open-PR dependency facts without a run-origin restriction ===
const node_child_process_1 = require("node:child_process");
const node_fs_1 = require("node:fs");
const node_path_1 = require("node:path");
const { loadConfig } = require("./config");
const { dig } = require("./shared-infra");
function dependencyStackEnabled(root) {
    return dig(loadConfig(root)[0], "graft.dependency_wait") === "stack" && git(root, ["remote", "get-url", "origin"]).ok;
}
function dependencyPrs(value) {
    if (value === undefined)
        return [];
    if (!Array.isArray(value))
        throw new Error("dependency_prs must be an array");
    const seen = new Set();
    return value.map(row => {
        if (typeof row !== "object" || row === null || Array.isArray(row) ||
            typeof row.issue !== "string" || !/^[A-Za-z][A-Za-z0-9]*-[0-9]+$/.test(row.issue) ||
            !["OPEN", "CLOSED", "MERGED"].includes(row.state) || typeof row.draft !== "boolean" ||
            !Number.isSafeInteger(row.pr) || row.pr < 1 || typeof row.branch !== "string" ||
            !row.branch || /[\s\x00-\x1f~^:?*\[\\]/.test(row.branch) || row.branch.startsWith("-") ||
            row.branch.split("/").some((part) => !part || part === "." || part === "..") ||
            typeof row.head_sha !== "string" || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(row.head_sha)) {
            throw new Error("dependency_prs requires issue, state, draft, pr, branch and pinned head_sha");
        }
        const key = row.issue.toLowerCase();
        if (seen.has(key))
            throw new Error("duplicate dependency PR issue");
        seen.add(key);
        return { issue: row.issue, state: row.state, draft: row.draft, pr: row.pr, branch: row.branch, head_sha: row.head_sha };
    });
}
function usableDependencyPrs(records, enabled) {
    return new Map(enabled ? records.filter(row => row.state === "OPEN" && !row.draft)
        .map(row => [row.issue.toLowerCase(), row]) : []);
}
function selectedDependencyBase(records, root, selected) {
    if (!records.length)
        return null;
    if (!records.every(row => commitExists(root, row.head_sha)))
        return null;
    const choices = selected ? records.filter(row => row.head_sha === selected) : records;
    for (const candidate of choices) {
        if (records.every(parent => parent.head_sha === candidate.head_sha ||
            (0, node_child_process_1.spawnSync)("git", ["merge-base", "--is-ancestor", parent.head_sha, candidate.head_sha], { cwd: root, encoding: "utf8", timeout: 10000 }).status === 0))
            return candidate;
    }
    return null;
}
function git(root, args, raw = false) {
    const result = (0, node_child_process_1.spawnSync)("git", args, { cwd: root, encoding: "utf8", timeout: 10000 });
    return { ok: result.status === 0, text: raw ? (result.stdout ?? "") : (result.stdout ?? "").trim() };
}
function commitExists(root, sha) {
    if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(sha))
        return false;
    const result = git(root, ["rev-parse", "--verify", `${sha}^{commit}`]);
    return result.ok && result.text === sha;
}
function stackAnchorPath(runDir, issue) {
    const run = (0, node_path_1.basename)(runDir);
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(run) || !/^[A-Za-z][A-Za-z0-9]*-[0-9]+$/.test(issue))
        throw new Error("invalid stack anchor run or issue");
    return `.faff/anchors/${run}/${issue}/stack-parent.json`;
}
function dependencyHandoff(root, runDir, issue, parents, base, env) {
    if (!runDir || env.FAFF_WORKTREE_BASE_REF !== base.head_sha)
        throw new Error("stack handoff requires this run and FAFF_WORKTREE_BASE_REF pinned to stack_base.head_sha");
    const commit = env.FAFF_STACK_ANCHOR_COMMIT;
    if (!commit || !commitExists(root, commit))
        throw new Error("stack handoff requires FAFF_STACK_ANCHOR_COMMIT naming a local committed anchor");
    const path = stackAnchorPath(runDir, issue);
    const content = git(root, ["show", `${commit}:${path}`], true);
    if (!content.ok)
        throw new Error("stack handoff commit has no anchor at the exact run/issue path");
    const anchor = JSON.parse(content.text);
    const recorded = dependencyPrs(anchor.parents);
    if (anchor.run_id !== (0, node_path_1.basename)(runDir) || anchor.dependent !== issue || anchor.parent_issue !== base.issue ||
        anchor.parent_pr !== base.pr || anchor.parent_branch !== base.branch || anchor.parent_tip_sha !== base.head_sha ||
        recorded.length !== parents.length || !parents.every(parent => recorded.some(row => row.issue === parent.issue && row.pr === parent.pr && row.branch === parent.branch && row.head_sha === parent.head_sha && row.state === "OPEN" && !row.draft))) {
        throw new Error("committed stack anchor does not match the run, dependent, selected base and every live parent");
    }
    if (selectedDependencyBase(parents, root, base.head_sha) === null)
        throw new Error("stack handoff base does not contain all verified parent commits");
    return { path, text: content.text };
}
function carryDependencyHandoff(root, wt, runDir, issue, env, fresh) {
    const commit = env.FAFF_STACK_ANCHOR_COMMIT;
    if (!commit)
        return;
    if (!commitExists(root, commit))
        throw new Error("stack handoff source must name a local commit SHA");
    if (!runDir || !dependencyStackEnabled(root))
        throw new Error("stack handoff requires stack mode and the owning run");
    const path = stackAnchorPath(runDir, issue);
    const source = git(root, ["show", `${commit}:${path}`], true);
    if (!source.ok)
        throw new Error("stack handoff source anchor is unreadable");
    const anchor = JSON.parse(source.text);
    const parents = dependencyPrs(anchor.parents);
    const base = selectedDependencyBase(parents, root, env.FAFF_WORKTREE_BASE_REF);
    if (!base)
        throw new Error("stack handoff has no verified parent base");
    const handoff = dependencyHandoff(root, runDir, issue, parents, base, env);
    if (fresh && git(wt, ["rev-parse", "HEAD"]).text !== base.head_sha)
        throw new Error("fresh dependent worktree must start at the exact pinned parent SHA");
    if (!git(wt, ["merge-base", "--is-ancestor", base.head_sha, "HEAD"]).ok)
        throw new Error("dependent worktree is not based on the pinned parent SHA");
    const target = (0, node_path_1.join)(wt, path);
    let cursor = wt;
    for (const part of path.split("/")) {
        cursor = (0, node_path_1.join)(cursor, part);
        if ((0, node_fs_1.existsSync)(cursor) && (0, node_fs_1.lstatSync)(cursor).isSymbolicLink())
            throw new Error("stack anchor path contains a symlink");
    }
    const dirty = git(wt, ["status", "--porcelain", "--", path]);
    if (!dirty.ok || dirty.text)
        throw new Error("dependent stack anchor is dirty");
    const existing = git(wt, ["show", `HEAD:${path}`], true);
    if (existing.ok) {
        if (existing.text !== handoff.text)
            throw new Error("dependent committed stack anchor conflicts with this handoff");
        return;
    }
    if (!fresh)
        throw new Error("reused dependent worktree has no committed stack anchor");
    if ((0, node_fs_1.existsSync)(target))
        throw new Error("dependent stack anchor already exists outside HEAD");
    (0, node_fs_1.mkdirSync)((0, node_path_1.dirname)(target), { recursive: true });
    (0, node_fs_1.writeFileSync)(target, handoff.text, { flag: "wx" });
    if (!git(wt, ["add", "-f", "--", path]).ok ||
        !git(wt, ["commit", "-s", "--only", "-m", `Record stack parent for ${issue}`, "--", path]).ok) {
        throw new Error("stack anchor carry could not be committed; inspect the dependent checkout before retrying");
    }
    if (git(wt, ["show", `HEAD:${path}`], true).text !== handoff.text)
        throw new Error("stack anchor carry verification failed");
}
function dependencyAnchor(runDir, issue, base, parents) {
    return { run_id: (0, node_path_1.basename)(runDir), dependent: issue, parent_issue: base.issue, parent_pr: base.pr,
        parent_branch: base.branch, parent_tip_sha: base.head_sha, parents, stacked_at: new Date().toISOString() };
}
