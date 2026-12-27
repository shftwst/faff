// FAFF-16 — the `faff adr` subcommand: deterministic mechanics over a configured Nygard log
// (next-number / new / list / validate). Append-only; the real repo tree must validate clean.
// The last section calls the module in-process: those cases are the module's former --selftest.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { join, dirname, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import {
  GENERIC_PLACEHOLDER, adrAccept, adrAdvisories, adrDecisionBody, adrDir, adrGitTier, adrLiveDecisions, adrNextNumber,
  adrOfferRoute, adrRenumber, adrSlug, adrSupersededBy, adrSupersedesSet, adrTemplate, adrValidate, listAdrs,
  listAdrsAcross, nygardDefault, recordSupersede, resolveAdrFormat, resolvedDirKey, supersededDir,
} from "../plugin/skills/faff/bin/lib/adr.js";
import {
  TEMPLATES_DEPRECATED_MSG, TEMPLATES_DEPRECATED_REL, TEMPLATES_SHADOWED_MSG, resetTemplatesDeprecationNotice,
} from "../plugin/skills/faff/bin/lib/config.js";
import { computeAdrAdmission, computeAdrAdmissionVerdict } from "../plugin/skills/faff/bin/lib/contract-defs.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, "..");
const BIN = join(REPO, "plugin", "skills", "faff", "bin", "faff");

const run = (args, cwd = REPO) => spawnSync(process.execPath, [BIN, "adr", ...args], { cwd, encoding: "utf8" });

// A temp repo root with the default docs/adr/ holding the given {name: body} ADR fixtures.
function tmpRepo(adrs = {}) {
  const root = mkdtempSync(join(tmpdir(), "faff-adr-it-"));
  const dir = join(root, "docs", "adr");
  mkdirSync(dir, { recursive: true });
  for (const [name, body] of Object.entries(adrs)) writeFileSync(join(dir, name), body);
  return root;
}
const validAdr = (n, slug, status = "Accepted") =>
  `# ADR ${n} — ${slug}\n\n- **Status:** ${status}\n- **Date:** 2026-06-21\n\n## Context\nx\n## Decision\ny\n## Consequences\nz\n`;

test("next-number: 0001 on an empty log", () => {
  const root = tmpRepo();
  const r = run(["next-number", "--root", root]);
  assert.equal(r.stdout.trim(), "0001");
  assert.equal(r.status, 0);
  rmSync(root, { recursive: true, force: true });
});

test("next-number: max+1 over existing", () => {
  const root = tmpRepo({ "0001-a.md": validAdr("0001", "a"), "0002-b.md": validAdr("0002", "b") });
  assert.equal(run(["next-number", "--root", root]).stdout.trim(), "0003");
  rmSync(root, { recursive: true, force: true });
});

test("new: scaffolds Nygard ADR, prints path, refuses overwrite", () => {
  const root = tmpRepo();
  const r = run(["new", "--title", "Events not RPC", "--issue", "FAFF-16", "--date", "2026-06-21", "--root", root]);
  assert.equal(r.status, 0);
  const p = r.stdout.trim();
  assert.match(p, /docs\/adr\/0001-events-not-rpc\.md$/);
  const body = readFileSync(p, "utf8");
  assert.match(body, /# ADR 0001 — Events not RPC/);
  assert.match(body, /\*\*Status:\*\* Proposed/);
  assert.match(body, /\*\*Issue:\*\* FAFF-16/);
  for (const s of ["## Context", "## Decision", "## Consequences"]) assert.ok(body.includes(s));
  // append-only: re-running gets the NEXT number (never clobbers the first), and 0001 still exists
  const r2 = run(["new", "--title", "Events not RPC", "--date", "2026-06-21", "--root", root]);
  assert.equal(r2.status, 0);
  assert.match(r2.stdout.trim(), /0002-events-not-rpc\.md$/);
  assert.ok(existsSync(p), "the first ADR is untouched");
  rmSync(root, { recursive: true, force: true });
});

test("validate: passes a clean tree, fails on a gap and on a missing field", () => {
  const clean = tmpRepo({ "0001-a.md": validAdr("0001", "a"), "0002-b.md": validAdr("0002", "b") });
  assert.equal(run(["validate", "--root", clean]).status, 0);

  const gap = tmpRepo({ "0001-a.md": validAdr("0001", "a"), "0003-c.md": validAdr("0003", "c") });
  const rg = run(["validate", "--root", gap]);
  assert.equal(rg.status, 1);
  assert.match(rg.stdout, /0002/);

  const noStatus = tmpRepo({ "0001-a.md": "# ADR 0001 — a\n\n- **Date:** 2026-06-21\n\n## Context\n" });
  const rs = run(["validate", "--root", noStatus]);
  assert.equal(rs.status, 1);
  assert.match(rs.stdout, /Status/i);

  // a body line beginning with the bare field word must NOT be mis-read as the field (colon required)
  const decoyStatus = tmpRepo({ "0001-a.md": "# ADR 0001 — a\n\n- **Date:** 2026-06-21\n\n## Context\nStatus quo before this decision was unclear.\n" });
  const rd = run(["validate", "--root", decoyStatus]);
  assert.equal(rd.status, 1, "a colon-less 'Status …' prose line must not satisfy the Status field");
  assert.match(rd.stdout, /Status/i);

  for (const root of [clean, gap, noStatus, decoyStatus]) rmSync(root, { recursive: true, force: true });
});

test("list --json: enumerates number/title/status/date", () => {
  const root = tmpRepo({ "0001-a.md": validAdr("0001", "Alpha decision") });
  const r = run(["list", "--json", "--root", root]);
  assert.equal(r.status, 0);
  const arr = JSON.parse(r.stdout);
  assert.equal(arr.length, 1);
  assert.equal(arr[0].id, "0001");
  assert.equal(arr[0].title, "Alpha decision");
  assert.equal(arr[0].status, "Accepted");
  rmSync(root, { recursive: true, force: true });
});

test("regression: the real repo records/adr tree validates clean", () => {
  const r = run(["validate"]);
  assert.equal(r.status, 0, `shipped records/adr/ must validate:\n${r.stdout}`);
  assert.match(r.stdout, /^OK —/m);
});

test("adr.mode defaults to offer (CLI-enforced, FAFF-182 registry)", () => {
  const r = spawnSync(process.execPath, [BIN, "config", "get", "adr.mode"], { cwd: REPO, encoding: "utf8" });
  assert.equal(r.stdout.trim(), "offer");
});

// FAFF-197 — supersession
test("supersede: links two ADRs (Status + Supersedes), body untouched, validates symmetric", () => {
  const root = tmpRepo({
    "0001-old.md": validAdr("0001", "old") + "\nThe original decision body.\n",
    "0002-new.md": validAdr("0002", "new") + "\nThe replacement body.\n",
  });
  const r = run(["supersede", "0001", "--by", "0002", "--root", root]);
  assert.equal(r.status, 0);
  const oldText = readFileSync(join(root, "docs", "adr", "0001-old.md"), "utf8");
  const newText = readFileSync(join(root, "docs", "adr", "0002-new.md"), "utf8");
  assert.match(oldText, /\*\*Status:\*\* Superseded by ADR-0002/);
  assert.match(newText, /\*\*Supersedes:\*\* ADR-0001/);
  assert.match(oldText, /The original decision body\./, "body must be untouched");
  assert.equal(run(["validate", "--root", root]).status, 0, "symmetric supersession validates clean");
  rmSync(root, { recursive: true, force: true });
});

test("supersede: errors on self / missing / already-superseded", () => {
  const root = tmpRepo({ "0001-a.md": validAdr("0001", "a"), "0002-b.md": validAdr("0002", "b") });
  assert.notEqual(run(["supersede", "0001", "--by", "0001", "--root", root]).status, 0); // self
  assert.notEqual(run(["supersede", "0001", "--by", "0099", "--root", root]).status, 0); // missing new
  run(["supersede", "0001", "--by", "0002", "--root", root]);
  const again = run(["supersede", "0001", "--by", "0002", "--root", root]);
  assert.notEqual(again.status, 0);
  assert.match(again.stderr, /already superseded/);
  rmSync(root, { recursive: true, force: true });
});

test("supersede: one ADR can supersede multiple predecessors; validate stays clean", () => {
  const root = tmpRepo({
    "0001-a.md": validAdr("0001", "a"),
    "0002-b.md": validAdr("0002", "b"),
    "0003-c.md": validAdr("0003", "c"),
  });
  assert.equal(run(["supersede", "0001", "--by", "0003", "--root", root]).status, 0);
  assert.equal(run(["supersede", "0002", "--by", "0003", "--root", root]).status, 0);
  const c = readFileSync(join(root, "docs", "adr", "0003-c.md"), "utf8");
  assert.match(c, /\*\*Supersedes:\*\* ADR-0001/);
  assert.match(c, /\*\*Supersedes:\*\* ADR-0002/);
  assert.equal(run(["validate", "--root", root]).status, 0, "multi-predecessor supersession validates clean");
  rmSync(root, { recursive: true, force: true });
});

test("validate: fails on asymmetric and dangling canonical supersession refs", () => {
  const asym = tmpRepo({ "0001-a.md": validAdr("0001", "a", "Superseded by ADR-0002"), "0002-b.md": validAdr("0002", "b") });
  const ra = run(["validate", "--root", asym]);
  assert.equal(ra.status, 1);
  assert.match(ra.stdout, /asymmetric/i);

  const dang = tmpRepo({ "0001-a.md": validAdr("0001", "a", "Superseded by ADR-0099") });
  const rd = run(["validate", "--root", dang]);
  assert.equal(rd.status, 1);
  assert.match(rd.stdout, /missing ADR-0099/);

  for (const root of [asym, dang]) rmSync(root, { recursive: true, force: true });
});

// FAFF-368 — merge-time collision-repair primitive + sharpened duplicate message
const renumber = (args, root) => run(["renumber", ...args, "--root", root]);

test("renumber: two-branch same-number collision → renumber incoming, validate exits 0, peer byte-unchanged", () => {
  // main holds 0003-peer.md; this PR's branch adds 0003-mine.md (same number) — the live incident shape.
  const root = tmpRepo({
    "0001-a.md": validAdr("0001", "a"),
    "0002-b.md": validAdr("0002", "b"),
    "0003-peer.md": validAdr("0003", "peer"),
    "0003-mine.md": validAdr("0003", "mine"),
  });
  const peerPath = join(root, "docs", "adr", "0003-peer.md");
  const peerBefore = readFileSync(peerPath, "utf8");

  // pre-state is red (the duplicate), naming both files
  const pre = run(["validate", "--root", root]);
  assert.equal(pre.status, 1);
  assert.match(pre.stdout, /duplicate ADR number 0003 —/);

  const r = renumber(["0003-mine.md", "--to", "next"], root);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /0003-mine\.md -> .*0004-mine\.md/);
  assert.ok(existsSync(join(root, "docs", "adr", "0004-mine.md")), "incoming moved to 0004");
  assert.ok(!existsSync(join(root, "docs", "adr", "0003-mine.md")), "old path gone (no partial move)");
  assert.match(readFileSync(join(root, "docs", "adr", "0004-mine.md"), "utf8"), /# ADR 0004 — mine/);

  assert.equal(run(["validate", "--root", root]).status, 0, "renumbered tree validates clean");
  assert.equal(readFileSync(peerPath, "utf8"), peerBefore, "the peer's 0003 file is byte-unchanged");
  rmSync(root, { recursive: true, force: true });
});

test("renumber: --ref-scope bounds the rewrite — in-scope back-ref follows, out-of-scope stays byte-identical", () => {
  // incoming 0003-new supersedes existing 0001-old; a peer 0003-peer forces the collision; 0002-mid is
  // an out-of-scope record. Renumber 0003-new→next with ref-scope = {new, old}: 0001-old's back-ref
  // re-points; 0002-mid is never touched.
  const root = tmpRepo({
    "0001-old.md": validAdr("0001", "old", "Superseded by ADR-0003"),
    "0002-mid.md": validAdr("0002", "mid"),
    "0003-peer.md": validAdr("0003", "peer"),
    "0003-new.md": validAdr("0003", "new") + "\n- **Supersedes:** ADR-0001\n",
  });
  const midBefore = readFileSync(join(root, "docs", "adr", "0002-mid.md"), "utf8");
  const r = renumber(["0003-new.md", "--to", "next", "--ref-scope", "0003-new.md,0001-old.md"], root);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(readFileSync(join(root, "docs", "adr", "0001-old.md"), "utf8"), /Superseded by ADR-0004/);
  assert.equal(readFileSync(join(root, "docs", "adr", "0002-mid.md"), "utf8"), midBefore, "out-of-scope file untouched");
  assert.equal(run(["validate", "--root", root]).status, 0, "symmetric supersession validates clean");
  rmSync(root, { recursive: true, force: true });
});

test("renumber: an out-of-scope ref left dangling/asymmetric → step-6 re-validate red → exit 1 (never a silent green)", () => {
  // 0003-other supersedes 0002-mine (symmetric pre-move); a peer 0002-peer forces the collision.
  // Renumber 0002-mine→next with ref-scope = {mine} only: 0003-other is not rewritten, so its
  // "Supersedes: ADR-0002" now points at the untouched peer → asymmetric → the guard must NOT report success.
  const root = tmpRepo({
    "0001-a.md": validAdr("0001", "a"),
    "0002-peer.md": validAdr("0002", "peer"),
    "0002-mine.md": validAdr("0002", "mine", "Superseded by ADR-0003"),
    "0003-other.md": validAdr("0003", "other") + "\n- **Supersedes:** ADR-0002\n",
  });
  const r = renumber(["0002-mine.md", "--to", "next", "--ref-scope", "0002-mine.md"], root);
  assert.equal(r.status, 1, "a red re-validate must exit 1");
  assert.match(r.stderr, /FAIL/);
  rmSync(root, { recursive: true, force: true });
});

test("renumber: refuses an occupied target and an ambiguous bare number, leaving the tree unchanged", () => {
  const root = tmpRepo({
    "0001-a.md": validAdr("0001", "a"),
    "0002-b.md": validAdr("0002", "b"),
    "0002-dup.md": validAdr("0002", "dup"),
  });
  const occ = renumber(["0001-a.md", "--to", "0002"], root);
  assert.equal(occ.status, 1);
  assert.match(occ.stderr, /target ADR 0002 is occupied/);
  assert.ok(existsSync(join(root, "docs", "adr", "0001-a.md")), "no partial move on occupied target");

  const amb = renumber(["0002", "--to", "next"], root);
  assert.equal(amb.status, 1);
  assert.match(amb.stderr, /ambiguous.*pass a filename/i);
  rmSync(root, { recursive: true, force: true });
});

test("renumber: a non-ADR file passed in --ref-scope is never read or rewritten (blast-radius bound)", () => {
  // even if the stray file carries a canonical "Superseded by ADR-0002" line, it must stay byte-identical:
  // ref-scope keeps only real ADR filenames, so an arbitrary/traversed entry can neither be corrupted nor escape.
  const root = tmpRepo({
    "0001-a.md": validAdr("0001", "a"),
    "0002-peer.md": validAdr("0002", "peer"),
    "0002-mine.md": validAdr("0002", "mine"),
  });
  const stray = join(root, "docs", "adr", "NOTES.txt");
  const strayBefore = "arbitrary file — Superseded by ADR-0002 mentioned in prose\n";
  writeFileSync(stray, strayBefore);
  const r = renumber(["0002-mine.md", "--to", "next", "--ref-scope", "0002-mine.md,NOTES.txt,../../../etc/passwd"], root);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(readFileSync(stray, "utf8"), strayBefore, "the non-ADR file is byte-identical");
  rmSync(root, { recursive: true, force: true });
});

test("validate: a duplicate number names EVERY colliding file", () => {
  const root = tmpRepo({ "0043-foo.md": validAdr("0043", "foo"), "0043-bar.md": validAdr("0043", "bar") });
  const r = run(["validate", "--root", root]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /duplicate ADR number 0043 —/);
  assert.match(r.stdout, /0043-foo\.md/);
  assert.match(r.stdout, /0043-bar\.md/);
  rmSync(root, { recursive: true, force: true });
});

// --- in-process: the module's former --selftest, one test per case ----------------------------------

// A temp folder for one test, removed when the test ends.
function tmpRoot(t) {
  const tmp = mkdtempSync(join(tmpdir(), "faff-adr-"));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));
  return tmp;
}

// The main fixture folder, tmp/docs/adr. The first rows extend it one step at a time:
// pairTree adds 0001 and 0002, gapTree adds 0004, noStatusTree adds a 0003 with no Status,
// mismatchTree adds a 0005 whose heading says 0009.
function mainTree(t) {
  const tmp = tmpRoot(t);
  const dir = join(tmp, "docs", "adr");
  mkdirSync(dir, { recursive: true });
  const mk = (n, slug, body) => writeFileSync(join(dir, `${n}-${slug}.md`),
    body != null ? body : `# ADR ${n} — ${slug}\n\n- **Status:** Accepted\n- **Date:** 2026-06-21\n\n## Context\nx\n`);
  return { tmp, dir, mk };
}
function pairTree(t) {
  const tree = mainTree(t);
  tree.mk("0001", "alpha"); tree.mk("0002", "beta");
  return tree;
}
function gapTree(t) {
  const tree = pairTree(t);
  tree.mk("0004", "delta");
  return tree;
}
function noStatusTree(t) {
  const tree = gapTree(t);
  tree.mk("0003", "gamma", `# ADR 0003 — gamma\n\n- **Date:** 2026-06-21\n\n## Context\n`);
  return tree;
}
function mismatchTree(t) {
  const tree = noStatusTree(t);
  tree.mk("0005", "mismatch", `# ADR 0009 — mismatch\n\n- **Status:** Proposed\n- **Date:** 2026-06-21\n`);
  return tree;
}

test("configured ADR path is the command's record source", (t) => {
  const tmp = tmpRoot(t);
  const configuredRoot = join(tmp, "configured");
  const configuredDir = join(configuredRoot, "records", "adr");
  mkdirSync(configuredDir, { recursive: true });
  writeFileSync(join(configuredRoot, ".faffrc.yaml"), "tracking:\n  adr_docs_path: records/adr/\n");
  writeFileSync(join(configuredDir, "0001-configured.md"), "# ADR 0001 — configured\n\n- **Status:** Accepted\n- **Date:** 2026-08-09\n\n## Context\nx\n");
  assert.equal(normalize(adrDir(configuredRoot)), normalize(configuredDir));
  assert.equal(listAdrs(adrDir(configuredRoot)).length, 1);
});

test("next-number on empty → 0001", (t) => {
  assert.equal(adrNextNumber(mainTree(t).dir), "0001");
});

test("next-number after 0001,0002 → 0003", (t) => {
  assert.equal(adrNextNumber(pairTree(t).dir), "0003");
});

test("validate clean tree → no problems", (t) => {
  assert.equal(adrValidate(pairTree(t).dir).length, 0);
});

test("list parses 2 ADRs", (t) => {
  assert.equal(listAdrs(pairTree(t).dir).length, 2);
});

test("next-number points at a free slot (append-only)", (t) => {
  const { dir } = pairTree(t);
  assert.ok(listAdrs(dir).every((a) => a.num !== adrNextNumber(dir)));
});

test("validate detects numbering gap (missing 0003)", (t) => {
  assert.ok(adrValidate(gapTree(t).dir).some((p) => /0003/.test(p)));
});

test("validate detects missing Status", (t) => {
  assert.ok(adrValidate(noStatusTree(t).dir).some((p) => /Status/i.test(p)));
});

test("validate detects heading/filename number mismatch", (t) => {
  assert.ok(adrValidate(mismatchTree(t).dir).some((p) => /!= filename/i.test(p)));
});

test("slug kebabs a title", () => {
  assert.equal(adrSlug("Events not RPC!"), "events-not-rpc");
});

test("template carries Nygard sections + Status/Date", () => {
  const tpl = adrTemplate({ num: "0007", title: "T", date: "2026-06-21", issue: "FAFF-16" });
  assert.match(tpl, /# ADR 0007 — T/);
  assert.match(tpl, /\*\*Status:\*\* Proposed/);
  assert.match(tpl, /## Context/);
  assert.match(tpl, /## Decision/);
  assert.match(tpl, /## Consequences/);
  assert.match(tpl, /\*\*Issue:\*\* FAFF-16/);
});

// FAFF-199: Provenance field. Template default and explicit value; validate is lenient about a
// legacy ADR with no Provenance (never flagged) and flags an out-of-enum value; listAdrs reads
// an absent Provenance as human.
test("template defaults Provenance to human", () => {
  assert.match(adrTemplate({ num: "0008", title: "T", date: "2026-06-21" }), /\*\*Provenance:\*\* human/);
});

test("template carries an explicit loop Provenance", () => {
  assert.match(adrTemplate({ num: "0008", title: "T", date: "2026-06-21", provenance: "loop" }), /\*\*Provenance:\*\* loop/);
});

test("validate: legacy ADR with NO Provenance field is never flagged", (t) => {
  assert.ok(adrValidate(mismatchTree(t).dir).every((p) => !/Provenance/.test(p)));   // the main folder carries zero Provenance lines
});

test("listAdrs: absent Provenance read-time-defaults to human", (t) => {
  assert.ok(listAdrs(mismatchTree(t).dir).every((a) => a.provenance === "human"));
});

// FAFF-850: a PRESENT-BUT-BLANK metadata field must read back null, never the next line's text.
function blankStatusRecord(t) {
  const tmp = tmpRoot(t);
  const bdir = join(tmp, "blank", "docs", "adr");
  mkdirSync(bdir, { recursive: true });
  writeFileSync(join(bdir, "0001-blank.md"), `# ADR 0001 — blank\n\n- **Status:** \n\n## Context\nx\n`);
  return listAdrs(bdir)[0];
}

test("FAFF-850: blank Status reads back null, not the following heading", (t) => {
  assert.equal(blankStatusRecord(t).status, null);
});

test("FAFF-850: blank Status is not captured as '## Context'", (t) => {
  assert.notEqual(blankStatusRecord(t).status, "## Context");
});

function provenanceDir(t) {
  const tmp = tmpRoot(t);
  const pdir = join(tmp, "prov", "docs", "adr");
  mkdirSync(pdir, { recursive: true });
  writeFileSync(join(pdir, "0001-loopy.md"), `# ADR 0001 — loopy\n\n- **Status:** Accepted\n- **Provenance:** loop\n- **Date:** 2026-07-16\n\n## Context\nx\n`);
  writeFileSync(join(pdir, "0002-legacy.md"), `# ADR 0002 — legacy\n\n- **Status:** Accepted\n- **Date:** 2026-07-16\n\n## Context\nx\n`);
  writeFileSync(join(pdir, "0003-bad.md"), `# ADR 0003 — bad\n\n- **Status:** Accepted\n- **Provenance:** robot\n- **Date:** 2026-07-16\n\n## Context\nx\n`);
  return pdir;
}

test("listAdrs: explicit loop Provenance read back", (t) => {
  const plist = listAdrs(provenanceDir(t));
  assert.equal(plist.find((a) => a.num === "0001").provenance, "loop");
});

test("listAdrs: absent Provenance defaults to human (not null)", (t) => {
  const plist = listAdrs(provenanceDir(t));
  assert.equal(plist.find((a) => a.num === "0002").provenance, "human");
});

test("validate: out-of-enum Provenance IS flagged", (t) => {
  const pprob = adrValidate(provenanceDir(t));
  assert.ok(pprob.some((p) => /Provenance .* must be one of/.test(p) && /0003-bad\.md/.test(p)));
});

test("validate: absent/valid Provenance entries are NOT flagged for it", (t) => {
  const pprob = adrValidate(provenanceDir(t));
  assert.ok(!pprob.some((p) => /0001-loopy.*Provenance|0002-legacy.*Provenance/.test(p)));
});

// FAFF-199: `faff adr admit`, the two-gate admission matrix. computeAdrAdmissionVerdict is
// called directly, so no files are needed.
const adm = (o) => computeAdrAdmissionVerdict({ actor: "loop", supersedesProvenance: "loop", thrashMax: 3, challenge: "survived", ...o });

test("admit: loop→loop, challenge survived, gates pass → admit", () => {
  assert.equal(adm({}).disposition, "admit");
});

test("admit: loop→human → propose-only (needs ratification)", () => {
  assert.equal(adm({ supersedesProvenance: "human" }).disposition, "propose-only");
});

test("admit: human→human → admit (human is the encloser)", () => {
  assert.equal(adm({ actor: "human", supersedesProvenance: "human" }).disposition, "admit");
});

test("admit: inner-loop self-supersede → reject (by-level)", () => {
  const v = adm({ self: true });
  assert.equal(v.disposition, "reject");
  assert.equal(v.authority.by_level, "violation");
});

test("admit: challenge absent → reject, never a pass (missing skeptic)", () => {
  const v = adm({ challenge: undefined });
  assert.equal(v.disposition, "reject");
  assert.equal(v.challenge.ran, false);
  assert.equal(v.challenge.outcome, "absent");
});

test("admit: challenge overturned → reject", () => {
  const v = adm({ challenge: "overturned" });
  assert.equal(v.disposition, "reject");
  assert.equal(v.challenge.outcome, "overturned");
});

test("admit: ratchet breach (lineage ≥ thrash_max) → reject + breached", () => {
  const v = adm({ lineageSupersessions: 3 });
  assert.equal(v.disposition, "reject");
  assert.equal(v.ratchet.breached, true);
});

test("admit: under thrash_max → not breached", () => {
  assert.equal(adm({ lineageSupersessions: 2 }).ratchet.breached, false);
});

test("admit: hard violation beats propose-only (loop→human + self → reject)", () => {
  assert.equal(adm({ supersedesProvenance: "human", self: true }).disposition, "reject");
});

test("admit: hard violation beats propose-only (loop→human + challenge absent → reject)", () => {
  assert.equal(adm({ supersedesProvenance: "human", challenge: undefined }).disposition, "reject");
});

test("admit: every produced verdict is contract-conformant", () => {
  assert.ok([
    adm({}),                                              // admit
    adm({ supersedesProvenance: "human" }),                // propose-only
    adm({ self: true }),                                   // reject (by-level)
  ].every((v) => computeAdrAdmission(v).contractData.conformant === true));
});

// FAFF-342 (Part B): the Accepted-cites-Proposed advisory is informational and never a `problems` entry.
function advisoryTree(t) {
  const tmp = tmpRoot(t);
  const adv = join(tmp, "adv", "docs", "adr");
  mkdirSync(adv, { recursive: true });
  const w = (n, slug, status, body) => writeFileSync(join(adv, `${n}-${slug}.md`),
    `# ADR ${n} — ${slug}\n\n- **Status:** ${status}\n- **Date:** 2026-07-15\n\n## Context\n${body || "x"}\n`);
  w("0001", "proposed-foundation", "Proposed", "base");
  w("0002", "accepted-cites-proposed", "Accepted", "founded on ADR-0001; also cites ADR-0001 again");
  w("0003", "superseded-ref", "Accepted", "cites ADR-0004 which is superseded");
  w("0004", "dead", "Superseded", "gone");
  w("0005", "self-and-accepted", "Accepted", "cites ADR-0005 (self) and ADR-0002 (accepted)");
  return { adv, advs: adrAdvisories(adv) };
}

test("advisory: fires for Accepted-cites-Proposed", (t) => {
  const { advs } = advisoryTree(t);
  assert.ok(advs.some((l) => /ADR-0002 \(Accepted\) cites ADR-0001 \(Proposed\)/.test(l)));
});

test("advisory: de-dups a pair cited twice (one line for 0002→0001)", (t) => {
  const { advs } = advisoryTree(t);
  assert.equal(advs.filter((l) => /ADR-0002 .* ADR-0001/.test(l)).length, 1);
});

test("advisory: a citation of a Superseded ADR produces no line", (t) => {
  const { advs } = advisoryTree(t);
  assert.ok(!advs.some((l) => /ADR-0004/.test(l)));
});

test("advisory: self-reference produces no line", (t) => {
  const { advs } = advisoryTree(t);
  assert.ok(!advs.some((l) => /ADR-0005 \(Accepted\) cites ADR-0005/.test(l)));
});

test("advisory: a citation of an Accepted ADR produces no line", (t) => {
  const { advs } = advisoryTree(t);
  assert.ok(!advs.some((l) => /cites ADR-0002/.test(l)));
});

test("advisory: NEVER enters the problems list / never changes exit (validate stays clean)", (t) => {
  const { adv, advs } = advisoryTree(t);
  assert.equal(adrValidate(adv).length, 0);
  assert.ok(advs.length >= 1);
});

// FAFF-197: supersession canonical-ref parsing and back-reference validation
test("parse Superseded-by ref", () => {
  assert.equal(adrSupersededBy("Superseded by ADR-0002"), "0002");
});

test("parse Supersedes field", () => {
  assert.ok(adrSupersedesSet("- **Supersedes:** ADR-0001\n").has("0001"));
});

test("parse multiple Supersedes refs", () => {
  const s = adrSupersedesSet("- **Supersedes:** ADR-0001\n- **Supersedes:** ADR-0003\n");
  assert.ok(s.has("0001"));
  assert.ok(s.has("0003"));
  assert.equal(s.size, 2);
});

test("legacy freeform 'Supersedes / unblocks:' is NOT a canonical Supersedes ref", () => {
  assert.equal(adrSupersedesSet("- **Supersedes / unblocks:** FAFF-77\n").size, 0);
});

// ADR 0001 is Superseded by ADR-0002 and ADR 0002 records the mirror; smk rewrites one of the two files.
function supTree(t) {
  const tmp = tmpRoot(t);
  const sdir = join(tmp, "sup", "docs", "adr");
  mkdirSync(sdir, { recursive: true });
  const smk = (n, body) => writeFileSync(join(sdir, `${n}-x.md`), body);
  smk("0001", `# ADR 0001 — x\n\n- **Status:** Superseded by ADR-0002\n- **Date:** 2026-06-21\n\n## Context\n`);
  smk("0002", `# ADR 0002 — x\n\n- **Status:** Accepted\n- **Supersedes:** ADR-0001\n- **Date:** 2026-06-21\n\n## Context\n`);
  return { sdir, smk };
}

test("symmetric supersession validates clean", (t) => {
  assert.equal(adrValidate(supTree(t).sdir).length, 0);
});

test("validate detects asymmetric supersession", (t) => {
  const { sdir, smk } = supTree(t);
  smk("0002", `# ADR 0002 — x\n\n- **Status:** Accepted\n- **Date:** 2026-06-21\n\n## Context\n`);   // drop the mirror
  assert.ok(adrValidate(sdir).some((p) => /asymmetric/i.test(p)));
});

test("validate detects dangling supersession", (t) => {
  const { sdir, smk } = supTree(t);
  smk("0002", `# ADR 0002 — x\n\n- **Status:** Accepted\n- **Date:** 2026-06-21\n\n## Context\n`);   // drop the mirror
  smk("0001", `# ADR 0001 — x\n\n- **Status:** Superseded by ADR-0099\n- **Date:** 2026-06-21\n\n## Context\n`);   // dangling
  assert.ok(adrValidate(sdir).some((p) => /missing ADR-0099/i.test(p)));
});

test("legacy freeform ADR passes (canonical check skipped where absent)", (t) => {
  const tmp = tmpRoot(t);
  const ldir = join(tmp, "leg", "docs", "adr");
  mkdirSync(ldir, { recursive: true });
  writeFileSync(join(ldir, "0001-x.md"), `# ADR 0001 — x\n\n- **Status:** Accepted\n- **Supersedes / unblocks:** FAFF-77\n- **Date:** 2026-06-21\n\n## Context\n`);
  assert.equal(adrValidate(ldir).length, 0);
});

// one ADR superseding TWO predecessors validates clean (the multiple-Supersedes case)
test("one ADR superseding two predecessors validates clean", (t) => {
  const tmp = tmpRoot(t);
  const mdir = join(tmp, "multi", "docs", "adr");
  mkdirSync(mdir, { recursive: true });
  const mmk = (n, body) => writeFileSync(join(mdir, `${n}-x.md`), body);
  mmk("0001", `# ADR 0001 — x\n\n- **Status:** Superseded by ADR-0003\n- **Date:** 2026-06-21\n\n## Context\n`);
  mmk("0002", `# ADR 0002 — x\n\n- **Status:** Superseded by ADR-0003\n- **Date:** 2026-06-21\n\n## Context\n`);
  mmk("0003", `# ADR 0003 — x\n\n- **Status:** Accepted\n- **Supersedes:** ADR-0001\n- **Supersedes:** ADR-0002\n- **Date:** 2026-06-21\n\n## Context\n`);
  assert.equal(adrValidate(mdir).length, 0);
});

// FAFF-198 (ADR L3): `## Decision` body extraction, live-decisions input assembly, offer-routing.
test("decision body extracted up to next heading", () => {
  assert.equal(adrDecisionBody(
    "# ADR 0001 — x\n\n## Context\nc\n\n## Decision\nuse events not RPC\n\n## Consequences\nq\n"), "use events not RPC");
});

test("decision body extracted when Decision is last section", () => {
  assert.equal(adrDecisionBody(
    "## Context\nc\n\n## Decision\nuse X\n"), "use X");
});

test("decision body empty string when heading absent", () => {
  assert.equal(adrDecisionBody("# ADR 0001 — x\n\n## Context\nc\n"), "");
});

// live-decisions: non-superseded filter + exclude-new + decision body read
function l3Tree(t) {
  const tmp = tmpRoot(t);
  const l3dir = join(tmp, "l3", "docs", "adr");
  mkdirSync(l3dir, { recursive: true });
  const l3mk = (n, status, dec) => writeFileSync(join(l3dir, `${n}-x.md`),
    `# ADR ${n} — x\n\n- **Status:** ${status}\n- **Date:** 2026-06-21\n\n## Context\nc\n\n## Decision\n${dec}\n\n## Consequences\nq\n`);
  l3mk("0001", "Accepted", "use RPC everywhere");
  l3mk("0002", "Superseded by ADR-0003", "old approach");
  l3mk("0003", "Accepted", "use events");
  l3mk("0004", "Proposed", "a proposed thing");
  return l3dir;
}

test("live-decisions excludes superseded + the new ADR", (t) => {
  const live = adrLiveDecisions(l3Tree(t), "0004");   // 0004 is "the new ADR" → excluded; 0002 superseded → excluded
  assert.equal(live.length, 2);
  assert.ok(live.every((d) => d.adr !== "0002" && d.adr !== "0004"));
});

test("live-decisions reads each ## Decision body", (t) => {
  const live = adrLiveDecisions(l3Tree(t), "0004");
  assert.equal(live.find((d) => d.adr === "0001").decision, "use RPC everywhere");
});

test("live-decisions keeps Proposed (non-superseded) when not the new one", (t) => {
  assert.ok(adrLiveDecisions(l3Tree(t), "0001").some((d) => d.adr === "0004"));
});

// FAFF-1085: repo-specific ADR format resolution (resolveAdrFormat / adrTemplate / adrDecisionBody
// threading). A committed .faff/templates/adr.md switches the format on.

// A root whose committed ADR template holds `body`.
function templateRoot(tmp, name, body) {
  const root = join(tmp, name);
  mkdirSync(join(root, ".faff", "templates"), { recursive: true });
  writeFileSync(join(root, ".faff", "templates", "adr.md"), body);
  return root;
}

// fmt-template: a committed five-heading template, and what resolveAdrFormat makes of it.
function committedTemplate(t) {
  const tplRoot = templateRoot(tmpRoot(t), "fmt-template", "## Status\nguidance\n\n## Context\nguidance\n\n## Options\nguidance\n\n## Decision\nguidance\n\n## Consequences\nguidance\n");
  return { tplRoot, tplResolved: resolveAdrFormat(tplRoot) };
}

test("format: no template → nygard/default, byte-identical section list", (t) => {
  const noTplRoot = join(tmpRoot(t), "fmt-none");
  mkdirSync(noTplRoot, { recursive: true });
  const noTpl = resolveAdrFormat(noTplRoot);
  assert.equal(noTpl.format, "nygard");
  assert.equal(noTpl.source, "default");
  assert.ok(!noTpl.degraded);
  assert.equal(noTpl.notes, null);
  assert.equal(noTpl.sections.map((s) => s.name).join("/"), "Context/Decision/Consequences");
  assert.equal(noTpl.decision_section, "Decision");
});

test("format: no root at all → nygard (never crashes)", () => {
  assert.equal(resolveAdrFormat(undefined).format, "nygard");
});

test("format: committed template → its 5 headings, in order, source=template", (t) => {
  const { tplResolved } = committedTemplate(t);
  assert.equal(tplResolved.format, "template");
  assert.equal(tplResolved.source, "template");
  assert.equal(tplResolved.sections.map((s) => s.name).join("/"), "Status/Context/Options/Decision/Consequences");
  assert.equal(tplResolved.decision_section, "Decision");
  assert.ok(!tplResolved.degraded);
});

test("format: template sections carry the generic placeholder", (t) => {
  const { tplResolved } = committedTemplate(t);
  assert.ok(tplResolved.sections.every((s) => s.placeholder === GENERIC_PLACEHOLDER));
});

test("format: template_path reports the canonical location", (t) => {
  const { tplResolved } = committedTemplate(t);
  assert.equal(tplResolved.template_path, ".faff/templates/adr.md");
});

// FAFF-1300: deprecated-only and both-present branches. The notice latch is process-wide, so each
// notice case resets it first (and again when it ends) and captures stderr itself.
const captureStderr = (fn) => {
  const chunks = [];
  const orig = process.stderr.write;
  process.stderr.write = (c) => { chunks.push(String(c)); return true; };
  try { fn(); } finally { process.stderr.write = orig; }
  return chunks.join("");
};

test("format: deprecated-only template still resolves, reports its own path, notice on stderr", (t) => {
  const deprRoot = join(tmpRoot(t), "fmt-deprecated");
  mkdirSync(join(deprRoot, TEMPLATES_DEPRECATED_REL), { recursive: true });
  writeFileSync(join(deprRoot, TEMPLATES_DEPRECATED_REL, "adr.md"), "## Legacy\nx\n\n## Decision\ny\n");
  t.after(() => resetTemplatesDeprecationNotice());
  let deprResolved;
  resetTemplatesDeprecationNotice();
  const deprErr = captureStderr(() => { deprResolved = resolveAdrFormat(deprRoot); });
  assert.equal(deprResolved.template_path, TEMPLATES_DEPRECATED_REL + "/adr.md");
  assert.equal(deprResolved.sections.map((s) => s.name).join("/"), "Legacy/Decision");
  assert.equal(deprErr, TEMPLATES_DEPRECATED_MSG + "\n");
});

test("format: both present, canonical wins and the shadowed notice fires", (t) => {
  const shadowRoot = join(tmpRoot(t), "fmt-shadowed");
  mkdirSync(join(shadowRoot, TEMPLATES_DEPRECATED_REL), { recursive: true });
  mkdirSync(join(shadowRoot, ".faff", "templates"), { recursive: true });
  writeFileSync(join(shadowRoot, TEMPLATES_DEPRECATED_REL, "adr.md"), "## Legacy\nx\n\n## Decision\ny\n");
  writeFileSync(join(shadowRoot, ".faff", "templates", "adr.md"), "## Fresh\nx\n\n## Decision\ny\n");
  t.after(() => resetTemplatesDeprecationNotice());
  let shadowResolved;
  resetTemplatesDeprecationNotice();
  const shadowErr = captureStderr(() => { shadowResolved = resolveAdrFormat(shadowRoot); });
  assert.equal(shadowResolved.template_path, ".faff/templates/adr.md");
  assert.equal(shadowResolved.sections.map((s) => s.name).join("/"), "Fresh/Decision");
  assert.equal(shadowErr, TEMPLATES_SHADOWED_MSG + "\n");
});

test("format: present-but-empty template degrades to nygard, logged in notes", (t) => {
  const emptyRoot = templateRoot(tmpRoot(t), "fmt-empty", "");
  const emptyResolved = resolveAdrFormat(emptyRoot);
  assert.equal(emptyResolved.format, "nygard");
  assert.equal(emptyResolved.degraded, true);
  assert.match(emptyResolved.notes || "", /empty or has no level-2 headings/);
});

test("format: heading-less template degrades to nygard", (t) => {
  const headinglessRoot = templateRoot(tmpRoot(t), "fmt-headingless", "just some prose, no headings at all\n");
  assert.equal(resolveAdrFormat(headinglessRoot).degraded, true);
});

test("format: template with no Decision heading → decision_section null, disablement noted, never degraded to nygard", (t) => {
  const noDecisionRoot = templateRoot(tmpRoot(t), "fmt-no-decision", "## Summary\nx\n\n## Rationale\ny\n");
  const noDecisionResolved = resolveAdrFormat(noDecisionRoot);
  assert.equal(noDecisionResolved.decision_section, null);
  assert.equal(noDecisionResolved.format, "template");
  assert.ok(!noDecisionResolved.degraded);
  assert.match(noDecisionResolved.notes || "", /L3 contradiction-detection disabled/);
});

// adrTemplate driven by the resolved format: Nygard stays byte-identical; a template scaffolds
// exactly its own headings, each with the generic placeholder.
test("adrTemplate: default resolved_format === explicit nygardDefault() (byte-identical)", () => {
  const nygardTpl = adrTemplate({ num: "0009", title: "T", date: "2026-06-21" });
  const explicitNygardTpl = adrTemplate({ num: "0009", title: "T", date: "2026-06-21" }, nygardDefault());
  assert.equal(nygardTpl, explicitNygardTpl);
});

test("adrTemplate: template format scaffolds its own 5 headings in order, each with the generic placeholder", (t) => {
  const { tplResolved } = committedTemplate(t);
  const tplScaffold = adrTemplate({ num: "0010", title: "T", date: "2026-06-21" }, tplResolved);
  const order = ["Status", "Context", "Options", "Decision", "Consequences"];
  let idx = 0;
  for (const name of order) {
    const found = tplScaffold.indexOf(`## ${name}`, idx);
    assert.ok(found >= 0, `## ${name} is missing or out of order`);
    idx = found;
  }
  assert.ok(tplScaffold.includes(GENERIC_PLACEHOLDER));
  assert.ok(!tplScaffold.includes("_TODO: what forces this decision._"));
});

// adrDecisionBody: a null decision_section (the no-Decision-heading template) returns "" without
// even attempting a match, so L3 sees empty input for every candidate and never crashes.
test("adrDecisionBody: null decision_section → empty string, no crash", () => {
  assert.equal(adrDecisionBody("## Summary\nx\n\n## Rationale\ny\n", null), "");
});

test("adrDecisionBody: non-Nygard decision_section name is honoured", () => {
  assert.equal(adrDecisionBody("## Outcome\nchosen X\n\n## Other\nz\n", "Outcome"), "chosen X");
});

// adrLiveDecisions threads the resolved decision_section through every candidate.
test("live-decisions: a repo whose format has no decision_section reads every candidate's decision as empty", (t) => {
  const tmp = tmpRoot(t);
  const noDecisionRoot = templateRoot(tmp, "fmt-no-decision", "## Summary\nx\n\n## Rationale\ny\n");
  const l3tplDir = join(tmp, "l3-tpl", "docs", "adr");
  mkdirSync(l3tplDir, { recursive: true });
  writeFileSync(join(l3tplDir, "0001-x.md"), "# ADR 0001 — x\n\n- **Status:** Accepted\n- **Date:** 2026-06-21\n\n## Summary\nno decision-equivalent heading here\n");
  const liveNoDecision = adrLiveDecisions(l3tplDir, null, noDecisionRoot);
  assert.equal(liveNoDecision.length, 1);
  assert.equal(liveNoDecision[0].decision, "");
});

// offer-routing decision table: interactive x autonomous x adr.mode x contradicts
const route = (o) => adrOfferRoute(o);

test("route: adr.mode=off → skip-detection", () => {
  assert.equal(route({ interactive: true, mode: "off", contradicts: true }).route, "skip-detection");
});

test("route: no contradiction → no-conflict, no write", () => {
  const r = route({ interactive: true, mode: "offer", contradicts: false });
  assert.equal(r.route, "no-conflict");
  assert.ok(!r.offer_supersede);
  assert.ok(!r.auto_supersede);
});

test("route: interactive offer → full offer (supersede prompt)", () => {
  const r = route({ interactive: true, mode: "offer", contradicts: true });
  assert.equal(r.route, "offer");
  assert.ok(r.offer_supersede);
  assert.ok(!r.auto_supersede);
});

test("route: interactive surface → surface only, no supersede prompt", () => {
  const r = route({ interactive: true, mode: "surface", contradicts: true });
  assert.equal(r.route, "surface");
  assert.ok(!r.offer_supersede);
});

test("route: autonomous → record for wtf, NEVER auto-supersede", () => {
  const r = route({ interactive: false, mode: "offer", contradicts: true, appetite: "medium" });
  assert.equal(r.route, "record");
  assert.ok(r.record_for_wtf);
  assert.equal(r.auto_supersede, false);
});

test("route: autonomous at FULL appetite still never auto-supersedes (hard floor)", () => {
  assert.equal(route({ interactive: false, mode: "offer", contradicts: true, appetite: "full" }).auto_supersede, false);
});

test("route: appetite grades autonomous surfacing prominence only", () => {
  const lo = route({ interactive: false, mode: "offer", contradicts: true, appetite: "low" });
  const hi = route({ interactive: false, mode: "offer", contradicts: true, appetite: "high" });
  assert.equal(lo.surface_prominently, false);
  assert.equal(hi.surface_prominently, true);
});

// FAFF-368: `adr renumber`. Happy path, occupied-target refusal, ambiguous-bare-number refusal,
// ref-scope-bounded back-ref rewrite (symmetric supersession), out-of-scope byte-invariance, no-op.
// renumTree builds the happy-path folder (0001, 0002 and two 0003s, peer and mine) and renumbers mine
// to "next", which is 0004.
function renumTree(t) {
  const tmp = tmpRoot(t);
  const rndir = join(tmp, "renum", "docs", "adr");
  mkdirSync(rndir, { recursive: true });
  const rnmk = (n, slug, body) => writeFileSync(join(rndir, `${n}-${slug}.md`),
    body != null ? body : `# ADR ${n} — ${slug}\n\n- **Status:** Proposed\n- **Date:** 2026-06-21\n\n## Context\nx\n`);
  rnmk("0001", "a"); rnmk("0002", "b"); rnmk("0003", "peer"); rnmk("0003", "mine");
  const peerBefore = readFileSync(join(rndir, "0003-peer.md"), "utf8");
  const rn1 = adrRenumber(rndir, undefined, "0003-mine.md", "next", []);
  return { rndir, rnmk, peerBefore, rn1 };
}

test("renumber: happy path exits 0 with '<old> -> <new>'", (t) => {
  const { rn1 } = renumTree(t);
  assert.equal(rn1.code, 0);
  assert.match(rn1.out, /0003-mine\.md -> .*0004-mine\.md/);
});

test("renumber: moved file now at 0004, heading updated", (t) => {
  const { rndir } = renumTree(t);
  assert.ok(existsSync(join(rndir, "0004-mine.md")));
  assert.ok(!existsSync(join(rndir, "0003-mine.md")));
  assert.match(readFileSync(join(rndir, "0004-mine.md"), "utf8"), /# ADR 0004 —/);
});

test("renumber: post-move tree validates clean", (t) => {
  const { rndir } = renumTree(t);
  assert.equal(adrValidate(rndir).length, 0);
});

test("renumber: the peer 0003 file is byte-unchanged", (t) => {
  const { rndir, peerBefore } = renumTree(t);
  assert.equal(readFileSync(join(rndir, "0003-peer.md"), "utf8"), peerBefore);
});

// occupied-target refusal (no partial rename): move 0004 → 0001 (occupied).
test("renumber: occupied target exits 1, names the slot", (t) => {
  const { rndir } = renumTree(t);
  const rn2 = adrRenumber(rndir, undefined, "0004-mine.md", "0001", []);
  assert.equal(rn2.code, 1);
  assert.match(rn2.err, /target ADR 0001 is occupied/);
});

test("renumber: occupied-target left tree unchanged (no partial move)", (t) => {
  const { rndir } = renumTree(t);
  adrRenumber(rndir, undefined, "0004-mine.md", "0001", []);
  assert.ok(existsSync(join(rndir, "0004-mine.md")));
  assert.ok(!existsSync(join(rndir, "0001-mine.md")));
});

// ambiguous bare-number refusal.
test("renumber: ambiguous bare number exits 1, asks for a filename", (t) => {
  const { rndir, rnmk } = renumTree(t);
  rnmk("0002", "dup2");   // reintroduce a duplicate 0002
  const rn3 = adrRenumber(rndir, undefined, "0002", "next", []);
  assert.equal(rn3.code, 1);
  assert.match(rn3.err, /ambiguous.*pass a filename/i);
});

// ref-scope-bounded back-ref rewrite (supersession sub-case): the incoming 0003-new supersedes the
// existing 0001-old and collides with a peer 0003-peer; renumber 0003-new→next, in-scope back-ref follows,
// symmetric re-validates clean (the peer at 0003 keeps the tree contiguous, the realistic collision shape).
function supRenumTree(t) {
  const tmp = tmpRoot(t);
  const sdir2 = join(tmp, "renum-sup", "docs", "adr");
  mkdirSync(sdir2, { recursive: true });
  const smk2 = (n, slug, body) => writeFileSync(join(sdir2, `${n}-${slug}.md`), body);
  smk2("0001", "old", `# ADR 0001 — old\n\n- **Status:** Superseded by ADR-0003\n- **Date:** 2026-06-21\n\n## Context\nx\n`);
  smk2("0002", "mid", `# ADR 0002 — mid\n\n- **Status:** Accepted\n- **Date:** 2026-06-21\n\n## Context\nx\n`);
  smk2("0003", "peer", `# ADR 0003 — peer\n\n- **Status:** Accepted\n- **Date:** 2026-06-21\n\n## Context\nx\n`);
  smk2("0003", "new", `# ADR 0003 — new\n\n- **Status:** Accepted\n- **Supersedes:** ADR-0001\n- **Date:** 2026-06-21\n\n## Context\nx\n`);
  const rn4 = adrRenumber(sdir2, undefined, "0003-new.md", "next", ["0003-new.md", "0001-old.md"]);
  return { sdir2, rn4 };
}

test("renumber: supersession sub-case exits 0", (t) => {
  assert.equal(supRenumTree(t).rn4.code, 0);
});

test("renumber: in-scope back-ref re-pointed to the new number", (t) => {
  const { sdir2 } = supRenumTree(t);
  assert.match(readFileSync(join(sdir2, "0001-old.md"), "utf8"), /Superseded by ADR-0004/);
});

test("renumber: supersession re-validates symmetric (clean)", (t) => {
  assert.equal(adrValidate(supRenumTree(t).sdir2).length, 0);
});

// out-of-scope back-ref stays byte-identical when it still resolves: a clean collision plus a peer
// occupying the vacated slot keeps the tree contiguous; the out-of-scope "Supersedes" is never touched.
function outOfScopeTree(t) {
  const tmp = tmpRoot(t);
  const odir = join(tmp, "renum-oos", "docs", "adr");
  mkdirSync(odir, { recursive: true });
  const omk = (n, slug, body) => writeFileSync(join(odir, `${n}-${slug}.md`), body);
  omk("0001", "peer", `# ADR 0001 — peer\n\n- **Status:** Superseded by ADR-0002\n- **Date:** 2026-06-21\n\n## Context\nx\n`);
  omk("0002", "other", `# ADR 0002 — other\n\n- **Status:** Accepted\n- **Supersedes:** ADR-0001\n- **Date:** 2026-06-21\n\n## Context\nx\n`);   // out-of-scope; its ref points at 0001-peer
  omk("0001", "mine", `# ADR 0001 — mine\n\n- **Status:** Accepted\n- **Date:** 2026-06-21\n\n## Context\nx\n`);   // the incoming collision at 0001
  const otherBefore = readFileSync(join(odir, "0002-other.md"), "utf8");
  const rn5 = adrRenumber(odir, undefined, "0001-mine.md", "next", ["0001-mine.md"]);
  return { odir, otherBefore, rn5 };
}

test("renumber: clean collision exits 0 (peer keeps tree contiguous)", (t) => {
  assert.equal(outOfScopeTree(t).rn5.code, 0);
});

test("renumber: out-of-scope file is byte-identical (never rewritten)", (t) => {
  const { odir, otherBefore } = outOfScopeTree(t);
  assert.equal(readFileSync(join(odir, "0002-other.md"), "utf8"), otherBefore);
});

// AND a renumber that WOULD leave a dangling/asymmetric out-of-scope ref fails the final re-validate → exit 1.
test("renumber: an asymmetric out-of-scope ref makes re-validate red → exit 1 (never a silent green)", (t) => {
  const tmp = tmpRoot(t);
  const adir = join(tmp, "renum-asym", "docs", "adr");
  mkdirSync(adir, { recursive: true });
  const amk = (n, slug, body) => writeFileSync(join(adir, `${n}-${slug}.md`), body);
  amk("0001", "a", `# ADR 0001 — a\n\n- **Status:** Accepted\n- **Date:** 2026-06-21\n\n## Context\nx\n`);
  amk("0002", "peer", `# ADR 0002 — peer\n\n- **Status:** Accepted\n- **Date:** 2026-06-21\n\n## Context\nx\n`);
  amk("0002", "mine", `# ADR 0002 — mine\n\n- **Status:** Superseded by ADR-0003\n- **Date:** 2026-06-21\n\n## Context\nx\n`);   // incoming collision at 0002
  amk("0003", "other", `# ADR 0003 — other\n\n- **Status:** Accepted\n- **Supersedes:** ADR-0002\n- **Date:** 2026-06-21\n\n## Context\nx\n`);   // out-of-scope; symmetric with 0002-mine PRE-move
  const rn6 = adrRenumber(adir, undefined, "0002-mine.md", "next", ["0002-mine.md"]);   // moves 0002-mine→0004, out-of-scope 0003-other left pointing at 0002-peer → asymmetric
  assert.equal(rn6.code, 1);
  assert.match(rn6.err, /FAIL/);
});

// no-op: renumber to the same number exits 0.
test("renumber: to the same number is a no-op exit 0", (t) => {
  const tmp = tmpRoot(t);
  const ndir = join(tmp, "renum-noop", "docs", "adr");
  mkdirSync(ndir, { recursive: true });
  writeFileSync(join(ndir, "0001-a.md"), `# ADR 0001 — a\n\n- **Status:** Accepted\n- **Date:** 2026-06-21\n\n## Context\nx\n`);
  assert.equal(adrRenumber(ndir, undefined, "0001-a.md", "0001", []).code, 0);
});

// sharpened duplicate message names every colliding file.
test("validate: duplicate message names every colliding file", (t) => {
  const tmp = tmpRoot(t);
  const ddir = join(tmp, "dupmsg", "docs", "adr");
  mkdirSync(ddir, { recursive: true });
  writeFileSync(join(ddir, "0043-foo.md"), `# ADR 0043 — foo\n\n- **Status:** Accepted\n- **Date:** 2026-06-21\n\n## Context\nx\n`);
  writeFileSync(join(ddir, "0043-bar.md"), `# ADR 0043 — bar\n\n- **Status:** Accepted\n- **Date:** 2026-06-21\n\n## Context\nx\n`);
  assert.ok(adrValidate(ddir).some((p) => /duplicate ADR number 0043 —/.test(p) && /0043-foo\.md/.test(p) && /0043-bar\.md/.test(p)));
});

// FAFF-546: `faff adr accept` and `adrGitTier`, the ADR-axis mirror of FAFF-463's PRDR pair.
// Each accept test builds its own folder. acceptedSmoke does the first accept (0001-smoke goes from
// Proposed to Accepted). acceptedDup builds on it: it adds 0002 (superseded), then 0003-dup with a twin
// 0003-dup2 that is removed again, and accepts 0003 by its bare number.
function acceptTree(t) {
  const tmp = tmpRoot(t);
  const acdir = join(tmp, "accept", "docs", "adr");
  mkdirSync(acdir, { recursive: true });
  const acmk = (n, slug, status) => writeFileSync(join(acdir, `${n}-${slug}.md`),
    `# ADR ${n} — ${slug}\n\n- **Status:** ${status}\n- **Date:** 2026-07-19\n\n## Context\nx\n\n## Decision\ny\n\n## Consequences\nz\n`);
  const statusOf = (n, slug) => (readFileSync(join(acdir, `${n}-${slug}.md`), "utf8").match(/^[\s>*-]*\*{0,2}Status[\s*]*:[\s*]*(\S+)/mi) || [])[1];
  return { acdir, acmk, statusOf };
}
function acceptedSmoke(t) {
  const tree = acceptTree(t);
  tree.acmk("0001", "smoke", "Proposed");
  const r = adrAccept(tree.acdir, "0001-smoke.md");
  return { ...tree, r };
}
function acceptedDup(t) {
  const tree = acceptedSmoke(t);
  tree.acmk("0002", "superseded", "Superseded by ADR-0099");
  tree.acmk("0003", "dup", "Proposed"); tree.acmk("0003", "dup2", "Proposed");
  rmSync(join(tree.acdir, "0003-dup2.md"));
  const r = adrAccept(tree.acdir, "0003");
  return { ...tree, r };
}

test("accept: Proposed → Accepted exits 0", (t) => {
  const { r } = acceptedSmoke(t);
  assert.equal(r.code, 0);
  assert.match(r.out.trim(), /0001-smoke\.md$/);
});

test("accept: Status field actually flipped, formatting preserved", (t) => {
  const { statusOf } = acceptedSmoke(t);
  assert.equal(statusOf("0001", "smoke"), "Accepted");
});

test("accept: other fields/sections untouched", (t) => {
  const { acdir } = acceptedSmoke(t);
  assert.match(readFileSync(join(acdir, "0001-smoke.md"), "utf8"), /## Context\nx\n\n## Decision\ny\n\n## Consequences\nz/);
});

test("accept: already-Accepted is an idempotent no-op, exit 0", (t) => {
  const { acdir } = acceptedSmoke(t);
  const r = adrAccept(acdir, "0001-smoke.md");
  assert.equal(r.code, 0);
});

test("accept: idempotent no-op leaves the file byte-unchanged", (t) => {
  const { acdir } = acceptedSmoke(t);
  const before = readFileSync(join(acdir, "0001-smoke.md"), "utf8");
  adrAccept(acdir, "0001-smoke.md");
  assert.equal(readFileSync(join(acdir, "0001-smoke.md"), "utf8"), before);
});

test("accept: refuses a Superseded ADR (exit 2), never overwrites the marker", (t) => {
  const { acdir, acmk, statusOf } = acceptedSmoke(t);
  acmk("0002", "superseded", "Superseded by ADR-0099");
  const r = adrAccept(acdir, "0002-superseded.md");
  assert.equal(r.code, 2);
  assert.match(r.err, /Superseded/);
  assert.ok(statusOf("0002", "superseded").startsWith("Superseded"));
});

test("accept: ambiguous bare number refuses (exit 2), asks for a filename", (t) => {
  const { acdir, acmk } = acceptedSmoke(t);
  acmk("0002", "superseded", "Superseded by ADR-0099");
  acmk("0003", "dup", "Proposed"); acmk("0003", "dup2", "Proposed");
  const r = adrAccept(acdir, "0003");
  assert.equal(r.code, 2);
  assert.match(r.err, /ambiguous/i);
});

test("accept: unambiguous bare number resolves and flips (exit 0)", (t) => {
  const { r, statusOf } = acceptedDup(t);
  assert.equal(r.code, 0);
  assert.equal(statusOf("0003", "dup"), "Accepted");
});

test("accept: unknown selector refuses (exit 2)", (t) => {
  const { acdir } = acceptedDup(t);
  const r = adrAccept(acdir, "no-such-file.md");
  assert.equal(r.code, 2);
  assert.match(r.err, /no ADR matching/);
});

test("accept: unknown bare number refuses (exit 2)", (t) => {
  const { acdir } = acceptedDup(t);
  const r = adrAccept(acdir, "9999");
  assert.equal(r.code, 2);
  assert.match(r.err, /no ADR 9999/);
});

// adrGitTier: a real git repo fixture
const git = (root, a) => spawnSync("git", ["-C", root, ...a], { encoding: "utf8" });
const mkRepo = (t) => {
  const r = mkdtempSync(join(tmpdir(), "faff-adr-git-"));
  t.after(() => rmSync(r, { recursive: true, force: true }));
  git(r, ["init", "-q"]); git(r, ["config", "user.email", "t@t"]); git(r, ["config", "user.name", "t"]);
  git(r, ["commit", "-q", "--allow-empty", "-m", "init"]); git(r, ["checkout", "-q", "-B", "main"]);
  const d = join(r, "docs", "adr"); mkdirSync(d, { recursive: true });
  return { r, d };
};
const gseed = (d, num, status) => writeFileSync(join(d, `${num}-smoke.md`),
  `# ADR ${num} — smoke\n\n- **Status:** ${status}\n- **Date:** 2026-07-19\n\n## Context\nx\n`);

test("git-tier: Accepted + untracked → FAIL accepted-uncommitted", (t) => {
  const { r, d } = mkRepo(t); gseed(d, "0001", "Accepted"); const gt = adrGitTier(d, r, {});
  assert.ok(gt.fails.some((f) => /accepted-uncommitted/.test(f)));
  assert.equal(gt.notes.length, 0);
});

test("git-tier: Proposed + untracked → NOTE proposed-uncommitted (no FAIL)", (t) => {
  const { r, d } = mkRepo(t); gseed(d, "0001", "Proposed"); const gt = adrGitTier(d, r, {});
  assert.ok(gt.notes.some((n) => /proposed-uncommitted/.test(n)));
  assert.equal(gt.fails.length, 0);
});

test("git-tier: Accepted + committed/clean → no FAIL, no NOTE", (t) => {
  const { r, d } = mkRepo(t); gseed(d, "0001", "Accepted");
  git(r, ["add", "-A"]); git(r, ["commit", "-q", "-m", "commit the accepted ADR"]);
  const gt = adrGitTier(d, r, {});
  assert.equal(gt.fails.length, 0);
  assert.equal(gt.notes.length, 0);
});

test("git-tier: validate_git=off → silent (no FAIL)", (t) => {
  const { r, d } = mkRepo(t); gseed(d, "0001", "Accepted"); const gt = adrGitTier(d, r, { "adr.validate_git": "off" });
  assert.equal(gt.fails.length, 0);
  assert.equal(gt.notes.length, 0);
});

test("git-tier: non-git tree → degrades silent (no FAIL)", (t) => {
  const noGit = mkdtempSync(join(tmpdir(), "faff-adr-nogit-"));
  t.after(() => rmSync(noGit, { recursive: true, force: true }));
  const d = join(noGit, "docs", "adr"); mkdirSync(d, { recursive: true }); gseed(d, "0001", "Accepted");
  assert.equal(adrGitTier(d, noGit, {}).fails.length, 0);
});

// FAFF-1048: configurable superseded-ADR location (tracking.adr_superseded_docs_path).
// Every relocation case is expressed against a SET tracking.adr_superseded_docs_path, and the
// collapsed default (key unset => superseded dir === active dir) is the headline regression guard.
const writeRc = (root, body) => { mkdirSync(root, { recursive: true }); writeFileSync(join(root, ".faffrc.yaml"), body); };

// listAdrsAcross over two GENUINELY DISTINCT dirs: concatenates + tags .dir, sorted, tolerates a
// missing 2nd dir. l42Tree has only the active dir; l42TreeWithRetired also has the retired dir.
function l42Tree(t) {
  const tmp = tmpRoot(t);
  const l42root = join(tmp, "l1048", "docs", "adr");
  const l42sup = join(l42root, "retired");
  mkdirSync(l42root, { recursive: true });
  writeFileSync(join(l42root, "0001-a.md"), "# ADR 0001 — a\n\n- **Status:** Accepted\n- **Date:** 2026-09-01\n\n## Context\nx\n");
  return { l42root, l42sup };
}
function l42TreeWithRetired(t) {
  const tree = l42Tree(t);
  mkdirSync(tree.l42sup, { recursive: true });
  writeFileSync(join(tree.l42sup, "0002-b.md"), "# ADR 0002 — b\n\n- **Status:** Superseded by ADR-0003\n- **Date:** 2026-09-01\n\n## Context\nx\n");
  return tree;
}

test("listAdrsAcross: non-existent 2nd dir contributes nothing (no throw)", (t) => {
  const { l42root, l42sup } = l42Tree(t);
  assert.equal(listAdrsAcross([l42root, l42sup]).length, 1);
});

test("listAdrsAcross: spans two DISTINCT dirs, sorted by num (union preserved)", (t) => {
  const { l42root, l42sup } = l42TreeWithRetired(t);
  const l42all = listAdrsAcross([l42root, l42sup]);
  assert.equal(l42all.length, 2);
  assert.equal(l42all[0].num, "0001");
  assert.equal(l42all[1].num, "0002");
});

test("listAdrsAcross: tags each entry with its containing dir", (t) => {
  const { l42root, l42sup } = l42TreeWithRetired(t);
  const l42all = listAdrsAcross([l42root, l42sup]);
  assert.equal(l42all.find((a) => a.num === "0001").dir, l42root);
  assert.equal(l42all.find((a) => a.num === "0002").dir, l42sup);
});

// FAFF-1048 HEADLINE: the collapsed-default double-scan regression. [d, d] must equal [d].
test("FAFF-1048 headline: listAdrsAcross([d,d]) === listAdrsAcross([d]) (dedup by identity)", (t) => {
  const { l42root } = l42TreeWithRetired(t);
  assert.ok(listAdrsAcross([l42root, l42root]).length === listAdrsAcross([l42root]).length);
  assert.equal(listAdrsAcross([l42root, l42root]).length, 1);
});

// ...and the union is still returned for genuinely distinct dirs (not "scan the first only").
test("FAFF-1048 headline: distinct dirs still union (dedup is by identity, not position)", (t) => {
  const { l42root, l42sup } = l42TreeWithRetired(t);
  assert.equal(listAdrsAcross([l42root, l42sup]).length, 2);
});

// resolvedDirKey never throws for a directory that does not exist (the try/catch around realpathSync).
test("FAFF-1048: resolvedDirKey returns a string without throwing for a missing dir", (t) => {
  assert.equal(typeof resolvedDirKey(join(tmpRoot(t), "1048-does-not-exist")), "string");
});

// FAFF-1048 HEADLINE: default config (key unset) on a repo with >=2 ADRs where active === superseded:
// validate is a CLEAN problem list (no dup, no spurious gap) and next-number is correct.
function defaultConfigTree(t) {
  const tmp = tmpRoot(t);
  const root = join(tmp, "1048-default");
  const d = join(root, "docs", "adr");
  writeRc(root, "tracking:\n  adr_docs_path: docs/adr\n");   // key UNSET => superseded dir === active dir
  mkdirSync(d, { recursive: true });
  const mk = (n, s) => writeFileSync(join(d, `${n}-${s}.md`), `# ADR ${n} — ${s}\n\n- **Status:** Accepted\n- **Date:** 2026-09-13\n\n## Context\nx\n`);
  mk("0001", "one"); mk("0002", "two");
  return { root, d };
}

test("FAFF-1048 headline: unset key -> supersededDir === adrDir (collapsed)", (t) => {
  const { root } = defaultConfigTree(t);
  assert.equal(supersededDir(root), adrDir(root));
});

test("FAFF-1048 headline: default-config validate is a CLEAN problem list (empty, not just no-dup)", (t) => {
  const { root, d } = defaultConfigTree(t);
  assert.equal(adrValidate(d, root).length, 0);
});

test("FAFF-1048 headline: default-config next-number correct across the collapsed scan", (t) => {
  const { root, d } = defaultConfigTree(t);
  assert.equal(adrNextNumber(d, root), "0003");
});

// FAFF-1048 no-regression: unset key resolves to the RESOLVED ADR dir for several adr_docs_path
// spellings, never a literal docs/adr that would diverge under a customised path. docs/ is present
// on disk so a wrong docs/-then-doc/ ladder would fire.
const chk = (tmp, adrRel, expectRel) => {
  const root = join(tmp, "1048-resolve-" + adrRel.replace(/[^a-z0-9]+/gi, "-"));
  writeRc(root, `tracking:\n  adr_docs_path: ${adrRel}\n`);
  mkdirSync(join(root, "docs"), { recursive: true });
  assert.equal(supersededDir(root), join(root, expectRel));
  assert.equal(supersededDir(root), adrDir(root));
};

test("FAFF-1048: unset key === adrDir for adr_docs_path docs/adr/", (t) => {
  chk(tmpRoot(t), "docs/adr/", "docs/adr");
});

test("FAFF-1048: unset key === adrDir for adr_docs_path records/adr/", (t) => {
  chk(tmpRoot(t), "records/adr/", "records/adr");
});

test("FAFF-1048: unset key === adrDir for adr_docs_path records/adr", (t) => {
  chk(tmpRoot(t), "records/adr", "records/adr");
});

// recordSupersede WITHOUT supersededDir stays byte-identical (in-place): the PRDR call shape
// (no supersededDir argument). These records come from listAdrsAcross and carry `.dir`; PRDR's do not.
function inPlaceTree(t) {
  const tmp = tmpRoot(t);
  const root = join(tmp, "1048-inplace");
  const d = join(root, "docs", "adr");
  mkdirSync(d, { recursive: true });
  const mk1 = (n, slug) => writeFileSync(join(d, `${n}-${slug}.md`), `# ADR ${n} — ${slug}\n\n- **Status:** Accepted\n- **Date:** 2026-09-13\n\n## Context\nx\n`);
  mk1("0001", "old"); mk1("0002", "new");
  const recs = listAdrsAcross([d]);
  const r = recordSupersede(d, root, recs, "0001", "0002", "ADR");   // no 7th arg: in-place (PRDR shape)
  return { d, r };
}

test("FAFF-1048: recordSupersede with supersededDir omitted stays in-place (PRDR shape)", (t) => {
  const { d, r } = inPlaceTree(t);
  assert.equal(r.code, 0);
  assert.ok(existsSync(join(d, "0001-old.md")));
});

test("FAFF-1048: reported path is the in-place path", (t) => {
  const { d, r } = inPlaceTree(t);
  assert.equal(r.out.split("\n")[0], join(d, "0001-old.md"));
});

// KEY SET to a distinct dir: recordSupersede relocates the OLD file, both back-refs correct;
// readers (validate, next-number) span the union.
function moveTree(t) {
  const tmp = tmpRoot(t);
  const root = join(tmp, "1048-move");
  const d = join(root, "docs", "adr");
  writeRc(root, "tracking:\n  adr_docs_path: docs/adr\n  adr_superseded_docs_path: docs/adr/retired\n");
  mkdirSync(d, { recursive: true });
  const sd = supersededDir(root);   // the configured distinct dir
  const mk2 = (n, slug) => writeFileSync(join(d, `${n}-${slug}.md`), `# ADR ${n} — ${slug}\n\n- **Status:** Accepted\n- **Date:** 2026-09-13\n\n## Context\nx\n`);
  mk2("0001", "old"); mk2("0002", "new");
  const recs = listAdrsAcross([d, sd]);
  const r = recordSupersede(d, root, recs, "0001", "0002", "ADR", sd);
  return { root, d, sd, r };
}

test("FAFF-1048: set key relocates the OLD file to the configured dir, exit 0", (t) => {
  const { d, sd, r } = moveTree(t);
  assert.equal(r.code, 0);
  assert.ok(existsSync(join(sd, "0001-old.md")));
  assert.ok(!existsSync(join(d, "0001-old.md")));
});

test("FAFF-1048: relocated OLD file carries the Superseded-by back-ref", (t) => {
  const { sd } = moveTree(t);
  assert.match(readFileSync(join(sd, "0001-old.md"), "utf8"), /Superseded by ADR-0002/);
});

test("FAFF-1048: NEW (active) file carries Supersedes", (t) => {
  const { d } = moveTree(t);
  assert.match(readFileSync(join(d, "0002-new.md"), "utf8"), /Supersedes:\*\* ADR-0001/);
});

test("FAFF-1048: reported output path reflects the relocated OLD path", (t) => {
  const { sd, r } = moveTree(t);
  assert.equal(r.out.split("\n")[0], join(sd, "0001-old.md"));
});

test("FAFF-1048: validate spans active + configured superseded dir (union) and exits clean", (t) => {
  const { root, d } = moveTree(t);
  assert.equal(adrValidate(d, root).length, 0);
});

test("FAFF-1048: next-number never reuses a configured superseded-dir number", (t) => {
  const { root, d } = moveTree(t);
  assert.equal(adrNextNumber(d, root), "0003");
});

// legacy dir-only call shape (root omitted) stays dir-only: proves the union-spanning is
// gated on `root` being supplied, never implicit.
test("FAFF-1048: legacy dir-only adrValidate(dir) (root omitted) does NOT span the superseded dir", (t) => {
  const { d } = moveTree(t);
  assert.ok(adrValidate(d).length > 0);
});

test("FAFF-1048: adrValidate(dir, root) unions the same tree back to clean", (t) => {
  const { root, d } = moveTree(t);
  assert.equal(adrValidate(d, root).length, 0);
});

// pre-existing target file in the configured superseded dir is refused, never overwritten.
test("FAFF-1048: pre-existing target file is refused, never overwritten", (t) => {
  const tmp = tmpRoot(t);
  const root = join(tmp, "1048-collide");
  const d = join(root, "docs", "adr");
  writeRc(root, "tracking:\n  adr_docs_path: docs/adr\n  adr_superseded_docs_path: docs/adr/retired\n");
  const sd = supersededDir(root);
  mkdirSync(d, { recursive: true }); mkdirSync(sd, { recursive: true });
  const mk3 = (dd, n, slug, status) => writeFileSync(join(dd, `${n}-${slug}.md`), `# ADR ${n} — ${slug}\n\n- **Status:** ${status}\n- **Date:** 2026-09-13\n\n## Context\nx\n`);
  mk3(d, "0001", "old", "Accepted");
  mk3(d, "0002", "new", "Accepted");
  mk3(sd, "0001", "old", "Accepted");   // a stray pre-existing file at the target path
  const recs = listAdrsAcross([d, sd]);
  const r = recordSupersede(d, root, recs, "0001", "0002", "ADR", sd);
  assert.equal(r.code, 1);
  assert.match(r.err, /already exists — refusing to overwrite/);
});

// re-superseding an ADR already resident in the configured superseded dir is a no-op move.
function noopMoveTree(t) {
  const tmp = tmpRoot(t);
  const root = join(tmp, "1048-noop");
  const d = join(root, "docs", "adr");
  writeRc(root, "tracking:\n  adr_docs_path: docs/adr\n  adr_superseded_docs_path: docs/adr/retired\n");
  const sd = supersededDir(root);
  mkdirSync(d, { recursive: true }); mkdirSync(sd, { recursive: true });
  writeFileSync(join(sd, "0001-old.md"), "# ADR 0001 — old\n\n- **Status:** Accepted\n- **Date:** 2026-09-13\n\n## Context\nx\n");
  writeFileSync(join(d, "0002-new.md"), "# ADR 0002 — new\n\n- **Status:** Accepted\n- **Date:** 2026-09-13\n\n## Context\nx\n");
  const recs = listAdrsAcross([d, sd]);
  const before = readFileSync(join(sd, "0001-old.md"), "utf8");
  const r = recordSupersede(d, root, recs, "0001", "0002", "ADR", sd);
  return { sd, before, r };
}

test("FAFF-1048: superseding a record already resident in the configured dir is a no-op move (exit 0)", (t) => {
  const { sd, r } = noopMoveTree(t);
  assert.equal(r.code, 0);
  assert.ok(existsSync(join(sd, "0001-old.md")));
});

test("FAFF-1048: no self-move; file stays put, only its Status edited", (t) => {
  const { sd, before } = noopMoveTree(t);
  assert.ok(readFileSync(join(sd, "0001-old.md"), "utf8") !== before);
  assert.match(readFileSync(join(sd, "0001-old.md"), "utf8"), /Superseded by ADR-0002/);
});

// SYMLINK collapse: the key names a symlinked spelling of the active dir. path.join can't collapse
// it; resolvedDirKey's realpath must, so the dedup fires and the move is a no-op (not a refuse).
function symlinkTree(t) {
  const tmp = tmpRoot(t);
  const root = join(tmp, "1048-symlink");
  const active = join(root, "records", "adr");
  mkdirSync(active, { recursive: true });
  symlinkSync(active, join(root, "link-adr"));
  writeRc(root, "tracking:\n  adr_docs_path: records/adr\n  adr_superseded_docs_path: link-adr\n");
  const mk = (n, s) => writeFileSync(join(active, `${n}-${s}.md`), `# ADR ${n} — ${s}\n\n- **Status:** Accepted\n- **Date:** 2026-09-13\n\n## Context\nx\n`);
  mk("0001", "old"); mk("0002", "new");
  return { root, active };
}

test("FAFF-1048 symlink: validate exits clean (dedup keys on realpath, not raw string)", (t) => {
  const { root, active } = symlinkTree(t);
  assert.equal(adrValidate(active, root).length, 0);
});

test("FAFF-1048 symlink: supersede is a no-op move at exit 0 (not 'already exists')", (t) => {
  const { root, active } = symlinkTree(t);
  const sd = supersededDir(root);
  const recs = listAdrsAcross([active, sd]);
  const r = recordSupersede(active, root, recs, "0001", "0002", "ADR", sd);
  assert.equal(r.code, 0);
  assert.ok(!/already exists/.test(r.err));
  assert.ok(existsSync(join(active, "0001-old.md")));
});

// The former --selftest printed this label only on a platform where fs.symlinkSync threw, with the
// literal true as its condition. The two symlink tests above create the link with no fallback.
test("FAFF-1048 symlink: skipped (symlink unsupported on this platform)", () => {
  assert.ok(true);
});

// faff adr renumber resolves occupancy/contiguity/back-refs across the union: a move+renumber
// sequence re-validates symmetric (the merge-collision scenario: a superseded ADR's relocated
// back-ref must follow when its active successor is renumbered).
function unionRenumTree(t) {
  const tmp = tmpRoot(t);
  const root = join(tmp, "1048-renum");
  const d = join(root, "docs", "adr");
  writeRc(root, "tracking:\n  adr_docs_path: docs/adr\n  adr_superseded_docs_path: docs/adr/retired\n");
  const sd = supersededDir(root);
  mkdirSync(d, { recursive: true });
  const mk4 = (n, slug) => writeFileSync(join(d, `${n}-${slug}.md`), `# ADR ${n} — ${slug}\n\n- **Status:** Accepted\n- **Date:** 2026-09-13\n\n## Context\nx\n`);
  mk4("0001", "old"); mk4("0002", "new");
  const recs = listAdrsAcross([d, sd]);
  const sup = recordSupersede(d, root, recs, "0001", "0002", "ADR", sd);
  return { root, d, sd, sup };
}
function unionRenumbered(t) {
  const tree = unionRenumTree(t);
  // simulate a merge collision: a peer ADR also claims 0002; renumber the ORIGINAL 0002-new
  // (the one that supersedes the relocated 0001) to a free slot; its cross-dir back-ref must follow.
  writeFileSync(join(tree.d, "0002-peer.md"), "# ADR 0002 — peer\n\n- **Status:** Accepted\n- **Date:** 2026-09-13\n\n## Context\nx\n");
  const rn = adrRenumber(tree.d, tree.root, "0002-new.md", "next", ["0002-new.md", "0001-old.md"]);
  return { ...tree, rn };
}

test("FAFF-1048 renumber-setup: move-supersede exits 0", (t) => {
  assert.equal(unionRenumTree(t).sup.code, 0);
});

test("FAFF-1048: move+renumber sequence exits 0 (union-aware occupancy)", (t) => {
  assert.equal(unionRenumbered(t).rn.code, 0);
});

test("FAFF-1048: the relocated superseded ADR's back-ref is re-pointed to the renumbered successor", (t) => {
  const { sd } = unionRenumbered(t);
  assert.match(readFileSync(join(sd, "0001-old.md"), "utf8"), /Superseded by ADR-0003/);
});

test("FAFF-1048: post-renumber tree re-validates symmetric across the union (clean)", (t) => {
  const { root, d } = unionRenumbered(t);
  assert.equal(adrValidate(d, root).length, 0);
});

// unset key with no distinct dir -> collapsed; validate/next-number are dir-only-equivalent.
function noSupDirTree(t) {
  const tmp = tmpRoot(t);
  const root = join(tmp, "1048-nosupdir");
  const d = join(root, "docs", "adr");
  mkdirSync(d, { recursive: true });
  writeFileSync(join(d, "0001-a.md"), "# ADR 0001 — a\n\n- **Status:** Accepted\n- **Date:** 2026-09-13\n\n## Context\nx\n");
  return { root, d };
}

test("FAFF-1048: validate with root, unset key (collapsed) -> no error", (t) => {
  const { root, d } = noSupDirTree(t);
  assert.equal(adrValidate(d, root).length, 0);
});

test("FAFF-1048: next-number with root, unset key (collapsed) -> ordinary next", (t) => {
  const { root, d } = noSupDirTree(t);
  assert.equal(adrNextNumber(d, root), "0002");
});

test("FAFF-1048: unset key -> supersededDir === adrDir (was FAFF-1042's fixed-child assertion)", (t) => {
  const { root } = noSupDirTree(t);
  assert.equal(supersededDir(root), adrDir(root));
});
