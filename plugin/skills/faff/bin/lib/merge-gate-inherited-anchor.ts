// === region:factory — merge-gate-inherited-anchor, FAFF-1545: does the merge base already hold the named run's anchor for the issue ===
//
// A branch cut from the base branch after another change merged can name any anchor the base branch
// holds. This module answers one question for the merge gate and for `faff merge authorize`: does the
// commit where the head meets its base branch already hold `.faff/anchors/<run>/<issue>`? If it does,
// the head inherited that anchor and did not add it. Every doubt reads as `unreadable`. The git-only
// path reads the local object store with replace refs ignored. The pull-request path reads the forge
// by commit id and never reads a local ref.

const childProcess = require("node:child_process");
const nodePath = require("node:path");

export type InheritedAnchorState = "own" | "inherited" | "unreadable";

export interface InheritedAnchorRead {
  state: InheritedAnchorState;
  anchor_path: string;
  base_ref: string | null;
  merge_base: string | null;
  source: "local-ref" | "remote-base";
  detail: string | null;
}

interface CallResult {
  status?: number | null;
  stdout?: unknown;
  error?: { code?: unknown } | null;
}
export type GhCaller = (args: string[], options: { timeout: number; maxBuffer: number; cwd: string }) => CallResult;

export interface ReadArgs {
  transport: "local" | "remote";
  cwd: string;
  runDir: string;
  issue: string;
  headSha: string;
  base: string | null;
  repoSlug?: string | null;
  pr?: number | null;
  gh?: GhCaller;
}

type Step<T> = { ok: true; value: T } | { ok: false; what: string; why: string };
const ok = <T>(value: T): Step<T> => ({ ok: true, value });
const fail = (what: string, why: string): { ok: false; what: string; why: string } => ({ ok: false, what, why });

const BASE_TIP = "base tip";
const MERGE_BASE = "merge base";
const ANCHOR_PRESENCE = "anchor presence";
const OBJECT_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/g;
const GIT_TIMEOUT_MS = 15000;
const GH_TIMEOUT_MS = 60000;
const MAX_BUFFER = 16 * 1024 * 1024;
const REASON_LIMIT = 120;

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const isObjectId = (value: unknown): value is string => typeof value === "string" && OBJECT_ID.test(value);

function reasonOf(result: CallResult): string {
  if (result.error) {
    if (result.error.code === "ETIMEDOUT") return "timed out";
    return result.error.code === "ENOBUFS" ? "output too large" : "did not run";
  }
  return typeof result.status === "number" ? `exit ${result.status}` : "no exit status";
}

function oneLine(text: string): string {
  return text.replace(CONTROL_CHARS, " ").trim().slice(0, REASON_LIMIT);
}

// --- Git-only path: the local object store ------------------------------------------------------------

interface GitOutcome {
  status: number | null;
  stdout: string;
  why: string;
}

function git(cwd: string, args: string[]): GitOutcome {
  let result: CallResult;
  try {
    result = childProcess.spawnSync("git", ["--no-replace-objects", "--literal-pathspecs", ...args], { cwd, encoding: "utf8", timeout: GIT_TIMEOUT_MS, maxBuffer: MAX_BUFFER });
  } catch {
    return { status: null, stdout: "", why: "did not run" };
  }
  const stdout = typeof result.stdout === "string" ? result.stdout : "";
  return { status: result.error ? null : (result.status ?? null), stdout, why: reasonOf(result) };
}

function localBaseTip(cwd: string, base: string | null): Step<{ ref: string; tip: string }> {
  if (base === null || base === "" || base.includes("\0")) return fail(BASE_TIP, "no base branch name");
  const ref = `refs/heads/${base}`;
  const named = git(cwd, ["check-ref-format", ref]);
  if (named.status !== 0) return fail(BASE_TIP, "git does not accept the base branch name");
  const exact = git(cwd, ["show-ref", "--verify", "--hash", ref]);
  const id = exact.stdout.trim();
  if (exact.status !== 0 || !isObjectId(id)) return fail(BASE_TIP, `the base branch did not resolve (${exact.why})`);
  const peeled = git(cwd, ["rev-parse", "--verify", "--quiet", `${id}^{commit}`]);
  const tip = peeled.stdout.trim();
  if (peeled.status !== 0 || !isObjectId(tip)) return fail(BASE_TIP, `the base branch is not a commit (${peeled.why})`);
  return ok({ ref, tip });
}

type MergeBases = { kind: "found"; ids: string[] } | { kind: "none" };

function localMergeBases(cwd: string, headSha: string, tip: string): Step<MergeBases> {
  const found = git(cwd, ["merge-base", "--all", headSha, tip]);
  if (found.status === 0) {
    const ids = found.stdout.split("\n").map((line) => line.trim()).filter((line) => line !== "");
    if (ids.length === 0 || !ids.every(isObjectId)) return fail(MERGE_BASE, "git named no merge base");
    return ok({ kind: "found", ids });
  }
  if (found.status === 1 && found.stdout.trim() === "") return ok({ kind: "none" });
  return fail(MERGE_BASE, found.why);
}

function readLocal(args: ReadArgs, anchorPath: string): Step<{ ref: string; mergeBase: string | null }> {
  const tip = localBaseTip(args.cwd, args.base);
  if (!tip.ok) return tip;
  const bases = localMergeBases(args.cwd, args.headSha, tip.value.tip);
  if (!bases.ok) return bases;
  if (bases.value.kind === "none") return ok({ ref: tip.value.ref, mergeBase: null });
  for (const id of bases.value.ids) {
    const listed = git(args.cwd, ["ls-tree", "-z", "--full-tree", id, "--", anchorPath]);
    if (listed.status !== 0) return fail(ANCHOR_PRESENCE, listed.why);
    if (listed.stdout !== "") return ok({ ref: tip.value.ref, mergeBase: id });
  }
  return ok({ ref: tip.value.ref, mergeBase: null });
}

// --- Pull-request path: the forge --------------------------------------------------------------------

const BASE_REF_QUERY = "query FaffInheritedBase($owner:String!,$name:String!,$number:Int!){" +
  "repository(owner:$owner,name:$name){pullRequest(number:$number){" +
  "number baseRefName baseRef{name target{__typename ... on Commit{oid}}}}}}";

const OBJECT_QUERY = "query FaffInheritedAnchor($owner:String!,$name:String!,$mergeBase:GitObjectID!,$expression:String!){" +
  "repository(owner:$owner,name:$name){mergeBase:object(oid:$mergeBase){__typename} anchor:object(expression:$expression){__typename}}}";

function callGh(gh: GhCaller, cwd: string, args: string[], what: string): Step<unknown> {
  let result: CallResult;
  try {
    result = gh(args, { timeout: GH_TIMEOUT_MS, maxBuffer: MAX_BUFFER, cwd });
  } catch {
    return fail(what, "did not run");
  }
  if (result.error || result.status !== 0) return fail(what, reasonOf(result));
  if (typeof result.stdout !== "string") return fail(what, "no body");
  try {
    return ok(JSON.parse(result.stdout));
  } catch {
    return fail(what, "not JSON");
  }
}

function graphqlRepository(body: unknown, what: string): Step<Record<string, unknown>> {
  if (!isRecord(body)) return fail(what, "wrong shape");
  if (body["errors"] !== undefined && !(Array.isArray(body["errors"]) && body["errors"].length === 0)) return fail(what, "the forge reported an error");
  const data = body["data"];
  const repository = isRecord(data) ? data["repository"] : null;
  if (!isRecord(repository)) return fail(what, "wrong shape");
  return ok(repository);
}

function remoteBaseTip(gh: GhCaller, args: ReadArgs, owner: string, name: string): Step<{ ref: string; tip: string }> {
  const { pr } = args;
  if (typeof pr !== "number" || !Number.isSafeInteger(pr) || pr < 1) return fail(BASE_TIP, "no pull request number");
  const body = callGh(gh, args.cwd, ["api", "graphql", "-f", `owner=${owner}`, "-f", `name=${name}`, "-F", `number=${pr}`, "-f", `query=${BASE_REF_QUERY}`], BASE_TIP);
  if (!body.ok) return body;
  const repository = graphqlRepository(body.value, BASE_TIP);
  if (!repository.ok) return repository;
  const row = repository.value["pullRequest"];
  if (!isRecord(row) || row["number"] !== pr) return fail(BASE_TIP, "the pull request did not come back");
  const baseRefName = row["baseRefName"];
  const baseRef = row["baseRef"];
  if (typeof baseRefName !== "string" || baseRefName === "" || !isRecord(baseRef) || baseRef["name"] !== baseRefName) return fail(BASE_TIP, "the base ref is gone or differs");
  if (args.base !== null && args.base !== baseRefName) return fail(BASE_TIP, "the base ref differs from the pull request view");
  const target = baseRef["target"];
  if (!isRecord(target) || target["__typename"] !== "Commit" || !isObjectId(target["oid"])) return fail(BASE_TIP, "the base ref names no commit");
  return ok({ ref: `refs/heads/${baseRefName}`, tip: target["oid"] });
}

function remoteMergeBase(gh: GhCaller, args: ReadArgs, slug: string, tip: string): Step<string> {
  if (!isObjectId(args.headSha)) return fail(MERGE_BASE, "the head is not a commit id");
  const body = callGh(gh, args.cwd, ["api", `repos/${slug}/compare/${tip}...${args.headSha}`, "--jq", "{base: .base_commit.sha, merge_base: .merge_base_commit.sha}"], MERGE_BASE);
  if (!body.ok) return body;
  const compared = body.value;
  if (!isRecord(compared) || compared["base"] !== tip || !isObjectId(compared["merge_base"])) return fail(MERGE_BASE, "the comparison is in the wrong shape");
  return ok(compared["merge_base"]);
}

function remoteAnchorAt(gh: GhCaller, args: ReadArgs, owner: string, name: string, mergeBase: string, anchorPath: string): Step<boolean> {
  const body = callGh(gh, args.cwd, ["api", "graphql", "-f", `owner=${owner}`, "-f", `name=${name}`, "-f", `mergeBase=${mergeBase}`, "-f", `expression=${mergeBase}:${anchorPath}`, "-f", `query=${OBJECT_QUERY}`], ANCHOR_PRESENCE);
  if (!body.ok) return body;
  const repository = graphqlRepository(body.value, ANCHOR_PRESENCE);
  if (!repository.ok) return repository;
  const commit = repository.value["mergeBase"];
  if (!isRecord(commit) || commit["__typename"] !== "Commit") return fail(ANCHOR_PRESENCE, "the merge base is not a commit the forge has");
  const anchor = repository.value["anchor"];
  if (anchor === null) return ok(false);
  return isRecord(anchor) && typeof anchor["__typename"] === "string" ? ok(true) : fail(ANCHOR_PRESENCE, "the anchor lookup is in the wrong shape");
}

function readRemote(args: ReadArgs, anchorPath: string): Step<{ ref: string; mergeBase: string | null }> {
  const { validRepoSlug } = require("./merge-gate-effects");
  const slug = args.repoSlug;
  if (typeof slug !== "string" || !validRepoSlug(slug)) return fail(BASE_TIP, "the repository slug is missing or invalid");
  const [owner = "", name = ""] = slug.split("/");
  const gh: GhCaller = args.gh ?? require("./merge-gate-gh").runGh;
  const tip = remoteBaseTip(gh, args, owner, name);
  if (!tip.ok) return tip;
  const mergeBase = remoteMergeBase(gh, args, slug, tip.value.tip);
  if (!mergeBase.ok) return mergeBase;
  const present = remoteAnchorAt(gh, args, owner, name, mergeBase.value, anchorPath);
  if (!present.ok) return present;
  return ok({ ref: tip.value.ref, mergeBase: present.value ? mergeBase.value : null });
}

// --- Entry point ---------------------------------------------------------------------------------------

export function readInheritedAnchor(args: ReadArgs): InheritedAnchorRead {
  const anchor_path = `.faff/anchors/${nodePath.basename(args.runDir)}/${args.issue}`;
  const source = args.transport === "remote" ? "remote-base" : "local-ref";
  let outcome: Step<{ ref: string; mergeBase: string | null }>;
  try {
    outcome = args.transport === "remote" ? readRemote(args, anchor_path) : readLocal(args, anchor_path);
  } catch {
    outcome = fail(MERGE_BASE, "the read stopped on an unexpected error");
  }
  if (!outcome.ok) {
    return { state: "unreadable", anchor_path, base_ref: null, merge_base: null, source, detail: oneLine(`${outcome.what} read failed (${outcome.why})`) };
  }
  const { ref, mergeBase } = outcome.value;
  return { state: mergeBase === null ? "own" : "inherited", anchor_path, base_ref: ref, merge_base: mergeBase, source, detail: null };
}

// The blocker line for a read that is not `own`; null when the head carries its own anchor.
export function inheritedAnchorBlocker(read: InheritedAnchorRead): string | null {
  if (read.state === "own") return null;
  if (read.state === "inherited") {
    return `inherited anchor: ${read.anchor_path} is already at merge base ${read.merge_base} of ${read.base_ref}, so this change did not add it; the gate refuses a change that inherited its anchor`;
  }
  return `inherited anchor check failed: ${read.detail ?? "a read failed"}; the gate cannot tell whether this change added ${read.anchor_path}, so it refuses`;
}
