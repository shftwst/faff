// === region:governance — criterion-text-reader — FAFF-1623: a checklist row's text digest against the committed spec ===
import { spawnSync } from "node:child_process";
import { basename } from "node:path";
import { criterionTextSha256 } from "./ac-exception";
import { extractDoneCriteria } from "./delivery-scope";

type Context = { cwd?: string; headSha?: string };
type Row = Record<string, unknown>;

const object = (v: unknown): v is Row => typeof v === "object" && v !== null && !Array.isArray(v);
const normalised = (text: string): string => text.replace(/\s+/g, " ").trim();
const OBSERVED_HEAD = /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/;
const SPEC_NAME = /^\d{4}-\d{2}-\d{2}-([A-Za-z][A-Za-z0-9]*-\d+)-.*\.md$/;
const REGULAR_BLOB = /^100(?:644|755) blob [a-f0-9]+\t(.*)$/;

function gitRoot(cwd: string): string {
  const root = spawnSync("git", ["rev-parse", "--show-toplevel"], { cwd, encoding: "utf8" });
  return root.status === 0 ? root.stdout.trim() : cwd;
}

type CommittedSpec = { text: string } | { problem: string };

const { parseYamlSubset, selectNamed, CANONICAL_CONFIG, DEPRECATED_CONFIG, LEGACY_CONFIG }: {
  parseYamlSubset(text: string): unknown;
  selectNamed(isFile: (name: string) => boolean, canonical: string, deprecated: string[], legacy: string[], tag: string): { name: string } | null;
  CANONICAL_CONFIG: string; DEPRECATED_CONFIG: string[]; LEGACY_CONFIG: string[];
} = require("./shared-infra");
const UNSAFE_FOLDER = /[\\\u0000-\u001F\u007F]/;

// The committed config is untrusted: a folder that is absolute, climbs out, or is not one plain scalar is refused.
function folderFromConfig(text: string): string | null {
  const parsed = parseYamlSubset(text);
  const tracking = object(parsed) ? parsed.tracking : undefined;
  const value = object(tracking) ? tracking.spec_docs_path : undefined;
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") throw new Error("spec folder is not a plain scalar");
  const folder = value.trim().replace(/^(?:\.\/)+/, "").replace(/\/+$/, "");
  if (folder === "" || folder.startsWith("/") || /^[A-Za-z]:/.test(folder) || UNSAFE_FOLDER.test(folder) || /^[[{&*!|>%@`]/.test(folder) || folder.split("/").some((part) => part === ".." || part === "")) {
    throw new Error("spec folder is not usable");
  }
  return folder;
}

function defaultFolder(paths: string[]): string {
  if (paths.some((file) => file.startsWith("docs/"))) return "docs/specs";
  return paths.some((file) => file.startsWith("doc/")) ? "doc/specs" : "docs/specs";
}

function committedSpec(cwd: string, ref: string, ticket: string): CommittedSpec {
  const tree = spawnSync("git", ["ls-tree", "-rz", ref], { cwd, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  if (tree.status !== 0) throw new Error("tree unreadable");
  const blobs = tree.stdout.split("\0").flatMap((record) => {
    const file = REGULAR_BLOB.exec(record)?.[1];
    return file === undefined ? [] : [file];
  });
  let configured: string | null = null;
  const present = new Set(blobs);
  const picked = selectNamed((name) => present.has(name), CANONICAL_CONFIG, DEPRECATED_CONFIG, LEGACY_CONFIG, "legacy-config-name");
  if (picked !== null) {
    const config = spawnSync("git", ["show", `${ref}:${picked.name}`], { cwd, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
    if (config.status !== 0) throw new Error("config unreadable");
    configured = folderFromConfig(config.stdout);
  }
  const prefix = `${configured ?? defaultFolder(tree.stdout.split("\0").map((record) => record.split("\t")[1] ?? ""))}/`;
  const files = blobs.filter((file) => file.startsWith(prefix) && SPEC_NAME.exec(basename(file))?.[1]?.toLowerCase() === ticket.toLowerCase());
  if (files.length === 0) return { problem: "committed spec not found" };
  const [only] = files;
  if (files.length > 1 || only === undefined) return { problem: "committed spec is ambiguous" };
  const blob = spawnSync("git", ["show", `${ref}:${only}`], { cwd, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  if (blob.status !== 0) throw new Error("spec unreadable");
  return { text: blob.stdout };
}

function rowsOf(checklist: unknown): Row[] {
  if (!object(checklist) || !Array.isArray(checklist.criteria)) return [];
  return checklist.criteria.map((row): Row => (object(row) ? row : {}));
}

function selfInconsistencies(rows: Row[]): string[] {
  if (rows.some((row) => row.text_sha256 === undefined)) return ["criteria: every criterion carries text_sha256, or none does"];
  return rows.flatMap((row, i) =>
    typeof row.ac === "string" && row.text_sha256 === criterionTextSha256(row.ac) ? [] : [`criteria[${i}]: text_sha256 does not match the criterion text`]);
}

function againstSpec(rows: Row[], specText: string, ticket: string, scoped: boolean): string[] {
  const done = extractDoneCriteria(specText, ticket.toUpperCase());
  const byId = new Map(done.map((criterion) => [criterion.ac_id, criterion]));
  const positionalPrefix = `${ticket.toLowerCase()}#done:`;
  const specBody = normalised(specText);
  const out = rows.flatMap((row, i): string[] => {
    const at = `criteria[${i}]`;
    const id = typeof row.ac_id === "string" ? row.ac_id : "";
    const criterion = byId.get(id);
    if (criterion !== undefined) {
      return criterionTextSha256(criterion.text) === row.text_sha256 ? [] : [`${at}: criterion text differs from the committed spec`];
    }
    const digits = id.startsWith(positionalPrefix) ? id.slice(positionalPrefix.length) : "";
    if (!/^[1-9][0-9]*$/.test(digits) || Number(digits) <= done.length) return [`${at}: ac_id is not in the committed spec`];
    return typeof row.ac === "string" && normalised(row.ac) !== "" && specBody.includes(normalised(row.ac)) ? [] : [`${at}: criterion text is not in the committed spec`];
  });
  const rowIds = new Set(rows.map((row) => row.ac_id));
  if (!scoped && done.some((criterion) => !rowIds.has(criterion.ac_id))) out.push("criteria: a DONE criterion of the committed spec has no row");
  return out;
}

export function readCriterionTextAgainstSpec(issueDir: string, checklist: unknown, issue: string, context: Context | null = {}): string[] {
  const rows = rowsOf(checklist);
  if (!rows.some((row) => row.text_sha256 !== undefined)) return [];
  const inconsistent = selfInconsistencies(rows);
  if (inconsistent.length > 0) return inconsistent;
  try {
    const { cwd, headSha } = context ?? {};
    const ref = headSha || "HEAD";
    if (ref !== "HEAD" && !OBSERVED_HEAD.test(ref)) return ["invalid observed head"];
    const ticket = issue === "." ? basename(issueDir) : issue;
    const spec = committedSpec(gitRoot(cwd || issueDir), ref, ticket);
    if ("problem" in spec) return [spec.problem];
    const scoped = object(checklist) && checklist.delivery_id !== undefined;
    return againstSpec(rows, spec.text, ticket, scoped);
  } catch { return ["criterion text could not be verified"]; }
}
