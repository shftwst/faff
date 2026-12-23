// FAFF-1397 — `faff evidence return` and `faff evidence verify-return`: obligation 6 by digest.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { appendFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { runCli } from "./helpers/run-cli.mjs";
import { installSwapOnFirstTouch } from "./helpers/fs-swap-stub.mjs";

const require = createRequire(import.meta.url);
const { validateAgainstSchema } = require("../plugin/skills/faff/bin/lib/contract-engine.js");
const { cmdEvidence } = require("../plugin/skills/faff/bin/lib/evidence.js");

const LEDGER_SCHEMA = JSON.parse(readFileSync(join(import.meta.dirname, "..", "plugin", "skills", "faff", "contracts", "evidence-v0.4", "schema", "run-ledger.schema.json"), "utf8"));
const PERSISTED_ITEM = LEDGER_SCHEMA.properties.evidence_persisted.items;
const ISSUE = "ISSUE-1";
const AC = "ac-checklist.json";
const RV = "review-verdict.json";
const HO = "human-only-acs.json";
const TP = "ac-tool-evidence.json";
const sha = (text) => createHash("sha256").update(text).digest("hex");
const AC_BODY = '{"note":"<unknown> -> &","all_verified":true}\n';
const RV_BODY = '{"signal":"pass"}\n';
const TP_BODY = '{"issue":"ISSUE-1","criteria":[{"ac_id":"issue-1#ac-1","observed":"exit 0"}]}\n';
const HO_BODY = '{"schema_version":1,"issue":"ISSUE-1","level":"L3","unattended":true,"human_only":["issue-1#ac-2"]}\n';

function fixture(t, { files = { [AC]: AC_BODY, [RV]: RV_BODY, [HO]: HO_BODY }, ledger } = {}) {
  const root = mkdtempSync(join(tmpdir(), "faff-evidence-return-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const runDir = join(root, ".faff", "runs", "run-20991231-000000-graft-ISSUE-1");
  const issueDir = join(runDir, ISSUE);
  mkdirSync(issueDir, { recursive: true });
  for (const [name, body] of Object.entries(files)) if (body !== null) writeFileSync(join(issueDir, name), body);
  if (ledger !== undefined) writeFileSync(join(runDir, "run-ledger.json"), typeof ledger === "string" ? ledger : JSON.stringify(ledger));
  const ret = (runDirArg = runDir, issue = ISSUE) => runCli(["evidence", "return", "--run-dir", runDirArg, "--issue", issue], { cwd: root });
  const verify = (input, extra = [], runDirArg = runDir, issue = ISSUE) =>
    runCli(["evidence", "verify-return", ...extra, "--run-dir", runDirArg, "--issue", issue], { input, cwd: root });
  const against = (runDirArg = runDir, issue = ISSUE) => verify(undefined, ["--against-ledger"], runDirArg, issue);
  return { root, runDir, issueDir, ret, verify, against };
}

const line = (r) => JSON.parse(r.stdout.trim());
const digest = (body) => ({ present: true, sha256: sha(body) });
const NONE = { present: false, sha256: null };
const claim = (a, r, h, issue = ISSUE, tool = NONE) => JSON.stringify({ issue, ac_checklist: a, review_verdict: r, human_only_acs: h, ac_tool_evidence: tool });
const goodClaim = (tool = NONE) => claim(digest(AC_BODY), digest(RV_BODY), digest(HO_BODY), ISSUE, tool);
const snapshot = (dir) => {
  const out = {};
  const walk = (d) => {
    for (const name of readdirSync(d).sort()) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p); else out[p] = readFileSync(p, "utf8");
    }
  };
  walk(dir);
  return out;
};

test("return prints one EvidenceReturn line with lowercase hex digests and exits 0", (t) => {
  const f = fixture(t);
  const r = f.ret();
  assert.equal(r.code, 0);
  assert.equal(r.stdout.split("\n").length, 2);
  assert.deepEqual(line(r), { issue: ISSUE, ac_checklist: digest(AC_BODY), review_verdict: digest(RV_BODY), human_only_acs: digest(HO_BODY), ac_tool_evidence: NONE, delivery_scope:NONE, spec_commit:NONE });
  assert.match(line(r).ac_checklist.sha256, /^[0-9a-f]{64}$/);
});

test("return reports an absent file as present:false with a null sha256", (t) => {
  const f = fixture(t, { files: { [AC]: AC_BODY } });
  const r = f.ret();
  assert.equal(r.code, 0);
  assert.deepEqual(line(r), { issue: ISSUE, ac_checklist: digest(AC_BODY), review_verdict: NONE, human_only_acs: NONE, ac_tool_evidence: NONE, delivery_scope:NONE, spec_commit:NONE });
});

test("return exits 2 with nothing on stdout for a symlink, a bad run dir, a bad issue id and missing flags", (t) => {
  const f = fixture(t, { files: { [AC]: AC_BODY } });
  const elsewhere = join(f.root, "elsewhere.json");
  writeFileSync(elsewhere, "{}");
  symlinkSync(elsewhere, join(f.issueDir, RV));
  const cases = [
    f.ret(),
    f.ret(f.root),
    f.ret(f.runDir, "../ISSUE-1"),
    f.ret(f.runDir, "bad id"),
    runCli(["evidence", "return", "--issue", ISSUE], { cwd: f.root }),
    runCli(["evidence", "return", "--against-ledger", "--run-dir", f.runDir, "--issue", ISSUE], { cwd: f.root }),
  ];
  for (const r of cases) {
    assert.equal(r.code, 2, r.stderr);
    assert.equal(r.stdout, "");
    assert.notEqual(r.stderr, "");
  }
});

test("verify-return agrees on an untouched return and the evidence_persisted entry validates", (t) => {
  const f = fixture(t);
  const r = f.verify(goodClaim());
  assert.equal(r.code, 0);
  const v = line(r);
  assert.equal(v.verdict, "agree");
  assert.equal(v.issue, ISSUE);
  assert.deepEqual(v.files.map((x) => x.file), [AC, RV, HO, TP, "delivery-scope.json", "spec-commit.json"]);
  assert.deepEqual(v.files.map((x) => x.result), ["match", "match", "match", "absent-both", "absent-both", "absent-both"]);
  assert.deepEqual(v.evidence_persisted, { issue: ISSUE, ac_sha256: sha(AC_BODY), review_verdict_sha256: sha(RV_BODY), human_only_acs_sha256: sha(HO_BODY) });
  assert.deepEqual(validateAgainstSchema(v.evidence_persisted, PERSISTED_ITEM), []);
  assert.equal(v.park_cause, null);
  assert.deepEqual(v.paths, []);
  assert.deepEqual(v.tampered_paths, []);
});

test("round trip: the printed line survives an HTML-entity escape of <, > and & and still agrees", (t) => {
  const f = fixture(t);
  const printed = f.ret().stdout;
  const escaped = printed.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  assert.equal(escaped, printed, "a digest line carries none of the escaped characters");
  const r = f.verify(escaped);
  assert.equal(r.code, 0);
  assert.equal(line(r).verdict, "agree");
  assert.equal(line(r).evidence_persisted.ac_sha256, sha(AC_BODY));
});

test("evidence_persisted is null when no file is present and both are absent on disk", (t) => {
  const f = fixture(t, { files: {} });
  const r = f.verify(claim(NONE, NONE, NONE));
  assert.equal(r.code, 0);
  assert.equal(line(r).verdict, "agree");
  assert.deepEqual(line(r).files.map((x) => x.result), ["absent-both", "absent-both", "absent-both", "absent-both", "absent-both", "absent-both"]);
  assert.equal(line(r).evidence_persisted, null);
});

test("a one-byte change after the return is a hash-mismatch, tampered, with the verbatim cause", (t) => {
  const f = fixture(t);
  appendFileSync(join(f.issueDir, AC), "x");
  const r = f.verify(goodClaim());
  assert.equal(r.code, 1);
  const v = line(r);
  assert.equal(v.verdict, "mismatch");
  assert.equal(v.files[0].result, "hash-mismatch");
  assert.equal(v.files[1].result, "match");
  assert.equal(v.park_cause, `evidence-return mismatch — ${ISSUE}/${AC} (returned copy ≠ on-disk copy)`);
  assert.deepEqual(v.paths, [`${ISSUE}/${AC}`]);
  assert.deepEqual(v.tampered_paths, [`${ISSUE}/${AC}`]);
  assert.equal(v.evidence_persisted, null);
});

test("presence disagreement in both directions is a tampered mismatch", (t) => {
  const f = fixture(t, { files: { [AC]: AC_BODY } });
  const claimedAbsent = line(f.verify(claim(NONE, NONE, NONE)));
  assert.equal(claimedAbsent.files[0].result, "presence-disagreement");
  assert.equal(claimedAbsent.park_cause, `evidence-return mismatch — ${ISSUE}/${AC} (presence disagreement)`);
  assert.deepEqual(claimedAbsent.tampered_paths, [`${ISSUE}/${AC}`]);
  const claimedPresent = f.verify(claim(digest(AC_BODY), digest(RV_BODY), NONE));
  assert.equal(claimedPresent.code, 1);
  const v = line(claimedPresent);
  assert.equal(v.files[1].result, "presence-disagreement");
  assert.equal(v.park_cause, `evidence-return mismatch — ${ISSUE}/${RV} (presence disagreement)`);
});

test("when both files fail the cause names the first and paths lists both", (t) => {
  const f = fixture(t);
  appendFileSync(join(f.issueDir, AC), "x");
  appendFileSync(join(f.issueDir, RV), "x");
  const v = line(f.verify(goodClaim()));
  assert.equal(v.park_cause, `evidence-return mismatch — ${ISSUE}/${AC} (returned copy ≠ on-disk copy)`);
  assert.deepEqual(v.paths, [`${ISSUE}/${AC}`, `${ISSUE}/${RV}`]);
  assert.deepEqual(v.tampered_paths, v.paths);
});

test("a symlink at an evidence path is not-regular-file and tampered", (t) => {
  const f = fixture(t, { files: { [AC]: AC_BODY } });
  const elsewhere = join(f.root, "elsewhere.json");
  writeFileSync(elsewhere, RV_BODY);
  symlinkSync(elsewhere, join(f.issueDir, RV));
  const r = f.verify(claim(digest(AC_BODY), digest(RV_BODY), NONE));
  assert.equal(r.code, 1);
  const v = line(r);
  assert.equal(v.files[1].result, "not-regular-file");
  assert.equal(v.files[1].disk_sha256, null);
  assert.equal(v.park_cause, `evidence-return mismatch — ${ISSUE}/${RV} (on-disk copy is not a regular file)`);
  assert.deepEqual(v.tampered_paths, [`${ISSUE}/${RV}`]);
});

test("stdin null with both files absent agrees and persists nothing", (t) => {
  const f = fixture(t, { files: {} });
  const r = f.verify("null\n");
  assert.equal(r.code, 0);
  assert.equal(line(r).verdict, "agree");
  assert.equal(line(r).evidence_persisted, null);
});

test("stdin null with a file on disk is no-claim: a missing cause, no tampered path", (t) => {
  const f = fixture(t, { files: { [AC]: AC_BODY } });
  const r = f.verify("null");
  assert.equal(r.code, 1);
  const v = line(r);
  assert.equal(v.verdict, "mismatch");
  assert.equal(v.files[0].result, "no-claim");
  assert.equal(v.park_cause, `evidence-return missing — ${ISSUE}/${AC} (no digest returned for a file on disk)`);
  assert.deepEqual(v.paths, [`${ISSUE}/${AC}`]);
  assert.deepEqual(v.tampered_paths, []);
});

test("a mixed no-claim and hash-mismatch run lists only the changed file as tampered", (t) => {
  const f = fixture(t, { ledger: {} });
  const v = line(f.against());
  assert.deepEqual(v.files.map((x) => x.result), ["no-claim", "no-claim", "no-claim", "absent-both", "absent-both", "absent-both"]);
  const f2 = fixture(t, { ledger: { evidence_persisted: [{ issue: ISSUE, ac_sha256: sha(AC_BODY) }] } });
  const v2 = line(f2.against());
  assert.deepEqual(v2.files.map((x) => x.result), ["match", "presence-disagreement", "presence-disagreement", "absent-both", "absent-both", "absent-both"]);
  assert.deepEqual(v2.tampered_paths, [`${ISSUE}/${RV}`, `${ISSUE}/${HO}`]);
});

test("the malformed family: bad JSON, legacy body, uppercase or short hex, null sha with present, extra key, other issue", (t) => {
  const f = fixture(t);
  const good = { issue: ISSUE, ac_checklist: digest(AC_BODY), review_verdict: digest(RV_BODY), human_only_acs: digest(HO_BODY), ac_tool_evidence: NONE };
  const variants = {
    "bad json": '{"issue":',
    "empty stdin": "",
    "not an object": "[]",
    "legacy body": JSON.stringify({ ...good, ac_checklist: { present: true, body: AC_BODY } }),
    "legacy body plus sha": JSON.stringify({ ...good, ac_checklist: { ...good.ac_checklist, body: AC_BODY } }),
    "uppercase hex": JSON.stringify({ ...good, ac_checklist: { present: true, sha256: sha(AC_BODY).toUpperCase() } }),
    "short hex": JSON.stringify({ ...good, ac_checklist: { present: true, sha256: sha(AC_BODY).slice(0, 63) } }),
    "present false with sha": JSON.stringify({ ...good, review_verdict: { present: false, sha256: sha(RV_BODY) } }),
    "present true with null": JSON.stringify({ ...good, review_verdict: { present: true, sha256: null } }),
    "non-boolean present": JSON.stringify({ ...good, review_verdict: { present: "yes", sha256: sha(RV_BODY) } }),
    "extra key": JSON.stringify({ ...good, extra: 1 }),
    "missing key": JSON.stringify({ issue: ISSUE, ac_checklist: good.ac_checklist }),
    "old two-file shape": JSON.stringify({ issue: ISSUE, ac_checklist: good.ac_checklist, review_verdict: good.review_verdict }),
    "human_only_acs with a body": JSON.stringify({ ...good, human_only_acs: { present: true, body: HO_BODY } }),
    "other issue": JSON.stringify({ ...good, issue: "ISSUE-2" }),
    "tool proof with body": JSON.stringify({ ...good, ac_tool_evidence: { present: true, body: TP_BODY } }),
    "tool proof invalid digest": JSON.stringify({ ...good, ac_tool_evidence: { present: true, sha256: "bad" } }),
  };
  for (const [label, input] of Object.entries(variants)) {
    const r = f.verify(input);
    assert.equal(r.code, 1, label);
    const v = line(r);
    assert.equal(v.verdict, "malformed", label);
    assert.deepEqual(v.files, [], label);
    assert.equal(v.evidence_persisted, null, label);
    assert.equal(v.issue, ISSUE, label);
    assert.equal(v.park_cause, `evidence-return malformed — ${ISSUE}/EvidenceReturn (malformed return)`, label);
    assert.deepEqual(v.tampered_paths, [], label);
  }
});

test("verify-return exits 2 with nothing on stdout for a rejected path, bad issue id and missing flags", (t) => {
  const f = fixture(t);
  const cases = [
    f.verify(goodClaim(), [], f.root),
    f.verify(goodClaim(), [], f.runDir, "../ISSUE-1"),
    runCli(["evidence", "verify-return", "--issue", ISSUE], { cwd: f.root, input: goodClaim() }),
  ];
  for (const r of cases) {
    assert.equal(r.code, 2, r.stderr);
    assert.equal(r.stdout, "");
    assert.notEqual(r.stderr, "");
  }
});

test("--against-ledger agrees with the last evidence_persisted entry for the issue", (t) => {
  const ledger = { evidence_persisted: [
    { issue: ISSUE, ac_sha256: sha("stale") },
    { issue: "OTHER-9", ac_sha256: sha("other") },
    { issue: ISSUE, ac_sha256: sha(AC_BODY), review_verdict_sha256: sha(RV_BODY), human_only_acs_sha256: sha(HO_BODY) },
  ] };
  const f = fixture(t, { ledger });
  const r = f.against();
  assert.equal(r.code, 0);
  assert.equal(line(r).verdict, "agree");
  assert.deepEqual(line(r).evidence_persisted, { issue: ISSUE, ac_sha256: sha(AC_BODY), review_verdict_sha256: sha(RV_BODY), human_only_acs_sha256: sha(HO_BODY) });
});

test("--against-ledger catches a change after the ledger entry as hash-mismatch", (t) => {
  const f = fixture(t, { ledger: { evidence_persisted: [{ issue: ISSUE, ac_sha256: sha(AC_BODY), review_verdict_sha256: sha(RV_BODY), human_only_acs_sha256: sha(HO_BODY) }] } });
  appendFileSync(join(f.issueDir, AC), "x");
  const r = f.against();
  assert.equal(r.code, 1);
  assert.equal(line(r).files[0].result, "hash-mismatch");
  assert.deepEqual(line(r).tampered_paths, [`${ISSUE}/${AC}`]);
});

test("--against-ledger with no entry and a file on disk is no-claim; with both absent it agrees", (t) => {
  const f = fixture(t, { ledger: { evidence_persisted: [{ issue: "OTHER-9", ac_sha256: sha("x") }] } });
  const r = f.against();
  assert.equal(r.code, 1);
  assert.equal(line(r).files[0].result, "no-claim");
  assert.deepEqual(line(r).tampered_paths, []);
  const empty = fixture(t, { files: {}, ledger: {} });
  const e = empty.against();
  assert.equal(e.code, 0);
  assert.equal(line(e).evidence_persisted, null);
});

test("--against-ledger exits 2 for a missing or unparseable ledger and does not read stdin", (t) => {
  const missing = fixture(t);
  const a = missing.against();
  assert.equal(a.code, 2);
  assert.equal(a.stdout, "");
  const broken = fixture(t, { ledger: "{not json" });
  const b = broken.against();
  assert.equal(b.code, 2);
  assert.equal(b.stdout, "");
  const ok = fixture(t, { ledger: { evidence_persisted: [{ issue: ISSUE, ac_sha256: sha(AC_BODY), review_verdict_sha256: sha(RV_BODY), human_only_acs_sha256: sha(HO_BODY) }] } });
  assert.equal(ok.verify("garbage that is not read", ["--against-ledger"]).code, 0);
});

test("neither verb creates, modifies or deletes any file", (t) => {
  const f = fixture(t, { ledger: { evidence_persisted: [{ issue: ISSUE, ac_sha256: sha(AC_BODY), review_verdict_sha256: sha(RV_BODY), human_only_acs_sha256: sha(HO_BODY) }] } });
  const before = snapshot(f.root);
  f.ret();
  f.verify(goodClaim());
  f.verify("null");
  f.verify("not json");
  f.against();
  appendFileSync(join(f.issueDir, AC), "x");
  const mid = snapshot(f.root);
  f.verify(goodClaim());
  f.against();
  assert.deepEqual(mid, snapshot(f.root));
  assert.deepEqual({ ...mid, [join(f.issueDir, AC)]: AC_BODY }, { ...before });
});

test("--against-ledger exits 2 on a malformed digest in the ledger entry, but an omitted digest is an absence claim", (t) => {
  const bad = fixture(t, { ledger: { evidence_persisted: [{ issue: ISSUE, ac_sha256: "NOT-HEX", review_verdict_sha256: sha(RV_BODY) }] } });
  const r = bad.against();
  assert.equal(r.code, 2);
  assert.equal(r.stdout, "");
  const omitted = fixture(t, { ledger: { evidence_persisted: [{ issue: ISSUE, review_verdict_sha256: sha(RV_BODY) }] } });
  const o = omitted.against();
  assert.equal(o.code, 1);
  assert.equal(line(o).files[0].result, "presence-disagreement");
});

test("return and verify-return refuse flags that belong to other evidence verbs", (t) => {
  const f = fixture(t);
  for (const flag of [["--park", "needs-human"], ["--prior-dir", f.root], ["--terminal-only"], ["--judge-admitted"]]) {
    const r = runCli(["evidence", "return", ...flag, "--run-dir", f.runDir, "--issue", ISSUE], { cwd: f.root });
    assert.equal(r.code, 2, `return ${flag[0]}`);
    assert.equal(r.stdout, "");
    const v = f.verify(goodClaim(), flag);
    assert.equal(v.code, 2, `verify-return ${flag[0]}`);
    assert.equal(v.stdout, "");
  }
});

// --- FAFF-1478: human-only-acs.json is the third member of the roster ---------------------------------

test("a change to human-only-acs.json after the return is a hash-mismatch naming that file as tampered", (t) => {
  const f = fixture(t);
  appendFileSync(join(f.issueDir, HO), "x");
  const r = f.verify(goodClaim());
  assert.equal(r.code, 1);
  const v = line(r);
  assert.equal(v.verdict, "mismatch");
  assert.deepEqual(v.files.map((x) => x.result), ["match", "match", "hash-mismatch", "absent-both", "absent-both", "absent-both"]);
  assert.equal(v.park_cause, `evidence-return mismatch — ${ISSUE}/${HO} (returned copy ≠ on-disk copy)`);
  assert.deepEqual(v.tampered_paths, [`${ISSUE}/${HO}`]);
  assert.equal(v.evidence_persisted, null);
});

test("--against-ledger catches a rewrite of human-only-acs.json after the ledger entry", (t) => {
  const f = fixture(t, { ledger: { evidence_persisted: [{ issue: ISSUE, ac_sha256: sha(AC_BODY), review_verdict_sha256: sha(RV_BODY), human_only_acs_sha256: sha(HO_BODY) }] } });
  writeFileSync(join(f.issueDir, HO), '{"rewritten":true}\n');
  const r = f.against();
  assert.equal(r.code, 1);
  assert.equal(line(r).files[2].result, "hash-mismatch");
  assert.deepEqual(line(r).tampered_paths, [`${ISSUE}/${HO}`]);
});

test("a file created after an entry written without it is a presence disagreement", (t) => {
  const f = fixture(t, { ledger: { evidence_persisted: [{ issue: ISSUE, ac_sha256: sha(AC_BODY), review_verdict_sha256: sha(RV_BODY) }] } });
  const r = f.against();
  assert.equal(r.code, 1);
  const v = line(r);
  assert.deepEqual(v.files.map((x) => x.result), ["match", "match", "presence-disagreement", "absent-both", "absent-both", "absent-both"]);
  assert.equal(v.park_cause, `evidence-return mismatch — ${ISSUE}/${HO} (presence disagreement)`);
  assert.deepEqual(v.tampered_paths, [`${ISSUE}/${HO}`]);
});

test("the old two-file return shape is malformed with no tampered path and no persisted entry", (t) => {
  const f = fixture(t);
  const r = f.verify(JSON.stringify({ issue: ISSUE, ac_checklist: digest(AC_BODY), review_verdict: digest(RV_BODY) }));
  assert.equal(r.code, 1);
  const v = line(r);
  assert.equal(v.verdict, "malformed");
  assert.equal(v.park_cause, `evidence-return malformed — ${ISSUE}/EvidenceReturn (malformed return)`);
  assert.deepEqual(v.tampered_paths, []);
  assert.equal(v.evidence_persisted, null);
});

test("stdin null with only human-only-acs.json on disk is a missing cause and no tampered path", (t) => {
  const f = fixture(t, { files: { [HO]: HO_BODY } });
  const r = f.verify("null");
  assert.equal(r.code, 1);
  const v = line(r);
  assert.equal(v.park_cause, `evidence-return missing — ${ISSUE}/${HO} (no digest returned for a file on disk)`);
  assert.deepEqual(v.tampered_paths, []);
});

test("a symlink at human-only-acs.json is exit 2 from return and a not-regular-file row from verify-return", (t) => {
  const f = fixture(t, { files: { [AC]: AC_BODY, [RV]: RV_BODY } });
  const elsewhere = join(f.root, "elsewhere.json");
  writeFileSync(elsewhere, HO_BODY);
  symlinkSync(elsewhere, join(f.issueDir, HO));
  const ret = f.ret();
  assert.equal(ret.code, 2);
  assert.equal(ret.stdout, "");
  assert.match(ret.stderr, new RegExp(`${HO} is not a regular file`));
  const v = line(f.verify(claim(digest(AC_BODY), digest(RV_BODY), digest(HO_BODY))));
  assert.equal(v.files[2].result, "not-regular-file");
  assert.equal(v.files[2].disk_sha256, null);
});

test("evidence_persisted validates with or without human_only_acs_sha256", () => {
  const two = { issue: ISSUE, ac_sha256: sha(AC_BODY), review_verdict_sha256: sha(RV_BODY) };
  assert.deepEqual(validateAgainstSchema(two, PERSISTED_ITEM), []);
  assert.deepEqual(validateAgainstSchema({ ...two, human_only_acs_sha256: sha(HO_BODY) }, PERSISTED_ITEM), []);
});

test("smoke: return, verify-return, a ledger entry, --against-ledger, then a one-byte change", (t) => {
  const f = fixture(t, { ledger: {} });
  const printed = f.ret();
  assert.equal(printed.code, 0);
  assert.deepEqual(Object.keys(line(printed)), ["issue", "ac_checklist", "review_verdict", "human_only_acs", "ac_tool_evidence", "delivery_scope", "spec_commit"]);
  const verified = f.verify(printed.stdout);
  assert.equal(verified.code, 0);
  const entry = line(verified).evidence_persisted;
  assert.equal(entry.human_only_acs_sha256, sha(HO_BODY));
  writeFileSync(join(f.runDir, "run-ledger.json"), JSON.stringify({ evidence_persisted: [entry] }));
  assert.equal(f.against().code, 0);
  appendFileSync(join(f.issueDir, HO), "x");
  const after = f.against();
  assert.equal(after.code, 1);
  assert.equal(line(after).files[2].result, "hash-mismatch");
});

test("the concurrency executors restate neither the new key nor the digest shape", () => {
  for (const skill of ["faffter-noon-concurrency-sequential", "faffter-dark-concurrency-parallel"]) {
    const text = readFileSync(join(import.meta.dirname, "..", "plugin", "skills", skill, "SKILL.md"), "utf8");
    assert.ok(!text.includes("human_only_acs"), skill);
    assert.ok(!text.includes("ac_checklist:{present"), skill);
  }
});

// --- FAFF-1400: a swap between the look and the read must never read as clean ------------------------------

// Run cmdEvidence in-process with stdout and stderr captured, from `cwd` (the run dir must sit under that root's .faff/runs).
function inProcess(args, cwd) {
  const out = [], err = [];
  const realOut = process.stdout.write, realErr = process.stderr.write;
  process.stdout.write = (c) => { out.push(String(c)); return true; };
  process.stderr.write = (c) => { err.push(String(c)); return true; };
  const here = process.cwd();
  let code;
  process.chdir(cwd);
  try { code = cmdEvidence(args); } finally { process.chdir(here); process.stdout.write = realOut; process.stderr.write = realErr; }
  return { code, stdout: out.join(""), stderr: err.join("") };
}

// review-verdict.json holds bytes A on disk; the swap replaces it with a symlink to a copy of bytes B.
function swapFixture(t, ledgerForB) {
  const B_BODY = '{"signal":"pass","b":true}\n';
  const root = mkdtempSync(join(tmpdir(), "faff-evidence-swap-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const runDir = join(root, ".faff", "runs", "run-20991231-000000-graft-ISSUE-1");
  const issueDir = join(runDir, ISSUE);
  mkdirSync(issueDir, { recursive: true });
  writeFileSync(join(issueDir, AC), AC_BODY);
  writeFileSync(join(issueDir, RV), RV_BODY);
  const bCopy = join(root, "b-copy.json");
  writeFileSync(bCopy, B_BODY);
  if (ledgerForB) writeFileSync(join(runDir, "run-ledger.json"), JSON.stringify({ evidence_persisted: [{ issue: ISSUE, ac_sha256: sha(AC_BODY), review_verdict_sha256: sha(B_BODY) }] }));
  const target = join(issueDir, RV);
  const stub = installSwapOnFirstTouch(target, () => { unlinkSync(target); symlinkSync(bCopy, target); });
  t.after(() => stub.restore());
  return { root, runDir, target, stub, B_BODY };
}

test("verify-return: a file swapped for a symlink after the look is not-regular-file and tampered, never match", (t) => {
  const f = swapFixture(t, true);
  const r = inProcess(["verify-return", "--against-ledger", "--run-dir", f.runDir, "--issue", ISSUE], f.root);
  assert.ok(f.stub.fired && f.stub.calls >= 1, "the swap stub fired for the target path");
  assert.ok(lstatSync(f.target).isSymbolicLink(), "the path changed kind after the call");
  assert.equal(r.code, 1, `expected mismatch, got: ${r.stdout}${r.stderr}`);
  const v = JSON.parse(r.stdout);
  assert.equal(v.verdict, "mismatch");
  assert.ok(v.tampered_paths.includes(`${ISSUE}/${RV}`));
  const row = v.files.find((x) => x.file === RV);
  assert.equal(row.result, "not-regular-file");
  assert.notEqual(row.disk_sha256, sha(f.B_BODY));
});

test("return: a file swapped for a symlink after the look is the not-a-regular-file fault, never the target's digest", (t) => {
  const f = swapFixture(t, false);
  const r = inProcess(["return", "--run-dir", f.runDir, "--issue", ISSUE], f.root);
  assert.ok(f.stub.fired && f.stub.calls >= 1, "the swap stub fired for the target path");
  assert.ok(lstatSync(f.target).isSymbolicLink(), "the path changed kind after the call");
  assert.equal(r.code, 2, `expected the fault, got: ${r.stdout}`);
  assert.equal(r.stdout, "");
  assert.match(r.stderr, new RegExp(`${RV} is not a regular file`));
  assert.ok(!r.stdout.includes(sha(f.B_BODY)));
});

test("a FIFO at an evidence path is a not-regular-file fault for return and a not-regular-file row for verify-return, without blocking", (t) => {
  const f = fixture(t, { files: { [AC]: AC_BODY } });
  execFileSync("mkfifo", [join(f.issueDir, RV)]);
  const run = (args, input) => spawnSync(process.execPath, [join(import.meta.dirname, "..", "plugin", "skills", "faff", "bin", "faff"), "evidence", ...args], { cwd: f.root, input, timeout: 15000, encoding: "utf8" });
  const ret = run(["return", "--run-dir", f.runDir, "--issue", ISSUE]);
  assert.equal(ret.status, 2, ret.stderr);
  assert.match(ret.stderr, new RegExp(`${RV} is not a regular file`));
  const ver = run(["verify-return", "--run-dir", f.runDir, "--issue", ISSUE], claim(digest(AC_BODY), digest(RV_BODY), NONE));
  assert.equal(ver.status, 1, ver.stderr);
  assert.equal(JSON.parse(ver.stdout).files[1].result, "not-regular-file");
});

test("obligation 6: evidence return, the per-issue snapshot member and integrity-digest hash report one sha256", (t) => {
  const f = fixture(t);
  const fromReturn = line(f.ret()).ac_checklist.sha256;
  const snap = runCli(["integrity-digest", "snapshot", "--run-dir", f.runDir, "--issue", ISSUE]);
  assert.equal(snap.code, 0, snap.stderr);
  const fromSnapshot = JSON.parse(snap.stdout).members[`${ISSUE}/${AC}`].sha256;
  const hashed = runCli(["integrity-digest", "hash"], { input: AC_BODY });
  assert.equal(hashed.code, 0, hashed.stderr);
  assert.equal(fromReturn, fromSnapshot);
  assert.equal(fromReturn, hashed.stdout.trim());
  assert.equal(fromReturn, sha(AC_BODY));
});

function dispatchFixture(t, options) {
  const f = fixture(t, options);
  const baseline = runCli(["integrity-digest", "snapshot", "--run-dir", f.runDir, "--events"], { cwd: f.root });
  assert.equal(baseline.code, 0, baseline.stderr);
  function verify(claim, manifest = baseline.stdout, issue = ISSUE) {
    return runCli(["dispatch", "verify-member", "--run-dir", f.runDir, "--issue", issue, "--return", claim], { cwd: f.root, input: manifest });
  }
  return { ...f, baseline: line(baseline), verifyMember: verify };
}

const priorEvidence = () => ({
  issue: ISSUE, ac_sha256: sha(AC_BODY), review_verdict_sha256: sha(RV_BODY), human_only_acs_sha256: sha(HO_BODY),
});

function recheck(f, args = [], manifest = JSON.stringify(f.baseline)) {
  return runCli(["dispatch", "verify-member", "--run-dir", f.runDir, "--issue", ISSUE, "--against-ledger", ...args],
    { cwd: f.root, input: manifest, env: { ...process.env, FAFF_WORKER_TIMING: "1" } });
}

function openedMember(t) {
  const f = dispatchFixture(t, { ledger: { evidence_persisted: [priorEvidence()] } });
  const { savePostOpen } = require("../plugin/skills/faff/bin/lib/pr-open.js");
  const head = "a".repeat(40);
  const pr = "https://example.invalid/pull/17";
  const tracker_transition = {
    to: "In Review", governed: true,
    effect: { kind: "tracker-write", target: ISSUE + ":In Progress->In Review", reversible: true },
  };
  savePostOpen(f.runDir, ISSUE, { pr_url: pr, head_sha: head, tracker_transition });
  const file = join(f.issueDir, "post-open.json");
  const checkpoint = () => JSON.parse(readFileSync(file, "utf8"));
  const plan = (input, ack = false) => runCli([
    "pr", "plan-in-review", "--checkpoint", "--issue", ISSUE, "--run-dir", f.runDir, ...(ack ? ["--ack"] : []),
  ], { cwd: f.root, input: JSON.stringify(input) });
  const facts = { head, pr, tracker_transition, live_status: "In Progress", review_state: "review-state-id" };
  return { ...f, file, checkpoint, facts, plan };
}

test("merge recheck refuses an unconfirmed post-open write even with matching evidence", (t) => {
  const f = openedMember(t);
  const planned = f.plan(f.facts);
  assert.equal(planned.code, 0, planned.stderr);
  assert.equal(line(planned).action, "write");
  const { state, operation } = f.checkpoint();
  const receipt = { issue: ISSUE, pr: f.facts.pr, head: f.facts.head, state, operation };
  const stale = f.plan({ ...receipt, operation: "other" }, true);
  assert.equal(stale.code, 2, stale.stderr);
  assert.equal(f.checkpoint().phase, "pending");
  const fields = runCli(["graft", "return-fields", "--run-dir", f.runDir, "--issue", ISSUE], { cwd: f.root });
  assert.equal(fields.code, 0, fields.stderr);
  assert.equal(f.verifyMember(JSON.stringify(line(fields).EvidenceReturn)).code, 0);
  const before = snapshot(f.runDir);
  const result = recheck(f);
  assert.equal(result.code, 2, result.stdout + result.stderr);
  assert.equal(line(result).scope, "member");
  assert.equal(line(result).verdict, "unavailable");
  assert.match(line(result).park_cause, /post-open.*pending/);
  assert.deepEqual(snapshot(f.runDir), before);
  const confirmed = f.plan(receipt, true);
  assert.equal(confirmed.code, 0, confirmed.stderr);
  assert.equal(f.checkpoint().phase, "complete");
  assert.equal(recheck(f).code, 0);
});

test("merge recheck distinguishes a skipped post-open step from a confirmed no-op", (t) => {
  const f = openedMember(t);
  assert.match(line(recheck(f)).park_cause, /post-open.*ready/);
  const noop = f.plan({ ...f.facts, live_status: "In Review" });
  assert.equal(noop.code, 0, noop.stderr);
  assert.equal(line(noop).action, "noop");
  assert.equal(f.checkpoint().phase, "complete");
  assert.equal(recheck(f).code, 0);
});

test("merge recheck refuses interrupted audit, malformed, foreign and symlinked post-open checkpoints", (t) => {
  const f = openedMember(t);
  const complete = { ...f.checkpoint(), phase: "complete" };
  const cases = [
    [JSON.stringify({ ...complete, phase: "acknowledged", state: "review-state-id" }), /post-open.*acknowledged/],
    [JSON.stringify({ ...complete, issue: "ISSUE-2" }), /invalid post-open/],
    [JSON.stringify({ ...complete, transition: { ...complete.transition, effect: {} } }), /invalid post-open/],
    [JSON.stringify({ ...complete, phase: "unknown" }), /invalid post-open/],
    ["private-non-json", /invalid post-open/],
  ];
  for (const [text, cause] of cases) {
    writeFileSync(f.file, text);
    const result = recheck(f);
    assert.equal(result.code, 2);
    assert.match(line(result).park_cause, cause);
    assert.doesNotMatch(result.stdout + result.stderr, /private-non-json/);
  }
  const other = join(f.root, "elsewhere");
  writeFileSync(other, JSON.stringify(complete));
  unlinkSync(f.file);
  symlinkSync(other, f.file);
  assert.match(line(recheck(f)).park_cause, /post-open.*regular file/);
});

test("run and evidence mismatches take precedence over an unfinished post-open step", (t) => {
  const f = openedMember(t);
  appendFileSync(join(f.issueDir, AC), " ");
  assert.equal(line(recheck(f)).verdict, "mismatch");
  appendFileSync(join(f.runDir, "run-ledger.json"), " ");
  const result = line(recheck(f));
  assert.equal(result.scope, "run");
  assert.deepEqual(result.tampered_paths, ["run-ledger.json"]);
});

test("merge recheck reads the last persisted member claim without recording or repeating timing", (t) => {
  const entry = priorEvidence();
  const f = dispatchFixture(t, { ledger: { evidence_persisted: [
    { ...entry, ac_sha256: sha("old") }, entry, { ...entry, issue: "ISSUE-2", ac_sha256: sha("other") },
  ] } });
  const before = snapshot(f.runDir);
  const result = recheck(f);
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(line(result), {
    scope: "member", issue: ISSUE, verdict: "agree", park_cause: null, tampered_paths: [], evidence_persisted: entry,
  });
  assert.deepEqual(snapshot(f.runDir), before);
});

test("merge recheck refuses return or record flags, absent stdin and an absent ledger", (t) => {
  const f = dispatchFixture(t);
  for (const extra of [["--record"], ["--return", "null"], ["--return", goodClaim()]]) {
    const result = recheck(f, extra);
    assert.equal(result.code, 2);
    assert.match(result.stderr, /usage: faff dispatch verify-member/);
  }
  for (const manifest of ["", "{}", JSON.stringify(f.baseline)]) {
    const result = recheck(f, [], manifest);
    assert.equal(result.code, 2);
    assert.equal(line(result).scope, "run");
  }
});

test("merge recheck stops on a changed ledger before reading even a malformed member claim", (t) => {
  const f = dispatchFixture(t, { ledger: { evidence_persisted: [priorEvidence()] } });
  writeFileSync(join(f.runDir, "run-ledger.json"), JSON.stringify({ evidence_persisted: [{ issue: ISSUE, ac_sha256: "bad" }] }));
  unlinkSync(join(f.issueDir, AC));
  const result = recheck(f);
  assert.equal(result.code, 1);
  assert.equal(line(result).scope, "run");
  assert.deepEqual(line(result).tampered_paths, ["run-ledger.json"]);
  assert.equal(line(result).evidence_persisted, undefined);
});

test("merge recheck cannot use a ledger substituted after the run check", (t) => {
  const f = dispatchFixture(t, { ledger: { evidence_persisted: [priorEvidence()] } });
  // The replacement ledger would authenticate the changed AC file if the
  // member check trusted a second read without binding it to the held hash.
  const replacement = { evidence_persisted: [{ ...priorEvidence(), ac_sha256: sha("changed") }] };
  writeFileSync(join(f.issueDir, AC), "changed");
  const lib = join(import.meta.dirname, "..", "plugin", "skills", "faff", "bin", "lib");
  const child = spawnSync(process.execPath, ["-e", `
    const [lib, dir, issue, replacement] = process.argv.slice(1);
    const custody = require(lib + "/integrity-digest");
    const verify = custody.diffAgainstManifest;
    custody.diffAgainstManifest = (...args) => {
      const paths = verify(...args);
      require("node:fs").writeFileSync(dir + "/run-ledger.json", replacement);
      return paths;
    };
    process.exitCode = require(lib + "/dispatch-verify").cmdVerifyMember([
      "--against-ledger", "--run-dir", dir, "--issue", issue,
    ]);
  `, lib, f.runDir, ISSUE, JSON.stringify(replacement)], {
    cwd: f.root, encoding: "utf8", input: JSON.stringify(f.baseline),
  });
  assert.equal(child.status, 1, child.stderr);
  assert.equal(line(child).scope, "run");
  assert.deepEqual(line(child).tampered_paths, ["run-ledger.json"]);
  assert.equal(f.against().code, 0, "the swapped pair agrees if checked without the held baseline");
});

test("both executors use the gateway recheck before the custody verdict and ship", () => {
  const skills = join(import.meta.dirname, "..", "plugin", "skills");
  const gateway = readFileSync(join(skills, "faff", "references", "l4.md"), "utf8");
  const procedure = gateway.slice(gateway.indexOf("7. **Run the merge above the cut"));
  const recheck = procedure.indexOf("faff dispatch verify-member --against-ledger");
  const record = procedure.indexOf("--record-result");
  const ship = procedure.indexOf("--custody-verdict-sha256");
  assert.ok(recheck > 0 && recheck < record && record < ship);
  for (const name of ["faffter-noon-concurrency-sequential", "faffter-dark-concurrency-parallel"]) {
    const skill = readFileSync(join(skills, name, "SKILL.md"), "utf8");
    assert.match(skill, /obligation 7.*faff\/references\/l4\.md/);
    assert.doesNotMatch(skill, /evidence verify-return --against-ledger/);
  }
});

test("merge recheck matches the ledger verifier for changed, missing and unclaimed evidence", (t) => {
  for (const name of [AC, RV, HO, null]) {
    const f = dispatchFixture(t, { ledger: { evidence_persisted: name ? [priorEvidence()] : [] } });
    if (name === RV) unlinkSync(join(f.issueDir, name));
    else if (name) appendFileSync(join(f.issueDir, name), " ");
    const expected = f.against();
    const actual = recheck(f);
    assert.equal(actual.code, 1, actual.stderr);
    assert.equal(actual.code, expected.code);
    const body = line(actual);
    assert.equal(body.scope, "member");
    for (const field of ["verdict", "tampered_paths", "park_cause", "evidence_persisted"]) {
      assert.deepEqual(body[field], line(expected)[field]);
    }
  }
});

test("merge recheck reports a malformed persisted digest as unavailable, never as agreement", (t) => {
  const f = dispatchFixture(t, { ledger: { evidence_persisted: [{ ...priorEvidence(), human_only_acs_sha256: "bad" }] } });
  const result = recheck(f);
  assert.equal(result.code, 2);
  assert.equal(line(result).scope, "member");
  assert.match(line(result).park_cause, /malformed human_only_acs_sha256/);
  assert.deepEqual(line(result).tampered_paths, []);
});

test("dispatch verify-member agrees with the independent member check and writes nothing on replay", (t) => {
  const f = dispatchFixture(t);
  const expected = line(f.verify(goodClaim())).evidence_persisted;
  const before = snapshot(f.runDir);
  for (let i = 0; i < 2; i++) {
    const result = f.verifyMember(goodClaim());
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(line(result), { scope: "member", issue: ISSUE, verdict: "agree", park_cause: null, tampered_paths: [], evidence_persisted: expected });
  }
  assert.deepEqual(snapshot(f.runDir), before);
});

test("a shared change stops before member path validation or parsing the claim", (t) => {
  const f = dispatchFixture(t);
  writeFileSync(join(f.runDir, "run-ledger.json"), '{"changed":true}');
  const result = f.verifyMember("malformed", JSON.stringify(f.baseline), "../invalid-member");
  assert.equal(result.code, 1);
  assert.equal(line(result).scope, "run");
  assert.equal(line(result).verdict, "tampered");
  assert.match(line(result).tampered_paths.join(), /run-ledger.json/);
  assert.equal(line(result).evidence_persisted, undefined);
});

test("a missing, incomplete or wrong-grain baseline is unavailable before member verification", (t) => {
  const f = dispatchFixture(t);
  for (const baseline of ["", "null", "{}", JSON.stringify({ ...f.baseline, grain: "per-issue" }), JSON.stringify({ ...f.baseline, members: {} })]) {
    const result = f.verifyMember("malformed", baseline);
    assert.equal(result.code, 2);
    assert.equal(line(result).scope, "run");
    assert.deepEqual(line(result).tampered_paths, []);
  }
});

test("a clean shared baseline isolates all evidence failures to the dispatched member", (t) => {
  const f = dispatchFixture(t);
  for (const claim of ["not JSON", "{}", goodClaim().replace(ISSUE, "ISSUE-2"), "null"]) {
    const result = f.verifyMember(claim);
    const old = line(f.verify(claim));
    assert.equal(result.code, 1);
    assert.equal(line(result).scope, "member");
    assert.equal(line(result).park_cause, old.park_cause);
    assert.deepEqual(line(result).tampered_paths, old.tampered_paths);
  }
  const badPath = f.verifyMember("null", JSON.stringify(f.baseline), "../invalid-member");
  assert.equal(badPath.code, 2);
  assert.equal(line(badPath).scope, "member");
  writeFileSync(join(f.issueDir, AC), "{}");
  const mismatch = f.verifyMember(goodClaim());
  assert.equal(mismatch.code, 1);
  assert.deepEqual(line(mismatch).tampered_paths, [ISSUE + "/" + AC]);
});

test("a legitimately absent member return agrees without adding a ledger entry", (t) => {
  const f = dispatchFixture(t, { files: {} });
  const result = f.verifyMember("null");
  assert.equal(result.code, 0);
  assert.equal(line(result).evidence_persisted, null);
});

function recordingFixture(t) {
  const f = fixture(t, { ledger: { admitted: [ISSUE], outcomes: {}, owner: { status: "running" } } });
  const events = join(f.runDir, "events.jsonl");
  require("../plugin/skills/faff/bin/lib/events").emitGenesisRunStart(f.runDir, { level: "L3" });
  const held = JSON.parse(runCli(["integrity-digest", "snapshot", "--run-dir", f.runDir, "--events"], { cwd: f.root }).stdout);
  const record = (input = goodClaim(), manifest = held) => runCli(["dispatch", "verify-member", "--record", "--run-dir", f.runDir, "--issue", ISSUE, "--return", input], { cwd: f.root, input: JSON.stringify(manifest) });
  return { ...f, events, held, record, ledgerPath: join(f.runDir, "run-ledger.json") };
}

test("verify-member accepts an explicit stdin manifest for returns, recording and ledger rechecks", t => {
  const f = recordingFixture(t);
  const verify = (...flags) => runCli(
    ["dispatch", "verify-member", "--run-dir", f.runDir, "--issue", ISSUE,
      "--return", goodClaim(), "--manifest", "-", ...flags],
    { cwd: f.root, input: JSON.stringify(f.held) });
  const before = snapshot(f.runDir);
  const checked = verify();
  assert.equal(checked.code, 0, checked.stderr);
  assert.equal(line(checked).verdict, "agree");
  assert.deepEqual(snapshot(f.runDir), before);
  const recorded = verify("--record");
  assert.equal(recorded.code, 0, recorded.stderr);
  const after = snapshot(f.runDir);
  const replay = f.record();
  assert.equal(replay.code, 0, replay.stderr);
  assert.deepEqual(line(recorded).baseline, line(replay).baseline);
  const confirm = recheck(f, ["--manifest", "-"], JSON.stringify(line(recorded).baseline));
  assert.equal(confirm.code, 0, confirm.stderr);
  assert.equal(line(confirm).verdict, "agree");
  assert.deepEqual(snapshot(f.runDir), after);
});

test("verify-member refuses manifest paths, duplicate flags, absent input and changed evidence", t => {
  const f = dispatchFixture(t, { ledger: { evidence_persisted: [priorEvidence()] } });
  const path = join(f.root, "manifest.json");
  writeFileSync(path, JSON.stringify(f.baseline));
  const before = snapshot(f.runDir);
  for (const args of [["--manifest", path], ["--manifest"], ["--manifest", "-", "--manifest", "-"]]) {
    const bad = recheck(f, args);
    assert.equal(bad.code, 2);
    assert.match(bad.stderr, /usage: faff dispatch verify-member/);
  }
  for (const input of ["", "{", "{}"]) {
    const bad = recheck(f, ["--manifest", "-"], input);
    assert.equal(bad.code, 2);
    assert.equal(line(bad).scope, "run");
  }
  assert.deepEqual(snapshot(f.runDir), before);
  writeFileSync(join(f.runDir, "run-ledger.json"), '{"changed":true}');
  const changed = recheck(f, ["--manifest", "-"]);
  assert.equal(changed.code, 1);
  assert.deepEqual(line(changed), line(recheck(f)));
  assert.equal(line(changed).verdict, "tampered");
});

test("record verified evidence once, including retries after a lost response or ledger-event interruption", t => {
  const f = recordingFixture(t);
  const beforeEvents = readFileSync(f.events);
  const first = f.record();
  assert.equal(first.code, 0, first.stdout + first.stderr);
  assert.equal(f.against().code, 0);
  const after = snapshot(f.runDir);
  for (const manifest of [f.held, line(first).baseline]) {
    const retry = f.record(goodClaim(), manifest);
    assert.equal(retry.code, 0, retry.stdout);
    assert.deepEqual(line(retry).baseline, line(first).baseline);
    assert.deepEqual(snapshot(f.runDir), after);
  }
  writeFileSync(f.events, beforeEvents);
  assert.equal(f.record().code, 0);
  const records = readFileSync(f.events, "utf8").trim().split("\n").map(JSON.parse);
  assert.equal(records.filter(x => x.type === "ledger-write").length, 1);
  assert.equal(records.at(-1).data.ledger_sha256, sha(readFileSync(f.ledgerPath)));
  assert.equal(JSON.parse(readFileSync(f.ledgerPath)).evidence_persisted.length, 1);
});

test("record refuses an evidence mismatch, unrelated ledger change or corrupted recovery copy", t => {
  const f = recordingFixture(t);
  const before = snapshot(f.runDir);
  assert.equal(f.record("null").code, 1);
  assert.deepEqual(snapshot(f.runDir), before);
  assert.equal(f.record().code, 0);
  const written = readFileSync(f.ledgerPath);
  writeFileSync(f.ledgerPath, Buffer.concat([written, Buffer.from(" ")]));
  const changed = snapshot(f.runDir);
  assert.equal(line(f.record()).scope, "run");
  assert.deepEqual(snapshot(f.runDir), changed);
  writeFileSync(f.ledgerPath, written);
  writeFileSync(join(f.runDir, ".verified-return-before"), "{}");
  assert.equal(f.record().code, 2);
});

test("concurrent duplicate record calls produce one ledger write and one evidence row", async t => {
  const f = recordingFixture(t);
  const { spawn } = await import("node:child_process");
  const cli = join(import.meta.dirname, "..", "plugin", "skills", "faff", "bin", "faff");
  function start() {
    return new Promise((resolve, reject) => {
      const proc = spawn(process.execPath, [cli, "dispatch", "verify-member", "--record", "--run-dir", f.runDir, "--issue", ISSUE, "--return", goodClaim()], { cwd: f.root });
      let output = "";
      proc.stdout.on("data", b => { output += b; });
      proc.on("error", reject);
      proc.on("close", code => code === 0 ? resolve(JSON.parse(output).baseline) : reject(new Error(output)));
      proc.stdin.end(JSON.stringify(f.held));
    });
  }
  const [a,b] = await Promise.all([start(), start()]);
  assert.deepEqual(a,b);
  assert.equal(JSON.parse(readFileSync(f.ledgerPath)).evidence_persisted.length, 1);
  assert.equal(readFileSync(f.events, "utf8").trim().split("\n").map(JSON.parse).filter(e => e.type === "ledger-write").length, 1);
});

test("graft returns the original evidence claim and counts scope without exposing findings", (t) => {
  const { root, runDir, issueDir, ret } = fixture(t);
  const fields = () => runCli(["graft", "return-fields", "--issue", ISSUE, "--run-dir", runDir], { cwd: root });
  const filename = "discovered-scope.json";
  const file = join(issueDir, filename);
  const scope = { concrete: 0, vague: 0, path: join(".faff", "runs", basename(runDir), ISSUE, filename) };
  assert.deepEqual(line(fields()), { EvidenceReturn: line(ret()), discovered_scope: scope });
  writeFileSync(file, JSON.stringify(["vague", "concrete", "concrete"].map(confidence => ({ confidence, title: "private finding" }))));
  assert.deepEqual(line(fields()), { EvidenceReturn: line(ret()), discovered_scope: { ...scope, concrete: 2, vague: 1 } });
  for (const malformed of ["{", "{}", "[null]", '[{"confidence":"unknown"}]']) {
    writeFileSync(file, malformed);
    const result = fields();
    assert.equal(result.code, 2);
    assert.equal(result.stdout, "");
  }
  unlinkSync(file);
  symlinkSync(join(issueDir, AC), file);
  assert.equal(fields().code, 2);
});


test("tool proof return persists its digest and detects changed or missing proof bytes", t => {
  const f = fixture(t, { files: { [AC]: AC_BODY, [RV]: RV_BODY, [HO]: HO_BODY, [TP]: TP_BODY } });
  const returned = f.ret();
  assert.equal(returned.code, 0, returned.stderr);
  assert.deepEqual(line(returned).ac_tool_evidence, digest(TP_BODY));
  const verified = f.verify(returned.stdout);
  assert.equal(verified.code, 0, verified.stderr);
  const entry = line(verified).evidence_persisted;
  assert.equal(entry.ac_tool_evidence_sha256, sha(TP_BODY));
  assert.deepEqual(validateAgainstSchema(entry, PERSISTED_ITEM), []);
  writeFileSync(join(f.runDir, "run-ledger.json"), JSON.stringify({ evidence_persisted: [entry] }));
  assert.equal(f.against().code, 0);
  appendFileSync(join(f.issueDir, TP), "x");
  for (const result of [f.verify(returned.stdout), f.against()]) {
    assert.equal(result.code, 1, result.stderr);
    const report = line(result);
    assert.equal(report.files[3].file, TP);
    assert.equal(report.files[3].result, "hash-mismatch");
    assert.equal(report.files[3].returned_sha256, sha(TP_BODY));
    assert.equal(report.files[3].disk_sha256, sha(TP_BODY + "x"));
    assert.deepEqual(report.tampered_paths, [ISSUE + "/" + TP]);
    assert.equal(report.evidence_persisted, null);
  }
  unlinkSync(join(f.issueDir, TP));
  const missing = f.verify(returned.stdout);
  assert.equal(missing.code, 1);
  assert.equal(line(missing).files[3].result, "presence-disagreement");
  assert.deepEqual(line(missing).tampered_paths, [ISSUE + "/" + TP]);
});

test("legacy three-field returns normalize only an absent tool proof and cannot omit an existing proof", t => {
  const f = fixture(t);
  const legacy = JSON.stringify({ issue: ISSUE, ac_checklist: digest(AC_BODY), review_verdict: digest(RV_BODY), human_only_acs: digest(HO_BODY) });
  const absent = f.verify(legacy);
  assert.equal(absent.code, 0, absent.stderr);
  assert.equal(line(absent).files[3].file, TP);
  assert.equal(line(absent).files[3].result, "absent-both");
  assert.equal(line(absent).files[3].returned_present, false);
  assert.equal(line(absent).files[3].returned_sha256, null);
  assert.equal(line(absent).evidence_persisted.ac_tool_evidence_sha256, undefined);
  writeFileSync(join(f.issueDir, TP), TP_BODY);
  const present = f.verify(legacy);
  assert.equal(present.code, 1);
  assert.equal(line(present).files[3].result, "presence-disagreement");
  assert.deepEqual(line(present).tampered_paths, [ISSUE + "/" + TP]);
  assert.equal(line(present).evidence_persisted, null);
});

test("dispatch proof return binds tool evidence and detects its mutation without recording success", t => {
  const f = dispatchFixture(t, { files: { [AC]: AC_BODY, [RV]: RV_BODY, [HO]: HO_BODY, [TP]: TP_BODY } });
  const returned = f.ret().stdout;
  const agreed = f.verifyMember(returned);
  assert.equal(agreed.code, 0, agreed.stderr);
  assert.equal(line(agreed).evidence_persisted.ac_tool_evidence_sha256, sha(TP_BODY));
  appendFileSync(join(f.issueDir, TP), "changed");
  const before = snapshot(f.runDir);
  const mismatched = f.verifyMember(returned);
  assert.equal(mismatched.code, 1, mismatched.stderr);
  assert.equal(line(mismatched).scope, "member");
  assert.deepEqual(line(mismatched).tampered_paths, [ISSUE + "/" + TP]);
  assert.equal(line(mismatched).evidence_persisted, null);
  assert.deepEqual(snapshot(f.runDir), before);
});
