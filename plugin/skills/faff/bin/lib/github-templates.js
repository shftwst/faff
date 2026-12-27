// ===========================================================================
// === region:factory — github-templates — FAFF-1112: the pure offline GitHub issue-template scanner ===
//   github-templates scan [--type <faff-type>] [--json] [--root DIR]
//     Scans <root>/.github/ISSUE_TEMPLATE/*.md (directory form) and the legacy bare
//     <root>/.github/ISSUE_TEMPLATE.md, parses each file's front matter, and buckets it onto the
//     closed faff-type taxonomy. Emits the classified candidate set the (later) selection verb
//     consumes. Discovery + parsing + type-gating only: no scoring, no selection, no body parse.
//
// PURE: NO MCP, NO network, NO git, NO env discovery, NO subprocess. The whole input is a
// filesystem root; the whole output is a data structure. The detection axis is the REPO (the
// working tree), never `tracking.tracker` — a Linear-pinned, GitHub-hosted repo is still scanned.
//
// Seed, never constrain: every absence and every malformation is a clean miss recorded in
// `dropped`/`notes` at exit 0 — scanning can never throw at its caller.
//
// Classification never fabricates: the type gate returns a substantive type or UNCLASSIFIED and
// NEVER `default`. A directory-form file that fails to classify is dropped; a bare-form file that
// fails to classify becomes a universal candidate (eligible for every type).
//
// `labels: [bug, triage]` (unquoted flow sequence) reads back from parseYamlSubset as a STRING
// (its scalar() only accepts strict JSON). That shared parser is deliberately untouched; the
// shapes are normalised locally by normalizeLabels.
// ===========================================================================

"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { parseArgs, usageError } = require("./argv");
const { findRoot, parseYamlSubset } = require("./shared-infra");
const { FAFF_TYPES } = require("./native-map");

const UNCLASSIFIED = "UNCLASSIFIED";

const FAFF_TYPE_SET = new Set(FAFF_TYPES);

// Ordered, deterministic: first match wins, top to bottom. `spike` sits ahead of `feature` so an
// RFC-shaped "proposal" is a spike; `feature` is last because request/enhancement are the broadest.
const CLASSIFIER_TABLE = [
  ["bug", /\b(?:bug|defect|regression|crash|fault)\b/i],
  ["spike", /\b(?:spike|investigat(?:e|ion)|research|discovery|rfc)\b/i],
  ["chore", /\b(?:chore|maintenance|dependenc(?:y|ies)|refactor|cleanup|housekeeping)\b/i],
  ["epic", /\b(?:epic|initiative|tracking issue|meta|parent)\b/i],
  ["feature", /\b(?:feature|enhancement|request|idea|proposal)\b/i],
];

const DIR_REL = ".github/ISSUE_TEMPLATE";
const BARE_REL = ".github/ISSUE_TEMPLATE.md";

const GITHUB_TEMPLATES_SPEC = {
  flags: {
    "--type": { arity: 1 },
    "--json": { arity: 0 },
    "--root": { arity: 1 },
  },
  positionals: { min: 0, max: 1, name: "verb" },
};

const GITHUB_TEMPLATES_SURFACE = {
  kind: "subcommand_dispatch",
  spec: GITHUB_TEMPLATES_SPEC,
  subcommands: {
    scan: { required_flags: [] },
  },
};

const GITHUB_TEMPLATES_USAGE =
  `usage: faff github-templates scan [--type <${FAFF_TYPES.join("|")}>] [--json] [--root DIR]`;

// ---------------------------------------------------------------------------
// Front matter. Never throws.
// ---------------------------------------------------------------------------

function stringOrNull(v) {
  if (typeof v !== "string") return null;
  const s = v.trim();
  return s === "" ? null : s;
}

function stripMatchingQuotes(s) {
  if (s.length >= 2) {
    const a = s[0];
    const b = s[s.length - 1];
    if ((a === '"' || a === "'") && a === b) return s.slice(1, -1);
  }
  return s;
}

// Every shape the GitHub `labels:` key takes -> List<String>. Absent / boolean / number -> [].
function normalizeLabels(value) {
  if (value === undefined || value === null) return [];
  if (Array.isArray(value)) {
    return value
      .map((x) => (x === null || x === undefined || typeof x === "object" ? "" : String(x).trim()))
      .filter((x) => x !== "");
  }
  if (typeof value === "string") {
    let s = value.trim();
    if (s.startsWith("[") && s.endsWith("]")) {
      s = s.slice(1, -1);
    } else if (s.startsWith("[")) {
      return []; // an unterminated flow sequence is a malformation, never a label
    } else {
      return s === "" ? [] : [s];
    }
    return s
      .split(",")
      .map((p) => stripMatchingQuotes(p.trim()).trim())
      .filter((p) => p !== "");
  }
  return [];
}

// { name, about, labels } from a template's text. parseYamlSubset runs on the fence CONTENTS only
// (it is not document-aware: a whole-file parse would read body headings as key lines).
function parseFrontMatter(text) {
  const empty = { name: null, about: null, labels: [] };
  try {
    const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(String(text).replace(/^﻿/, ""));
    if (!m) return empty;
    const map = parseYamlSubset(m[1]);
    if (map === null || typeof map !== "object" || Array.isArray(map)) return empty;
    return { name: stringOrNull(map.name), about: stringOrNull(map.about), labels: normalizeLabels(map.labels) };
  } catch {
    return empty;
  }
}

// SubstantiveType | UNCLASSIFIED. Signal precedence labels > name > about; first table match wins.
function classify(parsed) {
  const signals = [parsed.labels.join(" "), parsed.name || "", parsed.about || ""];
  for (const signal of signals) {
    if (signal.trim() === "") continue;
    for (const [type, pattern] of CLASSIFIER_TABLE) {
      if (pattern.test(signal)) return type;
    }
  }
  return UNCLASSIFIED;
}

// ---------------------------------------------------------------------------
// Scan. Never throws.
// ---------------------------------------------------------------------------

function readText(abs) {
  try {
    return { ok: true, text: fs.readFileSync(abs, "utf8") };
  } catch (e) {
    return { ok: false, reason: (e && e.code) || "read error" };
  }
}

function isDirectory(abs) {
  try { return fs.statSync(abs).isDirectory(); } catch { return false; }
}

// lstat, not stat: a symlink (possibly pointing outside the tree) or a FIFO is not a regular
// file, so it is skipped rather than read (a FIFO read would block the scan indefinitely).
function isFile(abs) {
  try { return fs.lstatSync(abs).isFile(); } catch { return false; }
}

const byteCompare = (a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b));

function scan(root) {
  const result = { root, candidates: [], dropped: [], notes: [] };
  const dropped = (p, reason) => result.dropped.push({ path: p, reason });
  const unreadable = (p, why) => {
    dropped(p, "unreadable");
    result.notes.push(`${p}: unreadable (${why})`);
  };

  const dirAbs = path.join(root, ".github", "ISSUE_TEMPLATE");
  if (isDirectory(dirAbs)) {
    let names = [];
    try { names = fs.readdirSync(dirAbs); } catch (e) {
      result.notes.push(`${DIR_REL}: directory unreadable (${(e && e.code) || "read error"})`);
    }
    names.sort(byteCompare);
    for (const name of names) {
      const rel = `${DIR_REL}/${name}`;
      const abs = path.join(dirAbs, name);
      if (!isFile(abs)) continue; // a nested directory is not a candidate
      const lower = name.toLowerCase();
      if (lower === "config.yml" || lower === "config.yaml") { dropped(rel, "excluded-config"); continue; }
      if (path.extname(lower) !== ".md") { dropped(rel, "not-markdown"); continue; }
      const read = readText(abs);
      if (!read.ok) { unreadable(rel, read.reason); continue; }
      const parsed = parseFrontMatter(read.text);
      const type = classify(parsed);
      if (type === UNCLASSIFIED) { dropped(rel, "unclassified"); continue; }
      result.candidates.push({
        path: rel, form: "directory", name: parsed.name, about: parsed.about,
        labels: parsed.labels, type, universal: false,
      });
    }
  }

  // The bare arm is independent of the directory arm (not an else branch).
  const bareAbs = path.join(root, ".github", "ISSUE_TEMPLATE.md");
  if (isFile(bareAbs)) {
    const read = readText(bareAbs);
    if (!read.ok) {
      unreadable(BARE_REL, read.reason);
    } else {
      const parsed = parseFrontMatter(read.text);
      const type = classify(parsed);
      const universal = type === UNCLASSIFIED;
      result.candidates.push({
        path: BARE_REL, form: "bare", name: parsed.name, about: parsed.about,
        labels: parsed.labels, type: universal ? null : type, universal,
      });
    }
  }

  result.candidates.sort((a, b) => {
    if (a.universal !== b.universal) return a.universal ? 1 : -1;
    return byteCompare(a.path, b.path);
  });
  return result;
}

// Candidate set for one faff type: that type's candidates plus every universal candidate.
function candidateSetFor(candidates, type) {
  return candidates.filter((c) => c.universal || c.type === type);
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function cmdGithubTemplatesScan(values, root) {
  const json = !!values["--json"];
  const type = values["--type"];
  if (type !== undefined && !FAFF_TYPE_SET.has(type)) {
    return usageError(
      [{ code: "bad-enum", flag: "--type", detail: `unknown faff type '${type}'. Accepted: ${FAFF_TYPES.join(", ")}` }],
      GITHUB_TEMPLATES_USAGE,
    );
  }
  const result = scan(root);
  const out = type === undefined
    ? result
    : { root: result.root, type, candidates: candidateSetFor(result.candidates, type), dropped: result.dropped, notes: result.notes };
  if (json) {
    console.log(JSON.stringify(out));
    return 0;
  }
  if (!out.candidates.length) console.log("no candidates");
  for (const c of out.candidates) {
    console.log(`${c.universal ? "universal" : c.type}\t${c.form}\t${c.path}`);
  }
  for (const d of out.dropped) console.log(`dropped\t${d.reason}\t${d.path}`);
  for (const n of out.notes) console.log(`note\t${n}`);
  return 0;
}

// ---------------------------------------------------------------------------
// Dispatch. `github-templates scan [flags]`.
// ---------------------------------------------------------------------------

function cmdGithubTemplates(args) {
  const gate = parseArgs(args, GITHUB_TEMPLATES_SPEC);
  if (gate.errors.length) return usageError(gate.errors, GITHUB_TEMPLATES_USAGE);

  const root = gate.values["--root"] || findRoot();
  if (gate.positionals[0] === "scan") return cmdGithubTemplatesScan(gate.values, root);

  process.stderr.write("faff github-templates: expected the subcommand 'scan'\n");
  return 2;
}

module.exports = {
  UNCLASSIFIED, CLASSIFIER_TABLE, GITHUB_TEMPLATES_SPEC, GITHUB_TEMPLATES_SURFACE,
  cmdGithubTemplates, cmdGithubTemplatesScan,
  scan, candidateSetFor, classify, parseFrontMatter, normalizeLabels,
};
