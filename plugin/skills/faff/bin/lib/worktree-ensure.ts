import { carryDependencyHandoff } from "./dependency-readiness";
// ===========================================================================
// === region:factory — worktree-ensure — FAFF-1415: graft's Step 3 worktree provisioning as one command ===
//
// `faff worktree ensure` finds or creates an issue's build worktree and returns one typed result:
// where the worktree is (`wt`), how it got there (`mode`, `cause`) and what state its work is in
// (`resume_at`: start, existing, gate, review). It composes the existing primitives
// (worktree-check, worktree-heal, build-progress read, resume-store restore, conventions mine/get,
// the worktree-root resolver, setup-worktree.sh and remote-diff-base.sh) and re-implements none of
// them; the git steps the prose used to describe (rebase, recreate) run here, from the primitives'
// JSON. It makes no tracker call: the agent passes the tracker's branch hint and, for the hold
// check, labels from a fresh read. Every disposition exits 0; exit 2 is bad invocation only.
// ===========================================================================

const fs: typeof import("node:fs") = require("node:fs");
const os: typeof import("node:os") = require("node:os");
const path: PathApi = require("node:path");
const crypto: CryptoApi = require("node:crypto");
const childProcess: ChildProcessApi = require("node:child_process");

// --- Typed views of the modules this command composes (no casts: the annotation types `require`). ---

interface PathApi {
  delimiter: string;
  join(...parts: string[]): string;
  resolve(...parts: string[]): string;
  dirname(p: string): string;
  basename(p: string): string;
}
interface HashApi {
  update(data: Uint8Array): HashApi;
  digest(encoding: "hex"): string;
}
interface CryptoApi {
  createHash(algorithm: string): HashApi;
}
type SpawnOpts = { cwd: string; env: NodeJS.ProcessEnv };
type StringSpawn = { status: number | null; stdout: string; stderr: string; error?: Error };
type FaffOptions = { input?: string; timeout?: number };
interface ChildProcessApi {
  spawnSync(cmd: string, args: string[], opts: SpawnOpts & { encoding: "utf8"; killSignal?: "SIGKILL" } & FaffOptions): StringSpawn;
  spawnSync(cmd: string, args: string[], opts: SpawnOpts & { stdio: ["ignore", number, "ignore"] }): { status: number | null };
}
interface LightsOutApi {
  resolveWorktreeRoot(repoRoot: string, env: NodeJS.ProcessEnv, cfg: unknown): { root: string; source: string };
  isStrictlyUnderRoot(root: string, candidate: string): boolean;
}
interface ConfigApi {
  loadConfig(root: string): unknown[];
  resolveLabelPrefix(root: string): { prefix?: string; error?: string };
  resolveControlLabels(root: string): { names?: { [role: string]: string }; error?: string };
}
interface BuildProgressApi {
  writeBuildProgress(runDir: string, issue: string, diffHash: string, branch: string, opts: { quiet: boolean }): number;
}
interface LabelsApi {
  controlLabels(prefix: string, names: { [role: string]: string }): Array<{ role: string; name: string }>;
}
interface WorktreePruneApi {
  tokenMatch(haystack: string, want: string): boolean;
}
interface SharedInfraApi {
  findRoot(): string;
  probeMainWorktree(root: string): string | null;
}
type ParsedArgs = { values: { [flag: string]: unknown }; errors: unknown[] };
interface ArgvApi {
  parseArgs(argv: string[], spec: unknown): ParsedArgs;
  usageError(errors: unknown[], usage: string): number;
}

const lightsOut: LightsOutApi = require("./lights-out");
const configApi: ConfigApi = require("./config");
const labelsApi: LabelsApi = require("./labels");
const worktreePrune: WorktreePruneApi = require("./worktree-prune");
const sharedInfra: SharedInfraApi = require("./shared-infra");
const argvApi: ArgvApi = require("./argv");

const ENTRYPOINT = path.resolve(__dirname, "..", "faff");
// The bundled faff-graft skill dir, beside this module's install: plugin/skills/faff/bin/lib -> plugin/skills/faff-graft.
const GRAFT_SKILL_DIR = path.resolve(__dirname, "..", "..", "..", "faff-graft");
const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

// --- The result (spec section 3). ---

export type Mode = "interactive" | "autonomous";
export type Disposition = "ready" | "hand-over" | "parked" | "needs-human" | "claimed-by-peer";
export type ResumeAt = "start" | "existing" | "gate" | "review";
export type WtMode = "reused" | "rebased" | "healed" | "resumed" | "resumed-from-store" | "fresh";

export interface EnsureResult {
  issue: string;
  disposition: Disposition;
  mode: WtMode | null;
  cause: string;
  resume_at: ResumeAt | null;
  wt: string | null;
  branch: string;
  base_ref: string | null;
  // FAFF-1454: on a fresh result only, the new worktree's HEAD (the commit it was created from).
  base_sha?: string | null;
  behind: number | null;
  setup_script: "bundled" | "project" | null;
  graft_skill_dir: string;
  resume: { cause: unknown; dialogue: unknown } | null;
  detail: { [key: string]: unknown };
  warnings: string[];
}

export interface EnsureArgs {
  issue: string;
  mode: Mode;
  slug: string;
  trackerBranch: string | null;
  labels: string | null;
  runDir: string | null;
  root: string;
}

// Child processes and file probes, injectable so tests drive every branch.
export interface Deps {
  faff(args: string[], cwd: string, opts?: FaffOptions): StringSpawn;
  git(args: string[], cwd: string): StringSpawn;
  gitNet(args: string[], cwd: string): StringSpawn;
  gitDiffHash(base: string, feature: string, cwd: string): string | null;
  bash(script: string, args: string[], cwd: string): StringSpawn;
  isDir(p: string): boolean;
  isFile(p: string): boolean;
  lstat(p: string): "none" | "symlink" | "other";
  realpath(p: string): string;
  env: NodeJS.ProcessEnv;
  graftSkillDir: string;
}

// The network bound remote-diff-base.sh applies (FAFF-708/744): FAFF_GIT_NET_TIMEOUT seconds when a
// positive integer, else 30; no credential prompt; ssh gets its own connect and liveness bound unless
// the operator set GIT_SSH_COMMAND. A fetch that overruns is killed and reads as a failed fetch.
function netTimeoutSecs(env: NodeJS.ProcessEnv): number {
  const raw = env.FAFF_GIT_NET_TIMEOUT ?? "";
  return /^[0-9]+$/.test(raw) && Number(raw) > 0 ? Number(raw) : 30;
}
function netEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const t = netTimeoutSecs(env);
  const ssh = env.GIT_SSH_COMMAND !== undefined && env.GIT_SSH_COMMAND !== ""
    ? env.GIT_SSH_COMMAND
    : `ssh -o BatchMode=yes -o ConnectTimeout=${t} -o ServerAliveInterval=${t} -o ServerAliveCountMax=1`;
  return { ...env, GIT_TERMINAL_PROMPT: "0", GIT_SSH_COMMAND: ssh };
}

// This install's bin dir first, then the caller's PATH with empty entries dropped (an empty entry
// would put the current directory on the search path).
function provisionerPath(pathEnv: string | undefined): string {
  return [path.dirname(ENTRYPOINT), ...(pathEnv ?? "").split(path.delimiter)].filter((e) => e !== "").join(path.delimiter);
}

function realDeps(env: NodeJS.ProcessEnv = process.env): Deps {
  const run = (cmd: string, args: string[], cwd: string, opts: FaffOptions = {}): StringSpawn => {
    const r = childProcess.spawnSync(cmd, args, { cwd, env, encoding: "utf8", ...opts });
    return { status: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
  };
  return {
    faff: (args, cwd, opts) => run(process.execPath, [ENTRYPOINT, ...args], cwd, opts),
    git: (args, cwd) => run("git", args, cwd),
    gitNet: (args, cwd) => {
      const r = childProcess.spawnSync("git", args, { cwd, env: netEnv(env), encoding: "utf8", timeout: netTimeoutSecs(env) * 1000, killSignal: "SIGKILL" });
      return { status: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
    },
    gitDiffHash: (base, feature, cwd) => gitDiffHash(base, feature, cwd, env),
    // The provisioner resolves the worktree root through `faff worktree-root`, found on PATH. Put this
    // install's bin dir first so it uses the same resolver the step-6 root assert uses; every other
    // variable (FAFF_WORKTREE_BASE_REF, SKIP_NPM_PACKAGES_INSTALL, ...) passes through unchanged.
    bash: (script, args, cwd) => {
      const r = childProcess.spawnSync("bash", [script, ...args], { cwd, env: { ...env, PATH: provisionerPath(env.PATH) }, encoding: "utf8" });
      return { status: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
    },
    isDir: (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } },
    lstat: (p) => { try { return fs.lstatSync(p).isSymbolicLink() ? "symlink" : "other"; } catch { return "none"; } },
    isFile: (p) => { try { return fs.existsSync(p) && !fs.statSync(p).isDirectory(); } catch { return false; } },
    realpath: (p) => { try { return fs.realpathSync(p); } catch { return p; } },
    env,
    graftSkillDir: GRAFT_SKILL_DIR,
  };
}

// --- Untyped-JSON helpers. ---

function isRecord(v: unknown): v is object {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
function field(o: unknown, key: string): unknown {
  return isRecord(o) ? Reflect.get(o, key) : undefined;
}
function str(v: unknown): string | undefined {
  return typeof v === "string" ? v : undefined;
}
function parseJson(text: string): unknown {
  try { return JSON.parse(text); } catch { return undefined; }
}
function firstLine(text: string): string {
  return (text.split("\n").find((l) => l.trim() !== "") ?? "").trim();
}
function lastLine(text: string): string {
  const lines = text.split("\n").map((l) => l.trim()).filter((l) => l !== "");
  return lines[lines.length - 1] ?? "";
}

// A bad invocation (exit 2). Thrown only before anything is created on disk.
class EnsureUsageError extends Error {}

// --- The procedure (spec section 4.1). ---

// The state threaded through the procedure; finish() turns it into a result.
interface State {
  args: EnsureArgs;
  deps: Deps;
  branch: string;
  warnings: string[];
  detail: { [key: string]: unknown };
  baseRef: string | null;
  behind: number | null;
}

function blocked(s: State, cause: string, wt: string | null, extra: { [key: string]: unknown } = {}): EnsureResult {
  const auto = s.args.mode === "autonomous";
  return result(s, auto ? "parked" : "hand-over", null, cause, null, wt, null, null, extra);
}

function result(
  s: State,
  disposition: Disposition,
  mode: WtMode | null,
  cause: string,
  resumeAt: ResumeAt | null,
  wt: string | null,
  setupScript: "bundled" | "project" | null,
  resume: { cause: unknown; dialogue: unknown } | null,
  extra: { [key: string]: unknown } = {},
): EnsureResult {
  return {
    issue: s.args.issue,
    disposition,
    mode,
    cause,
    resume_at: resumeAt,
    wt,
    branch: s.branch,
    base_ref: s.baseRef,
    behind: s.behind,
    setup_script: setupScript,
    graft_skill_dir: s.deps.graftSkillDir,
    resume,
    detail: { ...s.detail, ...extra },
    warnings: s.warnings,
  };
}

// Step 1: the branch name from the branch_naming scheme.
function resolveBranch(args: EnsureArgs, deps: Deps, warnings: string[]): string {
  const mine = deps.faff(["conventions", "mine"], args.root);
  if (mine.status !== 0) warnings.push(`conventions mine failed (exit ${String(mine.status)}); branch_naming resolved without the cache`);
  const get = deps.faff(["conventions", "get", "branch_naming"], args.root);
  let scheme = get.status === 0 ? get.stdout.trim() : "";
  if (scheme === "") {
    warnings.push(`conventions get branch_naming failed (exit ${String(get.status)}); using issue-slug`);
    scheme = "issue-slug";
  }
  return selectIssueBranch(args.issue, args.slug, args.trackerBranch, scheme,
    (name) => deps.git(["check-ref-format", "--branch", name], args.root).status === 0, warnings);
}

function selectIssueBranch(issue: string, slug: string, trackerBranch: string | null, scheme: string,
                           validRef: (name: string) => boolean, warnings: string[]): string {
  const issueSlug = `${issue}-${slug}`;
  let branch = issueSlug;
  if (scheme === "slash-scoped") branch = `feature/${issueSlug}`;
  else if (scheme === "tracker-hint" && trackerBranch !== null) {
    const hint = trackerBranch;
    const valid = validRef(hint);
    if (valid && worktreePrune.tokenMatch(hint, issue)) branch = hint;
    else warnings.push(`tracker branch hint ${JSON.stringify(hint)} ${valid ? "does not carry the issue id" : "is not a valid branch name"}; using ${issueSlug}`);
  }
  if (!validRef(branch)) {
    throw new EnsureUsageError(`branch name ${JSON.stringify(branch)} fails git check-ref-format --branch`);
  }
  return branch;
}

type Check = { status: number | null; json: unknown };
function worktreeCheck(s: State): Check {
  const r = s.deps.faff(["worktree-check", "--issue", s.args.issue, "--root", s.args.root, "--json"], s.args.root);
  return { status: r.status, json: parseJson(r.stdout.trim()) };
}

// The reuse outcome of one worktree-check run: fresh, rebased, or a blocker.
type Reuse = { kind: "reuse"; wt: string; rebased: boolean } | { kind: "blocked"; out: EnsureResult } | { kind: "none" } | { kind: "clobbered" } | { kind: "uncertifiable"; reason: string };

function reuseFrom(s: State, chk: Check): Reuse {
  if (chk.status === 0 || chk.status === 1) {
    const wt = str(field(chk.json, "worktree_path"));
    const baseRef = str(field(chk.json, "base_ref"));
    if (wt === undefined || baseRef === undefined) return { kind: "uncertifiable", reason: "unreadable-behind" };
    const behind = field(chk.json, "behind");
    s.baseRef = baseRef;
    s.behind = typeof behind === "number" ? behind : null;
    const checkedOut = str(field(chk.json, "branch"));
    if (checkedOut !== undefined && checkedOut !== s.branch) s.warnings.push(`checked-out branch ${checkedOut} differs from expected ${s.branch}`);
    if (chk.status === 0) return { kind: "reuse", wt, rebased: false };
    process.stderr.write(`faff worktree ensure: ${wt} is ${String(s.behind)} commit(s) behind ${baseRef}; rebasing in place\n`);
    const stale = { worktree_path: wt, base_ref: baseRef, behind: s.behind };
    const fetch = s.deps.gitNet(["-C", wt, "fetch"], s.args.root);
    if (fetch.status !== 0) s.warnings.push(`git fetch in ${wt} failed (exit ${String(fetch.status)}); rebasing onto ${baseRef} as worktree-check fetched it`);
    const rebase = s.deps.git(["-C", wt, "rebase", baseRef], s.args.root);
    if (rebase.status === 0) return { kind: "reuse", wt, rebased: true };
    if (s.args.mode === "autonomous") {
      const abort = s.deps.git(["-C", wt, "rebase", "--abort"], s.args.root);
      if (abort.status !== 0) {
        return { kind: "blocked", out: result(s, "needs-human", null, "rebase-abort-failed", null, wt, null, null, { ...stale, abort_exit: abort.status, abort_stderr: firstLine(abort.stderr) }) };
      }
    }
    return { kind: "blocked", out: blocked(s, "rebase-conflict", wt, stale) };
  }
  const reason = str(field(chk.json, "reason")) ?? "git-unavailable";
  if (reason === "no-worktree") return { kind: "none" };
  if (reason === "clobbered-recoverable") return { kind: "clobbered" };
  return { kind: "uncertifiable", reason };
}

// Step 3's diff check, shared by the checkpoint and the store: the remote-backed three-dot diff hash.
type Verify = { kind: "match"; branch: string; fref: string; tip: string } | { kind: "mismatch" } | { kind: "blocked"; out: EnsureResult };

function gitDiffHash(base: string, feature: string, cwd: string, env: NodeJS.ProcessEnv): string | null {
  try {
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "faff-checkpoint-diff-"));
    try {
      // The caller is synchronous. Redirect Git's raw bytes to a private file, then hash bounded
      // reads. A non-zero Git status can leave a partial file, which must never become a hash.
      const fd = fs.openSync(path.join(scratch, "diff"), "w+", 0o600);
      try {
        const diff = childProcess.spawnSync("git", ["diff", `${base}...${feature}`], { cwd, env, stdio: ["ignore", fd, "ignore"] });
        if (diff.status !== 0) return null;
        const hash = crypto.createHash("sha256");
        const chunk = Buffer.alloc(64 * 1024);
        let offset = 0;
        let count: number;
        while ((count = fs.readSync(fd, chunk, 0, chunk.length, offset)) > 0) {
          hash.update(chunk.subarray(0, count));
          offset += count;
        }
        return hash.digest("hex");
      } finally {
        fs.closeSync(fd);
      }
    } finally {
      fs.rmSync(scratch, { force: true, recursive: true });
    }
  } catch {
    return null;
  }
}

function verifyCheckpoint(s: State, record: unknown): Verify {
  const build = field(record, "build");
  const branch = str(field(build, "branch"));
  const hash = str(field(build, "diff_hash"));
  if (branch === undefined || branch === "" || hash === undefined) return { kind: "mismatch" };
  const baseRun = s.deps.bash(path.join(s.deps.graftSkillDir, "remote-diff-base.sh"), [], s.args.root);
  const base = baseRun.status === 0 ? baseRun.stdout.trim() : "";
  if (base === "") return { kind: "blocked", out: blocked(s, "resume-base-unresolvable", null, { exit: baseRun.status, stderr: firstLine(baseRun.stderr) }) };
  s.baseRef = base;
  const fref = base.startsWith("origin/") ? `origin/${branch}` : branch;
  const tipRun = s.deps.git(["rev-parse", "--verify", "--quiet", `${fref}^{commit}`], s.args.root);
  const tip = tipRun.status === 0 ? tipRun.stdout.trim() : "";
  if (tip === "") return { kind: "mismatch" };
  const cur = s.deps.gitDiffHash(base, fref, s.args.root);
  return cur === hash ? { kind: "match", branch, fref, tip } : { kind: "mismatch" };
}

function hasOrigin(s: State): boolean {
  return s.deps.git(["remote", "get-url", "origin"], s.args.root).status === 0;
}

// The registered worktrees as {path, branch, head}.
function registeredWorktrees(s: State): Array<{ path: string; branch: string | null; head: string | null }> {
  const r = s.deps.git(["worktree", "list", "--porcelain"], s.args.root);
  const out: Array<{ path: string; branch: string | null; head: string | null }> = [];
  if (r.status !== 0) return out;
  let cur: { path: string; branch: string | null; head: string | null } | null = null;
  for (const line of r.stdout.split("\n")) {
    if (line.startsWith("worktree ")) { if (cur !== null) out.push(cur); cur = { path: line.slice(9).trim(), branch: null, head: null }; }
    else if (cur === null) continue;
    else if (line.startsWith("HEAD ")) cur.head = line.slice(5).trim();
    else if (line.startsWith("branch ")) cur.branch = line.slice(7).trim().replace(/^refs\/heads\//, "");
  }
  if (cur !== null) out.push(cur);
  return out;
}

function samePath(s: State, a: string, b: string): boolean {
  return path.resolve(s.deps.realpath(a)) === path.resolve(s.deps.realpath(b));
}

function worktreeRootDir(s: State): string {
  const loaded = configApi.loadConfig(s.args.root);
  return lightsOut.resolveWorktreeRoot(s.args.root, s.deps.env, loaded[0]).root;
}

// recreate(b, fref): a worktree for the verified branch, never resetting a local branch.
type Recreate = { kind: "ok"; wt: string } | { kind: "blocked"; out: EnsureResult };

function recreate(s: State, v: { branch: string; fref: string; tip: string }): Recreate {
  const b = v.branch;
  if (hasOrigin(s)) {
    const f = s.deps.gitNet(["fetch", "origin"], s.args.root);
    if (f.status !== 0) return { kind: "blocked", out: blocked(s, "resume-recreate-failed", null, { stage: "fetch", exit: f.status, stderr: firstLine(f.stderr) }) };
  }
  const local = s.deps.git(["rev-parse", "--verify", "--quiet", `refs/heads/${b}^{commit}`], s.args.root);
  if (local.status === 0 && local.stdout.trim() !== v.tip) {
    return { kind: "blocked", out: blocked(s, "resume-branch-diverged", null, { branch: b, local_tip: local.stdout.trim(), verified_tip: v.tip }) };
  }
  const rootDir = worktreeRootDir(s);
  const wtPath = path.join(rootDir, b.replace(/\//g, "-"));
  if (!lightsOut.isStrictlyUnderRoot(rootDir, wtPath)) {
    return { kind: "blocked", out: blocked(s, "resume-recreate-failed", wtPath, { resolved_root: rootDir }) };
  }
  // What keeps the worktree inside the root: the strictly-under-root assert on the path above, and
  // the symlink refusal (dangling or not) just below. The slug flattens `/`, so the path's parent is
  // always the root itself and only a link at the path could lead outside it. A link planted between
  // this probe and the add is outside this check; the build claim keeps one runner per issue, and the
  // step-6 root assert still refuses a worktree that resolves outside the root.
  const onDisk = s.deps.lstat(wtPath);
  if (onDisk === "symlink") return { kind: "blocked", out: blocked(s, "resume-recreate-failed", wtPath, { reason: "path is a symlink" }) };
  const existing = registeredWorktrees(s).find((w) => samePath(s, w.path, wtPath));
  if (existing !== undefined) {
    if (existing.branch === b && existing.head === v.tip) return { kind: "ok", wt: wtPath };
    return { kind: "blocked", out: blocked(s, "resume-recreate-failed", wtPath, { registered_branch: existing.branch, registered_head: existing.head }) };
  }
  if (onDisk !== "none") return { kind: "blocked", out: blocked(s, "resume-recreate-failed", wtPath, { reason: "path already exists" }) };
  const add = s.deps.git(["worktree", "add", wtPath, b], s.args.root);
  if (add.status !== 0) return { kind: "blocked", out: blocked(s, "resume-recreate-failed", wtPath, { stderr: firstLine(add.stderr) }) };
  const head = s.deps.git(["-C", wtPath, "rev-parse", "HEAD"], s.args.root);
  if (head.status !== 0 || head.stdout.trim() !== v.tip) {
    return { kind: "blocked", out: blocked(s, "resume-recreate-failed", wtPath, { head: head.stdout.trim(), verified_tip: v.tip }) };
  }
  return { kind: "ok", wt: wtPath };
}

function holdLabelNames(root: string): string[] {
  const p = configApi.resolveLabelPrefix(root);
  if (p.error !== undefined || p.prefix === undefined) throw new EnsureUsageError(p.error ?? "tracking.label_prefix did not resolve");
  const n = configApi.resolveControlLabels(root);
  if (n.error !== undefined || n.names === undefined) throw new EnsureUsageError(n.error ?? "tracking.control_labels did not resolve");
  return labelsApi.controlLabels(p.prefix, n.names).filter((l) => l.role === "awaiting-review" || l.role === "awaiting-adjudication").map((l) => l.name);
}

function parseLabels(raw: string | null): string[] {
  if (raw === null) throw new EnsureUsageError("--labels is required when the resume-store hold check is reached (autonomous, no worktree, no checkpoint)");
  const v = parseJson(raw);
  if (!Array.isArray(v) || !v.every((x) => typeof x === "string")) throw new EnsureUsageError("--labels must be a JSON array of strings");
  return v.filter((x) => typeof x === "string");
}

// The pre-step-6 outcome: a worktree to check, or a finished (non-ready) result.
type Placed = { kind: "placed"; wt: string; mode: WtMode; cause: string; resumeAt: ResumeAt; setupScript: "bundled" | "project" | null; resume: { cause: unknown; dialogue: unknown } | null; baseSha?: string | null } | { kind: "done"; out: EnsureResult };

// The base a fresh worktree is branched from, resolved before the script runs (FAFF-1454 section
// 3.5): a pinned FAFF_WORKTREE_BASE_REF verbatim; for a project script, unknown (null, with a
// warning); for the bundled script with an origin, the origin/<default> remote-diff-base.sh resolves
// (reusing the one this run's resume check already resolved, so it runs once); git-only, the root
// checkout's branch, or HEAD when detached, which is what the bundled script branches from.
function freshBase(s: State, which: "project" | "bundled", origin: boolean): string | null {
  const pinned = str(s.deps.env.FAFF_WORKTREE_BASE_REF);
  if (pinned !== undefined && pinned !== "") return pinned;
  if (which === "project") {
    s.warnings.push("base_ref unknown for a project setup script; see base_sha");
    return null;
  }
  if (!origin) {
    const head = s.deps.git(["symbolic-ref", "--short", "HEAD"], s.args.root);
    const name = head.status === 0 ? head.stdout.trim() : "";
    return name === "" ? "HEAD" : name;
  }
  if (s.baseRef !== null) return s.baseRef;
  const r = s.deps.bash(path.join(s.deps.graftSkillDir, "remote-diff-base.sh"), [], s.args.root);
  const base = r.status === 0 ? r.stdout.trim() : "";
  if (base !== "") return base;
  s.warnings.push(`base_ref unresolved: remote-diff-base.sh exited ${String(r.status)}`);
  return null;
}

// FAFF-1454 section 3.2: does origin already carry this branch? Each name is checked with its own
// call, so the refusal names the ref that matched. Exit 0 is a match, 2 is no such branch, and any
// other exit fails closed.
function remoteBranchRefusal(s: State, names: string[]): { [key: string]: unknown } | null {
  const matched: string[] = [];
  for (const name of names) {
    const r = s.deps.gitNet(["ls-remote", "--exit-code", "--heads", "origin", `refs/heads/${name}`], s.args.root);
    if (r.status === 0) matched.push(name);
    else if (r.status !== 2) return { reason: "remote branch check failed", exit: r.status };
  }
  if (matched.length === 0) return null;
  return { reason: "remote branch exists", branch: matched.length === 1 ? matched[0] : matched };
}

// Step 5: a fresh worktree from the provisioning script.
function freshCreate(s: State, cause: string): Placed {
  const project = path.join(s.args.root, "scripts", "setup-worktree.sh");
  const bundled = path.join(s.deps.graftSkillDir, "setup-worktree.sh");
  let script: string;
  let which: "project" | "bundled";
  if (s.deps.isFile(project)) { script = project; which = "project"; }
  else if (s.deps.isFile(bundled)) { script = bundled; which = "bundled"; }
  else return { kind: "done", out: blocked(s, "setup-script-unresolvable", null, { tried: [project, bundled] }) };
  // FAFF-1454 section 3.1: before any script runs, refuse a symlink (dangling or not) or an existing
  // entry at the path, by the flattened name the bundled script creates and recreate builds.
  const flat = s.branch.replace(/\//g, "-");
  const wtPath = path.join(worktreeRootDir(s), flat);
  const onDisk = s.deps.lstat(wtPath);
  if (onDisk === "symlink") return { kind: "done", out: blocked(s, "setup-refused", null, { reason: "path is a symlink", path: wtPath }) };
  if (onDisk !== "none") return { kind: "done", out: blocked(s, "setup-refused", null, { reason: "path already exists", path: wtPath }) };
  const origin = hasOrigin(s);
  if (origin) {
    const refusal = remoteBranchRefusal(s, flat === s.branch ? [flat] : [flat, s.branch]);
    if (refusal !== null) return { kind: "done", out: blocked(s, "setup-refused", null, refusal) };
  }
  const base = freshBase(s, which, origin);
  const out = s.deps.bash(script, [s.branch, s.args.root], s.args.root);
  const wt = lastLine(out.stdout);
  if (out.status !== 0 || wt === "") {
    return { kind: "done", out: blocked(s, "setup-failed", null, { exit: out.status, setup_log: path.join(worktreeRootDir(s), "setup.log") }) };
  }
  s.baseRef = base;
  const head = s.deps.git(["-C", wt, "rev-parse", "HEAD"], s.args.root);
  const sha = head.status === 0 ? head.stdout.trim() : "";
  if (sha === "") s.warnings.push(`base_sha unresolved: git rev-parse HEAD in ${wt} exited ${String(head.status)}`);
  return { kind: "placed", wt, mode: "fresh", cause, resumeAt: "start", setupScript: which, resume: null, baseSha: sha === "" ? null : sha };
}

// Steps 3 and 4: the autonomous resume checks, then the fresh create.
function noWorktree(s: State): Placed {
  if (s.args.mode === "interactive") return freshCreate(s, "no-worktree");
  const runDir = s.args.runDir;
  if (runDir === null) throw new EnsureUsageError("autonomous mode requires --run-dir or $FAFF_RUN_DIR");
  const cp = s.deps.faff(["build-progress", "read", runDir, s.args.issue], s.args.root);
  if (cp.status === 0) {
    const v = verifyCheckpoint(s, parseJson(cp.stdout.trim()));
    if (v.kind === "blocked") return { kind: "done", out: v.out };
    if (v.kind === "match") {
      const r = recreate(s, v);
      if (r.kind === "blocked") return { kind: "done", out: r.out };
      return { kind: "placed", wt: r.wt, mode: "resumed", cause: "checkpoint-match", resumeAt: "gate", setupScript: null, resume: null };
    }
    return freshCreate(s, "checkpoint-mismatch");
  }

  // Step 4: no checkpoint. The store is read only under a hold label.
  const labels = parseLabels(s.args.labels);
  const holds = holdLabelNames(s.args.root);
  const storeRoot = path.join(s.args.root, ".faff", "resume");
  const storePath = path.join(storeRoot, s.args.issue);
  if (!labels.some((l) => holds.includes(l))) {
    if (s.deps.isDir(storePath)) {
      s.warnings.push(`resume store present but no hold label passed; building fresh (${storePath})`);
      s.detail.store_path = storePath;
    }
    return freshCreate(s, "no-worktree");
  }
  const sp = s.deps.faff(["build-progress", "read", storeRoot, s.args.issue], s.args.root);
  if (sp.status !== 0) return { kind: "done", out: result(s, "needs-human", null, "store-missing", null, null, null, null, { store_path: storePath, exit: sp.status }) };
  const v = verifyCheckpoint(s, parseJson(sp.stdout.trim()));
  if (v.kind === "blocked") return { kind: "done", out: v.out };
  if (v.kind === "mismatch") return freshCreate(s, "store-mismatch");
  const r = s.deps.faff(["resume-store", "restore", "--run-dir", runDir, "--issue", s.args.issue, "--store-root", storeRoot], s.args.root);
  if (r.status === 4) return { kind: "done", out: result(s, "claimed-by-peer", null, "store-busy", null, null, null, null, { store_path: storePath }) };
  if (r.status !== 0) {
    return { kind: "done", out: result(s, "needs-human", null, `store-restore-failed:${String(r.status)}`, null, null, null, null, { exit: r.status, stderr: firstLine(r.stderr) }) };
  }
  const rec = parseJson(r.stdout.trim());
  const storeCause = field(rec, "cause");
  const dialogue = field(rec, "dialogue");
  if (typeof storeCause !== "string") {
    return { kind: "done", out: result(s, "needs-human", null, "store-restore-failed:0", null, null, null, null, { exit: 0, stderr: "resume-store restore printed no hold record with a cause" }) };
  }
  const rc = recreate(s, v);
  if (rc.kind === "blocked") return { kind: "done", out: rc.out };
  const resumeAt: ResumeAt = storeCause === "build-review-dialogue" ? "review" : "gate";
  return { kind: "placed", wt: rc.wt, mode: "resumed-from-store", cause: "store-restored", resumeAt, setupScript: null, resume: { cause: storeCause, dialogue: dialogue ?? null } };
}

function place(s: State): Placed {
  let chk = worktreeCheck(s);
  let reuse = reuseFrom(s, chk);
  let healed = false;
  if (reuse.kind === "clobbered") {
    const heal = s.deps.faff(["worktree-heal", "--issue", s.args.issue, "--root", s.args.root, "--json"], s.args.root);
    const healedPath = str(field(parseJson(heal.stdout.trim()), "worktree_path")) ?? str(field(chk.json, "worktree_path")) ?? null;
    if (heal.status !== 0) return { kind: "done", out: blocked(s, "heal-failed", healedPath, healedPath === null ? {} : { worktree_path: healedPath }) };
    healed = true;
    chk = worktreeCheck(s);
    reuse = reuseFrom(s, chk);
    if (reuse.kind !== "reuse" && reuse.kind !== "blocked") {
      return { kind: "done", out: blocked(s, "heal-failed", healedPath, { reason: reuse.kind === "uncertifiable" ? reuse.reason : reuse.kind }) };
    }
  }
  if (reuse.kind === "blocked") return { kind: "done", out: reuse.out };
  if (reuse.kind === "uncertifiable") return { kind: "done", out: blocked(s, `uncertifiable:${reuse.reason}`, null, { reason: reuse.reason }) };
  if (reuse.kind === "reuse") {
    if (healed) return { kind: "placed", wt: reuse.wt, mode: "healed", cause: "clobbered-healed", resumeAt: "existing", setupScript: null, resume: null };
    if (reuse.rebased) return { kind: "placed", wt: reuse.wt, mode: "rebased", cause: "stale-rebased", resumeAt: "existing", setupScript: null, resume: null };
    return { kind: "placed", wt: reuse.wt, mode: "reused", cause: "worktree-fresh", resumeAt: "existing", setupScript: null, resume: null };
  }
  return noWorktree(s);
}

function ensure(args: EnsureArgs, deps: Deps): EnsureResult {
  const warnings: string[] = [];
  const branch = resolveBranch(args, deps, warnings);
  const s: State = { args, deps, branch, warnings, detail: {}, baseRef: null, behind: null };
  const placed = place(s);
  if (placed.kind === "done") return placed.out;
  const { wt } = placed;

  // Step 6: existence, then the root assert, on every ready path.
  if (!deps.isDir(wt)) return blocked(s, "worktree-missing", wt);
  const top = deps.git(["-C", wt, "rev-parse", "--show-toplevel"], args.root);
  const actual = top.status === 0 ? top.stdout.trim() : "";
  if (actual === "") warnings.push(`root assert skipped: git rev-parse --show-toplevel failed in ${wt}`);
  else {
    const rootDir = worktreeRootDir(s);
    const under = lightsOut.isStrictlyUnderRoot(rootDir, actual) || lightsOut.isStrictlyUnderRoot(deps.realpath(rootDir), actual);
    if (!under) {
      const extra = { resolved_root: rootDir, actual };
      if (args.mode === "autonomous") return blocked(s, "root-outside", actual, extra);
      warnings.push(`worktree ${actual} is not under the resolved root ${rootDir}`);
      Object.assign(s.detail, extra);
    }
  }
  try { carryDependencyHandoff(args.root, wt, args.runDir, args.issue, deps.env, placed.mode === "fresh"); }
  catch (error) { return blocked(s, "stack-handoff-refused", wt, { reason: error instanceof Error ? error.message : String(error) }); }
  const current = deps.git(["-C", wt, "branch", "--show-current"], args.root);
  if (current.status === 0 && current.stdout.trim() !== "") s.branch = current.stdout.trim();
  const ready = result(s, "ready", placed.mode, placed.cause, placed.resumeAt, wt, placed.setupScript, placed.resume);
  return placed.mode === "fresh" ? { ...ready, base_sha: placed.baseSha ?? null } : ready;
}

// --- The verb. ---

const ENSURE_SPEC = {
  flags: {
    "--issue": { arity: 1 },
    "--mode": { arity: 1, enum: ["interactive", "autonomous"] },
    "--slug": { arity: 1 },
    "--tracker-branch": { arity: 1 },
    "--labels": { arity: 1 },
    "--run-dir": { arity: 1 },
    "--root": { arity: 1 },
    "--json": { arity: 0 },
  },
};
const ENSURE_USAGE = "usage: faff worktree ensure --issue ID --mode interactive|autonomous --slug SLUG [--tracker-branch NAME] [--labels JSON] [--run-dir DIR] [--root DIR] [--json]";
const CHECKPOINT_SPEC = {
  flags: {
    "--run-dir": { arity: 1 },
    "--issue": { arity: 1 },
    "--branch": { arity: 1 },
    "--head": { arity: 1 },
    "--build-complete": { arity: 1, enum: ["push", "git-only"] },
  },
};
const CHECKPOINT_USAGE = "usage: faff worktree checkpoint --run-dir DIR --issue ID --branch NAME (--head SHA | --build-complete push|git-only [--head SHA]) (run from the build worktree)";

function toMode(v: unknown): Mode | null {
  return v === "interactive" || v === "autonomous" ? v : null;
}

function resolveRepoRoot(flag: string | undefined, deps: Deps): string {
  const root0 = flag ?? sharedInfra.findRoot();
  if (!deps.isDir(root0)) throw new EnsureUsageError(`repo root ${root0} is not a directory`);
  const top = deps.git(["-C", root0, "rev-parse", "--show-toplevel"], root0);
  if (top.status !== 0) throw new EnsureUsageError(`repo root ${root0} is not a git work tree`);
  // FAFF-1463: --show-toplevel just succeeded, so a failed main-checkout probe is a git
  // fault, never "use the worktree as the repo root".
  try {
    return sharedInfra.probeMainWorktree(root0) ?? root0;
  } catch (e) {
    if (e instanceof Error && e.message === "git-probe-failed") {
      throw new EnsureUsageError(`git could not resolve the main checkout for ${String(field(e, "root"))}: ${String(field(e, "detail"))}`);
    }
    throw e;
  }
}

function cmdWorktreeEnsure(argv: string[], deps: Deps = realDeps()): number {
  const { values, errors } = argvApi.parseArgs(argv, ENSURE_SPEC);
  if (errors.length) return argvApi.usageError(errors, ENSURE_USAGE);
  const missing = (flag: string, what: string): number => argvApi.usageError([{ code: "missing-value", flag, detail: `${flag} ${what} is required` }], ENSURE_USAGE);
  const issue = str(values["--issue"]);
  if (issue === undefined || issue === "") return missing("--issue", "ID");
  const mode = toMode(values["--mode"]);
  if (mode === null) return missing("--mode", "interactive|autonomous");
  const slug = str(values["--slug"]);
  if (slug === undefined || slug === "") return missing("--slug", "SLUG");
  if (!SLUG_RE.test(slug)) return argvApi.usageError([{ code: "bad-value", flag: "--slug", detail: `--slug must match ${SLUG_RE.source}, got ${JSON.stringify(slug)}` }], ENSURE_USAGE);
  const envRunDir = str(deps.env.FAFF_RUN_DIR);
  const runDir = str(values["--run-dir"]) ?? (envRunDir !== undefined && envRunDir !== "" ? envRunDir : null);
  if (mode === "autonomous" && runDir === null) return missing("--run-dir", "DIR (or $FAFF_RUN_DIR) in autonomous mode");
  let out: EnsureResult;
  try {
    const root = resolveRepoRoot(str(values["--root"]), deps);
    out = ensure({ issue, mode, slug, trackerBranch: str(values["--tracker-branch"]) ?? null, labels: str(values["--labels"]) ?? null, runDir: runDir === null ? null : path.resolve(runDir), root }, deps);
  } catch (e) {
    if (e instanceof EnsureUsageError) { process.stderr.write(`faff worktree ensure: ${e.message}\n`); return 2; }
    throw e;
  }
  if (values["--json"] === true) process.stdout.write(`${JSON.stringify(out)}\n`);
  else {
    const how = out.disposition === "ready" ? `${String(out.mode)} (${out.cause}), resume at ${String(out.resume_at)}` : out.cause;
    process.stdout.write(`${out.issue}: ${out.disposition} — ${how}${out.wt === null ? "" : ` — ${out.wt}`}\n`);
    for (const w of out.warnings) process.stdout.write(`[warn] ${w}\n`);
  }
  return 0;
}

function cmdWorktreeCheckpoint(argv: string[], deps: Deps = realDeps()): number {
  const { values, errors } = argvApi.parseArgs(argv, CHECKPOINT_SPEC);
  if (errors.length) return argvApi.usageError(errors, CHECKPOINT_USAGE);
  const fail = (reason: string, code = 1) => {
    process.stderr.write(`faff worktree checkpoint: ${reason}\n`);
    return code;
  };
  const runDir = str(values["--run-dir"]);
  const issue = str(values["--issue"]);
  const branch = str(values["--branch"]);
  const requestedHead = str(values["--head"]);
  const mode = str(values["--build-complete"]);
  const push = mode === "push";
  if (!runDir || !deps.isDir(runDir)) return fail("--run-dir must name an existing directory", 2);
  if (!issue || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(issue) || issue.includes("..")) return fail("--issue must be a valid issue identifier", 2);
  if (!branch) return fail("--branch must name the checked-out branch", 2);
  if (requestedHead === undefined && mode === undefined) return fail("--head must be a full Git commit id", 2);
  if (requestedHead !== undefined && !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(requestedHead)) return fail("--head must be a full Git commit id", 2);
  const cwd = process.cwd();
  const gitText = (args: string[]): string => {
    const r = deps.git(args, cwd);
    return r.status === 0 ? r.stdout.trim() : "";
  };
  if (mode !== undefined) {
    const worktree = gitText(["rev-parse", "--show-toplevel"]);
    if (!worktree) return fail("could not resolve the build worktree");
    try {
      const main = sharedInfra.probeMainWorktree(worktree) ?? worktree;
      for (const root of new Set([main, worktree])) {
        const [config] = configApi.loadConfig(root);
        const enabled = field(field(config, "graft"), "push_at_build_complete");
        if (enabled === false || enabled === "false") {
          process.stdout.write('{"checkpoint":"deferred"}\n');
          return 0;
        }
      }
    } catch (e) {
      return fail(`could not read graft.push_at_build_complete: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  if (!gitText(["check-ref-format", "--normalize", `refs/heads/${branch}`]) ||
      gitText(["symbolic-ref", "--quiet", "HEAD"]) !== `refs/heads/${branch}`) {
    return fail("--branch must name the checked-out branch");
  }
  const tip = (ref: string) => gitText(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
  const head = tip("HEAD");
  if (!head || (requestedHead !== undefined && head !== requestedHead)) return fail("checked-out head differs from --head");
  if (push) {
    const advertised = deps.gitNet(["ls-remote", "--symref", "origin", "HEAD"], cwd);
    const remoteHead = advertised.stdout.match(/^ref: refs\/heads\/(.+)\tHEAD$/m)?.[1];
    if (advertised.status !== 0 || !remoteHead) return fail("could not resolve the default branch on origin");
    if (branch === remoteHead) return fail("refusing to push the default branch");
    const status = deps.faff(["commissaire", "contract", "status", "--run-dir", runDir], cwd, { timeout: 30000 });
    const governed = field(parseJson(status.stdout), "governed");
    if (status.status !== 0 || typeof governed !== "boolean") {
      const reason = status.status === null ? "timeout" : status.status !== 0 ? `exit ${status.status}` : "unparseable output";
      return fail(`commissaire-status-failed: ${reason}`, 3);
    }
    const recordPush = (action: "declare" | "observe") => {
      if (!governed) return;
      const input = JSON.stringify([{ kind: "push", target: branch, reversible: true }]);
      const record = deps.faff(["effects", action, "--run-dir", runDir, "--issue", issue, "--step", "push"], cwd, { input });
      if (record.status !== 0) process.stderr.write(`faff effects ${action} (push) failed: ${firstLine(record.stderr)}\n`);
    };
    if (tip("HEAD") !== head || gitText(["symbolic-ref", "--quiet", "HEAD"]) !== `refs/heads/${branch}`) {
      return fail("checkout changed before push");
    }
    recordPush("declare");
    const sent = deps.git(["push", "--no-follow-tags", "origin", `${head}:refs/heads/${branch}`], cwd);
    if (sent.status !== 0) return fail(`push failed: ${sent.stderr.trim()}`);
    recordPush("observe");
  }
  const baseRun = deps.bash(path.join(deps.graftSkillDir, "remote-diff-base.sh"), ["--feature", branch], cwd);
  const base = baseRun.status === 0 ? baseRun.stdout.trim() : "";
  if (!base) return fail(`could not resolve checkpoint refs: ${firstLine(baseRun.stderr)}`);
  if (push && !base.startsWith("origin/")) return fail("origin is missing after push");
  const featureRef = base.startsWith("origin/") ? `refs/remotes/origin/${branch}` : `refs/heads/${branch}`;
  if (tip(featureRef) !== head) return fail("durable branch differs from --head");
  const baseRef = base.startsWith("origin/") ? `refs/remotes/${base}` : `refs/heads/${base}`;
  const baseTip = tip(baseRef);
  if (!baseTip) return fail("checkpoint base does not resolve to a commit");
  const hash = deps.gitDiffHash(baseTip, head, cwd);
  if (!hash) return fail("could not hash checkpoint diff");
  if (tip(baseRef) !== baseTip || tip(featureRef) !== head || tip("HEAD") !== head ||
      gitText(["symbolic-ref", "--quiet", "HEAD"]) !== `refs/heads/${branch}`) {
    return fail("checkpoint refs moved while capturing the diff");
  }

  const progress: BuildProgressApi = require("./effects");
  const saved = progress.writeBuildProgress(path.resolve(runDir), issue, hash, branch, { quiet: true });
  if (saved !== 0) return saved;
  process.stdout.write('{"checkpoint":"written"}\n');
  return 0;
}

function cmdWorktree(args: string[]): number {
  if (args[0] === "ensure") return cmdWorktreeEnsure(args.slice(1));
  if (args[0] === "checkpoint") return cmdWorktreeCheckpoint(args.slice(1));
  return argvApi.usageError([{ code: "bad-value", detail: "expected a verb: ensure or checkpoint" }], `${ENSURE_USAGE}\n${CHECKPOINT_USAGE}`);
}

module.exports = { selectIssueBranch, cmdWorktree, cmdWorktreeEnsure, cmdWorktreeCheckpoint, ensure, realDeps, provisionerPath, ENSURE_USAGE, GRAFT_SKILL_DIR };
