// FAFF-1212: a configurable stub `gh` on PATH for the merge-gate / pr-create CLI tests. It answers the
// calls those commands issue from a JSON config, logs every argv (one JSON array per line) and exits 3
// on anything unhandled, so a new gh call fails loudly instead of passing silently.
// FAFF-1490: it also answers the merge gate's read of the config committed on the base branch (the
// `git/ref`, `git/trees` and `git/blobs` calls). Output is written synchronously: a pipe write followed
// at once by process.exit cuts a large response at 64 KiB on macOS.

import { createHash } from "node:crypto";
import { mkdtempSync, writeFileSync, readFileSync, chmodSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, delimiter } from "node:path";

// The ids the committed-read arms hand out: the base branch's commit, its root tree, the `.faff` tree
// and the config blob.
export const FORGE_IDS = { commit: "1".repeat(40), root: "2".repeat(40), dot: "3".repeat(40), blob: "4".repeat(40) };
// FAFF-1545: the ids the inherited-anchor read's default answers hand out: the base branch's tip and the merge base.
export const INHERITED_IDS = { base: "5".repeat(40), mergeBase: "6".repeat(40) };

const STUB = `#!/usr/bin/env node
const fs = require("node:fs");
const crypto = require("node:crypto");
const cfg = JSON.parse(fs.readFileSync(process.env.STUB_GH_CONFIG, "utf8"));
const args = process.argv.slice(2);
const joined = args.join(" ");
fs.appendFileSync(cfg.log, JSON.stringify(args) + "\\n");
const token = process.env.GH_TOKEN;
fs.appendFileSync(cfg.tokenLog, JSON.stringify({ args, token_sha256: token === undefined ? null : crypto.createHash("sha256").update(token).digest("hex") }) + "\\n");
const writeAll = (fd, text) => {
  const buf = Buffer.from(text);
  let off = 0;
  while (off < buf.length) {
    try { off += fs.writeSync(fd, buf, off); } catch (e) { if (e.code !== "EAGAIN") throw e; }
  }
};
const out = (s) => writeAll(1, s);
const done = (code, err) => { if (err) writeAll(2, err + "\\n"); process.exit(code); };
if (cfg.failAfterMerge && fs.existsSync(cfg.mergeSentinel)) done(1, "gh: stub failing every call after the merge");

if (args[0] === "repo" && args[1] === "view") {
  if (cfg.repoViewFails) done(1, "gh: repo view failed");
  out(JSON.stringify({ nameWithOwner: cfg.repo }));
  done(0);
}
if (args[0] === "pr") {
  if (args[1] === "view") {
    if (joined.includes("headRefOid")) out(JSON.stringify(cfg.prView));
    else out(JSON.stringify(cfg.parentView || { state: cfg.prView.state }));
    done(0);
  }
  if (args[1] === "create") { if (cfg.prCreateFails) done(1, "gh: pr create failed"); out(cfg.prCreateUrl + "\\n"); done(0); }
  if (args[1] === "merge") { fs.writeFileSync(cfg.mergeSentinel, joined); done(0); }
  if (args[1] === "checks") { out("[]"); done(0); }
}
const forge = cfg.committed || {};
const path = args[0] === "api" && typeof args[1] === "string" ? args[1] : "";
// A response spec is { body }, { raw }, { fail: { status, stderr } } or { sigterm: true }.
const serve = (spec) => {
  if (spec.sigterm) { process.kill(process.pid, "SIGTERM"); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5000); }
  if (spec.fail) done(spec.fail.status === undefined ? 1 : spec.fail.status, spec.fail.stderr || "gh: stub failure");
  out(spec.raw !== undefined ? spec.raw : JSON.stringify(spec.body));
  done(0);
};
// FAFF-1545: the inherited-anchor read (base ref, compare, object). Each answer is overridable through cfg.inherited.
const inherited = cfg.inherited || {};
// A stacked head also asks for its rebase target: the ref's tip in the base ref read, the anchor at that tip in the
// object read. inherited.rebase maps a repository slug to { oid, anchor } (null: no such ref), so a test can tell
// the pull request's base repository from the checkout's origin; the default is the base tip with no anchor.
const slugOf = () => (args.find((a) => a.startsWith("owner=")) || "").slice("owner=".length) + "/" + (args.find((a) => a.startsWith("name=")) || "").slice("name=".length);
const rebaseEntry = () => {
  const entry = (inherited.rebase || {})[slugOf()];
  return entry === undefined ? { oid: cfg.inheritedIds.base, anchor: !!inherited.rebaseAnchorPresent } : entry;
};
if (args[0] === "api" && args[1] === "graphql") {
  const query = (args.find((a) => a.startsWith("query=")) || "");
  if (/^query=query FaffInheritedBase(Stacked)?\\(/.test(query)) {
    const number = Number((args.find((a) => a.startsWith("number=")) || "").slice("number=".length));
    const name = cfg.prView.baseRefName || "main";
    const repository = { pullRequest: { number, baseRefName: name, baseRef: { name, target: { __typename: "Commit", oid: cfg.inheritedIds.base } } } };
    if (query.includes("rebaseRef:")) {
      const entry = rebaseEntry();
      repository.rebaseRef = entry === null ? null : { target: { __typename: "Commit", oid: entry.oid } };
    }
    serve(inherited.baseRef || { body: { data: { repository } } });
  }
  if (/^query=query FaffInheritedAnchor(Stacked)?\\(/.test(query)) {
    const repository = { mergeBase: { __typename: "Commit" }, anchor: inherited.anchorPresent ? { __typename: "Tree" } : null };
    if (query.includes("rebaseAnchor:")) {
      const entry = rebaseEntry();
      const expression = (args.find((a) => a.startsWith("rebaseExpression=")) || "").slice("rebaseExpression=".length);
      repository.rebaseAnchor = entry !== null && entry.anchor && expression.startsWith(entry.oid + ":") ? { __typename: "Tree" } : null;
    }
    serve(inherited.object || { body: { data: { repository } } });
  }
}
if (path.includes("/compare/")) {
  serve(inherited.compare || { body: { base: cfg.inheritedIds.base, merge_base: cfg.inheritedIds.mergeBase } });
}
if (path.includes("/git/ref/heads/")) {
  if (forge.onRef) fs.writeFileSync(forge.onRef.file, forge.onRef.content);
  serve(forge.ref || { body: { ref: "refs/heads/" + cfg.prView.baseRefName, object: { type: "commit", sha: cfg.ids.commit } } });
}
if (path.includes("/git/trees/")) {
  const id = path.split("/git/trees/")[1];
  if (id === cfg.ids.commit) serve(forge.root || { body: { sha: cfg.ids.root, tree: [], truncated: false } });
  if (id === cfg.ids.dot && forge.dot) serve(forge.dot);
  done(1, "gh: Not Found (HTTP 404)");
}
if (path.includes("/git/blobs/")) {
  const spec = (forge.blobs || {})[path.split("/git/blobs/")[1]];
  if (spec) serve(spec);
  done(1, "gh: Not Found (HTTP 404)");
}
if (args[0] === "api") {
  const probe = args.includes("-i") || args.includes("-I");
  if (joined.includes(".commissaire/trust.toml")) {
    if (probe) {
      if (cfg.trust.mode === "down") { out("HTTP/2.0 500 Server Error\\n\\n"); done(1); }
      out("HTTP/2.0 404 Not Found\\n\\n"); done(1);
    }
    if (cfg.trust.mode === "present") { out(JSON.stringify({ content: Buffer.from(cfg.trust.toml, "utf8").toString("base64"), encoding: "base64" })); done(0); }
    done(1, "gh: not found");
  }
  if (probe && joined.includes("/contents")) {
    if (joined.includes(".faff/anchors")) { out("HTTP/2 200 OK\\r\\n\\r\\n"); done(0); }
    if (cfg.trust.mode === "down") { out("HTTP/2.0 500 Server Error\\n\\n"); done(1); }
    out("HTTP/2.0 200 OK\\n\\n"); done(0);
  }
  if (joined.includes(".faff/anchors")) {
    out(JSON.stringify({ type: "file", encoding: "base64", content: Buffer.from(JSON.stringify({ run_id: "anchored", level: "L3" })).toString("base64") }));
    done(0);
  }
  if (joined.includes("/rules/branches/")) {
    if (cfg.rules === "fail") done(1, "gh: rules unavailable");
    if (Array.isArray(cfg.rules)) { out(JSON.stringify(cfg.rules)); done(0); }
    if (cfg.rules === "garbage") { out("not json"); done(0); }
    out(JSON.stringify(cfg.rules === "pr" ? [{ type: "deletion" }, { type: "pull_request" }] : [{ type: "deletion" }]));
    done(0);
  }
  if (joined.includes("check-runs")) { out('[{"status":"completed","conclusion":"success"}]'); done(0); }
  if (joined.includes("status")) { out('{"state":"success","count":1}'); done(0); }
}
done(3, "stub gh: unhandled subcommand: " + joined);
`;

const SHA = "deadbeefcafe1234567890abcdef1234567890ab";

// config: { repo, repoViewFails, prView (object served verbatim for the identity fetch), prCreateUrl,
//   prCreateFails, trust: { mode: "present"|"absent"|"down", toml }, rules: "pr"|"none"|"fail"|"garbage",
//   failAfterMerge,
//   committed: { ref, root, dot, blobs: { [id]: spec }, onRef: { file, content } },
//   inherited: { baseRef, compare, object, anchorPresent, rebase, rebaseAnchorPresent },
//   parentView (served for a `pr view` that does not ask for headRefOid, such as a stacked parent's state) }
// `inherited` shapes the merge gate's inherited-anchor read (FAFF-1545): baseRef, compare and object are
// response specs (the compare spec's body is the `--jq` result, { base, merge_base }); anchorPresent makes
// the default object answer report an anchor at the merge base. By default the base ref read returns the
// served baseRefName at INHERITED_IDS.base, the compare returns that id and INHERITED_IDS.mergeBase, and
// the merge base holds no anchor. For a stacked head's rebase target, rebaseAnchorPresent puts the anchor at the
// base tip, and rebase maps a repository slug to { oid, anchor } (or null for no ref) to tell repositories apart.
// `committed` shapes the read of the base branch's committed config. Each of ref, root and dot is a
// response spec: { body }, { raw }, { fail: { status, stderr } } or { sigterm: true }. By default the
// branch lookup resolves (`ref` is `refs/heads/` and the served baseRefName, unencoded), the root tree
// is empty and the .faff tree is absent. `onRef` writes a file when the branch lookup arrives.
export function installStubGh(overrides = {}) {
  const dir = mkdtempSync(join(tmpdir(), "faff1212-gh-"));
  const log = join(dir, "calls.log");
  const tokenLog = join(dir, "tokens.log");
  const mergeSentinel = join(dir, "merge-sentinel");
  const cfgFile = join(dir, "config.json");
  const cfg = {
    log, tokenLog, ids: FORGE_IDS, inheritedIds: INHERITED_IDS, mergeSentinel, repo: "owner/repo", prCreateUrl: "https://github.com/owner/repo/pull/9", rules: "pr",
    trust: { mode: "absent", toml: "" },
    prView: { headRefOid: SHA, headRefName: "feature", baseRefName: "main", state: "OPEN", url: "https://github.com/owner/repo/pull/1" },
    ...overrides,
  };
  writeFileSync(cfgFile, JSON.stringify(cfg));
  writeFileSync(join(dir, "gh"), STUB);
  chmodSync(join(dir, "gh"), 0o755);
  const calls = () => (existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
  return {
    dir,
    env: { ...process.env, PATH: `${dir}${delimiter}${process.env.PATH}`, STUB_GH_CONFIG: cfgFile },
    calls,
    // the plain (non-probe) trust-file contents reads: exactly one per invocation is the contract
    trustReads: () => calls().filter((a) => a[0] === "api" && !a.includes("-i") && a.join(" ").includes(".commissaire/trust.toml")),
    anyTrustCall: () => calls().filter((a) => a.join(" ").includes(".commissaire/trust.toml")),
    rulesReads: () => calls().filter((a) => a[0] === "api" && a.join(" ").includes("/rules/branches/")),
    // the committed read's calls, in the order the reader made them
    committedReads: () => calls().filter((a) => a[0] === "api" && /\/git\/(ref|trees|blobs)\//.test(a[1] ?? "")),
    // the inherited-anchor read's calls (base ref and object reads through graphql, and the compare), in order
    inheritedReads: () => calls().filter((a) => a[0] === "api" && (a[1] === "graphql" || /\/compare\//.test(a[1] ?? ""))),
    // one { args, token_sha256 } per call: the digest of the GH_TOKEN the call received, never the token
    tokenDigests: () => (existsSync(tokenLog) ? readFileSync(tokenLog, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []),
    merged: () => existsSync(mergeSentinel),
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

// --- committed-read fixtures ---------------------------------------------------------------------------

export const treeEntry = (path, mode, type, sha) => ({ path, mode, type, sha });
export const treeBody = (sha, entries, extra = {}) => ({ body: { sha, tree: entries, truncated: false, ...extra } });
export const blobBody = (text) => ({ body: { sha: FORGE_IDS.blob, size: Buffer.byteLength(text), content: Buffer.from(text, "utf8").toString("base64"), encoding: "base64" } });
export const sha256Hex = (text) => createHash("sha256").update(text).digest("hex");

// What the base branch holds, as the `committed` setting: `text` is the config file's content, `place`
// is "dot" for .faff/config.yaml or "root" for root .faffrc.yaml. With no `text` the base branch holds
// no config file.
export function committedConfig({ text, place = "dot" } = {}) {
  if (text === undefined) return {};
  if (place === "root") {
    return { root: treeBody(FORGE_IDS.root, [treeEntry(".faffrc.yaml", "100644", "blob", FORGE_IDS.blob)]), blobs: { [FORGE_IDS.blob]: blobBody(text) } };
  }
  return {
    root: treeBody(FORGE_IDS.root, [treeEntry(".faff", "040000", "tree", FORGE_IDS.dot)]),
    dot: treeBody(FORGE_IDS.dot, [treeEntry("config.yaml", "100644", "blob", FORGE_IDS.blob)]),
    blobs: { [FORGE_IDS.blob]: blobBody(text) },
  };
}

export const DECLARING_CONFIG = "autonomous:\n  unattended: true\n";
