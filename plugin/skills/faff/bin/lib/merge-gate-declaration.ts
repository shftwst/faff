// === region:factory — merge-gate-declaration, FAFF-1490: the unattended declaration committed on the merge gate's base branch ===
//
// An unstamped L3 run counts as unattended when local config declares it or when the config committed on
// the base branch does. Local config can add the declaration and cannot remove a committed one. This
// module reads the committed copy and treats every doubt as `unreadable`, which the gate counts as
// declared. The git-only path reads the local object store with replace refs ignored. The pull-request
// path reads the forge by commit, tree and blob id and never reads a local ref.

const childProcess = require("node:child_process");

interface SharedInfra {
  CANONICAL_CONFIG: string;
  DEPRECATED_CONFIG: string[];
  LEGACY_CONFIG: string[];
  selectNamed(isFile: (name: string) => boolean, canonical: string, deprecated: string[], legacy: string[], errorTag: string): { name: string; tier: string } | null;
  parseConfigTextStrict(text: string, errorName: string, noun?: string, file?: string | null): unknown;
}
const { CANONICAL_CONFIG, DEPRECATED_CONFIG, LEGACY_CONFIG, selectNamed, parseConfigTextStrict }: SharedInfra = require("./shared-infra");

export type DeclarationState = "declared" | "not-declared" | "unreadable";
export type DeclarationSource = "local-ref" | "remote-base";

export interface CommittedDeclaration {
  state: DeclarationState;
  base_ref: string | null;
  source: DeclarationSource;
  detail?: string;
}

// The part of a spawnSync result the reader looks at, so a test can pass a double that answers the same way.
interface CallResult {
  status?: number | null;
  stdout?: unknown;
  error?: { code?: unknown } | null;
}
export type GhCaller = (args: string[], options: { timeout: number; maxBuffer: number }) => CallResult;

export interface ReadArgs {
  transport: "local" | "remote";
  cwd: string;
  base: unknown;
  repoSlug?: unknown;
  gh?: GhCaller;
}

export interface IntegrityVerdict {
  state: string;
  display: string;
  basis?: unknown;
  committed_declaration?: CommittedDeclaration;
}

type Step<T> = { ok: true; value: T } | { ok: false; detail: string };
const ok = <T>(value: T): Step<T> => ({ ok: true, value });
const fail = (detail: string): { ok: false; detail: string } => ({ ok: false, detail });

interface Entry {
  path: string;
  mode: string;
  type: string;
  sha: string;
}

const FAFF_DIR = ".faff";
const DIR_CONFIG_NAME = CANONICAL_CONFIG.slice(FAFF_DIR.length + 1);
const TREE_MODE = "040000";
const PLAIN_FILE_MODES = ["100644", "100755"];
const OBJECT_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i;
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/g;
const GIT_TIMEOUT_MS = 15000;
const GH_TIMEOUT_MS = 60000;
const MAX_BUFFER = 16 * 1024 * 1024;
const DETAIL_LIMIT = 200;
const NOT_DIR_OR_FILE = `${FAFF_DIR} is neither a directory nor a plain file`;

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const isTree = (entry: Entry): boolean => entry.type === "tree" && entry.mode === TREE_MODE;
const isPlainFile = (entry: Entry): boolean => entry.type === "blob" && PLAIN_FILE_MODES.includes(entry.mode);

function failureText(result: CallResult): string {
  if (result.error) {
    if (result.error.code === "ETIMEDOUT") return "timed out";
    return result.error.code === "ENOBUFS" ? "output too large" : "did not run";
  }
  return typeof result.status === "number" ? `exit ${result.status}` : "no exit status";
}

function oneLine(text: string): string {
  return text.replace(CONTROL_CHARS, " ").trim().slice(0, DETAIL_LIMIT);
}

function displayName(base: unknown): string | null {
  if (typeof base !== "string") return null;
  const cleaned = base.replace(CONTROL_CHARS, "");
  return cleaned === "" ? null : cleaned;
}

// --- Branch name -------------------------------------------------------------------------------------

function acceptedByGit(cwd: string, base: string): Step<true> {
  const rejected = fail("git does not accept the base branch name");
  if (base.includes("\0")) return rejected;
  let result: CallResult;
  try {
    result = childProcess.spawnSync("git", ["check-ref-format", `refs/heads/${base}`], { cwd, encoding: "utf8", timeout: GIT_TIMEOUT_MS });
  } catch {
    return fail("the branch name check did not run");
  }
  if (result.error) return fail(`the branch name check ${failureText(result)}`);
  return result.status === 0 ? ok(true) : rejected;
}

// Each "/" separated part is percent-encoded on its own, so the lookup stays inside the branch path.
export function encodeBranchLookup(base: string): Step<string> {
  const encoded: string[] = [];
  for (const part of base.split("/")) {
    if (part === "" || part === "." || part === "..") return fail("the base branch name has an empty or dot part");
    try {
      encoded.push(encodeURIComponent(part));
    } catch {
      return fail("the base branch name cannot be encoded for the branch lookup");
    }
  }
  return ok(encoded.join("/"));
}

// --- Tree entries and the state rules both transports share -----------------------------------------

function entryNamed(entries: Entry[], name: string): Step<Entry | null> {
  const hits = entries.filter((entry) => entry.path === name);
  if (hits.length > 1) return fail("a tree lists the same name twice");
  return ok(hits[0] ?? null);
}

type FaffEntry = { kind: "absent" } | { kind: "file" } | { kind: "other" } | { kind: "dir"; entry: Entry };

interface RootNames {
  faff: FaffEntry;
  named: Entry[];
}

function rootNames(entries: Entry[]): Step<RootNames> {
  const faff = entryNamed(entries, FAFF_DIR);
  if (!faff.ok) return faff;
  const named: Entry[] = [];
  for (const name of [...DEPRECATED_CONFIG, ...LEGACY_CONFIG]) {
    const hit = entryNamed(entries, name);
    if (!hit.ok) return hit;
    if (hit.value !== null) named.push(hit.value);
  }
  const entry = faff.value;
  if (entry === null) return ok({ faff: { kind: "absent" }, named });
  if (isTree(entry)) return ok({ faff: { kind: "dir", entry }, named });
  return ok({ faff: isPlainFile(entry) ? { kind: "file" } : { kind: "other" }, named });
}

function decide(named: Entry[], dotConfig: Entry | null, readBlob: (sha: string) => Step<string>): Step<DeclarationState> {
  const present = new Map<string, Entry>(named.map((entry): [string, Entry] => [entry.path, entry]));
  if (dotConfig !== null) present.set(CANONICAL_CONFIG, { ...dotConfig, path: CANONICAL_CONFIG });
  let picked: { name: string } | null;
  try {
    picked = selectNamed((name) => present.has(name), CANONICAL_CONFIG, DEPRECATED_CONFIG, LEGACY_CONFIG, "legacy-config-name");
  } catch {
    return fail(`a legacy config file name (${LEGACY_CONFIG.join(" or ")}) is committed`);
  }
  if (picked === null) return ok("not-declared");
  const entry = present.get(picked.name);
  if (entry === undefined || !isPlainFile(entry)) return fail("the base config entry is not a plain file");
  const text = readBlob(entry.sha);
  if (!text.ok) return text;
  let config: unknown;
  try {
    config = parseConfigTextStrict(text.value, "base-parse-error", "the base config");
  } catch {
    return fail("the base config does not parse to a mapping");
  }
  const { declaredUnattendedFromConfig } = require("./sentry");
  return ok(declaredUnattendedFromConfig(config) ? "declared" : "not-declared");
}

// --- Git-only path: the local object store -----------------------------------------------------------

function git(cwd: string, args: string[]): Step<string> {
  let result: CallResult;
  try {
    result = childProcess.spawnSync("git", ["--no-replace-objects", "--literal-pathspecs", ...args], { cwd, encoding: "buffer", timeout: GIT_TIMEOUT_MS, maxBuffer: MAX_BUFFER });
  } catch {
    return fail("the call did not run");
  }
  if (result.error || result.status !== 0) return fail(failureText(result));
  return ok(Buffer.isBuffer(result.stdout) ? result.stdout.toString("utf8") : "");
}

const LS_TREE_RECORD = /^(\d{6}) (\S+) ([0-9a-f]+)\t(.*)$/s;

function parseLsTree(output: string): Step<Entry[]> {
  const entries: Entry[] = [];
  for (const record of output.split("\0")) {
    if (record === "") continue;
    const match = LS_TREE_RECORD.exec(record);
    if (match === null) return fail("the tree listing is in the wrong shape");
    const [, mode = "", type = "", sha = "", path = ""] = match;
    entries.push({ path, mode, type, sha });
  }
  return ok(entries);
}

function readLocal(cwd: string, base: string): Step<DeclarationState> {
  const resolved = git(cwd, ["rev-parse", "--verify", "--quiet", `refs/heads/${base}^{commit}`]);
  if (!resolved.ok) return fail(`the base branch does not resolve to a commit (${resolved.detail})`);
  const commit = resolved.value.trim();
  if (!OBJECT_ID.test(commit)) return fail("the base branch did not resolve to a commit id");
  const listed = git(cwd, ["ls-tree", "-t", "--full-tree", "-z", commit, "--", FAFF_DIR, CANONICAL_CONFIG, ...DEPRECATED_CONFIG, ...LEGACY_CONFIG]);
  if (!listed.ok) return fail(`the tree listing failed (${listed.detail})`);
  const entries = parseLsTree(listed.value);
  if (!entries.ok) return entries;
  const root = rootNames(entries.value);
  if (!root.ok) return root;
  if (root.value.faff.kind === "other") return fail(NOT_DIR_OR_FILE);
  let dotConfig: Entry | null = null;
  if (root.value.faff.kind === "dir") {
    const hit = entryNamed(entries.value, CANONICAL_CONFIG);
    if (!hit.ok) return hit;
    dotConfig = hit.value;
  }
  return decide(root.value.named, dotConfig, (sha) => {
    if (!OBJECT_ID.test(sha)) return fail("the base config id is not a git object id");
    const blob = git(cwd, ["cat-file", "blob", sha]);
    return blob.ok ? blob : fail(`the base config could not be read (${blob.detail})`);
  });
}

// --- Pull-request path: the forge ---------------------------------------------------------------------

function ghApi(gh: GhCaller, path: string, what: string): Step<unknown> {
  let result: CallResult;
  try {
    result = gh(["api", path], { timeout: GH_TIMEOUT_MS, maxBuffer: MAX_BUFFER });
  } catch {
    return fail(`${what} did not run`);
  }
  if (result.error || result.status !== 0) return fail(`${what} failed (${failureText(result)})`);
  if (typeof result.stdout !== "string") return fail(`${what} returned no body`);
  try {
    return ok(JSON.parse(result.stdout));
  } catch {
    return fail(`${what} did not return JSON`);
  }
}

function branchCommit(body: unknown, ref: string): Step<string> {
  if (!isRecord(body) || body.ref !== ref) return fail("the branch lookup returned another ref");
  const object = body.object;
  if (!isRecord(object) || object.type !== "commit" || typeof object.sha !== "string" || !OBJECT_ID.test(object.sha)) {
    return fail("the branch lookup returned no commit");
  }
  return ok(object.sha);
}

function forgeTree(gh: GhCaller, slug: string, sha: string, what: string): Step<Entry[]> {
  if (!OBJECT_ID.test(sha)) return fail(`${what} has an id that is not a git object id`);
  const body = ghApi(gh, `repos/${slug}/git/trees/${sha}`, what);
  if (!body.ok) return body;
  const tree = body.value;
  if (!isRecord(tree) || !Array.isArray(tree.tree) || typeof tree.truncated !== "boolean") return fail(`${what} is in the wrong shape`);
  if (tree.truncated) return fail(`${what} is truncated`);
  const entries: Entry[] = [];
  for (const row of tree.tree) {
    if (!isRecord(row) || typeof row.path !== "string" || typeof row.mode !== "string" || typeof row.type !== "string" || typeof row.sha !== "string") {
      return fail(`${what} is in the wrong shape`);
    }
    entries.push({ path: row.path, mode: row.mode, type: row.type, sha: row.sha });
  }
  return ok(entries);
}

function forgeBlob(gh: GhCaller, slug: string, sha: string): Step<string> {
  if (!OBJECT_ID.test(sha)) return fail("the base config has an id that is not a git object id");
  const body = ghApi(gh, `repos/${slug}/git/blobs/${sha}`, "the base config read");
  if (!body.ok) return body;
  const blob = body.value;
  if (!isRecord(blob) || typeof blob.content !== "string") return fail("the base config response has no content");
  if (blob.encoding !== undefined && blob.encoding !== "base64") return fail("the base config response is not base64");
  if (blob.content === "" && blob.size !== 0) return fail("the base config response is empty but its size is not 0");
  return ok(Buffer.from(blob.content.replace(/\n/g, ""), "base64").toString("utf8"));
}

function readRemote(gh: GhCaller, slug: string, base: string, encodedBase: string): Step<DeclarationState> {
  const found = ghApi(gh, `repos/${slug}/git/ref/heads/${encodedBase}`, "the branch lookup");
  if (!found.ok) return found;
  const commit = branchCommit(found.value, `refs/heads/${base}`);
  if (!commit.ok) return commit;
  const rootTree = forgeTree(gh, slug, commit.value, "the root tree");
  if (!rootTree.ok) return rootTree;
  const root = rootNames(rootTree.value);
  if (!root.ok) return root;
  if (root.value.faff.kind === "other") return fail(NOT_DIR_OR_FILE);
  let dotConfig: Entry | null = null;
  if (root.value.faff.kind === "dir") {
    const dotTree = forgeTree(gh, slug, root.value.faff.entry.sha, `the ${FAFF_DIR} tree`);
    if (!dotTree.ok) return dotTree;
    const hit = entryNamed(dotTree.value, DIR_CONFIG_NAME);
    if (!hit.ok) return hit;
    dotConfig = hit.value;
  }
  return decide(root.value.named, dotConfig, (sha) => forgeBlob(gh, slug, sha));
}

// --- Entry points -------------------------------------------------------------------------------------

function resolve(args: ReadArgs): Step<DeclarationState> {
  const base = args.base;
  if (typeof base !== "string" || base === "") return fail("no base branch name");
  const accepted = acceptedByGit(args.cwd, base);
  if (!accepted.ok) return accepted;
  if (args.transport === "local") return readLocal(args.cwd, base);
  const { validRepoSlug } = require("./merge-gate-effects");
  const slug = args.repoSlug;
  if (typeof slug !== "string" || !validRepoSlug(slug)) return fail("the repository slug is missing or invalid");
  const encoded = encodeBranchLookup(base);
  if (!encoded.ok) return encoded;
  const gh: GhCaller = args.gh ?? require("./merge-gate-gh").runGh;
  return readRemote(gh, slug, base, encoded.value);
}

export function readCommittedDeclaration(args: ReadArgs): CommittedDeclaration {
  const source: DeclarationSource = args.transport === "remote" ? "remote-base" : "local-ref";
  const base_ref = displayName(args.base);
  let outcome: Step<DeclarationState>;
  try {
    outcome = resolve(args);
  } catch {
    outcome = fail("the committed read stopped on an unexpected error");
  }
  if (outcome.ok) return { state: outcome.value, base_ref, source };
  return { state: "unreadable", base_ref, source, detail: oneLine(outcome.detail) };
}

// Steps 3 to 8 of the integrity rule: the committed read happens only where its answer can change the
// integrity leg, and it can only turn `unasserted-ok` into a refusal.
export function withCommittedDeclaration<T extends IntegrityVerdict>(integrity: T, level: string, read: ReadArgs): T {
  if (level !== "L3" || integrity.state !== "unasserted-ok") return integrity;
  const committed = readCommittedDeclaration(read);
  if (committed.state === "not-declared") return { ...integrity, committed_declaration: committed };
  return { ...integrity, state: "unasserted-refuse", committed_declaration: committed };
}

type WithCommitted = { committed_declaration?: CommittedDeclaration } | null | undefined;

// The blocker line that follows the integrity blocker; empty when the read did not refuse.
export function committedDeclarationBlockers(integrity: WithCommitted): string[] {
  const committed = integrity?.committed_declaration;
  if (committed === undefined || committed.state === "not-declared") return [];
  const consequence = "the run counts as unattended, so a custody stamp is required";
  if (committed.state === "declared") {
    return [`base branch ${committed.base_ref ?? "no base branch"} declares the run unattended in its committed config (committed_declaration: declared); local config cannot switch that off, so a custody stamp is required`];
  }
  if (committed.base_ref === null) {
    return [`the pull request named no base branch, so its committed config could not be read (committed_declaration: unreadable); ${consequence}`];
  }
  return [`the committed config on base branch ${committed.base_ref} could not be read (committed_declaration: unreadable); ${consequence}`];
}

export function committedDeclarationField(integrity: WithCommitted): { committed_declaration?: CommittedDeclaration } {
  const committed = integrity?.committed_declaration;
  return committed === undefined ? {} : { committed_declaration: committed };
}
