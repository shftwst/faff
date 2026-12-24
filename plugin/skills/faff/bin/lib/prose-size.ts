"use strict";
// ===========================================================================
// === region:factory — prose-size — FAFF-1442: skill prose measured in bytes, compared with a base ref ===
//
// The covered set is every `<skills-dir>/<skill>/SKILL.md` and every `<skills-dir>/<skill>/references/*.md`
// (not recursive): the files an agent loads as skill prose. `faff prose-size check --base REF` compares each
// covered file in the working tree with the same file at REF: larger, or absent at REF, is growth.
// `faff validate-adapters --prose-base REF` runs the same comparison after its line-cap loop.
// `faff prose-size tally` derives the prose-size history from git (`git ls-tree -l`), never the working tree.
// ===========================================================================
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const { parseArgs, usageError } = require("./argv");

export type Sizes = { [rel: string]: number };

export type Growth = { path: string; base_bytes: number | null; bytes: number; delta: number };
export type GrowthOutcome = { ok: true; base_sha: string; growths: Growth[] } | { ok: false; reason: string };

export type TallyRow = { sha: string; ticket: string; subject: string; delta: number; total: number; files: Sizes };
export type TallyGroup = { label: string; tickets: string[]; net: number };
export type TallyResult = {
  from: string; to: string; scope: "all" | "hot";
  start_bytes: number; end_bytes: number; net: number;
  rows: TallyRow[]; groups: TallyGroup[]; other_net: number;
};
export type TallyOutcome = { ok: true; result: TallyResult } | { ok: false; reason: string };

const HOT_FILES = ["faff-beep-boop/SKILL.md", "faff-graft/SKILL.md", "faff-prep/SKILL.md"];
const SKILLS_PREFIX = "plugin/skills/";

const sortedKeys = (o: Sizes): string[] => Object.keys(o).sort();
const sumSizes = (o: Sizes): number => Object.values(o).reduce((a, b) => a + b, 0);

// A skills-dir-relative path (`/` separators) is in the covered set.
function isCovered(rel: string): boolean {
  return /^[^/]+\/SKILL\.md$/.test(rel) || /^[^/]+\/references\/[^/]+\.md$/.test(rel);
}

// The default skills dir: this module lives at <skills>/faff/bin/lib/.
function defaultSkillsDir(): string {
  return path.resolve(__dirname, "..", "..", "..");
}

// Every covered file under skillsDir, as sorted skills-dir-relative paths. Only regular files count.
function coveredFiles(skillsDir: string): string[] {
  const out: string[] = [];
  const isFile = (p: string): boolean => {
    try { return fs.statSync(p).isFile(); } catch { return false; }
  };
  const isDir = (p: string): boolean => {
    try { return fs.statSync(p).isDirectory(); } catch { return false; }
  };
  const skills: string[] = fs.readdirSync(skillsDir).filter((d: string) => isDir(path.join(skillsDir, d)));
  for (const skill of skills) {
    if (isFile(path.join(skillsDir, skill, "SKILL.md"))) out.push(`${skill}/SKILL.md`);
    const refDir = path.join(skillsDir, skill, "references");
    if (!isDir(refDir)) continue;
    const refs: string[] = fs.readdirSync(refDir);
    for (const name of refs) {
      if (name.endsWith(".md") && isFile(path.join(refDir, name))) out.push(`${skill}/references/${name}`);
    }
  }
  return out.sort();
}

// The on-disk byte size of every covered file.
function measure(skillsDir: string): Sizes {
  const sizes: Sizes = {};
  for (const rel of coveredFiles(skillsDir)) sizes[rel] = fs.statSync(path.join(skillsDir, ...rel.split("/"))).size;
  return sizes;
}

// ---------------------------------------------------------------------------
// tally — git history only.
// ---------------------------------------------------------------------------
export type GitRun = (repo: string, args: string[]) => { status: number; stdout: string };

const defaultGit: GitRun = (repo, args) => {
  const r = spawnSync("git", ["-C", repo, ...args], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  return { status: typeof r.status === "number" ? r.status : 1, stdout: typeof r.stdout === "string" ? r.stdout : "" };
};

// The last parenthesised `<KEY>-<n>` in a commit subject, else `untagged`.
function ticketOf(subject: string): string {
  const all = [...subject.matchAll(/\(([A-Za-z][A-Za-z0-9]*-[0-9]+)\)/g)];
  const last = all[all.length - 1];
  return last === undefined || last[1] === undefined ? "untagged" : last[1];
}

// Parse `git ls-tree -r -l -z` output (NUL-separated, so paths are never C-quoted) into covered sizes for a
// scope. Newline-separated output is accepted too. `prefix` is the skills dir as the listing names it. Pure.
function parseLsTree(out: string, scope: "all" | "hot", prefix: string = SKILLS_PREFIX): Sizes {
  const sizes: Sizes = {};
  for (const line of out.split(/\0|\n/)) {
    const tab = line.indexOf("\t");
    if (tab === -1) continue;
    const meta = line.slice(0, tab).trim().split(/\s+/);
    const full = line.slice(tab + 1);
    if (meta[1] !== "blob" || !full.startsWith(prefix)) continue;
    const rel = full.slice(prefix.length);
    if (!isCovered(rel)) continue;
    if (scope === "hot" && !HOT_FILES.includes(rel)) continue;
    const size = Number(meta[3]);
    if (Number.isInteger(size)) sizes[rel] = size;
  }
  return sizes;
}

// The commit a ref names in the repository at dir, or null.
function resolveCommit(git: GitRun, dir: string, ref: string): string | null {
  const r = git(dir, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
  const sha = r.stdout.trim();
  return r.status === 0 && /^[0-9a-f]{40,64}$/.test(sha) ? sha : null;
}

export type TallyOptions = { repo: string; from: string; to: string; scope: "all" | "hot"; groups: { label: string; tickets: string[] }[] };

function tally(opts: TallyOptions, git: GitRun = defaultGit): TallyOutcome {
  const resolve = (ref: string): string | null => resolveCommit(git, opts.repo, ref);
  const top = git(opts.repo, ["rev-parse", "--show-toplevel"]);
  if (top.status !== 0) return { ok: false, reason: `not a git repository: ${opts.repo}` };
  const root = top.stdout.trim();
  const from = resolve(opts.from);
  if (from === null) return { ok: false, reason: `cannot resolve --from ${opts.from}` };
  const to = resolve(opts.to);
  if (to === null) return { ok: false, reason: `cannot resolve --to ${opts.to}` };
  const sizesAt = (sha: string): Sizes | null => {
    const r = git(root, ["ls-tree", "-r", "-l", "-z", sha, "--", "plugin/skills"]);
    return r.status === 0 ? parseLsTree(r.stdout, opts.scope) : null;
  };
  const list = git(root, ["rev-list", "--first-parent", "--reverse", `${from}..${to}`]);
  if (list.status !== 0) return { ok: false, reason: `git rev-list failed for ${from}..${to}` };
  let prev = sizesAt(from);
  if (prev === null) return { ok: false, reason: `git ls-tree failed at ${from}` };
  const start = sumSizes(prev);
  const rows: TallyRow[] = [];
  for (const sha of list.stdout.split("\n").map((s: string) => s.trim()).filter(Boolean)) {
    const cur = sizesAt(sha);
    if (cur === null) return { ok: false, reason: `git ls-tree failed at ${sha}` };
    const files: Sizes = {};
    let delta = 0;
    for (const rel of [...new Set([...Object.keys(prev), ...Object.keys(cur)])].sort()) {
      const d = (cur[rel] ?? 0) - (prev[rel] ?? 0);
      if (d !== 0) { files[rel] = d; delta += d; }
    }
    if (delta !== 0) {
      const subj = git(root, ["log", "-1", "--format=%s", sha]).stdout.trim();
      rows.push({ sha, ticket: ticketOf(subj), subject: subj, delta, total: sumSizes(cur), files });
    }
    prev = cur;
  }
  const end = sumSizes(prev);
  const grouped = new Set<string>();
  const groups: TallyGroup[] = opts.groups.map((g) => {
    for (const t of g.tickets) grouped.add(t);
    const net = rows.filter((r) => g.tickets.includes(r.ticket)).reduce((a, r) => a + r.delta, 0);
    return { label: g.label, tickets: g.tickets, net };
  });
  const other = rows.filter((r) => !grouped.has(r.ticket)).reduce((a, r) => a + r.delta, 0);
  return { ok: true, result: { from, to, scope: opts.scope, start_bytes: start, end_bytes: end, net: end - start, rows, groups, other_net: other } };
}

// `--group <label>=<T1>,<T2>,...` → { label, tickets }, or null when malformed.
function parseGroup(spec: string): { label: string; tickets: string[] } | null {
  const eq = spec.indexOf("=");
  if (eq <= 0) return null;
  const tickets = spec.slice(eq + 1).split(",").map((t) => t.trim()).filter(Boolean);
  return tickets.length === 0 ? null : { label: spec.slice(0, eq), tickets };
}

const signed = (n: number): string => (n > 0 ? `+${n}` : String(n));

function renderTally(r: TallyResult): string {
  const out: string[] = [];
  for (const row of r.rows) out.push(`${row.sha.slice(0, 8)} ${row.ticket} ${signed(row.delta)} ${row.total}`);
  for (const g of r.groups) out.push(`group ${g.label} (${g.tickets.join(",")}) ${signed(g.net)}`);
  out.push(`other ${signed(r.other_net)}`);
  out.push(`start ${r.start_bytes}`, `end ${r.end_bytes}`, `net ${signed(r.net)}`);
  return `${out.join("\n")}\n`;
}

// ---------------------------------------------------------------------------
// check: the working tree against a git ref.
// ---------------------------------------------------------------------------

// The covered files that are larger than at the base, or absent there. Pure; sorted by path.
function proseGrowth(measured: Sizes, base: Sizes): Growth[] {
  const growths: Growth[] = [];
  for (const rel of sortedKeys(measured)) {
    const bytes = measured[rel];
    const was = base[rel];
    if (bytes === undefined) continue;
    if (was === undefined) growths.push({ path: rel, base_bytes: null, bytes, delta: bytes });
    else if (bytes > was) growths.push({ path: rel, base_bytes: was, bytes, delta: bytes - was });
  }
  return growths;
}

// Compare the covered files under skillsDir with the same files at a git ref. Never throws.
function growthAgainstRef(skillsDir: string, ref: string, git: GitRun = defaultGit): GrowthOutcome {
  if (git(skillsDir, ["rev-parse", "--show-toplevel"]).status !== 0) return { ok: false, reason: `not a git repository: ${skillsDir}` };
  const sha = resolveCommit(git, skillsDir, ref);
  if (sha === null) return { ok: false, reason: `cannot resolve ${ref} to a commit` };
  // Listed from skillsDir, so paths are relative to it and a ref without the directory lists nothing.
  const tree = git(skillsDir, ["ls-tree", "-r", "-l", "-z", sha]);
  if (tree.status !== 0) return { ok: false, reason: `git ls-tree failed at ${sha}` };
  let measured: Sizes;
  try { measured = measure(skillsDir); } catch (e: unknown) {
    return { ok: false, reason: `could not measure the covered files: ${e instanceof Error ? e.message : String(e)}` };
  }
  return { ok: true, base_sha: sha, growths: proseGrowth(measured, parseLsTree(tree.stdout, "all", "")) };
}

// One growth as text: the size at the ref, the size now and the difference.
function growthDetail(g: Growth, ref: string): string {
  return `${g.base_bytes === null ? "absent" : `${g.base_bytes} bytes`} at ${ref}, ${g.bytes} bytes now (+${g.delta})`;
}

// The comparison as validate-adapters prints it. A ref that cannot be read fails, allowed growth or not.
function proseGrowthLint(skillsDir: string, ref: string, allowGrowth: boolean): { failed: boolean; lines: string[] } {
  const outcome = growthAgainstRef(skillsDir, ref);
  if (!outcome.ok) return { failed: true, lines: [`FAIL  --prose-base ${ref} (prose bytes)`, `        ✗ ${outcome.reason}`] };
  if (outcome.growths.length === 0) return { failed: false, lines: [`INFO  prose bytes: compared with ${ref}; no covered file grew`] };
  const lines: string[] = [];
  for (const g of outcome.growths) {
    if (allowGrowth) lines.push(`WARN  ${g.path} (prose bytes): ${growthDetail(g, ref)}`);
    else lines.push(`FAIL  ${g.path} (prose bytes)`, `        ✗ ${growthDetail(g, ref)}`);
  }
  return { failed: !allowGrowth && outcome.growths.length > 0, lines };
}

// ---------------------------------------------------------------------------
// CLI.
// ---------------------------------------------------------------------------
const CHECK_SPEC = { flags: { "--base": { arity: 1 }, "--skills-dir": { arity: 1 }, "--allow-growth": { arity: 0 }, "--json": { arity: 0 } } };
const TALLY_SPEC = {
  flags: {
    "--from": { arity: 1 }, "--to": { arity: 1 }, "--scope": { arity: 1, enum: ["all", "hot"] },
    "--group": { arity: 1, repeatable: true }, "--repo": { arity: 1 }, "--json": { arity: 0 },
  },
};
const CHECK_USAGE = "usage: faff prose-size check --base REF [--skills-dir DIR] [--allow-growth] [--json]";
const TALLY_USAGE = "usage: faff prose-size tally --from REF --to REF [--scope all|hot] [--group LABEL=T1,T2,...]... [--repo DIR] [--json]";
const PROSE_USAGE = `${CHECK_USAGE}\n       ${TALLY_USAGE}`;

function cmdCheck(args: string[]): number {
  const { values, errors } = parseArgs(args, CHECK_SPEC);
  if (errors.length) return usageError(errors, CHECK_USAGE);
  const ref = values["--base"];
  if (typeof ref !== "string") {
    process.stderr.write(`faff prose-size check: --base is required\n${CHECK_USAGE}\n`);
    return 2;
  }
  const skillsDir: string = typeof values["--skills-dir"] === "string" ? values["--skills-dir"] : defaultSkillsDir();
  const outcome = growthAgainstRef(skillsDir, ref);
  if (!outcome.ok) {
    process.stderr.write(`faff prose-size check: ${outcome.reason}\n`);
    return 2;
  }
  const allow = values["--allow-growth"] === true;
  const count = outcome.growths.length;
  const failed = count > 0 && !allow;
  if (values["--json"] === true) {
    process.stdout.write(`${JSON.stringify({ result: failed ? "fail" : "pass", base: ref, base_sha: outcome.base_sha, allow_growth: allow, growths: outcome.growths })}\n`);
  } else {
    const out = outcome.growths.map((g) => `${allow ? "WARN" : "FAIL"}  ${g.path}: ${growthDetail(g, ref)}`);
    out.push(`prose-size check: ${count} covered file${count === 1 ? "" : "s"} grew against ${ref}${allow && count > 0 ? " (allowed)" : ""}`);
    process.stdout.write(`${out.join("\n")}\n`);
  }
  return failed ? 1 : 0;
}

function cmdTally(args: string[]): number {
  const { values, errors } = parseArgs(args, TALLY_SPEC);
  if (errors.length) return usageError(errors, TALLY_USAGE);
  const from = values["--from"];
  const to = values["--to"];
  if (typeof from !== "string" || typeof to !== "string") {
    process.stderr.write(`faff prose-size tally: --from and --to are required\n${TALLY_USAGE}\n`);
    return 2;
  }
  const groupSpecs: unknown = values["--group"];
  const groups: { label: string; tickets: string[] }[] = [];
  for (const spec of Array.isArray(groupSpecs) ? groupSpecs : []) {
    const g = typeof spec === "string" ? parseGroup(spec) : null;
    if (g === null) {
      process.stderr.write(`faff prose-size tally: malformed --group ${String(spec)} (want LABEL=T1,T2,...)\n${TALLY_USAGE}\n`);
      return 2;
    }
    groups.push(g);
  }
  const scope: "all" | "hot" = values["--scope"] === "hot" ? "hot" : "all";
  const repo: string = typeof values["--repo"] === "string" ? values["--repo"] : process.cwd();
  const outcome = tally({ repo, from, to, scope, groups });
  if (!outcome.ok) {
    process.stderr.write(`faff prose-size tally: ${outcome.reason}\n`);
    return 2;
  }
  process.stdout.write(values["--json"] === true ? `${JSON.stringify(outcome.result)}\n` : renderTally(outcome.result));
  return 0;
}

function cmdProseSize(args: string[]): number {
  const sub = args[0];
  if (sub === "check") return cmdCheck(args.slice(1));
  if (sub === "tally") return cmdTally(args.slice(1));
  process.stderr.write(`faff prose-size: ${sub === undefined ? "missing subcommand" : `unknown subcommand '${sub}'`}\n${PROSE_USAGE}\n`);
  return 2;
}

module.exports = {
  HOT_FILES, isCovered, defaultSkillsDir, coveredFiles, measure, ticketOf, parseLsTree, tally, parseGroup, renderTally,
  proseGrowth, growthAgainstRef, growthDetail, proseGrowthLint, cmdProseSize,
};
