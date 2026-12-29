// FAFF-1112 — `faff github-templates scan` is the pure offline GitHub issue-template scanner. These
// drive the REAL CLI against throwaway trees and assert the spec's scenarios: type bucketing,
// the bare-file universal rule, config.yml exclusion, the default-type path, local label
// normalisation, ordering, and the purity/registration invariants.
// The cases at the end of the file, which were the module's --selftest, call its functions in process.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, chmodSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CLASSIFIER_TABLE, UNCLASSIFIED, candidateSetFor, classify, parseFrontMatter, scan as scanInProcess,
} from "../plugin/skills/faff/bin/lib/github-templates.js";
import { FAFF_TYPES } from "../plugin/skills/faff/bin/lib/native-map.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const BIN = join(HERE, "..", "plugin", "skills", "faff", "bin");
const CLI = join(BIN, "faff");
const MODULE = join(BIN, "lib", "github-templates.js");
const TYPES = ["bug", "feature", "spike", "chore", "epic", "default"];

function tree(files) {
  const root = mkdtempSync(join(tmpdir(), "faff1112-"));
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(root, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content);
  }
  return root;
}
const fm = (lines, body = "## Repro\n## Expected\n") => `---\n${lines.join("\n")}\n---\n${body}`;

function scan(root, ...extra) {
  const r = spawnSync(process.execPath, [CLI, "github-templates", "scan", "--json", "--root", root, ...extra], { encoding: "utf8" });
  return { code: r.status, out: r.stdout, err: r.stderr, json: r.status === 0 ? JSON.parse(r.stdout) : null };
}

test("smoke: bug_report.md lands in the bug set with normalised flow labels", () => {
  const root = tree({ ".github/ISSUE_TEMPLATE/bug_report.md": fm(["name: Bug report", "about: Report a defect", "labels: [bug, triage]"]) });
  const r = scan(root, "--type", "bug");
  assert.equal(r.code, 0, r.err);
  assert.equal(r.json.candidates.length, 1);
  const c = r.json.candidates[0];
  assert.equal(c.path, ".github/ISSUE_TEMPLATE/bug_report.md");
  assert.equal(c.type, "bug");
  assert.equal(c.universal, false);
  assert.deepEqual(c.labels, ["bug", "triage"]);
  assert.deepEqual(r.json.dropped, []);
});

test("no templates at all: exit 0, zero candidates, zero notes", () => {
  const r = scan(tree({ "README.md": "x" }));
  assert.equal(r.code, 0);
  assert.deepEqual(r.json.candidates, []);
  assert.deepEqual(r.json.notes, []);
});

test("config.yml only: dropped as excluded-config, bare arm still evaluated", () => {
  const only = scan(tree({ ".github/ISSUE_TEMPLATE/config.yml": "blank_issues_enabled: false\n" }));
  assert.deepEqual(only.json.candidates, []);
  assert.deepEqual(only.json.dropped, [{ path: ".github/ISSUE_TEMPLATE/config.yml", reason: "excluded-config" }]);
  const withBare = scan(tree({ ".github/ISSUE_TEMPLATE/config.yaml": "x: 1\n", ".github/ISSUE_TEMPLATE.md": "generic\n" }));
  assert.equal(withBare.json.candidates.length, 1);
  assert.equal(withBare.json.candidates[0].universal, true);
});

test("directory-form file with no signal is dropped, never universal", () => {
  const r = scan(tree({ ".github/ISSUE_TEMPLATE/notes.md": fm(["name: Notes"]) }));
  assert.deepEqual(r.json.candidates, []);
  assert.deepEqual(r.json.dropped, [{ path: ".github/ISSUE_TEMPLATE/notes.md", reason: "unclassified" }]);
});

test("bare fence-less file is a universal candidate in all six type sets", () => {
  const root = tree({ ".github/ISSUE_TEMPLATE.md": "## Describe\n" });
  for (const t of TYPES) {
    const r = scan(root, "--type", t);
    assert.equal(r.json.candidates.length, 1, t);
    assert.equal(r.json.candidates[0].type, null);
    assert.equal(r.json.candidates[0].universal, true);
    assert.equal(r.json.candidates[0].form, "bare");
  }
});

test("--type default with only typed directory templates is empty", () => {
  const r = scan(tree({ ".github/ISSUE_TEMPLATE/bug.md": fm(["name: Bug"]) }), "--type", "default");
  assert.deepEqual(r.json.candidates, []);
});

test("holdout: a classifying bare file is a single-type candidate", () => {
  const root = tree({ ".github/ISSUE_TEMPLATE.md": fm(["name: Bug report"]) });
  const all = scan(root).json.candidates;
  assert.equal(all[0].type, "bug");
  assert.equal(all[0].universal, false);
  assert.deepEqual(scan(root, "--type", "feature").json.candidates, []);
});

test("holdout: RFC proposal classifies spike, not feature", () => {
  const root = tree({ ".github/ISSUE_TEMPLATE/rfc.md": fm(["name: RFC proposal"]) });
  assert.equal(scan(root).json.candidates[0].type, "spike");
  assert.deepEqual(scan(root, "--type", "feature").json.candidates, []);
});

test("signal precedence is labels, then name, then about", () => {
  const root = tree({
    ".github/ISSUE_TEMPLATE/a.md": fm(["name: Bug report", "labels: [chore]"]),
    ".github/ISSUE_TEMPLATE/b.md": fm(["name: Feature", "about: a bug"]),
  });
  const byPath = Object.fromEntries(scan(root).json.candidates.map((c) => [c.path, c.type]));
  assert.equal(byPath[".github/ISSUE_TEMPLATE/a.md"], "chore");
  assert.equal(byPath[".github/ISSUE_TEMPLATE/b.md"], "feature");
});

test("labels shapes all normalise to the same list", () => {
  const shapes = ["labels: [bug, triage]", 'labels: ["bug","triage"]', "labels: '[bug, triage]'"];
  for (const line of shapes) {
    const r = scan(tree({ ".github/ISSUE_TEMPLATE/x.md": fm([line, "name: x"]) }));
    assert.deepEqual(r.json.candidates[0].labels, ["bug", "triage"], line);
  }
  const block = scan(tree({ ".github/ISSUE_TEMPLATE/x.md": fm(["labels:", "  - bug", "  - triage"]) }));
  assert.deepEqual(block.json.candidates[0].labels, ["bug", "triage"]);
  const scalar = scan(tree({ ".github/ISSUE_TEMPLATE/x.md": fm(["labels: bug"]) }));
  assert.deepEqual(scalar.json.candidates[0].labels, ["bug"]);
  for (const line of ["labels: []", "labels: true", "labels: 3"]) {
    const r = scan(tree({ ".github/ISSUE_TEMPLATE/x.md": fm([line, "name: Bug"]) }));
    assert.deepEqual(r.json.candidates[0].labels, [], line);
  }
});

test("ordering, no dedup, non-markdown and nested handling", () => {
  const root = tree({
    ".github/ISSUE_TEMPLATE/z.md": fm(["name: Bug"]),
    ".github/ISSUE_TEMPLATE/a.md": fm(["name: Bug"]),
    ".github/ISSUE_TEMPLATE/form.yml": "name: Form\n",
    ".github/ISSUE_TEMPLATE/nested/x.md": fm(["name: Bug"]),
    ".github/ISSUE_TEMPLATE.md": "generic\n",
  });
  const r = scan(root);
  assert.deepEqual(r.json.candidates.map((c) => c.path),
    [".github/ISSUE_TEMPLATE/a.md", ".github/ISSUE_TEMPLATE/z.md", ".github/ISSUE_TEMPLATE.md"]);
  assert.deepEqual(r.json.dropped, [{ path: ".github/ISSUE_TEMPLATE/form.yml", reason: "not-markdown" }]);
  assert.equal(scan(root).out, r.out, "byte-identical across runs");
  assert.equal(scan(root, "--type", "bug").json.candidates.length, 3);
  for (const c of r.json.candidates) {
    assert.equal(c.universal, c.type === null);
    if (c.universal) assert.equal(c.form, "bare");
  }
});

test("a fence-less body is not read as key lines", () => {
  const r = scan(tree({ ".github/ISSUE_TEMPLATE/p.md": "# Title\nname: Bug\nlabels: [bug]\n" }));
  assert.deepEqual(r.json.candidates, []);
});

test("an unreadable file is dropped, noted, and the scan continues", { skip: process.getuid?.() === 0 }, () => {
  const root = tree({ ".github/ISSUE_TEMPLATE/ok.md": fm(["name: Bug"]), ".github/ISSUE_TEMPLATE/locked.md": fm(["name: Bug"]) });
  chmodSync(join(root, ".github/ISSUE_TEMPLATE/locked.md"), 0o000);
  const r = scan(root);
  assert.equal(r.code, 0);
  assert.equal(r.json.candidates.length, 1);
  assert.deepEqual(r.json.dropped, [{ path: ".github/ISSUE_TEMPLATE/locked.md", reason: "unreadable" }]);
  assert.equal(r.json.notes.length, 1);
});

test("output is independent of tracking.tracker", () => {
  const files = { ".github/ISSUE_TEMPLATE/bug.md": fm(["name: Bug"]) };
  const a = scan(tree({ ...files, ".faff/config.yaml": "tracking:\n  tracker: linear\n" }));
  const b = scan(tree({ ...files, ".faff/config.yaml": "tracking:\n  tracker: github\n" }));
  const strip = (r) => JSON.stringify({ ...r.json, root: null });
  assert.equal(strip(a), strip(b));
});

test("unknown --type is a usage error (exit 2) and emits no candidate set", () => {
  const r = scan(tree({}), "--type", "bogus");
  assert.equal(r.code, 2);
  assert.equal(r.out, "");
  assert.match(r.err, /unknown faff type 'bogus'/);
});

test("module purity: fixed require set, no literal taxonomy list, one region banner", () => {
  const src = readFileSync(MODULE, "utf8");
  const reqs = [...src.matchAll(/require\("([^"]+)"\)/g)].map((m) => m[1]).sort();
  assert.deepEqual(reqs, ["./argv", "./native-map", "./shared-infra", "node:fs", "node:path"]);
  assert.ok(!/\bbug\W{1,4}feature\W{1,4}spike\b/i.test(src), "taxonomy must come from FAFF_TYPES");
  assert.ok(!/\bchore\W{1,4}epic\W{1,4}default\b/i.test(src), "taxonomy must come from FAFF_TYPES");
  assert.equal((src.match(/^\/\/ === region:factory — github-templates — FAFF-1112/gm) || []).length, 1);
});

// --- The module's former --selftest: functions called in process, one test per case ---

// Same shape as fm above. Only the default body differs, so the fixtures stay byte for byte as they were.
const fmRepro = (lines, body = "## Repro\n") => `---\n${lines.join("\n")}\n---\n${body}`;

// Writes the files under a new folder in the temp directory and removes the folder when the test ends.
function mk(t, files) {
  const r = mkdtempSync(join(tmpdir(), "faff-ght-"));
  t.after(() => rmSync(r, { recursive: true, force: true }));
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(r, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content);
  }
  return r;
}

const lab = (line) => parseFrontMatter(fmRepro([line])).labels;

const bugScan = (t) => scanInProcess(mk(t, { ".github/ISSUE_TEMPLATE/bug_report.md": fmRepro(["name: Bug report", "about: Report a defect", "labels: [bug, triage]"]) }));
const bareUniversalScan = (t) => scanInProcess(mk(t, { ".github/ISSUE_TEMPLATE.md": "## Describe\n" }));
const mixedScan = (t) => scanInProcess(mk(t, {
  ".github/ISSUE_TEMPLATE/z.md": fmRepro(["name: Bug"]),
  ".github/ISSUE_TEMPLATE/a.md": fmRepro(["name: Bug"]),
  ".github/ISSUE_TEMPLATE/form.yml": "name: Form\n",
  ".github/ISSUE_TEMPLATE/nested/x.md": fmRepro(["name: Bug"]),
  ".github/ISSUE_TEMPLATE.md": "generic\n",
}));

test("bug: one candidate, typed bug, not universal", (t) => {
  const bug = bugScan(t);
  assert.equal(bug.candidates.length, 1);
  assert.equal(bug.candidates[0].type, "bug");
  assert.equal(bug.candidates[0].universal, false);
});

test("bug: unquoted flow labels normalised", (t) => {
  const bug = bugScan(t);
  assert.equal(JSON.stringify(bug.candidates[0].labels), JSON.stringify(["bug", "triage"]));
});

test("bug: nothing dropped", (t) => {
  const bug = bugScan(t);
  assert.equal(bug.dropped.length, 0);
});

test("none: zero candidates, zero notes", (t) => {
  const none = scanInProcess(mk(t, { "README.md": "x" }));
  assert.equal(none.candidates.length, 0);
  assert.equal(none.notes.length, 0);
});

test("missing root is a miss, not a throw", () => {
  assert.equal(scanInProcess(join(tmpdir(), "faff-ght-does-not-exist")).candidates.length, 0);
});

test("config-only: no candidates, dropped excluded-config", (t) => {
  const cfg = scanInProcess(mk(t, { ".github/ISSUE_TEMPLATE/config.yml": "blank_issues_enabled: false\n" }));
  assert.equal(cfg.candidates.length, 0);
  assert.equal(JSON.stringify(cfg.dropped), JSON.stringify([{ path: ".github/ISSUE_TEMPLATE/config.yml", reason: "excluded-config" }]));
});

test("config-only + bare: bare arm still runs, universal", (t) => {
  const cfgBare = scanInProcess(mk(t, { ".github/ISSUE_TEMPLATE/CONFIG.YAML": "x: 1\n", ".github/ISSUE_TEMPLATE.md": "generic\n" }));
  assert.equal(cfgBare.candidates.length, 1);
  assert.equal(cfgBare.candidates[0].universal, true);
});

test("directory unclassified: dropped, no universal fallback", (t) => {
  const unc = scanInProcess(mk(t, { ".github/ISSUE_TEMPLATE/notes.md": fmRepro(["name: Notes"]) }));
  assert.equal(unc.candidates.length, 0);
  assert.equal(JSON.stringify(unc.dropped), JSON.stringify([{ path: ".github/ISSUE_TEMPLATE/notes.md", reason: "unclassified" }]));
});

test("bare, no fence: universal, type null, form bare", (t) => {
  const bareU = bareUniversalScan(t);
  assert.equal(bareU.candidates.length, 1);
  assert.equal(bareU.candidates[0].type, null);
  assert.equal(bareU.candidates[0].universal, true);
  assert.equal(bareU.candidates[0].form, "bare");
});

test("bare universal appears in all six candidate sets", (t) => {
  const bareU = bareUniversalScan(t);
  assert.ok(FAFF_TYPES.every((type) => candidateSetFor(bareU.candidates, type).length === 1));
});

test("bare, classifies: single-type candidate", (t) => {
  const bareBug = scanInProcess(mk(t, { ".github/ISSUE_TEMPLATE.md": fmRepro(["name: Bug report"]) }));
  assert.equal(bareBug.candidates[0].type, "bug");
  assert.equal(bareBug.candidates[0].universal, false);
  assert.equal(candidateSetFor(bareBug.candidates, "feature").length, 0);
});

test("--type default with only typed templates: empty set", (t) => {
  const typed = scanInProcess(mk(t, { ".github/ISSUE_TEMPLATE/bug.md": fmRepro(["name: Bug"]) }));
  assert.equal(candidateSetFor(typed.candidates, "default").length, 0);
});

test("gate never emits default", () => {
  assert.ok(FAFF_TYPES.every((t) => t !== "default" || classify({ name: "default", about: null, labels: [] }) === UNCLASSIFIED));
});

test("RFC proposal is a spike, not a feature", (t) => {
  const rfc = scanInProcess(mk(t, { ".github/ISSUE_TEMPLATE/rfc.md": fmRepro(["name: RFC proposal"]) }));
  assert.equal(rfc.candidates[0].type, "spike");
});

test("labels beat name", () => {
  assert.equal(classify({ labels: ["chore"], name: "Bug report", about: null }), "chore");
});

test("name beats about", () => {
  assert.equal(classify({ labels: [], name: "Feature", about: "a bug" }), "feature");
});

test("same-type templates both kept, sorted by path, universal last", (t) => {
  const mixed = mixedScan(t);
  assert.equal(
    JSON.stringify(mixed.candidates.map((c) => c.path)),
    JSON.stringify([".github/ISSUE_TEMPLATE/a.md", ".github/ISSUE_TEMPLATE/z.md", ".github/ISSUE_TEMPLATE.md"]),
  );
});

test("non-markdown dropped; nested dir silent", (t) => {
  const mixed = mixedScan(t);
  assert.equal(JSON.stringify(mixed.dropped), JSON.stringify([{ path: ".github/ISSUE_TEMPLATE/form.yml", reason: "not-markdown" }]));
});

test("invariants: universal === (type === null), universal => bare", (t) => {
  const mixed = mixedScan(t);
  assert.ok(mixed.candidates.every((c) => c.universal === (c.type === null)));
  assert.ok(mixed.candidates.every((c) => !c.universal || c.form === "bare"));
});

test("deterministic output", (t) => {
  const mixed = mixedScan(t);
  assert.equal(JSON.stringify(scanInProcess(mixed.root)), JSON.stringify(mixed));
});

test("no fence: body is not read as keys", (t) => {
  const nofm = scanInProcess(mk(t, { ".github/ISSUE_TEMPLATE/p.md": "# Bug\n## name: Bug\nlabels: [bug]\n" }));
  assert.equal(nofm.candidates.length, 0);
});

test("labels: unquoted flow", () => {
  assert.equal(JSON.stringify(lab("labels: [bug, triage]")), JSON.stringify(["bug", "triage"]));
});

test("labels: JSON flow", () => {
  assert.equal(JSON.stringify(lab('labels: ["bug","triage"]')), JSON.stringify(["bug", "triage"]));
});

test("labels: quoted flow string", () => {
  assert.equal(JSON.stringify(lab("labels: '[bug, triage]'")), JSON.stringify(["bug", "triage"]));
});

test("labels: block sequence", () => {
  assert.equal(JSON.stringify(parseFrontMatter(fmRepro(["labels:", "  - bug", "  - triage"])).labels), JSON.stringify(["bug", "triage"]));
});

test("labels: scalar", () => {
  assert.equal(JSON.stringify(lab("labels: bug")), JSON.stringify(["bug"]));
});

test("labels: empty / boolean / number / absent", () => {
  assert.equal(JSON.stringify(lab("labels: []")), JSON.stringify([]));
  assert.equal(JSON.stringify(lab("labels: true")), JSON.stringify([]));
  assert.equal(JSON.stringify(lab("labels: 3")), JSON.stringify([]));
  assert.equal(JSON.stringify(parseFrontMatter(fmRepro(["name: x"])).labels), JSON.stringify([]));
});

test("labels: single-element flow", () => {
  assert.equal(JSON.stringify(lab("labels: [bug]")), JSON.stringify(["bug"]));
});

test("labels: unterminated flow is a miss", () => {
  assert.equal(JSON.stringify(lab("labels: [bug, triage")), JSON.stringify([]));
});

test("symlinked template is skipped, not read", (t) => {
  const sl = mk(t, { ".github/ISSUE_TEMPLATE/real.md": fmRepro(["name: Bug"]) });
  symlinkSync(join(sl, ".github/ISSUE_TEMPLATE/real.md"), join(sl, ".github/ISSUE_TEMPLATE/link.md"));
  assert.equal(JSON.stringify(scanInProcess(sl).candidates.map((c) => c.path)), JSON.stringify([".github/ISSUE_TEMPLATE/real.md"]));
});

// The self-test left this case out when run as root (chmod 000 does not stop root) or with no getuid.
test("unreadable: dropped + noted, scan continues", { skip: !process.getuid || process.getuid() === 0 }, (t) => {
  const un = mk(t, { ".github/ISSUE_TEMPLATE/ok.md": fmRepro(["name: Bug"]), ".github/ISSUE_TEMPLATE/locked.md": fmRepro(["name: Bug"]) });
  chmodSync(join(un, ".github/ISSUE_TEMPLATE/locked.md"), 0o000);
  const r = scanInProcess(un);
  assert.equal(r.candidates.length, 1);
  assert.ok(r.dropped.some((d) => d.reason === "unreadable"));
  assert.equal(r.notes.length, 1);
  chmodSync(join(un, ".github/ISSUE_TEMPLATE/locked.md"), 0o600);
});

test("classifier table types are all in the taxonomy", () => {
  // The five types a template can actually be. `default` is a ticket-type fallback, not a kind of
  // template a repo ships, so the gate never emits it.
  const SUBSTANTIVE_TYPES = FAFF_TYPES.filter((t) => t !== "default");
  assert.ok(CLASSIFIER_TABLE.every(([t]) => SUBSTANTIVE_TYPES.includes(t)));
});
