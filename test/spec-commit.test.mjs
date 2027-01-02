// FAFF-1404 — `faff spec commit` and `faff spec verify`. Drives the pure core with fake deps for the
// git-failure ordering, then runs the real CLI against a mkdtempSync fixture repo and worktree: the
// builder view lands byte for byte as a one-path commit, a later rewrite (committed or not) makes
// verify fail, and bad input is refused before anything is written.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync, execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { ptyAvailable, runInTerminal } from "./helpers/pty-run.mjs";
import { exampleObject } from "./helpers/evidence-anchor-fixtures.mjs";

const require = createRequire(import.meta.url);
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, "..");
const CLI = join(REPO, "plugin", "skills", "faff", "bin", "faff");
const { runSpecCommit, runSpecVerify } = require("../plugin/skills/faff/bin/lib/spec-commit.js");

const TOKENS = ["committed", "already-committed", "needs-judgement", "verified", "mismatch", "errored"];
const sha = (b) => createHash("sha256").update(b).digest("hex");
const today = () => { const d = new Date(); const p = (n) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };

test('a command contradicting an in-scope exception records spec conflict, never a human fallback', () => {
  const f=fixture();f.rd=join(f.main,'.faff','runs','conflict');assert.equal(commit(f).status,0);
  const info=cli(['spec','verify','--issue','EX-3','--worktree',f.wt,'--spec',f.specFile,'--run-dir',f.rd,'--criteria']).json();
  const assessment={purpose:'delivery',kind:'machine',alignment:'conflict',evidence:'violated',conflict:{requirement_ref:'DONE 1',scope_ref:'Scope 2'}};
  const rows=info.criteria.map((row,i)=>({ac_id:row.ac_id,passed:i!==0,verified:i?'Test passed':'Grep found the estate prefix that scope preserves',verifications:[{kind:'command',locator:'git grep DOOR_LINE'}],assessment:i?{purpose:'delivery',kind:'machine',alignment:'consistent',evidence:'satisfied'}:assessment}));
  const args=[CLI,'graft','record-criteria','--worktree',f.wt,'--spec',f.specFile,'--run-dir',f.rd,'--issue','EX-3','--builder-sha',info.builder_sha256];
  const record=input=>spawnSync(process.execPath,args,{cwd:f.main,encoding:'utf8',input:JSON.stringify(input)});
  const result=record(rows);assert.equal(result.status,0,result.stderr);
  const doc=JSON.parse(readFileSync(join(f.rd,'EX-3/ac-checklist.json'),'utf8'));
  assert.equal(doc.all_verified,false);assert.equal(doc.criteria[0].assessment.alignment,'conflict');
  const rendered=spawnSync(process.execPath,[CLI,'evidence','render','ac-checklist','--run-dir',f.rd,'--issue','EX-3'],{cwd:f.main,encoding:'utf8'});
  assert.equal(rendered.status,0,rendered.stderr);assert.match(rendered.stdout,/Result: spec-conflict/);
  const {readAcFloor}=require('../plugin/skills/faff/bin/lib/merge-gate-floor.js');
  assert.equal(readAcFloor(f.rd,'EX-3',{unattended:true,ids:[rows[0].ac_id]}).complete,false);
  assert.equal(record(rows.map((row,i)=>i?row:{...row,passed:true})).status,1);
});

test('machine criteria cannot become human QA, and unavailable checks need no invented method', () => {
  const f = fixture();
  f.rd = join(f.main, '.faff', 'runs', 'example');
  assert.equal(commit(f).json().token, 'committed');
  const checked = cli(["spec", "verify", "--issue", "EX-3", "--spec", f.specFile, "--worktree", f.wt, "--run-dir", f.rd, "--criteria", "--json"]).json();
  const rows = checked.criteria.map(row => ({ac_id:row.ac_id,passed:true,verified:'Command passed',verifications:[{kind:'command',locator:'npm test'}]}));
  const args = [CLI,'graft','record-criteria','--worktree',f.wt,'--spec',f.specFile,'--issue','EX-3','--run-dir',f.rd,'--builder-sha',checked.builder_sha256];
  const record = input => spawnSync('node',args,{cwd:f.main,encoding:'utf8',input:JSON.stringify(input)});
  const bad = rows.map((row,i) => i ? row : {...row,passed:false,verified:'PR content is reviewer judgement',verifications:[{kind:'human'}]});
  const refusal = record(bad);
  assert.equal(refusal.status, 1, refusal.stderr);
  const unknown = rows.map((row,i) => i ? row : {...row,passed:false,outcome:'unverified',verified:'Required database is unavailable',verifications:[]});
  const result = record(unknown);
  assert.equal(result.status, 0, result.stderr);
  const saved = JSON.parse(readFileSync(join(f.rd,'EX-3/ac-checklist.json'),'utf8'));
  assert.equal(saved.criteria[0].human_only, false);
  assert.equal(saved.criteria[0].passed, false);
  assert.match(saved.criteria[0].verified, /^Unverified:/);
  assert.equal(saved.criteria[0].verifications, null);
  const structured=unknown.map((row,i)=>i?row:{...row,outcome:undefined,assessment:{purpose:'delivery',kind:'machine',alignment:'consistent',evidence:'unavailable'}});
  const structuredResult=record(structured);assert.equal(structuredResult.status,0,structuredResult.stderr);
});

test('PR content grades bind the prepared narrative rather than deferring it to a reviewer', () => {
  const f = fixture({spec:SPEC.replace('first item must hold','The PR description records the dump version and source commit SHA.')});
  f.rd = join(f.main, '.faff', 'runs', 'example');
  assert.equal(commit(f).json().token, 'committed');
  const checked = cli(['spec','verify','--issue','EX-3','--spec',f.specFile,'--worktree',f.wt,'--run-dir',f.rd,'--criteria','--json']).json();
  const rows = checked.criteria.map(row => ({ac_id:row.ac_id,passed:true,verified:'Dump version and SHA were checked',verifications:[{kind:'command',locator:'git show HEAD'}]}));
  const args = [CLI,'graft','record-criteria','--worktree',f.wt,'--spec',f.specFile,'--issue','EX-3','--run-dir',f.rd,'--builder-sha',checked.builder_sha256];
  const record = more => spawnSync('node',[...args,...more],{cwd:f.main,encoding:'utf8',input:JSON.stringify(rows)});
  const missing = record([]);
  assert.equal(missing.status, 1, missing.stderr);
  const body = join(f.root,'pr-body.md');
  writeFileSync(body, 'Dump version: pg_dump 17\nSource SHA: '+ 'a'.repeat(40)+'\n');
  const r = record(['--pr-body',body]);
  assert.equal(r.status, 0, r.stderr);
  const doc = JSON.parse(readFileSync(join(f.rd,'EX-3/ac-checklist.json'),'utf8'));
  assert.equal(doc.criteria[0].human_only,false);
  assert.ok(doc.criteria[0].verifications.some(method => method.kind === 'tool'));
  const proof = JSON.parse(readFileSync(join(f.rd,'EX-3/ac-tool-evidence.json'),'utf8'));
  assert.equal(proof.entries.length,1);
  const artifact = JSON.parse(Buffer.from(proof.entries[0].artifact.base64,'base64').toString('utf8'));
  assert.equal(artifact.kind,'faff-pr-narrative');
  assert.match(artifact.narrative,/pg_dump 17/);
  const { readAcComplete } = require('../plugin/skills/faff/bin/lib/merge-gate-floor.js');
  const { prNarrativeProblem } = require('../plugin/skills/faff/bin/lib/pr-narrative-evidence.js');
  const published = readFileSync(body,'utf8').trimEnd() + '\n\n## Acceptance Criteria\n\nGenerated checklist\n\nCloses EX-3\n';
  const ctx = {cwd:f.wt,headSha:git(f.wt,'rev-parse','HEAD').trim(),prBody:published,publishedPr:true};
  assert.equal(readAcComplete(f.rd,'EX-3',ctx),true);
  assert.equal(readAcComplete(f.rd,'EX-3',{...ctx,prBody:published.replace('pg_dump 17','pg_dump 18')}),false);
  assert.equal(readAcComplete(f.rd,'EX-3',{...ctx,prBody:null}),false);
  assert.equal(prNarrativeProblem(doc,proof,'EX-3',published,true),null);
  assert.equal(prNarrativeProblem(doc,proof,'EX-3',published.replace('Closes EX-3','Related to EX-3'),true),null, 'scoped generated reference keeps the same verified narrative');
  assert.notEqual(prNarrativeProblem(doc,{...proof,entries:[]},'EX-3',published,true),null);

  const { defaultDeps, runPrOpen } = require('../plugin/skills/faff/bin/lib/pr-open.js');
  git(f.wt,'remote','add','origin','https://example.invalid/project.git');
  const deps = defaultDeps(f.wt);
  deps.readReviewVerdict = () => 'pass';
  deps.faff = () => { throw new Error('stale content must refuse before outward operations'); };
  deps.gh = () => { throw new Error('stale content must refuse before forge access'); };
  writeFileSync(body,readFileSync(body,'utf8').replace('pg_dump 17','pg_dump 18'));
  const opened = runPrOpen({runDir:f.rd,issue:'EX-3',base:'main',title:'Dump proof',bodyFile:body,specReviewEvidence:null},deps);
  assert.equal(opened.cause,'pr-content-evidence-stale');
});

const SPEC = [
  "# EX: a fixture spec", "", "## Scenarios", "",
  "```", "Given a visible scenario", "When it runs", "Then it passes", "```", "",
  "```holdout", "Given a withheld scenario", "When it runs", "Then it passes", "```", "",
  "## 7. DONE", "", "- [ ] first item must hold", "- [ ] second item must hold", "",
].join("\n");

const git = (cwd, ...args) => execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8" });

// A fixture repo with docs/, a .faff/config.yaml and a linked worktree. `config` is the config.yaml text.
function fixture({ config = "tracking:\n  tracker: none\n", spec = SPEC } = {}) {
  const root = mkdtempSync(join(tmpdir(), "faff-spec-commit-"));
  const main = join(root, "main");
  mkdirSync(main);
  git(main, "init", "-q", "-b", "main");
  git(main, "config", "user.email", "t@example.com");
  git(main, "config", "user.name", "T");
  mkdirSync(join(main, "docs"));
  mkdirSync(join(main, ".faff"));
  writeFileSync(join(main, ".faff", "config.yaml"), config);
  writeFileSync(join(main, ".faff", ".gitignore"), "*\n!.gitignore\n");
  writeFileSync(join(main, "docs", "a.txt"), "hi\n");
  git(main, "add", "-A");
  git(main, "commit", "-qm", "init");
  const wt = join(root, "wt");
  git(main, "worktree", "add", "-q", wt, "-b", "feat");
  mkdirSync(join(wt, ".faff"), { recursive: true });
  writeFileSync(join(wt, ".faff", "config.yaml"), config);
  const specFile = join(root, "s.md");
  writeFileSync(specFile, spec);
  return { root, main, wt, rd: join(root, "rd"), specFile };
}

function cli(args) {
  const r = spawnSync("node", [CLI, ...args], { encoding: "utf8" });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, json: () => JSON.parse(r.stdout) };
}
const commit = (f, over = {}) => cli(["spec", "commit", "--issue", over.issue || "EX-3", "--title", over.title || "Add a thing", "--spec", f.specFile, "--worktree", f.wt, "--run-dir", f.rd, ...(over.extra || []), "--json"]);
const verify = (f, over = {}) => cli(["spec", "verify", "--issue", over.issue || "EX-3", "--spec", f.specFile, "--worktree", f.wt, ...(over.noRunDir ? [] : ["--run-dir", f.rd]), "--json"]);
const specPath = (issue = "EX-3", slug = "add-a-thing") => `docs/specs/${today()}-${issue}-${slug}-design.md`;
const builderView = (f) => execFileSync("node", [CLI, "dod", "split", "--spec", f.specFile, "--view", "builder"]);

test("commit writes the builder view byte for byte as a one-path commit and records it", () => {
  const f = fixture();
  const r = commit(f);
  assert.equal(r.status, 0);
  const res = r.json();
  assert.equal(res.token, "committed");
  assert.equal(res.path, specPath());
  assert.deepEqual(git(f.wt, "show", "--name-only", "--format=", "HEAD").trim().split("\n"), [res.path]);
  const written = readFileSync(join(f.wt, res.path));
  assert.ok(written.equals(builderView(f)));
  assert.ok(!written.toString().includes("withheld scenario"));
  const rec = JSON.parse(readFileSync(join(f.rd, "EX-3", "spec-commit.json"), "utf8"));
  assert.deepEqual(Object.keys(rec).sort(), ["commit", "commit_subject_scheme", "committed_sha256", "faff_version", "holdouts_withheld", "issue", "path", "source_check", "source_sha256", "warnings"]);
  assert.equal(rec.commit_subject_scheme, "conventional");
  assert.deepEqual(rec.warnings, []);
  assert.equal(rec.path, res.path);
  assert.equal(rec.commit, git(f.wt, "rev-parse", "HEAD").trim());
  assert.equal(rec.committed_sha256, sha(written));
  assert.equal(rec.source_sha256, sha(readFileSync(f.specFile)));
  assert.equal(rec.holdouts_withheld, 1);
  assert.equal(rec.source_check, "no-marker");
  assert.match(rec.faff_version, /^\d+\.\d+\.\d+|^unknown$/);
});

test("successful spec commits return the requested ADR channel with the committed builder section", () => {
  const f = fixture({spec: SPEC + "\n## ADR promotion intent\nKeep the existing wire format.\n"});
  assert.equal(commit(f, {extra:["--promotion-source","unknown"]}).status, 2);
  const first = commit(f, {extra:["--promotion-source","spec"]}).json();
  assert.equal(first.token, "committed");
  const standalone = cli(["adr","promotion-source","--root",f.wt,"--file",first.path]).json();
  assert.equal(standalone.source, "spec");
  assert.deepEqual(first.promotion_source, standalone);
  const retry = commit(f, {extra:["--promotion-source","tracker"]}).json();
  assert.deepEqual(retry.promotion_source, {source:"tracker", adr_docs_path:standalone.adr_docs_path});
  assert.equal(retry.token, "already-committed");
  assert.equal(commit(f).json().promotion_source, undefined);
  writeFileSync(f.specFile, "# changed spec");
  const conflict = commit(f, {extra:["--promotion-source","spec"]}).json();
  assert.equal(conflict.token, "needs-judgement");
  assert.equal(conflict.promotion_source, undefined);
});

test("ADR selection honours off mode and ignores holdout-only promotion sections", () => {
  const off = fixture({config:"adr:\n  mode: off\n"});
  assert.deepEqual(commit(off,{extra:["--promotion-source","tracker"]}).json().promotion_source,{source:"off"});
  const f = fixture({spec:"# Spec\n\n## Scenarios\n\n```holdout\n## ADR promotion intent\nKeep withheld.\n```\n"});
  assert.deepEqual(commit(f,{extra:["--promotion-source","spec"]}).json().promotion_source,{source:"absent"});
});

test("a spec with nothing to withhold is committed with its trailing newlines intact", () => {
  for (const tail of ["", "\n", "\n\n\n"]) {
    const f = fixture({ spec: `# plain\n\nbody${tail}` });
    const res = commit(f).json();
    assert.equal(res.token, "committed");
    assert.ok(readFileSync(join(f.wt, res.path)).equals(readFileSync(f.specFile)), JSON.stringify(tail));
  }
});

test("the same commit again is already-committed and changes nothing", () => {
  const f = fixture();
  const first = commit(f).json();
  const head = git(f.wt, "rev-parse", "HEAD");
  const recBefore = readFileSync(join(f.rd, "EX-3", "spec-commit.json"), "utf8");
  const second = commit(f);
  assert.equal(second.status, 0);
  assert.equal(second.json().token, "already-committed");
  assert.equal(second.json().path, first.path);
  assert.equal(git(f.wt, "rev-parse", "HEAD"), head);
  assert.equal(readFileSync(join(f.rd, "EX-3", "spec-commit.json"), "utf8"), recBefore);
});

test("already-committed rewrites a missing record", () => {
  const f = fixture();
  const first = commit(f).json();
  const other = join(f.root, "rd2");
  const r = cli(["spec", "commit", "--issue", "EX-3", "--title", "Add a thing", "--spec", f.specFile, "--worktree", f.wt, "--run-dir", other, "--json"]);
  assert.equal(r.json().token, "already-committed");
  const rec = JSON.parse(readFileSync(join(other, "EX-3", "spec-commit.json"), "utf8"));
  assert.equal(rec.path, first.path);
  assert.equal(rec.committed_sha256, sha(readFileSync(join(f.wt, first.path))));
});

test("verify passes after commit, then fails on a committed rewrite and an uncommitted one", () => {
  const f = fixture();
  const res = commit(f).json();
  const ok = verify(f);
  assert.equal(ok.status, 0);
  assert.equal(ok.json().token, "verified");
  assert.equal(ok.json().path, res.path);

  const file = join(f.wt, res.path);
  writeFileSync(file, readFileSync(file, "utf8").replace("- [ ] second item must hold\n", ""));
  const dirty = verify(f);
  assert.equal(dirty.status, 1);
  assert.deepEqual(dirty.json().differs, ["working-tree"]);

  git(f.wt, "commit", "-qam", "shorten the spec");
  const committed = verify(f);
  assert.equal(committed.status, 1);
  assert.equal(committed.json().token, "mismatch");
  assert.ok(committed.json().differs.includes("head"));

  writeFileSync(file, builderView(f));
  const restored = verify(f);
  assert.equal(restored.status, 1);
  assert.deepEqual(restored.json().differs, ["head"]);
});

test("verify finds the committed spec by filename when the run directory holds no record", () => {
  const f = fixture();
  const res = commit(f).json();
  const r = verify(f, { noRunDir: true });
  assert.equal(r.status, 0);
  assert.equal(r.json().path, res.path);
  const none = verify(fixture(), { noRunDir: true });
  assert.equal(none.status, 2);
  assert.equal(none.json().token, "errored");
  assert.equal(none.json().reason, "no-committed-spec");
});

test("verify with two committed specs and no record is errored and lists both", () => {
  const f = fixture();
  mkdirSync(join(f.wt, "docs", "specs"), { recursive: true });
  writeFileSync(join(f.wt, "docs", "specs", "2026-10-01-EX-3-a-design.md"), builderView(f));
  writeFileSync(join(f.wt, "docs", "specs", "2026-10-02-EX-3-b-design.md"), builderView(f));
  git(f.wt, "add", "-A");
  git(f.wt, "commit", "-qm", "two specs");
  const r = verify(f, { noRunDir: true });
  assert.equal(r.status, 2);
  assert.equal(r.json().reason, "ambiguous-committed-spec");
  assert.equal(r.json().paths.length, 2);
});

test("already-committed names the commit that added the spec, not the branch tip", () => {
  const f = fixture();
  const first = commit(f).json();
  writeFileSync(join(f.wt, "docs", "later.txt"), "later\n");
  git(f.wt, "add", "-A");
  git(f.wt, "commit", "-qm", "later work");
  const again = commit(f).json();
  assert.equal(again.token, "already-committed");
  assert.equal(again.commit, first.commit);
});

test("a spec that is not valid UTF-8 is refused when withholding would alter its bytes", () => {
  const f = fixture();
  writeFileSync(f.specFile, Buffer.concat([Buffer.from(SPEC), Buffer.from([0xff, 0xfe, 0x0a])]));
  const r = commit(f);
  assert.equal(r.status, 2);
  assert.equal(r.json().reason, "builder-split-failed");
  assert.ok(!existsSync(join(f.wt, "docs", "specs")));
  const plain = fixture({ spec: "# plain\n" });
  writeFileSync(plain.specFile, Buffer.from([0x23, 0x20, 0xff, 0x0a]));
  const ok = commit(plain).json();
  assert.equal(ok.token, "committed");
  assert.ok(readFileSync(join(plain.wt, ok.path)).equals(readFileSync(plain.specFile)));
});

test("verify refuses a record whose path leaves the spec directory", () => {
  const f = fixture();
  commit(f);
  writeFileSync(join(f.root, "outside.md"), builderView(f));
  for (const bad of ["../../../outside.md", join(f.root, "outside.md"), "docs/a.txt"]) {
    writeFileSync(join(f.rd, "EX-3", "spec-commit.json"), JSON.stringify({ path: bad }));
    const r = verify(f);
    assert.equal(r.status, 2, bad);
    assert.equal(r.json().reason, "path-outside-spec-dir", bad);
  }
});

test("a differing committed spec for the issue is needs-judgement and nothing is written", () => {
  const f = fixture();
  mkdirSync(join(f.wt, "docs", "specs"), { recursive: true });
  writeFileSync(join(f.wt, "docs", "specs", "2026-10-01-EX-3-old-design.md"), "a shortened rewrite\n");
  git(f.wt, "add", "-A");
  git(f.wt, "commit", "-qm", "old spec");
  const head = git(f.wt, "rev-parse", "HEAD");
  const r = commit(f);
  assert.equal(r.status, 0);
  assert.equal(r.json().token, "needs-judgement");
  assert.equal(r.json().reason, "committed-spec-differs");
  assert.equal(git(f.wt, "rev-parse", "HEAD"), head);
  assert.deepEqual(readdirSync(join(f.wt, "docs", "specs")), ["2026-10-01-EX-3-old-design.md"]);
  assert.ok(!existsSync(f.rd));
});

test("one identical committed file does not hide a divergent one", () => {
  const f = fixture();
  mkdirSync(join(f.wt, "docs", "specs"), { recursive: true });
  writeFileSync(join(f.wt, "docs", "specs", "2026-10-01-ex-3-same-design.md"), builderView(f));
  writeFileSync(join(f.wt, "docs", "specs", "2026-10-02-EX-3-other-design.md"), "different\n");
  git(f.wt, "add", "-A");
  git(f.wt, "commit", "-qm", "two specs");
  const res = commit(f).json();
  assert.equal(res.token, "needs-judgement");
  assert.equal(res.reason, "committed-spec-differs");
  assert.equal(res.path, "docs/specs/2026-10-02-EX-3-other-design.md");
  assert.equal(res.paths.length, 2);
});

test("a committed spec for another issue whose slug names this id is not a match", () => {
  const f = fixture();
  mkdirSync(join(f.wt, "docs", "specs"), { recursive: true });
  writeFileSync(join(f.wt, "docs", "specs", "2026-10-20-FAFF-9-fix-ex-3-flake-design.md"), "unrelated\n");
  git(f.wt, "add", "-A");
  git(f.wt, "commit", "-qm", "other spec");
  assert.equal(commit(f).json().token, "committed");
});

test("an untracked file at the target path is kept if it differs and committed if it is identical", () => {
  const f = fixture();
  const target = join(f.wt, specPath());
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, "a lane's draft\n");
  const head = git(f.wt, "rev-parse", "HEAD");
  const res = commit(f).json();
  assert.equal(res.token, "needs-judgement");
  assert.equal(res.reason, "uncommitted-file-at-path");
  assert.equal(res.path, specPath());
  assert.equal(readFileSync(target, "utf8"), "a lane's draft\n");
  assert.equal(git(f.wt, "rev-parse", "HEAD"), head);

  writeFileSync(target, builderView(f));
  assert.equal(commit(f).json().token, "committed");
  assert.deepEqual(git(f.wt, "show", "--name-only", "--format=", "HEAD").trim().split("\n"), [specPath()]);
});

test("a failed git commit leaves no new file, nothing staged, and keeps a file that already existed", () => {
  const f = fixture();
  const hook = join(f.main, ".git", "hooks", "pre-commit");
  writeFileSync(hook, "#!/bin/sh\necho 'hook says no' >&2\nexit 1\n");
  chmodSync(hook, 0o755);
  const r = commit(f);
  assert.equal(r.status, 2);
  assert.equal(r.json().token, "errored");
  assert.match(r.json().reason, /^git-commit-failed \(exit 1\)/);
  assert.ok(!existsSync(join(f.wt, specPath())));
  assert.equal(git(f.wt, "status", "--porcelain", "--untracked-files=all", "--", "docs").trim(), "");
  assert.ok(!existsSync(join(f.rd, "EX-3", "spec-commit.json")));

  const target = join(f.wt, specPath());
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, builderView(f));
  assert.equal(commit(f).status, 2);
  assert.ok(readFileSync(target).equals(builderView(f)));
});

test("a bad --issue exits 2 and writes nothing", () => {
  const f = fixture();
  for (const issue of ["../x-1", "EX-*", "EX-3\nEX-4", "EX", "-1", "a/b-2"]) {
    const r = cli(["spec", "commit", "--issue", issue, "--title", "t", "--spec", f.specFile, "--worktree", f.wt, "--run-dir", f.rd]);
    assert.equal(r.status, 2, issue);
  }
  assert.ok(!existsSync(f.rd));
  assert.ok(!existsSync(join(f.wt, "docs", "specs")));
  assert.equal(git(f.wt, "log", "--oneline").trim().split("\n").length, 1);
});

test("a multi-line title gives a one-line subject and no extra message lines", () => {
  const f = fixture();
  const r = commit(f, { title: "Add a thing\n\nSigned-off-by: Eve <e@example.com>\r\nmore" });
  assert.equal(r.json().token, "committed");
  const message = git(f.wt, "log", "-1", "--format=%B").trim();
  assert.ok(!message.includes("\n"));
  assert.equal(message, "docs(EX-3): add spec for Add a thing Signed-off-by: Eve <e@example.com> more");
  assert.match(r.json().path, /-EX-3-add-a-thing-signed-off-by-eve-e-example-com-more-design\.md$/);
  const empty = cli(["spec", "commit", "--issue", "EX-3", "--title", " \n\t ", "--spec", f.specFile, "--worktree", f.wt, "--run-dir", f.rd]);
  assert.equal(empty.status, 2);
});

test("the subject follows the resolved commit_subject scheme", () => {
  const conventional = fixture();
  commit(conventional);
  assert.equal(git(conventional.wt, "log", "-1", "--format=%s").trim(), "docs(EX-3): add spec for Add a thing");
  const bare = fixture({ config: "tracking:\n  tracker: none\nconventions:\n  commit_subject: bare-imperative\n" });
  commit(bare);
  assert.equal(git(bare.wt, "log", "-1", "--format=%s").trim(), "Add spec for Add a thing (EX-3)");
});

test("the issue id keeps its case in the filename", () => {
  const f = fixture();
  assert.equal(commit(f, { issue: "ex-3" }).json().path, specPath("ex-3"));
  const g = fixture();
  assert.equal(commit(g, { issue: "EX-3" }).json().path, specPath("EX-3"));
});

test("source_check reads the prep marker's spec_sha256 and never changes the token", () => {
  const cases = [
    [JSON.stringify({ spec_sha256: "PLACEHOLDER" }), "match"],
    [JSON.stringify({ spec_sha256: "0".repeat(64) }), "mismatch"],
    [JSON.stringify({ other: 1 }), "no-marker"],
    ["not json", "no-marker"],
  ];
  for (const [body, want] of cases) {
    const f = fixture();
    mkdirSync(join(f.main, ".faff", "prep"), { recursive: true });
    writeFileSync(join(f.main, ".faff", "prep", "EX-3.json"), body.replace("PLACEHOLDER", sha(readFileSync(f.specFile))));
    const r = commit(f);
    assert.equal(r.json().token, "committed");
    assert.equal(r.json().source_check, want);
    assert.equal(JSON.parse(readFileSync(join(f.rd, "EX-3", "spec-commit.json"), "utf8")).source_check, want);
  }
  const f = fixture();
  const elsewhere = join(f.root, "prep-root");
  mkdirSync(join(elsewhere, ".faff", "prep"), { recursive: true });
  writeFileSync(join(elsewhere, ".faff", "prep", "EX-3.json"), JSON.stringify({ spec_sha256: sha(readFileSync(f.specFile)) }));
  assert.equal(commit(f, { extra: ["--prep-root", elsewhere] }).json().source_check, "match");
});

test("bad usage exits 2", () => {
  const f = fixture();
  const base = ["--issue", "EX-3", "--title", "t", "--spec", f.specFile, "--worktree", f.wt, "--run-dir", f.rd];
  assert.equal(cli(["spec"]).status, 2);
  assert.equal(cli(["spec", "frobnicate"]).status, 2);
  assert.equal(cli(["spec", "commit", ...base, "--bogus"]).status, 2);
  for (const drop of ["--issue", "--title", "--spec", "--worktree", "--run-dir"]) {
    const i = base.indexOf(drop);
    assert.equal(cli(["spec", "commit", ...base.slice(0, i), ...base.slice(i + 2)]).status, 2, drop);
  }
  assert.equal(cli(["spec", "verify", "--issue", "EX-3", "--spec", f.specFile]).status, 2);
  assert.equal(cli(["spec", "verify", "--issue", "../x-1", "--spec", f.specFile, "--worktree", f.wt]).status, 2);
  assert.equal(cli(["spec", "verify", "--issue", "EX-3", "--spec", f.specFile, "--worktree", f.wt, "--bogus"]).status, 2);
});

test("an unreadable spec is errored and nothing is written", () => {
  const f = fixture();
  const r = cli(["spec", "commit", "--issue", "EX-3", "--title", "t", "--spec", join(f.root, "missing.md"), "--worktree", f.wt, "--run-dir", f.rd, "--json"]);
  assert.equal(r.status, 2);
  assert.equal(r.json().token, "errored");
  assert.ok(!existsSync(join(f.wt, "docs", "specs")));
});

test("every --json result carries a token from the closed set", () => {
  const f = fixture();
  for (const r of [commit(f), commit(f), verify(f), verify(f, { issue: "EX-9", noRunDir: true })]) {
    const res = r.json();
    assert.ok(TOKENS.includes(res.token), res.token);
    assert.equal(typeof res.issue, "string");
  }
});

test("faff spec --selftest passes", () => {
  const r = cli(["spec", "--selftest"]);
  assert.equal(r.status, 0, r.stdout);
  assert.match(r.stdout, /RESULT ok spec selftest/);
});

// The pure core, with the git calls scripted: the order of cleanup after a failed commit.
test("pure core: a failed commit unstages and removes only the file it created", () => {
  const files = new Map();
  const calls = [];
  const deps = {
    git: (_w, a) => { calls.push(a[0]); return a[0] === "commit" ? { status: 3, stdout: Buffer.alloc(0), stderr: "boom\n" } : { status: 0, stdout: Buffer.alloc(0), stderr: "" }; },
    readBytes: (p) => { if (p === "s.md") return Buffer.from("# s\n"); const b = files.get(p); if (!b) throw Object.assign(new Error("x"), { code: "ENOENT" }); return b; },
    exists: (p) => files.has(p), mkdirp: () => {}, writeBytes: (p, b) => files.set(p, b), unlink: (p) => files.delete(p),
    isInside: () => true, realpath: (p) => resolve(p), specDir: () => "docs/specs", commitScheme: () => "conventional",
    today: () => "2026-10-27", version: () => "0.0.0", prepRoot: () => "root", readJson: () => null, writeJson: () => { throw new Error("no record on failure"); },
  };
  const r = runSpecCommit({ issue: "EX-3", title: "t", specPath: "s.md", worktree: "wt", runDir: "rd" }, deps);
  assert.equal(r.token, "errored");
  assert.match(r.reason, /\(exit 3\): boom/);
  assert.equal(files.size, 0);
  assert.deepEqual(calls.slice(-3), ["add", "commit", "reset"]);
  assert.equal(runSpecVerify({ issue: "EX-3", specPath: "missing.md", worktree: "wt", runDir: null }, deps).reason.startsWith("spec-unreadable"), true);
});

// FAFF-1429 — the over-withholding advisory and the commit-subject scheme come back out of spec commit.
const OVER = [
  "# EX: every scenario withheld", "", "## Scenarios", "",
  "```holdout", "Given a withheld scenario", "When it runs", "Then it passes", "```", "",
  "## 7. DONE", "", "- [ ] the item must hold", "",
].join("\n");
const BARE = "tracking:\n  tracker: none\nconventions:\n  commit_subject: bare-imperative\n";
const readRec = (f, rd = f.rd) => readFileSync(join(rd, "EX-3", "spec-commit.json"), "utf8");
const commitText = (f) => cli(["spec", "commit", "--issue", "EX-3", "--title", "Add a thing", "--spec", f.specFile, "--worktree", f.wt, "--run-dir", f.rd]);

test("an over-withholding spec: the advisory is on stderr, in the result and in the record, and never gates", () => {
  const f = fixture({ spec: OVER });
  const r = commit(f);
  assert.equal(r.status, 0);
  const res = r.json();
  assert.equal(res.token, "committed");
  assert.equal(res.warnings.length, 1);
  assert.match(res.warnings[0], /^over-withholding advisory/);
  const lines = r.stderr.split("\n").filter(Boolean);
  assert.deepEqual(lines, [`spec commit EX-3: warning: ${res.warnings[0]}`]);
  assert.match(lines[0], /^spec commit EX-3: warning: over-withholding advisory/);
  assert.deepEqual(JSON.parse(readRec(f)).warnings, res.warnings);
  assert.equal(r.stdout.trim().split("\n").length, 1);
});

test("text mode prints the advisory on stderr too, and keeps stdout to one line", () => {
  const f = fixture({ spec: OVER });
  const r = commitText(f);
  assert.equal(r.status, 0);
  assert.equal(r.stdout.trim().split("\n").length, 1);
  assert.match(r.stdout, /^spec commit EX-3: committed /);
  assert.match(r.stderr, /^spec commit EX-3: warning: over-withholding advisory/);
});

test("a spec that keeps a born-verifiable scenario: no warnings key, an empty record array, nothing on stderr", () => {
  const f = fixture();
  const r = commit(f);
  assert.equal(r.status, 0);
  assert.equal(Object.prototype.hasOwnProperty.call(r.json(), "warnings"), false);
  assert.deepEqual(JSON.parse(readRec(f)).warnings, []);
  assert.equal(r.stderr, "");
});

test("commit_subject_scheme is returned and recorded, and matches the subject, for both schemes", () => {
  const conventional = fixture();
  const a = commit(conventional).json();
  assert.equal(a.commit_subject_scheme, "conventional");
  assert.equal(JSON.parse(readRec(conventional)).commit_subject_scheme, "conventional");
  assert.equal(git(conventional.wt, "log", "-1", "--format=%s").trim(), "docs(EX-3): add spec for Add a thing");
  const bare = fixture({ config: BARE });
  const b = commit(bare).json();
  assert.equal(b.commit_subject_scheme, "bare-imperative");
  assert.equal(JSON.parse(readRec(bare)).commit_subject_scheme, "bare-imperative");
  assert.equal(git(bare.wt, "log", "-1", "--format=%s").trim(), "Add spec for Add a thing (EX-3)");
});

test("already-committed returns the record's scheme and this call's warnings, and leaves the record byte-identical", () => {
  const f = fixture({ spec: OVER });
  commit(f);
  const before = readRec(f);
  writeFileSync(join(f.wt, ".faff", "config.yaml"), BARE);
  const r = commit(f);
  assert.equal(r.status, 0);
  const res = r.json();
  assert.equal(res.token, "already-committed");
  assert.equal(res.commit_subject_scheme, "conventional");
  assert.equal(res.warnings.length, 1);
  assert.match(res.warnings[0], /^over-withholding advisory/);
  assert.match(r.stderr, /^spec commit EX-3: warning: over-withholding advisory/);
  assert.equal(readRec(f), before);
});

test("already-committed with no record writes one with the scheme resolved now", () => {
  const f = fixture();
  commit(f);
  writeFileSync(join(f.wt, ".faff", "config.yaml"), BARE);
  const other = join(f.root, "rd2");
  const r = cli(["spec", "commit", "--issue", "EX-3", "--title", "Add a thing", "--spec", f.specFile, "--worktree", f.wt, "--run-dir", other, "--json"]);
  assert.equal(r.json().token, "already-committed");
  assert.equal(r.json().commit_subject_scheme, "bare-imperative");
  const rec = JSON.parse(readRec(f, other));
  assert.equal(rec.commit_subject_scheme, "bare-imperative");
  assert.deepEqual(rec.warnings, []);
});

test("already-committed over a record from an older faff resolves the scheme and does not rewrite the record", () => {
  const f = fixture();
  commit(f);
  const old = JSON.parse(readRec(f));
  delete old.commit_subject_scheme;
  delete old.warnings;
  const oldText = JSON.stringify(old, null, 2) + "\n";
  writeFileSync(join(f.rd, "EX-3", "spec-commit.json"), oldText);
  writeFileSync(join(f.wt, ".faff", "config.yaml"), BARE);
  const res = commit(f).json();
  assert.equal(res.token, "already-committed");
  assert.equal(res.commit_subject_scheme, "bare-imperative");
  assert.equal(readRec(f), oldText);
});

test("already-committed over an older record with no warnings field returns this call's advisory", () => {
  const f = fixture({ spec: OVER });
  commit(f);
  const old = JSON.parse(readRec(f));
  delete old.warnings;
  delete old.commit_subject_scheme;
  const oldText = JSON.stringify(old, null, 2) + "\n";
  writeFileSync(join(f.rd, "EX-3", "spec-commit.json"), oldText);
  const r = commit(f);
  assert.equal(r.status, 0);
  const res = r.json();
  assert.equal(res.token, "already-committed");
  assert.equal(res.warnings.length, 1);
  assert.match(res.warnings[0], /^over-withholding advisory/);
  assert.match(r.stderr, /^spec commit EX-3: warning: over-withholding advisory/);
  assert.equal(readRec(f), oldText);
});

test("already-committed over a record whose scheme is outside the vocabulary returns the resolved scheme", () => {
  const f = fixture();
  commit(f);
  const rec = JSON.parse(readRec(f));
  rec.commit_subject_scheme = "squash-merge";
  const recText = JSON.stringify(rec, null, 2) + "\n";
  writeFileSync(join(f.rd, "EX-3", "spec-commit.json"), recText);
  writeFileSync(join(f.wt, ".faff", "config.yaml"), BARE);
  const res = commit(f).json();
  assert.equal(res.token, "already-committed");
  assert.equal(res.commit_subject_scheme, "bare-imperative");
  assert.equal(readRec(f), recText);
});

test("pure core: the scheme is resolved once per call, and not at all when the record already has it", () => {
  const files = new Map();
  let schemeCalls = 0;
  let head = null;
  const recs = new Map();
  const deps = {
    git: (_w, a) => {
      if (a[0] === "ls-tree") return { status: 0, stdout: Buffer.from(head ? `${head.p}\0` : ""), stderr: "" };
      if (a[0] === "show") return head ? { status: 0, stdout: head.b, stderr: "" } : { status: 128, stdout: Buffer.alloc(0), stderr: "" };
      if (a[0] === "commit") { const p = a[a.length - 1]; head = { p, b: files.get(join("wt", p)) }; }
      if (a[0] === "rev-parse" || a[0] === "log") return { status: 0, stdout: Buffer.from("abc\n"), stderr: "" };
      return { status: 0, stdout: Buffer.alloc(0), stderr: "" };
    },
    readBytes: (p) => { if (p === "s.md") return Buffer.from(OVER); const b = files.get(p); if (!b) throw Object.assign(new Error("x"), { code: "ENOENT" }); return b; },
    exists: (p) => files.has(p) || recs.has(p), mkdirp: () => {}, writeBytes: (p, b) => files.set(p, b), unlink: (p) => files.delete(p),
    isInside: () => true, realpath: (p) => resolve(p), specDir: () => "docs/specs", commitScheme: () => { schemeCalls++; return "bare-imperative"; },
    today: () => "2026-10-27", version: () => "0.0.0", prepRoot: () => "root",
    readJson: (p) => (recs.has(p) ? JSON.parse(recs.get(p)) : null), writeJson: (p, o) => recs.set(p, JSON.stringify(o)),
  };
  const opts = { issue: "EX-3", title: "t", specPath: "s.md", worktree: "wt", runDir: "rd" };
  const first = runSpecCommit(opts, deps);
  assert.equal(first.token, "committed");
  assert.equal(first.commit_subject_scheme, "bare-imperative");
  assert.equal(schemeCalls, 1);
  assert.equal(JSON.parse(recs.get(join("rd", "EX-3", "spec-commit.json"))).commit_subject_scheme, "bare-imperative");
  const second = runSpecCommit(opts, deps);
  assert.equal(second.token, "already-committed");
  assert.equal(second.commit_subject_scheme, "bare-imperative");
  assert.equal(second.warnings.length, 1);
  assert.equal(schemeCalls, 1);
});

test("graft Steps 4c and 10 read commit_subject_scheme from spec-commit.json, and the stale scheme phrases are gone", () => {
  const dir = join(REPO, "plugin", "skills", "faff-graft");
  const skill = readFileSync(join(dir, "SKILL.md"), "utf8");
  const landing = readFileSync(join(dir, "references", "landing.md"), "utf8");
  const target = "references/materialise-decisions.md";
  const materialise = readFileSync(join(dir, target), "utf8");
  for (const text of [skill, landing, materialise]) {
    assert.ok(!text.includes("Step 4 already resolved, never re-mined"));
    assert.ok(!text.includes("scheme resolved at Step 4"));
  }
  const route = skill.slice(skill.indexOf("**Step 4c:"), skill.indexOf("**Step 5:"));
  const live = route.indexOf("**Live (exit 0)**");
  assert.ok(live >= 0 && route.indexOf(target + "#decisions-register-entries") > live);
  const step4c = materialise.split("## Decisions-register entries")[1];
  assert.ok(step4c.length > 0 && step4c.includes("`commit_subject_scheme`") && step4c.includes("spec-commit.json") && step4c.includes("faff conventions get commit_subject"));
  const renumber = landing.slice(landing.indexOf("Stage the specific renumbered ADR file(s)"));
  const renumberStep = renumber.slice(0, renumber.indexOf("\n"));
  assert.ok(renumberStep.includes("`commit_subject_scheme`") && renumberStep.includes("spec-commit.json") && renumberStep.includes("faff conventions get commit_subject"));
});

// Step 4's own instructions, not just any line of the step: the intro paragraph and the routing row.
function step4Prose() {
  const skill = readFileSync(join(REPO, "plugin", "skills", "faff-graft", "SKILL.md"), "utf8");
  const step4 = skill.slice(skill.indexOf("**Step 4: Commit spec"), skill.indexOf("**Step 4b:"));
  const lines = step4.split("\n");
  const intro = lines.find((l) => l.startsWith("`faff spec commit` writes")) || "";
  const sentences = intro.split(/(?<=\.)\s+/);
  const row = lines.find((l) => l.startsWith("| `committed`, `already-committed` |")) || "";
  return { sentences, row };
}

test("graft Step 4's intro says spec commit's warnings are logged to graft.md", () => {
  const { sentences } = step4Prose();
  const warned = sentences.filter((x) => x.includes("`warnings`"));
  assert.ok(warned.length > 0, "no Step 4 intro sentence names `warnings`");
  assert.ok(warned.every((x) => x.includes("graft.md")), warned.join(" | "));
});

test("graft Step 4's committed and already-committed row logs warnings to graft.md", () => {
  const { row } = step4Prose();
  assert.ok(row.includes("`warnings`") && row.includes("graft.md"), row);
});

test("graft Step 4's intro says Step 4c and the merge-time ADR renumber read commit_subject_scheme", () => {
  const { sentences } = step4Prose();
  const scheme = sentences.filter((x) => x.includes("`commit_subject_scheme`"));
  assert.ok(scheme.length > 0, "no Step 4 intro sentence names `commit_subject_scheme`");
  assert.ok(scheme.some((x) => x.includes("Step 4c") && x.includes("merge-time ADR renumber")), scheme.join(" | "));
});

function verifyBuild(f, withRun = false) {
  return cli(["graft", "verify-build", "--issue", "EX-3", "--spec", f.specFile, "--worktree", f.wt,
    ...(withRun ? ["--run-dir", f.rd] : [])]);
}

function gateRunner(f, code = 0) {
  mkdirSync(join(f.wt, "scripts"), { recursive: true });
  const file = join(f.wt, "scripts", "test");
  writeFileSync(file, "#!/bin/sh\nexit " + code + "\n");
  chmodSync(file, 0o755);
}

test("graft verifies and classifies exactly the committed builder bytes after a passing gate", () => {
  const f = fixture({ spec: SPEC.replace("second item must hold", "needs-human: operator approves the display") });
  const rel = commit(f).json().path;
  gateRunner(f);
  writeFileSync(join(f.rd, "run-ledger.json"), JSON.stringify({ run_id: "test", admitted: ["EX-3"], outcomes: {}, owner: { status: "running" } }));
  const r = verifyBuild(f, true);
  assert.equal(r.status, 0, r.stderr);
  const { action, gate, spec } = r.json();
  assert.equal(action, "verify-criteria");
  assert.equal(gate.receipt.signal, "pass");
  assert.equal(spec.token, "verified");
  assert.equal(spec.path, rel);
  const classified = cli(["dod", "classify", "--issue", "EX-3", "--spec", join(f.wt, rel), "--json"]);
  assert.deepEqual(spec.criteria, classified.json().criteria.filter(row => row.source === "done"));
  assert.deepEqual(spec.criteria.map(row => row.human_only), [false, true]);
  assert.doesNotMatch(r.stdout, /withheld scenario/);
  assert.ok(existsSync(join(f.rd, "heartbeat.EX-3")));
  assert.equal(verify(f).json().criteria, undefined);
});

test("graft stops at the first failed gate, even if the captured spec is gone", () => {
  const f = fixture();
  gateRunner(f, 1);
  const r = verifyBuild({ ...f, specFile: join(f.root, "missing") });
  assert.equal(r.status, 1, r.stderr);
  assert.equal(r.json().action, "fix-gates");
  assert.equal(r.json().gate.receipt.signal, "fail");
  assert.equal(r.json().spec, undefined);
});

test("graft refuses a changed spec and preserves mismatch and missing-runner priority", () => {
  const f = fixture({ config: "gates:\n  fallback: advisory\n" });
  const rel = commit(f).json().path;
  const empty = verifyBuild(f);
  assert.equal(empty.status, 1, empty.stderr);
  assert.equal(empty.json().gate.receipt.signal, "pass");
  assert.equal(empty.json().action, "needs-human");
  assert.equal(empty.json().reason, "no-ac-runner");
  assert.equal(empty.json().spec.token, "verified");
  assert.equal(empty.json().spec.criteria, undefined);
  writeFileSync(join(f.wt, rel), "rewritten\n");
  for (const withRunner of [false, true]) {
    if (withRunner) gateRunner(f);
    const mismatch = verifyBuild(f);
    assert.equal(mismatch.status, 1, mismatch.stderr);
    assert.equal(mismatch.json().action, "refuse-spec");
    assert.deepEqual(mismatch.json().spec, verify(f).json());
    assert.equal(mismatch.json().spec.criteria, undefined);
  }
});

test("graft returns no grading input on invalid arguments or an unreadable spec", () => {
  const f = fixture();
  gateRunner(f);
  const missing = verifyBuild({ ...f, specFile: join(f.root, "missing") });
  assert.equal(missing.status, 2, missing.stderr);
  assert.equal(missing.json().action, "refuse-spec");
  assert.equal(missing.json().spec.token, "errored");
  for (const args of [[], ["--issue", "../EX-3", "--worktree", f.wt, "--spec", f.specFile],
    ["--issue", "EX-3", "--worktree", f.wt, "--spec", f.specFile, "--run-dir", ""], ["unexpected"]]) {
    const r = cli(["graft", "verify-build", ...args]);
    assert.equal(r.status, 2);
    assert.equal(r.stdout, "");
  }
});

test("a bounded graft handoff returns partial progress without verifying or classifying", () => {
  const f = fixture({ config: "gates:\n  run_budget_secs: 1\n" });
  writeFileSync(join(f.wt, "package.json"), JSON.stringify({ scripts: { lint: "node -v", test: "sleep 3" } }));
  const r = verifyBuild({ ...f, specFile: join(f.root, "missing") });
  assert.equal(r.status, 3, r.stderr);
  assert.equal(r.json().status, "incomplete");
  assert.equal(r.json().units_done, 1);
  assert.equal(r.json().action, undefined);
  assert.equal(r.json().spec, undefined);
});

test("spec verify --criteria classifies only bytes that matched both HEAD and the worktree", () => {
  const f = fixture();
  const { path } = commit(f).json();
  const args = ["spec", "verify", "--issue", "EX-3", "--worktree", f.wt, "--spec", f.specFile, "--criteria"];
  const expected = cli(["dod", "classify", "--issue", "EX-3", "--spec", join(f.wt, path), "--json"]).json().criteria;
  const matched = cli(args);
  assert.equal(matched.status, 0, matched.stderr);
  assert.deepEqual(matched.json(), { ...verify(f).json(), builder_sha256: sha(readFileSync(join(f.wt, path))), criteria: expected.filter(row => row.source === "done") });
  assert.doesNotMatch(matched.stdout, /withheld scenario/);
  assert.equal(commit(f, { extra: ["--criteria"] }).status, 2);

  writeFileSync(join(f.wt, path), "changed");
  const changed = cli([...args, "--run-dir", f.rd]);
  assert.equal(changed.status, 1);
  assert.deepEqual(changed.json(), verify(f).json());
  const missing = cli(["spec", "verify", "--issue", "EX-3", "--worktree", f.wt, "--spec", join(f.root, "absent"), "--criteria"]);
  assert.equal(missing.status, 2);
  assert.equal(missing.json().criteria, undefined);
});

test("the same graft command resumes an incomplete ladder and returns verified DONE criteria", () => {
  const f = fixture({ config: "gates:\n  run_budget_secs: 3\n" });
  commit(f);
  writeFileSync(join(f.wt, "package.json"), JSON.stringify({ scripts: { lint: "sleep 2", test: "sleep 2" } }));
  const first = verifyBuild(f);
  assert.equal(first.status, 3, first.stderr);
  assert.equal(first.json().units_done, 1);
  assert.equal(first.json().spec, undefined);
  const second = verifyBuild(f);
  assert.equal(second.status, 0, second.stdout + second.stderr);
  assert.equal(second.json().gate.resumed.calls, 2);
  assert.equal(second.json().gate.resumed.discarded, undefined);
  assert.equal(second.json().action, "verify-criteria");
  assert.deepEqual(second.json().spec.criteria.map(row => row.ac_id), ["ex-3#done:1", "ex-3#done:2"]);
});

test("record-criteria --require-verified can chain a checkpoint only on a complete pass", () => {
  const f = fixture();
  f.rd = join(f.main, ".faff", "runs", "verified");
  assert.equal(commit(f).status, 0);
  gateRunner(f);
  const { criteria, builder_sha256: digest } = verifyBuild(f).json().spec;
  const grades = criteria.map(({ ac_id }) => ({
    ac_id, passed: true, verified: "exit 0", verifications: [{kind:"command", locator:"npm test"}],
  }));
  const record = (rows, sha = digest) => spawnSync(process.execPath, [
    CLI, "graft", "record-criteria", "--require-verified", "--worktree", f.wt, "--spec", f.specFile,
    "--issue", "EX-3", "--run-dir", f.rd, "--builder-sha", sha,
  ], {cwd:f.main, encoding:"utf8", input:JSON.stringify(rows)});
  const destination = join(f.rd, "EX-3", "ac-checklist.json");
  const pass = record(grades);
  assert.equal(pass.status, 0, pass.stderr);
  assert.equal(JSON.parse(readFileSync(destination)).all_verified, true);

  const held = record([{ ...grades[0], passed: false, verified: "exit 1" }, grades[1]]);
  assert.equal(held.status, 4, held.stderr);
  assert.equal(held.stdout, pass.stdout);
  assert.match(held.stderr, /checklist recorded/);
  assert.equal(JSON.parse(readFileSync(destination)).all_verified, false);
  assert.equal(record(grades.slice(1)).status, 1);
  assert.equal(record(grades, "0".repeat(64)).status, 1);
  assert.equal(record(grades, "bad").status, 2);
});

test("record-criteria joins observations by ID against the exact graded builder revision", () => {
  const f = fixture({ spec: SPEC.replace("second item must hold", "needs-human: operator approves display") });
  f.rd = join(f.main, ".faff", "runs", "example");
  const rel = commit(f).json().path;
  gateRunner(f);
  const { criteria, builder_sha256: digest } = verifyBuild(f).json().spec;
  const first = { ac_id: criteria[0].ac_id, passed: true, verified: "exit 0", verifications: [{kind: "command", locator: "npm test"}] };
  const second = { ac_id: criteria[1].ac_id, passed: false, verified: "Needs human verification: display", verifications: [{kind: "human"}] };
  const record = (rows, ...options) => spawnSync("node", [CLI, "graft", "record-criteria", ...options, "--worktree", f.wt, "--spec", f.specFile,
    "--issue", "EX-3", "--run-dir", f.rd, "--builder-sha", digest], {cwd:f.main, encoding:"utf8", input:JSON.stringify(rows)});
  const ok = record([second, first]);
  assert.equal(ok.status, 0, ok.stderr);
  const destination = join(f.rd, "EX-3", "ac-checklist.json");
  assert.match(record([{ ...first, verified: true }, second]).stderr, /verified as a string/);
  assert.equal(existsSync(destination), false, "invalid new grading revokes previous checklist");
  assert.equal(record([second, first]).status, 0);
  const before = readFileSync(destination, "utf8");
  const summary = JSON.parse(before);
  assert.deepEqual([summary.all_verified, summary.all_machine_ac_verified, summary.all_human_ac_verified], [false, true, false]);
  assert.equal(record([second, first], "--require-verified").status, 4);
  assert.equal(readFileSync(destination, "utf8"), before);
  const full = [first, second].map((r, i) => ({ ...r, ac: criteria[i].text, text_sha256: sha(criteria[i].text), human_only: criteria[i].human_only }));
  const legacy = spawnSync("node", [CLI, "evidence", "write", "ac-checklist", "--issue", "EX-3", "--run-dir", f.rd],
    {cwd:f.main, encoding:"utf8", input:JSON.stringify({all_verified:false, criteria:full})});
  assert.equal(legacy.status, 0, legacy.stderr);
  assert.equal(readFileSync(destination, "utf8"), before);
  for (const bad of [[], [first], [first, first], [first, {...second, ac_id:"other-2#done:2"}],
    [first, {...second, passed:true}], [first, {...second, verifications:first.verifications}],
    [second, {...first, verifications:[{kind:"command", locator:""}]}]]) assert.equal(record(bad).status, 1);
  const revised = readFileSync(f.specFile, "utf8").replace("first item must hold", "replaced criterion at the same ordinal");
  writeFileSync(f.specFile, revised);
  writeFileSync(join(f.wt, rel), builderView(f));
  git(f.wt, "add", rel);
  git(f.wt, "commit", "-qm", "replace spec consistently");
  assert.match(record([first,second]).stderr, /graded revision/);
  assert.equal(existsSync(destination), false, "spec drift must not retain a previous grade");
});

test("record-criteria preserves the zero-DONE writer format", () => {
  const f = fixture({spec:"# Empty DONE set\n"});
  f.rd = join(f.main, ".faff", "runs", "empty");
  assert.equal(commit(f).status, 0);
  const verified = cli(["spec","verify","--issue","EX-3","--spec",f.specFile,"--worktree",f.wt,"--criteria"]).json();
  assert.deepEqual(verified.criteria, []);
  const r = spawnSync("node", [CLI, "graft", "record-criteria", "--worktree", f.wt, "--spec", f.specFile,
    "--issue", "EX-3", "--run-dir", f.rd, "--builder-sha", verified.builder_sha256], {cwd:f.main, encoding:"utf8", input:"[]"});
  assert.equal(r.status, 0, r.stderr);
  const doc = JSON.parse(readFileSync(join(f.rd, "EX-3", "ac-checklist.json")));
  assert.equal(doc.all_verified, true);
  assert.ok(!Object.hasOwn(doc, "criteria"));
});

// --- FAFF-1622: a criterion the build cannot meet is recorded as an exception and stays unmet ---

const EXCEPTION = { justification: "the source system has no such field", built_instead: "a placeholder column" };
const textDigest = (text) => sha(text.replace(/^\s+|\s+$/g, "").replace(/\s+/g, " "));

function exceptionFixture(spec = SPEC, config) {
  const f = fixture({ spec, ...(config ? { config } : {}) });
  f.rd = join(f.main, ".faff", "runs", "exception");
  assert.equal(commit(f).status, 0);
  gateRunner(f);
  const { criteria, builder_sha256: digest } = verifyBuild(f).json().spec;
  const pass = (i) => ({ ac_id: criteria[i].ac_id, passed: true, verified: "exit 0", verifications: [{ kind: "command", locator: "npm test" }] });
  const unmet = (i, exception = EXCEPTION, extra = {}) => ({ ac_id: criteria[i].ac_id, passed: false, verified: "cannot be met", outcome: "unverified", verifications: [], exception, ...extra });
  const record = (rows, ...options) => spawnSync(process.execPath, [CLI, "graft", "record-criteria", ...options, "--worktree", f.wt, "--spec", f.specFile,
    "--issue", "EX-3", "--run-dir", f.rd, "--builder-sha", digest], { cwd: f.main, encoding: "utf8", input: JSON.stringify(rows) });
  const destination = join(f.rd, "EX-3", "ac-checklist.json");
  return { f, criteria, pass, unmet, record, destination, stored: () => JSON.parse(readFileSync(destination, "utf8")) };
}

test("record-criteria: an excepted criterion keeps the checklist unmet, exits 0 under --require-verified and stamps the digest and time", () => {
  const spec = SPEC.replace("second item must hold", "second  item must hold ");
  const x = exceptionFixture(spec);
  const r = x.record([x.pass(0), x.unmet(1)], "--require-verified");
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /faff graft record-criteria: 1 criterion recorded unmet by exception\n/);
  const doc = x.stored();
  assert.equal(doc.all_verified, false);
  const [, row] = doc.criteria;
  assert.equal(row.passed, false);
  assert.match(row.exception.recorded_at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/);
  assert.equal(row.exception.justification, EXCEPTION.justification);
  assert.equal(row.exception.built_instead, EXCEPTION.built_instead);
  assert.equal(row.text_sha256, textDigest("second item must hold"));
  assert.equal(row.text_sha256, textDigest(x.criteria[1].text));
});

test("record-criteria smoke: the chained push runs, the render shows one Exceptions section, the anchor validates and the merge floor stays blocked", () => {
  const x = exceptionFixture();
  const chained = spawnSync("sh", ["-c", `"$0" "$@" && echo pushed`, process.execPath, CLI, "graft", "record-criteria", "--require-verified", "--worktree", x.f.wt, "--spec", x.f.specFile,
    "--issue", "EX-3", "--run-dir", x.f.rd, "--builder-sha", verifyBuild(x.f).json().spec.builder_sha256], { cwd: x.f.main, encoding: "utf8", input: JSON.stringify([x.pass(0), x.unmet(1)]) });
  assert.equal(chained.stdout.trim().split("\n").pop(), "pushed", chained.stdout + chained.stderr);
  assert.match(chained.stderr, /1 criterion recorded unmet by exception/);
  const rendered = spawnSync(process.execPath, [CLI, "evidence", "render", "ac-checklist", "--run-dir", x.f.rd, "--issue", "EX-3"], { cwd: x.f.main, encoding: "utf8" });
  assert.equal(rendered.status, 0, rendered.stderr);
  assert.match(rendered.stdout, /- \[ \].*second item must hold\n/);
  assert.equal(rendered.stdout.match(/^## Exceptions$/gm).length, 1);
  const anchor = join(x.f.main, "anchor-dir");
  mkdirSync(anchor);
  writeFileSync(join(anchor, "ac-checklist.json"), readFileSync(x.destination));
  const validated = spawnSync(process.execPath, [CLI, "evidence", "validate", anchor], { cwd: x.f.main, encoding: "utf8" });
  assert.equal(validated.status, 0, validated.stdout + validated.stderr);
  const { readAcFloor } = require("../plugin/skills/faff/bin/lib/merge-gate-floor.js");
  assert.equal(readAcFloor(x.f.rd, "EX-3", null).complete, false);
  assert.equal(readAcFloor(x.f.rd, "EX-3", { unattended: true, ids: x.criteria.map((c) => c.ac_id) }).complete, false);
});

// --- FAFF-1624: the integration smoke test: grade with an exception, ratify at a terminal, anchor, check the anchor ---

test("FAFF-1624 integration smoke: ratify from a terminal, anchor, governance-check passes and names the exception; a regrade and re-anchor fails it", { skip: ptyAvailable() ? false : "no pseudo-terminal: Python's pty module is not available" }, () => {
  const { emitGenesisRunStart } = require("../plugin/skills/faff/bin/lib/events.js");
  const x = exceptionFixture();
  const rd = x.f.rd;
  const graded = x.record([x.pass(0), x.unmet(1)]);
  assert.equal(graded.status, 0, graded.stderr);
  emitGenesisRunStart(rd);
  writeFileSync(join(rd, "run-ledger.json"), JSON.stringify({ ...exampleObject("run-ledger"), run_id: "exception", level: "L2", admitted: ["EX-3"], outcomes: {} }));
  writeFileSync(join(rd, "EX-3", "review-verdict.json"), JSON.stringify({ schema_version: 1, signal: "pass", rounds_total: 1, round_history: "terminal-only", findings: [] }));
  const secondId = x.criteria[1].ac_id;
  const ratified = runInTerminal([process.execPath, CLI, "ac-exception", "ratify", "--run-dir", rd, "--issue", "EX-3", "--ac-id", secondId, "--reason", "checked"], { cwd: x.f.main });
  assert.equal(ratified.code, 0, ratified.output);
  const anchor = join(x.f.main, "anchors", "exception", "EX-3");
  const minted = cli(["events", "anchor", "--run-dir", rd, "--issue", "EX-3", "--dest", anchor]);
  assert.equal(minted.status, 0, minted.stderr + minted.stdout);
  assert.ok(existsSync(join(anchor, "ac-exception-ratification.json")));
  const passing = spawnSync(process.execPath, [CLI, "governance-check", "--anchor-dir", anchor, "--json"], { cwd: x.f.main, encoding: "utf8" });
  const floor = JSON.parse(passing.stdout).runs[0].legs.merge_floor;
  assert.equal(floor.pass, true, passing.stdout + passing.stderr);
  assert.deepEqual(floor.issues[0].ac_exceptions_ratified.map((r) => r.ac_id), [secondId]);

  const regradedDoc = x.stored();
  regradedDoc.criteria[0].verified = "exit 0 on a second run";
  writeFileSync(x.destination, JSON.stringify(regradedDoc, null, 2) + "\n");
  const regraded = join(x.f.main, "anchors", "exception-regraded", "EX-3");
  assert.equal(cli(["events", "anchor", "--run-dir", rd, "--issue", "EX-3", "--dest", regraded]).status, 0);
  const failing = spawnSync(process.execPath, [CLI, "governance-check", "--anchor-dir", regraded, "--json"], { cwd: x.f.main, encoding: "utf8" });
  const regradedFloor = JSON.parse(failing.stdout).runs[0].legs.merge_floor;
  assert.equal(regradedFloor.pass, false);
  assert.ok(regradedFloor.issues[0].reasons.includes(`${secondId}: ratification no longer matches the checklist or the criterion text`), JSON.stringify(regradedFloor.issues[0].reasons));
});

test("record-criteria: text_sha256 is written on every row, excepted or not, from the verified criterion text", () => {
  const x = exceptionFixture(SPEC.replace("first item must hold", "first  item   must hold "));
  assert.equal(x.record([x.pass(0), x.pass(1)]).status, 0);
  const doc = x.stored();
  assert.deepEqual(doc.criteria.map((c) => c.text_sha256), [textDigest("first item must hold"), textDigest("second item must hold")]);
  assert.ok(doc.criteria.every((c) => !("exception" in c)));
});

test("record-criteria: --require-verified exits 0 when every row is excepted and names the count in the plural form", () => {
  const x = exceptionFixture();
  const r = x.record([x.unmet(0), x.unmet(1)], "--require-verified");
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /2 criteria recorded unmet by exception\n/);
  assert.equal(x.stored().all_verified, false);
});

test("record-criteria: a note is printed without --require-verified too, and a row neither passed nor excepted still exits 4", () => {
  const x = exceptionFixture();
  const plain = x.record([x.pass(0), x.unmet(1)]);
  assert.equal(plain.status, 0, plain.stderr);
  assert.match(plain.stderr, /1 criterion recorded unmet by exception/);
  const bare = { ac_id: x.criteria[1].ac_id, passed: false, verified: "cannot be met", outcome: "unverified", verifications: [] };
  const held = x.record([x.pass(0), bare], "--require-verified");
  assert.equal(held.status, 4, held.stderr);
  assert.match(held.stderr, /checklist recorded with outstanding criteria/);
  const mixed = x.record([x.unmet(0), bare], "--require-verified");
  assert.equal(mixed.status, 4, mixed.stderr);
});

test("record-criteria: refuses each malformed exception with exit 1 and writes nothing", () => {
  const x = exceptionFixture();
  const cases = {
    "passed true": [x.unmet(1, EXCEPTION, { passed: true, outcome: undefined, verifications: [{ kind: "command", locator: "npm test" }] }), /an excepted criterion stays unmet; record passed false/],
    "outcome passed": [x.unmet(1, EXCEPTION, { outcome: "passed", verifications: [{ kind: "command", locator: "npm test" }] }), /an excepted criterion stays unmet; record passed false/],
    "missing built_instead": [x.unmet(1, { justification: "why" }), /an exception needs justification and built_instead, each with visible text/],
    "blank justification": [x.unmet(1, { justification: "  \n\t ", built_instead: "x" }), /each with visible text/],
    "extra key": [x.unmet(1, { ...EXCEPTION, note: "x" }), /each with visible text/],
    "supplied recorded_at": [x.unmet(1, { ...EXCEPTION, recorded_at: "2027-01-01T00:00:00Z" }), /each with visible text/],
    "supplied text_sha256": [x.unmet(1, { ...EXCEPTION, text_sha256: "0".repeat(64) }), /each with visible text/],
    "not an object": [x.unmet(1, "because"), /each with visible text/],
    "escape character": [x.unmet(1, { ...EXCEPTION, justification: "red \u001b[31m" }), /control or bidirectional character/],
    "carriage return": [x.unmet(1, { ...EXCEPTION, built_instead: "a\rb" }), /control or bidirectional character/],
    "right-to-left override": [x.unmet(1, { ...EXCEPTION, justification: "a \u202e b" }), /control or bidirectional character/],
  };
  for (const [label, [row, message]] of Object.entries(cases)) {
    const r = x.record([x.pass(0), row], "--require-verified");
    assert.equal(r.status, 1, `${label}: ${r.stderr}`);
    assert.match(r.stderr, message, label);
    assert.equal(existsSync(x.destination), false, `${label}: nothing written`);
  }
});

test("record-criteria: a multi-line justification is stored unchanged and a known secret becomes the placeholder", () => {
  const secret = "supersecretvalue-0123456789";
  const x = exceptionFixture(SPEC, `tracking:\n  tracker: none\nandon:\n  token: ${secret}\n`);
  const multi = "first line\n\tindented second line\n\nfourth";
  const r = x.record([x.pass(0), x.unmet(1, { justification: multi, built_instead: `token ${secret} was used` })]);
  assert.equal(r.status, 0, r.stderr);
  const { exception } = x.stored().criteria[1];
  assert.equal(exception.justification, multi);
  assert.equal(exception.built_instead, "token [REDACTED] was used");
  assert.ok(!readFileSync(x.destination, "utf8").includes(secret));
});

test("record-criteria: a criterion whose text holds a known secret is refused before anything is written", () => {
  const secret = "supersecretvalue-0123456789";
  const spec = SPEC.replace("second item must hold", `second item must hold ${secret}`);
  const x = exceptionFixture(spec, `tracking:\n  tracker: none\nandon:\n  token: ${secret}\n`);
  const r = x.record([x.pass(0), x.unmet(1)]);
  assert.equal(r.status, 1, r.stderr);
  assert.ok(r.stderr.includes("a criterion's text contains a secret value; its digest cannot be recorded"), r.stderr);
  assert.ok(!r.stderr.includes(secret));
  assert.equal(existsSync(x.destination), false);
});

function interactiveFixture(spec = SPEC) {
  const f = fixture({ spec });
  f.rd = join(f.main, ".faff", "runs", "interactive");
  mkdirSync(join(f.rd, "EX-3"), { recursive: true });
  writeFileSync(join(f.rd, "run-ledger.json"), JSON.stringify({ level: "L2", admitted: ["EX-3"] }));
  f.marker = join(f.rd, "EX-3", "holdout-offer.json");
  f.offer = (...args) => {
    const r = spawnSync("node", [CLI, "holdout", "offer", "--mode", "interactive",
      "--spec", f.specFile, "--issue", "EX-3", "--run-dir", f.rd, ...args], { cwd: f.main, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  };
  return f;
}

test("interactive graft waits for an answer before committing the spec", () => {
  const f = interactiveFixture();
  const before = git(f.wt, "rev-parse", "HEAD");
  assert.equal(f.offer().action, "ask");
  assert.equal(existsSync(f.marker), false);
  const pending = commit(f);
  assert.equal(pending.status, 2, pending.stderr);
  assert.match(pending.json().reason, /holdout-offer-required/);
  assert.equal(git(f.wt, "rev-parse", "HEAD"), before);
  assert.equal(existsSync(join(f.rd, "EX-3", "spec-commit.json")), false);
  assert.equal(git(f.wt, "status", "--porcelain").trim(), "");
  assert.equal(f.offer("--answer", "no").decision, "decline");
  const accepted = commit(f);
  assert.equal(accepted.status, 0, accepted.stderr);
  assert.deepEqual(readFileSync(join(f.wt, accepted.json().path)), readFileSync(f.specFile));
  assert.equal(verify(f).json().token, "verified");
});

test("interactive acceptance is bound to the issue and source at commit and verification", () => {
  const f = interactiveFixture();
  const { action, ...record } = f.offer("--answer", "yes");
  assert.equal(action, "recorded");
  assert.equal(record.decision, "accept");
  const write = change => writeFileSync(f.marker, JSON.stringify({ ...record, ...change }));
  for (const change of [{ source_sha256: "0".repeat(64) }, { issue: "EX-4" }, { attended: false },
      { decision: "skip" }, { decision: "auto" }]) {
    write(change);
    const r = commit(f);
    assert.equal(r.status, 2, JSON.stringify(change));
    assert.match(r.json().reason, /holdout-offer-required/);
  }
  assert.equal(f.offer("--holdout").decision, "accept");
  const accepted = commit(f);
  assert.equal(accepted.status, 0, accepted.stderr);
  assert.deepEqual(readFileSync(join(f.wt, accepted.json().path)), builderView(f));
  assert.equal(verify(f).json().token, "verified");
  write({ issue: "EX-4" });
  const stale = verify(f);
  assert.equal(stale.status, 2);
  assert.match(stale.json().reason, /holdout-offer-required/);
});

test("no choice is required for integration-only or automatic work", () => {
  const f = interactiveFixture("## Scenarios\n\n```integration\nGiven a\nWhen b\nThen c\n```\n");
  assert.equal(commit(f).status, 0);
  assert.equal(verify(f).json().token, "verified");
  for (const level of ["L3", "L4"]) {
    const auto = interactiveFixture();
    writeFileSync(join(auto.rd, "run-ledger.json"), JSON.stringify({ level, admitted: ["EX-3"] }));
    assert.equal(commit(auto).status, 0);
    assert.equal(verify(auto).json().token, "verified");
  }
});

test("declined holdouts stay visible and require ordinary AC evidence", () => {
  const f = fixture();
  f.rd = join(f.main, ".faff", "runs", "decline-test");
  mkdirSync(join(f.rd, "EX-3"), { recursive: true });
  writeFileSync(join(f.rd, "EX-3", "holdout-offer.json"), JSON.stringify({ issue: "EX-3", source_sha256: sha(readFileSync(f.specFile)), decision: "decline", attended: true }));
  const c = commit(f);
  assert.equal(c.status, 0, c.stderr);
  assert.match(readFileSync(join(f.wt, c.json().path), "utf8"), /Given a withheld scenario/);
  const v = cli(["spec", "verify", "--issue", "EX-3", "--spec", f.specFile, "--worktree", f.wt, "--run-dir", f.rd, "--criteria", "--json"]);
  assert.equal(v.status, 0, v.stderr);
  const doc = v.json();
  assert.equal(doc.criteria.length, 3);
  assert.equal(doc.criteria[2].ac_id, "ex-3#done:4");
  assert.equal(doc.criteria[2].human_only, false);
  assert.match(doc.criteria[2].text, /Given a withheld scenario/);
  assert.equal(JSON.parse(readFileSync(join(f.rd, "EX-3", "spec-commit.json"))).holdouts_withheld, 0);
  const { emitGenesisRunStart } = require("../plugin/skills/faff/bin/lib/events.js");
  emitGenesisRunStart(f.rd);
  const args = [CLI, "graft", "record-criteria", "--issue", "EX-3", "--spec", f.specFile, "--worktree", f.wt, "--run-dir", f.rd, "--builder-sha", doc.builder_sha256];
  const rows = doc.criteria.map(row => ({ ac_id: row.ac_id, passed: true, verified: "test passed", verifications: [{ kind: "test", locator: "test/example.test.mjs::scenario" }] }));
  const omitted = spawnSync(process.execPath, args, { input: JSON.stringify(rows.slice(0, 2)), encoding: "utf8", cwd: f.main });
  assert.equal(omitted.status, 1, omitted.stderr);
  const recorded = spawnSync(process.execPath, args, { input: JSON.stringify(rows), encoding: "utf8", cwd: f.main });
  assert.equal(recorded.status, 0, recorded.stderr);
  assert.equal(JSON.parse(readFileSync(join(f.rd, "EX-3", "ac-checklist.json"))).criteria.length, 3);
});

for (const change of [{ source_sha256: "0".repeat(64) }, { issue: "EX-4" }, { attended: false }]) test("stale or invalid declined offer refuses " + JSON.stringify(change), () => {
  const f = fixture();
  mkdirSync(join(f.rd, "EX-3"), { recursive: true });
  writeFileSync(join(f.rd, "EX-3", "holdout-offer.json"), JSON.stringify({ issue: "EX-3", source_sha256: sha(readFileSync(f.specFile)), decision: "decline", attended: true, ...change }));
  const r = commit(f);
  assert.equal(r.status, 2, r.stderr);
  assert.equal(r.json().token, "errored");
});

test("AI tool evidence can verify a human-verifiable AC without claiming human sign-off", () => {
  const f = fixture({ spec: SPEC.replace("second item must hold", "needs-human: Checkout controls are usable on a mobile viewport") });
  f.rd = join(f.main, ".faff", "runs", "ai-check");
  commit(f);
  gateRunner(f);
  const { criteria, builder_sha256 } = verifyBuild(f).json().spec;
  const issueDir = join(f.rd, "EX-3");
  mkdirSync(issueDir, { recursive: true });
  const report = JSON.stringify({ page: "/checkout", viewport: "mobile", observed: "Submit button visible and clickable", result: "pass" });
  writeFileSync(join(issueDir, "browser-check.json"), report);
  const rows = [
    { ac_id: criteria[0].ac_id, passed: true, verified: "npm test passed", verifications: [{ kind: "command", locator: "npm test" }] },
    { ac_id: criteria[1].ac_id, passed: true, verified: "Browser observed submit button visible and clickable on mobile", verifications: [{ kind: "tool", tool: "browser", artifact: "browser-check.json", media_type: "application/json" }] }
  ];
  const args = [CLI, "graft", "record-criteria", "--worktree", f.wt, "--spec", f.specFile, "--issue", "EX-3", "--run-dir", f.rd, "--builder-sha", builder_sha256];
  const run = input => spawnSync(process.execPath, args, { cwd: f.main, input: JSON.stringify(input), encoding: "utf8" });
  assert.equal(run(rows).status, 0);
  const doc = JSON.parse(readFileSync(join(issueDir, "ac-checklist.json")));
  const tool = JSON.parse(readFileSync(join(issueDir, "ac-tool-evidence.json")));
  assert.deepEqual([doc.all_verified, doc.all_machine_ac_verified, doc.all_human_ac_verified], [true, true, true]);
  assert.equal(doc.criteria[1].human_only, true);
  assert.equal(doc.criteria[1].verifications[0].kind, "tool");
  assert.equal(Buffer.from(tool.entries[0].artifact.base64, "base64").toString(), report);
  const { readAcComplete } = require("../plugin/skills/faff/bin/lib/merge-gate-floor.js");
  assert.equal(readAcComplete(f.rd, "EX-3"), true);
  const revisionPath = join(issueDir, "spec-commit.json");
  const revision = readFileSync(revisionPath);
  const changed = JSON.parse(revision);
  changed.committed_sha256 = "b".repeat(64);
  writeFileSync(revisionPath, JSON.stringify(changed));
  assert.equal(readAcComplete(f.rd, "EX-3"), false, "proof from another builder revision cannot pass");
  writeFileSync(revisionPath, revision);
  const { readAcFloor } = require("../plugin/skills/faff/bin/lib/merge-gate-floor.js");
  const context = { cwd: f.wt, headSha: git(f.wt, "rev-parse", "HEAD").trim() };
  assert.equal(readAcFloor(f.rd, "EX-3", null, context).complete, true);
  changed.committed_sha256 = builder_sha256;
  changed.path = "missing-builder-spec.md";
  writeFileSync(revisionPath, JSON.stringify(changed));
  assert.equal(readAcFloor(f.rd, "EX-3", null, context).complete, false, "current head must contain the bound spec bytes at its recorded path");
  writeFileSync(revisionPath, revision);
  const failed = structuredClone(rows);
  failed[1].passed = false;
  failed[1].verified = "Browser observed checkout failure but artifact capture was lost";
  failed[1].verifications[0].artifact = "missing.png";
  assert.equal(run(failed).status, 1);
  assert.equal(readAcComplete(f.rd, "EX-3"), false, "a failed unrecordable attempt revokes the old passing grade");
  const history = join(issueDir, "grade-history");
  assert.ok(readdirSync(history).some(name => {
    const saved = join(history, name);
    return existsSync(join(saved, "ac-checklist.json")) && existsSync(join(saved, "ac-tool-evidence.json")) &&
      JSON.parse(readFileSync(join(saved, "ac-checklist.json"))).all_verified === true;
  }), "the previous passing checklist and proof remain in issue-local history");
  assert.equal(run(rows).status, 0);
  tool.entries[0].observation = "tampered";
  writeFileSync(join(issueDir, "ac-tool-evidence.json"), JSON.stringify(tool));
  assert.equal(readAcComplete(f.rd, "EX-3"), false, "tampered proof cannot use the all-passed fast path");
  const missing = structuredClone(rows);
  missing[1].verifications[0].artifact = "missing.png";
  assert.equal(run(missing).status, 1);
});

test('approved split delivery grades only its original assigned IDs and preserves deferred ownership', () => {
  const plan={schema_version:1,issue:'EX-3',approval_ref:'tracker-comment:split-approved',deliveries:[
    {id:'layout',title:'Layout',reason:'Land layout first',ac_ids:['ex-3#done:1'],depends_on:[]},
    {id:'contract',title:'Contract',reason:'Separate contract change',ac_ids:['ex-3#done:2'],depends_on:['layout']}
  ]};
  const source=SPEC+'\n```faff-contract:delivery-plan\n'+JSON.stringify(plan)+'\n```\n\nspec-review: approve\n';
  const f=fixture({spec:source});
  f.rd=join(f.main,'.faff','runs','layout-run');
  git(f.wt,'branch','-m','ex-3-delivery-layout');
  const prep=join(f.main,'.faff','prep');mkdirSync(prep,{recursive:true});
  const marker=join(prep,'EX-3.json');
  writeFileSync(marker,JSON.stringify({attached:true,confirmed_source:true,spec_sha256:sha(source),comment_id:'split-approved'}));
  writeFileSync(join(prep,'EX-3.confirmed.md'),source);
  // A decline adds an ordinary scenario AC that neither delivery owns.
  const declinedRun = join(f.main, '.faff', 'runs', 'declined-layout');
  mkdirSync(join(declinedRun, 'EX-3'), {recursive:true});
  writeFileSync(join(declinedRun, 'EX-3', 'holdout-offer.json'), JSON.stringify({
    issue: 'EX-3', source_sha256: sha(source), decision: 'decline', attended: true
  }));
  const before = git(f.wt, 'rev-parse', 'HEAD');
  const unassigned = commit({...f, rd: declinedRun}, {extra:['--delivery','layout']});
  assert.equal(unassigned.status, 2, unassigned.stdout);
  assert.match(unassigned.stdout, /declined holdouts/);
  assert.equal(git(f.wt, 'rev-parse', 'HEAD'), before);
  const committed=commit(f,{extra:['--delivery','layout']});
  assert.equal(committed.status,0,committed.stdout+committed.stderr);
  const info=cli(['spec','verify','--issue','EX-3','--worktree',f.wt,'--spec',f.specFile,'--run-dir',f.rd,'--criteria','--delivery','layout']).json();
  assert.equal(info.token,'verified');assert.deepEqual(info.criteria.map(r=>r.ac_id),['ex-3#done:1']);
  const scope=JSON.parse(readFileSync(join(f.rd,'EX-3/delivery-scope.json'),'utf8'));
  assert.deepEqual(scope.deferred,[{ac_id:'ex-3#done:2',delivery_id:'contract',title:'Contract',reason:'Separate contract change'}]);
  const args=[CLI,'graft','record-criteria','--worktree',f.wt,'--spec',f.specFile,'--run-dir',f.rd,'--issue','EX-3','--builder-sha',info.builder_sha256];
  const record=rows=>spawnSync(process.execPath,args,{cwd:f.wt,encoding:'utf8',input:JSON.stringify(rows)});
  const rows=[{ac_id:'ex-3#done:1',passed:true,verified:'Layout assertions passed',verifications:[{kind:'command',locator:'node --test layout.test.mjs'}]}];
  assert.equal(record(rows).status,0);
  const doc=JSON.parse(readFileSync(join(f.rd,'EX-3/ac-checklist.json'),'utf8'));
  assert.equal(doc.all_verified,true);assert.equal(doc.criteria.length,1);assert.equal(doc.delivery_id,'layout');
  assert.equal(doc.delivery_scope_sha256,sha(readFileSync(join(f.rd,'EX-3/delivery-scope.json'))));
  const {readAcComplete}=require('../plugin/skills/faff/bin/lib/merge-gate-floor.js');
  assert.equal(readAcComplete(f.rd,'EX-3',{cwd:f.wt,headSha:git(f.wt,'rev-parse','HEAD').trim()}),true);
  const rendered=spawnSync(process.execPath,[CLI,'evidence','render','ac-checklist','--run-dir',f.rd,'--issue','EX-3'],{cwd:f.wt,encoding:'utf8'});
  assert.equal(rendered.status,0,rendered.stderr);assert.match(rendered.stdout,/Deferred acceptance criteria/);assert.match(rendered.stdout,/contract: Contract/);
  assert.doesNotMatch(rendered.stdout,/- \[ \].*done:2/);
  assert.notEqual(record([]).status,0);assert.equal(existsSync(join(f.rd,'EX-3/ac-checklist.json')),false,'a failed regrade revokes the old pass');
  assert.notEqual(record([...rows,{...rows[0],ac_id:'ex-3#done:2'}]).status,0);
  const reused=commit(f,{extra:['--delivery','contract']});assert.equal(reused.status,2);assert.match(reused.stdout,/identity cannot change/);
  const changed=cli(['spec','verify','--issue','EX-3','--worktree',f.wt,'--spec',f.specFile,'--run-dir',f.rd,'--delivery','contract','--json']);
  assert.equal(changed.status,2);assert.match(changed.stdout,/delivery identity mismatch/);
  assert.equal(record(rows).status,0);
  const firstRun=f.rd;
  git(f.wt,'branch','-m','ex-3-delivery-contract');
  f.rd=join(f.main,'.faff','runs','contract-run');
  const blocked=commit(f,{extra:['--delivery','contract']});
  assert.equal(blocked.status,2);assert.match(blocked.stdout,/prerequisites are not verified/);
  const anchor=join(f.wt,'.faff','anchors','layout-run','EX-3');mkdirSync(anchor,{recursive:true});
  for(const name of ['delivery-scope.json','spec-commit.json','ac-checklist.json'])writeFileSync(join(anchor,name),readFileSync(join(firstRun,'EX-3',name)));
  git(f.wt,'add','-f','--','.faff/anchors');git(f.wt,'commit','-qm','Record passing first-delivery fixture');
  const origin=join(f.root,'origin.git');git(f.root,'init','--bare','-q',origin);
  git(origin,'symbolic-ref','HEAD','refs/heads/main');git(f.wt,'remote','add','origin',origin);git(f.wt,'push','-q','origin','HEAD:refs/heads/main');
  const admitted=commit(f,{extra:['--delivery','contract']});assert.equal(admitted.status,0,admitted.stdout+admitted.stderr);
  const next=cli(['spec','verify','--issue','EX-3','--worktree',f.wt,'--spec',f.specFile,'--run-dir',f.rd,'--criteria']).json();
  assert.deepEqual(next.criteria.map(r=>r.ac_id),['ex-3#done:2']);
});

test('split delivery refuses missing source confirmation, approval, selection and wrong branch before committing', () => {
  const plan={schema_version:1,issue:'EX-3',approval_ref:'approval',deliveries:[
    {id:'first',title:'First',reason:'First slice',ac_ids:['ex-3#done:1'],depends_on:[]},
    {id:'second',title:'Second',reason:'Second slice',ac_ids:['ex-3#done:2'],depends_on:[]}
  ]};
  const source=SPEC+'\n```faff-contract:delivery-plan\n'+JSON.stringify(plan)+'\n```\n\nspec-review: approve\n';
  const f=fixture({spec:source}),before=git(f.wt,'rev-parse','HEAD');
  assert.equal(commit(f).status,2);
  assert.equal(commit(f,{extra:['--delivery','first']}).status,2);
  git(f.wt,'branch','-m','ex-3-delivery-first');
  assert.equal(commit(f,{extra:['--delivery','first']}).status,2);
  const prep=join(f.main,'.faff','prep');mkdirSync(prep,{recursive:true});
  writeFileSync(join(prep,'EX-3.json'),JSON.stringify({attached:true,confirmed_source:true,spec_sha256:sha(source),comment_id:'approval'}));
  writeFileSync(join(prep,'EX-3.confirmed.md'),source+'stale');
  assert.equal(commit(f,{extra:['--delivery','first']}).status,2);
  assert.equal(git(f.wt,'rev-parse','HEAD'),before);
  writeFileSync(join(prep,'EX-3.confirmed.md'),source);
  writeFileSync(f.specFile,source.replace('spec-review: approve','spec-review: revise'));
  assert.equal(commit(f,{extra:['--delivery','first']}).status,2);
  assert.equal(git(f.wt,'rev-parse','HEAD'),before);
});


test('an ordinary spec may document delivery-plan syntax without selecting a split',()=>{
 const f=fixture({spec:SPEC+'\n## HOW\nDocument the `faff-contract:delivery-plan` syntax.\n\n````md\n```faff-contract:delivery-plan\n{}\n```\n````\n'});
 const c=commit(f);assert.equal(c.status,0,c.stdout+c.stderr);
 assert.equal(verify(f).status,0);
});
