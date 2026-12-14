"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.observePr = observePr;
exports.checkCheckout = checkCheckout;
exports.planFromView = planFromView;
exports.cmdLandRecordPlan = cmdLandRecordPlan;
// === region:factory — read-only decision record collision planning ===
const node_path_1 = require("node:path");
const { parseArgs, usageError } = require("./argv");
const { gitRun } = require("./merge-gate-floor");
const { ghJson } = require("./merge-gate-gh");
const { gitRemoteEmpty, resolveLocalBase } = require("./merge-gate-local");
const { adrDir, supersededDir, ADR_FILE_RE } = require("./adr");
const { prdrDir, PRDR_FILE_RE } = require("./prdr");
function git(root, ...args) {
    const result = gitRun(root, ["--no-optional-locks", "--literal-pathspecs", ...args]);
    if (!result.ok)
        throw new Error("cannot verify Git " + args[0]);
    return result.stdout;
}
function isCommitId(value) {
    return typeof value === "string" && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(value);
}
// baseRefOid can still describe the PR's original snapshot after the target
// moves. Read both live refs and the merge state in one observation.
const REF_QUERY = "query FaffLanding($owner:String!,$repo:String!,$number:Int!){" +
    "repository(owner:$owner,name:$repo){nameWithOwner pullRequest(number:$number){" +
    "number state headRefName headRefOid headRef{name target{... on Commit{oid}}} " +
    "baseRefName baseRef{name target{... on Commit{oid}}} mergeStateStatus mergeable reviewDecision}}}";
function observePr(pr, root) {
    const response = ghJson(["api", "graphql", "-F", "owner={owner}", "-F", "repo={repo}", "-F", "number=" + pr,
        "-f", "query=" + REF_QUERY], root);
    if (!response.ok)
        return { ok: false, stderr: response.stderr };
    const repo = response.data?.data?.repository;
    const row = repo?.pullRequest;
    const tip = row?.baseRef?.target?.oid;
    if (response.data?.errors?.length || typeof repo?.nameWithOwner !== "string" ||
        !/^[\w.-]+\/[\w.-]+$/.test(repo.nameWithOwner) ||
        row?.number !== Number(pr) || row.state !== "OPEN" ||
        typeof row.headRefName !== "string" || !row.headRefName || row.headRef?.name !== row.headRefName ||
        typeof row.baseRefName !== "string" || !row.baseRefName || row.baseRef?.name !== row.baseRefName ||
        !isCommitId(row.headRefOid) || row.headRef?.target?.oid !== row.headRefOid ||
        !isCommitId(tip) || tip.length !== row.headRefOid.length) {
        return { ok: false, recordError: "expected an open PR with matching live head and target refs" };
    }
    return { ok: true, repo: repo.nameWithOwner, data: {
            state: row.state, headRefName: row.headRefName, headRefOid: row.headRefOid, targetOid: tip,
            mergeStateStatus: row.mergeStateStatus, mergeable: row.mergeable, reviewDecision: row.reviewDecision,
        } };
}
function target(root, head, source) {
    if ("view" in source) {
        const { view } = source;
        if (view?.state !== "OPEN" || view.headRefOid !== head ||
            !isCommitId(view.targetOid) || view.targetOid.length !== head.length) {
            throw new Error("expected an open PR at the checked-out head with a known base");
        }
        return view.targetOid;
    }
    const { branch, base } = source;
    if (gitRemoteEmpty(root) !== true || git(root, "symbolic-ref", "HEAD") !== "refs/heads/" + branch) {
        throw new Error("local planning requires a remote-free checkout of the requested branch");
    }
    const name = resolveLocalBase(root, base);
    if (!name || name === branch)
        throw new Error("expected a separate local merge target");
    git(root, "check-ref-format", "refs/heads/" + name);
    return git(root, "rev-parse", "--verify", "refs/heads/" + name + "^{commit}");
}
// Another PR may advance the target after the worktree's last fetch. Keep this
// observation read-only. A divergent fork can rule out record additions, but
// plan() still requires a refreshed branch before it can propose a renumber.
function decisionFork(root, head, base, hosted) {
    const local = gitRun(root, ["--no-optional-locks", "merge-base", head, base]);
    if (local.ok)
        return local.stdout;
    if (!hosted || local.status !== 128 ||
        gitRun(root, ["rev-parse", "--verify", "--quiet", base + "^{commit}"]).status !== 1) {
        throw new Error("cannot verify Git merge-base");
    }
    const compare = ghJson(["api", `repos/{owner}/{repo}/compare/${base}...${head}`, "--jq",
        "{state:.status,base:.base_commit.sha,head:.commits[-1].sha,fork:.merge_base_commit.sha,count:.ahead_by,behind:.behind_by}"], root);
    const data = compare.data;
    if (!compare.ok || data?.state !== "diverged" || data.base !== base || data.head !== head ||
        !isCommitId(data.fork) || data.fork.length !== head.length ||
        !Number.isSafeInteger(data.behind) || data.behind < 1 || !Number.isSafeInteger(data.count) || data.count < 1 ||
        !gitRun(root, ["merge-base", "--is-ancestor", data.fork, head]).ok ||
        git(root, "rev-list", "--count", data.fork + ".." + head) !== String(data.count)) {
        throw new Error("cannot verify the merge target, refresh the repository and recheck");
    }
    return data.fork;
}
function recordsChanged(root, dirs, fork, head) {
    const parts = git(root, "diff", "--name-status", "-z", "--no-renames", fork, head, "--", ...dirs).split("\0");
    const changes = new Map();
    for (let i = 0; i < parts.length - 1; i += 2) {
        const status = parts[i], path = parts[i + 1];
        if (!status || !path || path.includes("\uFFFD"))
            throw new Error("unreadable record change");
        changes.set(path, status);
    }
    return changes;
}
function belongs(family, file) {
    return family.dirs.includes((0, node_path_1.dirname)(file)) && family.pattern.test((0, node_path_1.basename)(file));
}
function inspect(root, family, head, changes) {
    const { kind, dirs, pattern } = family;
    const label = kind.toUpperCase();
    const filesInScope = [...changes.keys()].filter(file => belongs(family, file));
    const groups = new Map();
    let high = 0;
    const names = new Set();
    const files = git(root, "ls-tree", "-rz", head, "--", ...dirs).split("\0");
    for (const row of files) {
        const file = row.slice(row.indexOf("\t") + 1);
        const name = (0, node_path_1.basename)(file);
        const number = name.match(pattern)?.[1];
        if (!number || !dirs.includes((0, node_path_1.dirname)(file)))
            continue;
        if (!/^100(?:644|755) blob /.test(row))
            throw new Error("expected a regular " + label + " file");
        if (names.has(name))
            throw new Error("ambiguous " + label + " filename across directories");
        names.add(name);
        high = Math.max(high, Number(number));
        const group = groups.get(number) ?? [];
        group.push(file);
        groups.set(number, group);
    }
    let incoming;
    for (const [number, files] of groups) {
        if (files.length < 2)
            continue;
        if (filesInScope.some(file => changes.get(file) === "D" && (0, node_path_1.basename)(file).startsWith(number + "-"))) {
            throw new Error("target " + label + " " + number + " moved or removed");
        }
        const fresh = files.filter(file => changes.get(file) === "A");
        if (files.length - fresh.length > 1)
            throw new Error("duplicate on target: " + label + " " + number);
        // Both renumber writers validate the whole family after one move.
        if (incoming || files.length !== 2)
            throw new Error("multiple " + label + " repairs need human review");
        incoming = fresh.sort().pop();
    }
    if (!incoming)
        return null;
    if (high >= 9999)
        throw new Error(label + " number space exhausted");
    if (filesInScope.some(file => changes.get(file) === "T"))
        throw new Error(label + " record type changed");
    const scope = filesInScope.filter(file => changes.get(file) !== "D").sort();
    if (scope.some(file => /[,\s]/.test((0, node_path_1.basename)(file))))
        throw new Error("ambiguous " + label + " reference scope");
    const dirty = git(root, "status", "--porcelain", "-z", "--no-renames", "--ignored=traditional", "--untracked-files=all", "--", ...dirs);
    if (dirty.split("\0").some(entry => pattern.test((0, node_path_1.basename)(entry)))) {
        throw new Error("unsaved changes in " + label + " directories");
    }
    const name = (0, node_path_1.basename)(incoming);
    const next = (0, node_path_1.join)((0, node_path_1.dirname)(incoming), String(high + 1).padStart(4, "0") + name.slice(4));
    return { kind, incoming: name, ref_scope: scope.map(file => (0, node_path_1.basename)(file)).join(" "), paths: [...scope, next] };
}
function plan(source) {
    const root = git(process.cwd(), "rev-parse", "--show-toplevel");
    const head = git(root, "rev-parse", "--verify", "HEAD");
    const base = target(root, head, source);
    const fork = decisionFork(root, head, base, "view" in source);
    const dir = (path) => {
        const name = (0, node_path_1.relative)(root, path);
        if (!name || name === ".." || name.startsWith("../"))
            throw new Error("expected repository record directories");
        return name;
    };
    const families = [
        { kind: "adr", dirs: [...new Set([dir(adrDir(root)), dir(supersededDir(root))])], pattern: ADR_FILE_RE },
        { kind: "prdr", dirs: [dir(prdrDir(root))], pattern: PRDR_FILE_RE },
    ];
    const dirs = families.flatMap(family => family.dirs);
    const changes = recordsChanged(root, dirs, fork, head);
    const actions = [];
    const added = [...changes].filter(([, status]) => status === "A");
    const touched = families.filter(family => added.some(([file]) => belongs(family, file)));
    if (touched.length) {
        if (new Set(dirs).size !== dirs.length)
            throw new Error("overlapping ADR and PRDR directories");
        if (fork !== base)
            throw new Error("refresh the branch against the current merge target before checking records");
        for (const family of touched) {
            const action = inspect(root, family, head, changes);
            if (action)
                actions.push(action);
        }
    }
    if (git(root, "rev-parse", "--verify", "HEAD") !== head)
        throw new Error("checkout changed during planning");
    if (!actions.length)
        return { token: "clear" };
    const expected = "view" in source ? source.view?.headRefName : source.branch;
    if (git(root, "symbolic-ref", "HEAD") !== "refs/heads/" + expected ||
        !gitRun(root, ["--no-optional-locks", "diff", "--cached", "--quiet", head, "--"]).ok) {
        throw new Error("record edits require the checked-out branch and a clean index");
    }
    return { token: "renumber", head, actions };
}
// A server-side update changes the PR but leaves the branch worktree behind.
function checkCheckout(view) {
    const root = git(process.cwd(), "rev-parse", "--show-toplevel");
    const head = git(root, "rev-parse", "--verify", "HEAD");
    const base = target(root, head, { view });
    if (typeof view.headRefName !== "string" || git(root, "symbolic-ref", "HEAD") !== "refs/heads/" + view.headRefName ||
        git(root, "status", "--porcelain", "-z", "--untracked-files=all")) {
        throw new Error("expected a clean worktree on the PR branch before a refresh or conflict fix");
    }
    return base;
}
function planFromView(view) {
    return plan({ view });
}
const flags = { "--pr": { arity: 1 }, "--local": { arity: 0 }, "--branch": { arity: 1 }, "--base": { arity: 1 } };
const usage = "usage: faff land record-plan (--pr N | --local --branch NAME [--base NAME])";
function cmdLandRecordPlan(args) {
    const { values, errors } = parseArgs(args, { flags, positionals: { min: 0, max: 0 } });
    if (errors.length)
        return usageError(errors, usage);
    const pr = values["--pr"], branch = values["--branch"], base = values["--base"];
    if (values["--local"] ? (!branch || pr !== undefined || base === "") : (!/^[1-9]\d*$/.test(pr) || branch !== undefined || base !== undefined)) {
        process.stderr.write(usage + "\n");
        return 2;
    }
    try {
        const view = pr ? observePr(pr, process.cwd()) : null;
        process.stdout.write(JSON.stringify(plan(pr ? { view: view?.data ?? null } : { branch, base })) + "\n");
        return 0;
    }
    catch (err) {
        process.stdout.write(JSON.stringify({ token: "blocked", reason: err instanceof Error ? err.message : String(err) }) + "\n");
        return 1;
    }
}
