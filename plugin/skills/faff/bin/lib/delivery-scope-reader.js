"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.readDeliveryScopeAgainstSpec = readDeliveryScopeAgainstSpec;
// === region:governance — verify a delivery partition against the committed source ===
const node_crypto_1 = require("node:crypto");
const node_child_process_1 = require("node:child_process");
const node_path_1 = require("node:path");
const { readLeafNoFollow } = require("./leaf-read");
const hash = (bytes) => (0, node_crypto_1.createHash)("sha256").update(bytes).digest("hex");
function gitRoot(cwd) {
    const root = (0, node_child_process_1.spawnSync)("git", ["rev-parse", "--show-toplevel"], { cwd, encoding: "utf8" });
    return root.status === 0 ? root.stdout.trim() : cwd;
}
function readDeliveryScopeAgainstSpec(issueDir, checklist, issue, context = {}) {
    try {
        const leaf = readLeafNoFollow((0, node_path_1.join)(issueDir, "delivery-scope.json"));
        const scoped = checklist.delivery_id !== undefined || checklist.delivery_scope_sha256 !== undefined;
        if (leaf.kind === "absent") {
            if (scoped)
                return ["delivery scope receipt missing"];
            const cwd = gitRoot(context.cwd || issueDir), ref = context.headSha || "HEAD";
            if (ref !== "HEAD" && !/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/.test(ref))
                return ["invalid observed head"];
            const tree = (0, node_child_process_1.spawnSync)("git", ["ls-tree", "-rz", "--name-only", ref], { cwd, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
            if (tree.status === 0) {
                const ticket = issue === "." ? (0, node_path_1.basename)(issueDir) : issue;
                const candidates = tree.stdout.split("\0").filter(file => {
                    const match = /^\d{4}-\d{2}-\d{2}-([A-Za-z][A-Za-z0-9]*-\d+)-.*\.md$/.exec((0, node_path_1.basename)(file));
                    return match?.[1]?.toLowerCase() === ticket.toLowerCase();
                });
                for (const file of candidates) {
                    const blob = (0, node_child_process_1.spawnSync)("git", ["show", `${ref}:${file}`], { cwd, encoding: "utf8" });
                    if (blob.status !== 0 || require("./delivery-scope").hasDeliveryPlan(blob.stdout))
                        return ["committed split plan requires delivery scope"];
                }
            }
            return [];
        }
        if (leaf.kind !== "regular" || !scoped)
            return ["delivery scope requires a bound checklist"];
        if (hash(leaf.bytes) !== checklist.delivery_scope_sha256)
            return ["delivery scope digest mismatch"];
        const scope = JSON.parse(leaf.bytes.toString("utf8"));
        const expectedIssue = issue === "." ? (0, node_path_1.basename)(issueDir) : issue;
        if (context.publishedPr && (typeof context.prBody !== "string" || (!context.prBody.endsWith(`Related to ${expectedIssue}\n`) || context.prBody.split(expectedIssue).length !== 2)))
            return ["a split delivery must reference its ticket without closing it"];
        if (scope.issue !== expectedIssue || scope.run_id !== (0, node_path_1.basename)((0, node_path_1.dirname)(issueDir)))
            return ["delivery scope identity mismatch"];
        const recordLeaf = readLeafNoFollow((0, node_path_1.join)(issueDir, "spec-commit.json"));
        if (recordLeaf.kind !== "regular")
            return ["delivery scope requires spec-commit.json"];
        const record = JSON.parse(recordLeaf.bytes.toString("utf8"));
        if (record.issue !== scope.issue || record.path !== scope.spec?.path || record.committed_sha256 !== scope.spec?.sha256 ||
            record.source_sha256 !== scope.spec?.source_sha256 || record.delivery_id !== scope.delivery_id || record.delivery_scope_sha256 !== checklist.delivery_scope_sha256)
            return ["delivery scope disagrees with spec custody"];
        if (typeof scope.spec?.path !== "string" || !/^[a-zA-Z0-9_.\/-]+$/.test(scope.spec.path) || scope.spec.path.startsWith("/") || scope.spec.path.split("/").some((p) => p === ".." || p === "." || p === ""))
            return ["invalid delivery spec path"];
        const cwd = gitRoot(context.cwd || issueDir);
        const ref = context.headSha || "HEAD";
        if (ref !== "HEAD" && !/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/.test(ref))
            return ["invalid observed head"];
        const mode = (0, node_child_process_1.spawnSync)("git", ["ls-tree", ref, "--", scope.spec.path], { cwd, encoding: "utf8" });
        if (mode.status !== 0 || !/^100644 blob [a-f0-9]+\t/.test(mode.stdout))
            return ["delivery spec is not a committed regular file"];
        const git = (0, node_child_process_1.spawnSync)("git", ["show", `${ref}:${scope.spec.path}`], { cwd, maxBuffer: 16 * 1024 * 1024 });
        if (git.status !== 0 || hash(git.stdout) !== scope.spec.sha256)
            return ["delivery spec differs from observed head"];
        return require("./delivery-scope").validateDeliveryScope(scope, git.stdout.toString("utf8"), checklist);
    }
    catch {
        return ["delivery scope could not be verified"];
    }
}
