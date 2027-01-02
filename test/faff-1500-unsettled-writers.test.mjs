// FAFF-1500: the commands that write a review verdict refuse a `pass` that leaves a defect finding without a
// settled outcome, judged on the findings as the rounds collate; and a build judge's OVERTURN settles its
// finding as `refuted`, in the writer and in the replay `faff pr open` checks the recorded pass against.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCli } from "./helpers/run-cli.mjs";

const require = createRequire(import.meta.url);
const { emitGenesisRunStart } = require("../plugin/skills/faff/bin/lib/events.js");
const { readReviewVerdict } = require("../plugin/skills/faff/bin/lib/merge-gate.js");
const { recordedPassSource } = require("../plugin/skills/faff/bin/lib/evidence.js");
const bje = require("../plugin/skills/faff/bin/lib/build-judge-evidence.js");

const ISSUE = "ISSUE-1";
const DIFF = "a".repeat(64);
const SECRET = "supersecretvalue-0123456789";
const finding = (title, location, extra = {}) => ({ title, location, action: "fix it", location_present: true, action_present: true, severity: "major", source: "standard", ...extra });
const MAJOR = finding("Leaks fd", "a.js:3");
const MINOR = finding("Unused import", "b.js:1", { severity: "minor" });
const pass = (...findings) => ({ signal: "pass", findings });

function fixture(t, config = "") {
  const root = mkdtempSync(join(tmpdir(), "faff-1500-writers-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  if (config) writeFileSync(join(root, ".faffrc.yaml"), config);
  const runDir = join(root, ".faff", "runs", "run-20991231-000000-graft-ISSUE-1");
  mkdirSync(runDir, { recursive: true });
  emitGenesisRunStart(runDir);
  const issueDir = join(runDir, ISSUE);
  const cli = (args, input) => runCli(args, { cwd: root, input: typeof input === "string" || input === undefined ? input : JSON.stringify(input) });
  const base = ["--run-dir", runDir, "--issue", ISSUE];
  return {
    root, runDir, issueDir, cli,
    verdictPath: join(issueDir, "review-verdict.json"),
    roundFiles: () => (existsSync(join(issueDir, "review-rounds")) ? readdirSync(join(issueDir, "review-rounds")).filter((n) => n.endsWith(".json")) : []),
    settle: (round, block) => cli(["graft", "settle-review", ...base, "--round", String(round)], block),
    record: (block, extra = []) => cli(["evidence", "record-review-round", ...extra, ...base], block),
    write: (extra = [], input = "") => cli(["evidence", "write", "review-verdict", ...extra, ...base], input),
    dialogue: (round, block, hash = DIFF) => cli(["build-review-round", "record", ...base, "--round", String(round), "--diff-hash", hash], block),
    verdict: () => JSON.parse(readFileSync(join(issueDir, "review-verdict.json"), "utf8")),
    publish: () => readReviewVerdict(runDir, ISSUE, { forPublication: true }),
    events: () => readFileSync(join(runDir, "events.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)),
  };
}

function writeRoundFile(f, n, signal, findings) {
  const dir = join(f.issueDir, "review-rounds");
  mkdirSync(dir, { recursive: true });
  const full = findings.map((x) => ({
    finding_id: "stored", carried_id: null, title: null, location: null, action: null, location_present: false, action_present: false,
    severity: null, source: null, model: null, disposition: null, refutation: null, disposition_rationale: null, ...x,
  }));
  writeFileSync(join(dir, `round-${n}.json`), JSON.stringify({ schema_version: 1, round: n, signal, adversarial_outcome: null, findings: full }));
}

// --- scenario 1: graft settle-review ------------------------------------------------------------------------------

test("settle-review refuses a pass that leaves a minor finding open, records nothing, and takes the settled verdict with the same round number", (t) => {
  const f = fixture(t);
  const refused = f.settle(1, pass({ ...MINOR, disposition: "open" }));
  assert.equal(refused.code, 1, refused.stderr);
  assert.match(refused.stderr, /^faff graft settle-review: refused: unsettled finding b\.js::unused import \(minor, "Unused import"\): settle it as fixed, refuted or accepted-risk before a pass is recorded$/m);
  assert.equal(refused.stdout, "", "no receipt on a refusal");
  assert.deepEqual(f.roundFiles(), []);
  assert.ok(!existsSync(f.verdictPath));
  const settled = f.settle(1, pass({ ...MINOR, disposition: "fixed" }));
  assert.equal(settled.code, 0, settled.stderr);
  assert.deepEqual(JSON.parse(settled.stdout), { signal: "pass", recorded_round: 1, terminal: true, rounds_total: 1, findings_count: 1, resolved_count: 1 });
  assert.deepEqual(f.roundFiles(), ["round-1.json"]);
  assert.equal(f.verdict().findings[0].disposition, "fixed");
});

test("settle-review names every unsettled finding, one refusal each, and treats a malformed input as before", (t) => {
  const f = fixture(t);
  const refused = f.settle(1, pass({ ...MAJOR, disposition: "open" }, { ...MINOR, disposition: null }, { ...MAJOR, title: "Fine", location: "c.js:1", disposition: "fixed" }));
  assert.equal(refused.code, 1);
  assert.equal((refused.stderr.match(/refused: unsettled finding /g) || []).length, 2);
  assert.match(refused.stderr, /a\.js::leaks fd/);
  assert.match(refused.stderr, /b\.js::unused import/);
  const malformed = f.settle(1, "not json");
  assert.equal(malformed.code, 1);
  assert.doesNotMatch(malformed.stderr, /unsettled finding/);
});

test("settle-review --help says to settle and resend the same round after a refusal, and to retry exits 2 and 3 unchanged", (t) => {
  const f = fixture(t);
  const help = f.cli(["graft", "settle-review", "--help"]);
  assert.equal(help.code, 0);
  const text = help.stdout.replace(/\s+/g, " ");
  assert.match(text, /A pass with an unsettled finding exits 1 and records nothing: settle each named finding and send the settled verdict with the same round number/);
  assert.match(text, /Retry exits 2 and 3 unchanged, with the same input and round/);
});

// --- scenario 2: the three other writers --------------------------------------------------------------------------

test("a pass with an open major finding is refused by the dialogue recorder, the terminal-only writer and the collating writer, and none of them writes anything", (t) => {
  const open = pass({ ...MAJOR, disposition: "open" });

  const dialogue = fixture(t);
  const d = dialogue.dialogue(1, open);
  assert.equal(d.code, 1, d.stderr);
  assert.match(d.stderr, /^faff build-review-round: unsettled finding a\.js::leaks fd \(major, "Leaks fd"\)/m);
  assert.ok(!existsSync(join(dialogue.issueDir, "build-review", "round-1.json")), "no dialogue round file");
  assert.deepEqual(dialogue.roundFiles(), []);
  assert.ok(!existsSync(dialogue.verdictPath));

  const terminal = fixture(t);
  const events = readFileSync(join(terminal.runDir, "events.jsonl"), "utf8");
  const tw = terminal.write(["--terminal-only"], JSON.stringify(open));
  assert.equal(tw.code, 1, tw.stderr);
  assert.match(tw.stderr, /^faff evidence write review-verdict: refused: unsettled finding a\.js::leaks fd /m);
  assert.ok(!existsSync(terminal.verdictPath));
  assert.equal(readFileSync(join(terminal.runDir, "events.jsonl"), "utf8"), events, "no evidence-terminal-only event either");

  const collating = fixture(t);
  writeRoundFile(collating, 1, "pass", [{ ...MAJOR, finding_id: "a.js::leaks fd", disposition: "open" }]);
  const cw = collating.write();
  assert.equal(cw.code, 1, cw.stderr);
  assert.match(cw.stderr, /^faff evidence write review-verdict: refused: unsettled finding a\.js::leaks fd /m);
  assert.ok(!existsSync(collating.verdictPath));
});

test("the dialogue recorder takes a settled pass, and the round it writes is the one the evidence recorder pins", (t) => {
  const f = fixture(t);
  const r = f.dialogue(1, pass({ ...MAJOR, disposition: "fixed" }));
  assert.equal(r.code, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).action, "pass");
  assert.deepEqual(f.roundFiles(), ["round-1.json"]);
  assert.equal(f.write().code, 0);
  assert.equal(f.verdict().findings[0].disposition, "fixed");
});

test("a refused dialogue pass leaves no round behind, so the settled resend with the same round number takes it", (t) => {
  const f = fixture(t);
  assert.equal(f.dialogue(1, pass({ ...MAJOR, disposition: "open" })).code, 1);
  const resend = f.dialogue(1, pass({ ...MAJOR, disposition: "refuted", refutation: "closed in finally" }));
  assert.equal(resend.code, 0, resend.stderr);
  assert.equal(f.write().code, 0);
  assert.equal(f.verdict().findings[0].disposition, "refuted");
});

test("the terminal-only writer and the collating writer take a settled pass, and an open observation never blocks", (t) => {
  const f = fixture(t);
  const w = f.write(["--terminal-only"], JSON.stringify(pass({ ...MAJOR, disposition: "accepted-risk" }, { title: "no findings", severity: "observation", location: null, action: null })));
  assert.equal(w.code, 0, w.stderr);
  const g = fixture(t);
  g.record(pass({ ...MINOR, disposition: "fixed" }, { title: "Nothing found", severity: "observation" }));
  assert.equal(g.write().code, 0);
});

// --- scenario 3: the collated view -----------------------------------------------------------------------------------

test("a finding raised as major and re-rated observation while still open in the pass round is refused by both round writers", (t) => {
  for (const settleRound of [false, true]) {
    const f = fixture(t);
    assert.equal(f.record({ signal: "fail", findings: [MAJOR] }).code, 0);
    const rerated = pass({ ...MAJOR, severity: "observation", carried_id: "P1", disposition: "open" });
    const r = settleRound ? f.settle(2, rerated) : f.record(rerated);
    assert.equal(r.code, 1, r.stderr);
    assert.match(r.stderr, /refused: unsettled finding a\.js::leaks fd \(major, "Leaks fd"\)/);
    assert.deepEqual(f.roundFiles(), ["round-1.json"], "no second round file");
  }
});

test("a finding the pass round settles, or no longer raises, does not block, and a fail round may carry open findings", (t) => {
  const f = fixture(t);
  assert.equal(f.record({ signal: "fail", findings: [MAJOR, MINOR] }).code, 0);
  assert.equal(f.record({ signal: "fail", findings: [{ ...MAJOR, carried_id: "P1", disposition: "open" }] }).code, 0);
  assert.equal(f.record(pass({ ...MAJOR, carried_id: "P1", disposition: "accepted-risk", disposition_rationale: "agreed" })).code, 0);
  assert.equal(f.write().code, 0);
  assert.deepEqual(f.verdict().findings.map((x) => x.disposition), ["accepted-risk", "fixed"]);
});

test("a pass finding with no severity and no outcome is refused and named as having no severity", (t) => {
  const f = fixture(t);
  const r = f.record({ signal: "pass", findings: [{ title: "Vague", location: "v.js:1", action: "x", location_present: true, action_present: true }] });
  assert.equal(r.code, 1, r.stderr);
  assert.match(r.stderr, /unsettled finding v\.js::vague \(no severity, "Vague"\)/);
});

test("--park still writes a verdict that carries open findings, and the refusals print no --json summary", (t) => {
  const f = fixture(t);
  assert.equal(f.record({ signal: "fail", findings: [MAJOR] }).code, 0);
  const park = f.write(["--park", "needs-human", "--json"]);
  assert.equal(park.code, 0, park.stderr);
  assert.equal(JSON.parse(park.stdout).resolved_count, 0);
  const g = fixture(t);
  writeRoundFile(g, 1, "pass", [{ ...MAJOR, finding_id: "a.js::leaks fd" }]);
  const refused = g.write(["--json"]);
  assert.equal(refused.code, 1);
  assert.equal(refused.stdout, "");
});

test("resolved_count counts fixed, refuted and accepted-risk findings", (t) => {
  const f = fixture(t);
  const r = f.settle(1, pass({ ...MAJOR, disposition: "fixed" }, { ...MINOR, disposition: "refuted", refutation: "dead import" }, finding("Slow query", "c.js:1", { severity: "minor", disposition: "accepted-risk" }), finding("Note", "d.js:1", { severity: "observation" })));
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), { signal: "pass", recorded_round: 1, terminal: true, rounds_total: 1, findings_count: 4, resolved_count: 3 });
});

// --- scenario 8: the build judge --------------------------------------------------------------------------------------

function judgeFiles(f, { ledger, admit }) {
  const judge = join(f.issueDir, "build-review", "judge");
  mkdirSync(judge, { recursive: true });
  if (ledger !== undefined) writeFileSync(join(judge, "ledger.json"), JSON.stringify(ledger));
  if (admit !== undefined) writeFileSync(join(judge, "admit-result.json"), JSON.stringify(admit));
  return judge;
}
const CRITICAL = finding("Leaks fd", "a.js:40", { severity: "critical" });
const overturned = (rationale = "the fd is closed in finally") => ({
  ledger: { order: ["f-01"], entries: { "f-01": { case_id: "f-01", finding_id: "a.js::leaks fd", resolution: "overturned", ruling: { finding_id: "a.js::leaks fd", outcome: "OVERTURN", rationale, product_gap_citation: "" } } } },
  admit: { admit: true, resolved: ["f-01"], unresolved: [] },
});

test("--judge-admitted collates the finding of a resolved OVERTURN case as refuted, with the ruling and the case reference", (t) => {
  const f = fixture(t);
  assert.equal(f.record({ signal: "needs-human", findings: [{ ...CRITICAL, disposition: "open" }] }).code, 0);
  judgeFiles(f, overturned());
  const w = f.write(["--judge-admitted"]);
  assert.equal(w.code, 0, w.stderr);
  const [only] = f.verdict().findings;
  assert.deepEqual([only.disposition, only.refutation, only.disposition_rationale], ["refuted", "the fd is closed in finally", "build judge OVERTURN, case f-01"]);
  assert.equal(readReviewVerdict(f.runDir, ISSUE), "pass");
  const status = f.cli(["review-acceptance", "status", "--run-dir", f.runDir, "--issue", ISSUE, "--json"]);
  assert.deepEqual(JSON.parse(status.stdout), { issue: ISSUE, signal: "pass", standing: true, blocking: [], record_command: null, text: `${ISSUE}: the review pass stands\n` });
});

test("an OVERTURN with no rationale stores a null refutation, and a finding no resolved case matches keeps its recorded outcome and blocks the pass", (t) => {
  const f = fixture(t);
  assert.equal(f.record({ signal: "needs-human", findings: [{ ...CRITICAL, disposition: "open" }, { ...MAJOR, location: "other.js:1", title: "Second", disposition: "open" }] }).code, 0);
  judgeFiles(f, overturned(""));
  const refused = f.write(["--judge-admitted"]);
  assert.equal(refused.code, 1, refused.stderr);
  assert.match(refused.stderr, /refused: unsettled finding other\.js::second /);
  assert.ok(!existsSync(f.verdictPath), "the unmatched finding keeps the pass from being written");
  const g = fixture(t);
  assert.equal(g.record({ signal: "needs-human", findings: [{ ...CRITICAL, disposition: "open" }] }).code, 0);
  judgeFiles(g, overturned(""));
  assert.equal(g.write(["--judge-admitted"]).code, 0);
  assert.equal(g.verdict().findings[0].refutation, null);
});

for (const [label, ruling] of [["has no ruling at all", undefined], ["has a ruling with no string outcome", { finding_id: "a.js::leaks fd", rationale: "the fd is closed in finally" }]]) {
  test(`a resolved judge case that ${label} overturns nothing, so --judge-admitted keeps the finding open and refuses the pass`, (t) => {
    const f = fixture(t);
    assert.equal(f.record({ signal: "needs-human", findings: [{ ...CRITICAL, disposition: "open" }] }).code, 0);
    const { ledger, admit } = overturned();
    ledger.entries["f-01"].ruling = ruling;
    judgeFiles(f, { ledger, admit });
    const refused = f.write(["--judge-admitted"]);
    assert.equal(refused.code, 1, refused.stderr);
    assert.match(refused.stderr, /refused: unsettled finding a\.js::leaks fd /);
    assert.ok(!existsSync(f.verdictPath), "no pass is written");
  });
}

test("--judge-admitted refuses without the judge's ledger when a case was resolved, and writes the pass when none was", (t) => {
  const f = fixture(t);
  assert.equal(f.record({ signal: "needs-human", findings: [{ ...MINOR, disposition: "fixed" }] }).code, 0);
  judgeFiles(f, { admit: { admit: true, resolved: ["f-01"] } });
  const refused = f.write(["--judge-admitted"]);
  assert.equal(refused.code, 1);
  assert.match(refused.stderr, /build-review\/judge\/ledger\.json is missing or unreadable/);
  judgeFiles(f, { admit: { admit: true, resolved: [] } });
  assert.equal(f.write(["--judge-admitted"]).code, 0);
});

test("the replay faff pr open checks a recorded pass against reproduces a judge-admitted pass that stands", (t) => {
  const f = fixture(t);
  assert.equal(f.record({ signal: "needs-human", findings: [{ ...CRITICAL, disposition: "open" }] }).code, 0);
  judgeFiles(f, overturned());
  assert.equal(f.write(["--judge-admitted"]).code, 0);
  assert.deepEqual(recordedPassSource(f.issueDir, f.verdict()), { judgeAdmitted: true });
  assert.equal(f.publish(), "pass");
});

test("publication still applies the standing rule to a verified judge admission", (t) => {
  const f = fixture(t);
  assert.equal(f.record({ signal: "needs-human", findings: [{ ...CRITICAL, disposition: "open" }, { ...MAJOR, location: "k.js:2", title: "Kept risk", disposition: "accepted-risk" }] }).code, 0);
  judgeFiles(f, overturned());
  assert.equal(f.write(["--judge-admitted"]).code, 0);
  assert.equal(f.publish(), "needs-human", "a serious accepted risk with no acceptance holds a judge-admitted pass too");
  assert.equal(readReviewVerdict(f.runDir, ISSUE), "needs-human");
});

test("a judge-admitted pass written before the change does not stand, reads missing at publication, and is rewritten by running the writer again", (t) => {
  const f = fixture(t);
  assert.equal(f.record({ signal: "needs-human", findings: [{ ...CRITICAL, disposition: "open" }] }).code, 0);
  judgeFiles(f, overturned());
  assert.equal(f.write(["--judge-admitted"]).code, 0);
  const old = f.verdict();
  old.findings[0] = { ...old.findings[0], disposition: "open", refutation: null, disposition_rationale: null };
  writeFileSync(f.verdictPath, JSON.stringify(old, null, 2) + "\n");
  assert.equal(readReviewVerdict(f.runDir, ISSUE), "needs-human", "the old verdict leaves the overturned finding open");
  assert.equal(f.publish(), "missing", "the replay no longer reproduces it");
  assert.equal(f.write(["--judge-admitted"]).code, 0);
  assert.equal(f.verdict().findings[0].disposition, "refuted");
  assert.equal(f.publish(), "pass");
  rmSync(join(f.issueDir, "build-review"), { recursive: true });
  writeFileSync(f.verdictPath, JSON.stringify(old, null, 2) + "\n");
  const refused = f.write(["--judge-admitted"]);
  assert.equal(refused.code, 1, "without the judge's files the writer refuses");
  assert.equal(readFileSync(f.verdictPath, "utf8"), JSON.stringify(old, null, 2) + "\n", "and the old verdict stays as it was");
});

// --- the build judge redacts what it stores ---------------------------------------------------------------------

const PAD = "this is filler text well past the forty non-whitespace character floor every single time. ";
const RECON = `requirements_invariants: ${PAD}\nexisting_behaviour: ${PAD}\nvalid_solution_properties: ${PAD}\nundeterminable_facts: ${PAD}`;
const judgeDeps = (rationale) => ({
  runReviewCall: (args) => (args.some((a) => String(a).includes("adjudicate-build-phase1-reconstruct.md"))
    ? { code: 0, stdout: RECON, stderr: "" }
    : { code: 0, stdout: "```faff-contract:build-judge-verdict\n" + JSON.stringify({ finding_id: "a.js::leaks fd", outcome: "OVERTURN", rationale, product_gap_citation: "" }) + "\n```", stderr: "" }),
  judgeDispatchDisposition: async (exit) => (exit === 0 ? "ruling" : "park"),
  resolveAdversarialBackends: () => ({ chain: [{ provider: "openai", model: "m", host: "http://h" }] }),
  resolveBuildJudgeClock: () => ({ deadline: 300, timeout: 90 }),
  resolveBuildJudgeRetryLimit: () => 2,
  resolveBuildJudgeCallBudget: () => 540,
  secrets: [SECRET],
});

test("the build judge redacts each ruling before it stores it, so the writer and the replay copy the same bytes", async (t) => {
  const f = fixture(t, `andon:\n  token: ${SECRET}\n`);
  const br = join(f.issueDir, "build-review");
  mkdirSync(br, { recursive: true });
  writeFileSync(join(br, "round-1.json"), JSON.stringify({ signal: "needs-human", findings: [{ finding_id: "a.js::leaks fd", severity: "critical", location: "a.js:40", title: "Leaks fd" }], author_replies: [] }));
  writeFileSync(join(f.root, "diff.txt"), "diff --git a/a.js b/a.js\n@@ -1,1 +1,1 @@\n-old\n+new\n");
  assert.equal(f.record({ signal: "needs-human", findings: [{ ...CRITICAL, disposition: "open" }] }).code, 0);
  const code = await Promise.resolve(bje.cmdAssemble({ "--dir": br, "--issue": ISSUE, "--diff": join(f.root, "diff.txt") }, judgeDeps(`closed in finally; token ${SECRET}`)));
  assert.equal(code, 0);
  const judge = join(br, "judge");
  for (const file of ["ledger.json", "ruling-f-01.json"]) assert.ok(!readFileSync(join(judge, file), "utf8").includes(SECRET), file);
  assert.match(readFileSync(join(judge, "ruling-f-01.json"), "utf8"), /closed in finally; token \[REDACTED\]/);
  const admitted = bje.cmdAdmit({ "--level": "L3", "--dir": br, "--run-dir": f.runDir });
  assert.equal(admitted, 0);
  assert.equal(f.write(["--judge-admitted"]).code, 0);
  const text = readFileSync(f.verdictPath, "utf8");
  assert.ok(!text.includes(SECRET));
  assert.equal(f.verdict().findings[0].refutation, "closed in finally; token [REDACTED]");
  assert.equal(f.publish(), "pass", "the replay, which holds no secret values, reproduces the stored pass");
});

test("a ruling stored with a configured secret value still in it leaves the replay unable to reproduce the pass, and the verdict never holds the value", (t) => {
  const f = fixture(t, `andon:\n  token: ${SECRET}\n`);
  assert.equal(f.record({ signal: "needs-human", findings: [{ ...CRITICAL, disposition: "open" }] }).code, 0);
  judgeFiles(f, overturned(`stored before redaction: ${SECRET}`));
  assert.equal(f.write(["--judge-admitted"]).code, 0);
  assert.ok(!readFileSync(f.verdictPath, "utf8").includes(SECRET));
  assert.equal(f.publish(), "missing");
});
