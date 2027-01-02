// FAFF-1500: the merge decision reads the review verdict through one reader, so a pass that does not stand
// (an unsettled defect finding, or a major or critical accepted risk with no acceptance recorded for these exact
// bytes) is refused by every caller: the CI check on a committed anchor, `faff merge-gate --pr`, `faff merge-gate --local`,
// `faff pr open` and the already-merged re-check, with one blocker line per finding.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { spawnSync } from "node:child_process";
import { faffBin, runCli } from "./helpers/run-cli.mjs";
import { ptyAvailable, runInTerminal } from "./helpers/pty-run.mjs";
import { exampleObject } from "./helpers/evidence-anchor-fixtures.mjs";
import { installStubGh } from "./helpers/stub-gh.mjs";

const require = createRequire(import.meta.url);
const { appendEventRecord, emitGenesisRunStart } = require("../plugin/skills/faff/bin/lib/events.js");
const { alreadyMergedReconcile, readReviewState, readReviewStanding, readReviewVerdict } = require("../plugin/skills/faff/bin/lib/merge-gate-floor.js");
const { reconstructProjection } = require("../plugin/skills/faff/bin/lib/bundle-recover.js");
const { correctiveIntegrityDirs } = require("../plugin/skills/faff/bin/lib/corrective-integrity.js");

const ISSUE = "ISSUE-1";
const NEEDS_TERMINAL = { skip: ptyAvailable() ? false : "no pseudo-terminal: Python's pty module is not available" };
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const finding = (title, location, extra = {}) => ({ title, location, action: "fix it", location_present: true, action_present: true, severity: "major", source: "adversarial", ...extra });
const RISK = finding("Missing null check", "src/a.js:3", { disposition: "accepted-risk", disposition_rationale: "the caller never passes null" });
const RISK_ID = "src/a.js::missing null check";
const VERIFIED = JSON.stringify({ schema_version: 1, all_verified: true, criteria: [{ ac: "The command exits 0 on a valid input", verified: "test/example.test.mjs::exits-0 passing", passed: true }] });

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "faff-1500-floor-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  spawnSync("git", ["init", "-q", root]);
  spawnSync("git", ["-C", root, "config", "user.name", "Ada Lovelace"]);
  spawnSync("git", ["-C", root, "config", "user.email", "ada@example.com"]);
  const runName = "run-20991231-000000-graft-ISSUE-1";
  const runDir = join(root, ".faff", "runs", runName);
  mkdirSync(runDir, { recursive: true });
  emitGenesisRunStart(runDir);
  const issueDir = join(runDir, ISSUE);
  mkdirSync(issueDir, { recursive: true });
  writeFileSync(join(issueDir, "ac-checklist.json"), VERIFIED);
  const cli = (args, input) => runCli(args, { cwd: root, input });
  const base = ["--run-dir", runDir, "--issue", ISSUE];
  const verdictPath = join(issueDir, "review-verdict.json");
  const f = {
    root, runName, runDir, issueDir, cli, verdictPath,
    round: (signal, findings) => assert.equal(cli(["evidence", "record-review-round", ...base], JSON.stringify({ signal, findings })).code, 0),
    collate: (...flags) => { const w = cli(["evidence", "write", "review-verdict", ...flags, ...base]); assert.equal(w.code, 0, w.stderr); },
    pass(findings) { f.round("pass", findings); f.collate(); },
    // A pass written by hand in the anchored shape, as a builder could write one: one terminal round, no round files behind it.
    handWritten(findings) {
      const [example] = exampleObject("review-verdict-anchored").findings;
      const doc = {
        schema_version: 1, signal: "pass", rounds_total: 1, round_history: "terminal-only",
        findings: findings.map((x) => {
          const merged = { ...example, ...x, first_round: 1, last_round: 1 };
          return { ...merged, occurrences: [{ round: 1, title: merged.title, location: merged.location, severity: merged.severity, disposition: merged.disposition }] };
        }),
      };
      writeFileSync(verdictPath, JSON.stringify(doc, null, 2) + "\n");
    },
    read: (options) => readReviewVerdict(runDir, ISSUE, options),
    state: (options) => readReviewState(runDir, ISSUE, options),
    anchor() {
      const dest = join(root, "anchors", runName, ISSUE);
      const r = cli(["events", "anchor", "--run-dir", runDir, "--issue", ISSUE, "--dest", dest]);
      assert.equal(r.code, 0, r.stderr + r.stdout);
      return dest;
    },
    grade(anchor) {
      const r = cli(["governance-check", "--anchor-dir", anchor, "--json"]);
      const out = JSON.parse(r.stdout);
      return { code: r.code, pass: out.pass, reasons: out.reasons, floor: out.runs[0].legs.merge_floor };
    },
    // An acceptance written the way `record` writes it, without a terminal, so the readers can be driven anywhere.
    accept(ids, overrides = {}) {
      const bytes = readFileSync(verdictPath);
      const verdict = JSON.parse(bytes);
      const accepted = ids.map((id) => { const x = verdict.findings.find((y) => y.finding_id === id); return { finding_id: id, severity: x.severity, title: x.title }; });
      const doc = {
        schema_version: 1, faff_version: "0.0.0", issue: ISSUE, decision: "accept-risk", subject: { kind: "review-verdict", sha256: sha256(bytes) }, accepted,
        threshold: ["critical", "major"], decided_by: "Ada Lovelace <ada@example.com>", role: "operator", authentication: "self-declared",
        reason: "Ada accepts it", decision_ref: null, recorded_at: new Date().toISOString(), ...overrides,
      };
      const file = join(issueDir, "review-acceptance.json");
      writeFileSync(file, JSON.stringify(doc, null, 2) + "\n");
      appendEventRecord(runDir, basename(runDir), { phase: "build", type: "review-acceptance-stamp", issue: ISSUE, data: { issue: ISSUE, sha256: sha256(readFileSync(file)) } });
      return file;
    },
  };
  return f;
}

// --- the reader ------------------------------------------------------------------------------------------------------

test("the reader returns pass only for a pass that stands, in both modes, and needs-human otherwise", (t) => {
  const f = fixture(t);
  f.pass([RISK]);
  for (const options of [undefined, { forPublication: true }]) {
    assert.equal(f.read(options), "needs-human", "a major accepted risk with no acceptance");
  }
  f.accept([RISK_ID]);
  for (const options of [undefined, { forPublication: true }]) {
    assert.equal(f.read(options), "pass", "once an acceptance covers it");
  }
  assert.equal(f.state().standing.standing, true);
  assert.deepEqual(f.state().lines, []);
});

test("the reader keeps its other return values and its two-argument call", (t) => {
  const f = fixture(t);
  assert.equal(readReviewVerdict(f.runDir, ISSUE), "missing");
  writeFileSync(f.verdictPath, JSON.stringify({ signal: "fail", findings: [] }));
  assert.equal(f.read(), "fail");
  writeFileSync(f.verdictPath, JSON.stringify({ signal: "unavailable", findings: [] }));
  assert.equal(f.read(), "unavailable");
  writeFileSync(f.verdictPath, JSON.stringify({ signal: "needs-human", findings: [] }));
  assert.equal(f.read(), "needs-human");
  writeFileSync(f.verdictPath, "null");
  assert.equal(f.read(), "missing");
  assert.equal(f.state().standing, null);
  assert.equal(readReviewStanding(f.runDir, ISSUE), null);
});

test("an unsettled defect finding in a hand-written pass reads needs-human with a line naming it, and publication refuses the pass first as unrecorded", (t) => {
  const f = fixture(t);
  f.handWritten([{ finding_id: "src/a.js::missing null check", severity: "major", disposition: null }]);
  assert.equal(f.read(), "needs-human");
  assert.equal(f.read({ forPublication: true }), "unrecorded");
  assert.deepEqual(f.state({ forPublication: true }).lines, []);
  assert.deepEqual(f.state().lines, ["review finding src/a.js: :missing null check (major): no settled outcome"]);
});

test("publication names the blocking finding of a recorded pass an older writer wrote with a defect finding still open, instead of reading missing", (t) => {
  const f = fixture(t);
  f.pass([finding("Leaks fd", "a.js:3", { disposition: "fixed" })]);
  const roundFile = join(f.issueDir, "review-rounds", "round-1.json");
  const round = JSON.parse(readFileSync(roundFile, "utf8"));
  round.findings[0].disposition = "open";
  writeFileSync(roundFile, JSON.stringify(round, null, 2) + "\n");
  const verdict = JSON.parse(readFileSync(f.verdictPath, "utf8"));
  verdict.findings[0].disposition = "open";
  verdict.findings[0].occurrences[0].disposition = "open";
  writeFileSync(f.verdictPath, JSON.stringify(verdict, null, 2) + "\n");
  assert.equal(f.read({ forPublication: true }), "needs-human", "the replay reproduces the stored pass, so the rule names what blocks it");
  assert.deepEqual(f.state({ forPublication: true }).lines, ["review finding a.js: :leaks fd (major): no settled outcome"]);
});

test("an acceptance for another version of the verdict, or one the latest stamp does not hash, does not count", (t) => {
  const f = fixture(t);
  f.pass([RISK]);
  const file = f.accept([RISK_ID]);
  assert.equal(f.read(), "pass");
  const text = readFileSync(file, "utf8");
  writeFileSync(file, text.replace("Ada accepts it", "Someone else accepts it"));
  assert.equal(f.read(), "needs-human", "an edited acceptance has no stamp");
  assert.deepEqual(f.state().standing.blocking.map((b) => b.reason), ["needs-acceptance"]);
  writeFileSync(file, text);
  assert.equal(f.read(), "pass");
  f.round("pass", [{ ...RISK, carried_id: "P1" }]);
  f.collate();
  assert.deepEqual(f.state().standing.blocking.map((b) => b.reason), ["stale-acceptance"], "a re-collated verdict makes it stale");
  assert.match(f.state().lines[0], /^review finding src\/a\.js: :missing null check \(major\): accepted risk whose acceptance was recorded for a different version of the verdict$/);
});

test("an acceptance for one finding does not cover another, and a minor accepted risk needs none", (t) => {
  const f = fixture(t);
  f.pass([RISK, finding("Second risk", "src/b.js:1", { severity: "critical", disposition: "accepted-risk" }), finding("Minor note", "src/c.js:1", { severity: "minor", disposition: "accepted-risk" })]);
  f.accept([RISK_ID]);
  assert.deepEqual(f.state().standing.blocking.map((b) => [b.finding_id, b.reason]), [["src/b.js::second risk", "needs-acceptance"]]);
  assert.equal(f.read(), "needs-human");
});

test("a finding that breaks the rule shows up as one sanitised line each, with no control character and no workflow command", (t) => {
  const f = fixture(t);
  f.handWritten([
    { finding_id: "::error::x\u001b[2Jinjected\nline", title: "Evil", severity: "major", disposition: "open" },
    { finding_id: null, title: "No id here\u0007", severity: null, disposition: "accepted-risk" },
  ]);
  const { lines } = f.state();
  assert.equal(lines.length, 2);
  for (const line of lines) assert.ok(!/[\u0000-\u001f\u007f-\u009f]/.test(line) && !line.includes("::"), JSON.stringify(line));
  assert.equal(lines[0], "review finding : :error: :x [2Jinjected line (major): no settled outcome");
  assert.equal(lines[1], "review finding (no id) No id here  (no severity): accepted risk with no acceptance by someone other than the builder");
});

// --- the CI check on a committed anchor -----------------------------------------------------------------------------

test("an anchored pass with a major finding whose outcome is null fails the merge floor, naming the finding as having no settled outcome", (t) => {
  const f = fixture(t);
  f.handWritten([{ finding_id: "src/a.js::missing null check", severity: "major", disposition: null }]);
  const graded = f.grade(f.anchor());
  assert.equal(graded.code, 1);
  assert.equal(graded.floor.pass, false);
  assert.match(graded.reasons.join("\n"), /review-verdict needs-human; review finding src\/a\.js: :missing null check \(major\): no settled outcome/);
});

test("an anchored pass whose only finding is a major accepted risk with no acceptance fails, naming the missing acceptance", (t) => {
  const f = fixture(t);
  f.pass([RISK]);
  const graded = f.grade(f.anchor());
  assert.equal(graded.floor.pass, false);
  assert.match(graded.reasons.join("\n"), /review finding src\/a\.js: :missing null check \(major\): accepted risk with no acceptance by someone other than the builder/);
});

test("an anchored pass whose only finding is a minor accepted risk passes the merge floor", (t) => {
  const f = fixture(t);
  f.pass([finding("Small risk", "src/a.js:9", { severity: "minor", disposition: "accepted-risk", disposition_rationale: "tiny" })]);
  const graded = f.grade(f.anchor());
  assert.equal(graded.floor.pass, true, JSON.stringify(graded.reasons));
  assert.equal(graded.pass, true);
});

test("the anchor leg resolves the anchored issue for the stamp match, and the mint copies the acceptance", (t) => {
  const f = fixture(t);
  f.pass([RISK]);
  f.accept([RISK_ID]);
  const dest = f.anchor();
  assert.ok(existsSync(join(dest, "review-acceptance.json")), "the mint carries the acceptance");
  const graded = f.grade(dest);
  assert.equal(graded.floor.pass, true, JSON.stringify(graded.reasons));
  const validated = f.cli(["evidence", "validate", dest, "--require-evidence-schema"]);
  assert.equal(validated.code, 0, validated.stdout + validated.stderr);
  assert.equal(readReviewVerdict(dest, ".", { stampIssue: ISSUE }), "pass");
  assert.equal(readReviewVerdict(dest, "."), "needs-human", "read without the anchored issue, the stamp names an issue the reader was not given");
});

test("integration smoke test: record from a terminal, anchor, grade the anchor; an edited copy of the acceptance fails", NEEDS_TERMINAL, (t) => {
  const f = fixture(t);
  f.pass([RISK]);
  const status = (extra = []) => JSON.parse(f.cli(["review-acceptance", "status", "--run-dir", f.runDir, "--issue", ISSUE, "--json", ...extra]).stdout);
  const before = status();
  assert.equal(before.standing, false);
  assert.deepEqual(before.blocking.map((b) => b.reason), ["needs-acceptance"]);
  const recorded = runInTerminal([process.execPath, faffBin, "review-acceptance", "record", "--run-dir", f.runDir, "--issue", ISSUE, "--finding", before.blocking[0].finding_id, "--reason", "Ada accepts it for this release"], { cwd: f.root });
  assert.equal(recorded.code, 0, recorded.output);
  assert.equal(status().standing, true);
  const anchor = f.anchor();
  const graded = f.grade(anchor);
  assert.equal(graded.floor.pass, true, JSON.stringify(graded.reasons));
  assert.equal(JSON.parse(readFileSync(join(anchor, "review-acceptance.json"), "utf8")).authentication, "self-declared");
  const copy = join(f.root, "anchor-copy");
  cpSync(anchor, copy, { recursive: true });
  const edited = join(copy, "review-acceptance.json");
  writeFileSync(edited, readFileSync(edited, "utf8").replace("Ada accepts it for this release", "Someone else accepted it"));
  const failed = f.grade(copy);
  assert.equal(failed.floor.pass, false);
  assert.match(failed.reasons.join("\n"), /review finding src\/a\.js: :missing null check \(major\): accepted risk with no acceptance by someone other than the builder/);
});

// --- the rosters and the already-merged re-check ---------------------------------------------------------------------

test("the acceptance is on the custody roster and the recovery copy list, and recovery restores it byte for byte", (t) => {
  assert.ok(correctiveIntegrityDirs("/run", ISSUE).includes(join("/run", ISSUE, "review-acceptance.json")));
  const root = mkdtempSync(join(tmpdir(), "faff-1500-recover-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const bytes = Buffer.from('{"schema_version":1}\n');
  const files = Object.fromEntries(["events.jsonl", "ac-checklist.json", "review-verdict.json", "review-acceptance.json", "ac-tool-evidence.json"].map((name) => [name, (name === "review-acceptance.json" ? bytes : Buffer.from(`preserved ${name}\n`)).toString("base64")]));
  const restored = reconstructProjection(root, { run_id: "run-acceptance", boundary_kind: "issue-merge-floor", boundary_key: ISSUE }, { ledger_snapshot: Buffer.from('{"run_id":"run-acceptance"}'), anchors: Buffer.from(JSON.stringify({ files })) });
  assert.deepEqual(readFileSync(join(restored.runDir, ISSUE, "review-acceptance.json")), bytes);
});

test("the already-merged re-check refuses a pass that does not stand, names each finding and writes no merge record", (t) => {
  const f = fixture(t);
  f.pass([RISK]);
  const emitted = [];
  const emit = (result, code) => { emitted.push({ result, code }); return code; };
  const integrity = { state: "asserted", display: "asserted" };
  assert.equal(alreadyMergedReconcile(emit, f.runDir, ISSUE, 7, "abc123", "L3", integrity), 1);
  const [{ result }] = emitted;
  assert.equal(result.verdict, "refuse");
  assert.deepEqual(result.blockers.filter((b) => b.startsWith("review")), [
    "review verdict is needs-human",
    "review finding src/a.js: :missing null check (major): accepted risk with no acceptance by someone other than the builder",
  ]);
  assert.ok(!existsSync(join(f.issueDir, "merge-record.json")));
  f.accept([RISK_ID]);
  assert.equal(alreadyMergedReconcile(emit, f.runDir, ISSUE, 7, "abc123", "L3", integrity), 0);
  assert.equal(emitted[1].result.verdict, "merge-ok");
  assert.ok(existsSync(join(f.issueDir, "merge-record.json")));
});

// --- the job summary table --------------------------------------------------------------------------------------------

test("the job summary escapes table pipes in a finding line", (t) => {
  const f = fixture(t);
  f.handWritten([{ finding_id: "src/a|b.js::pipe", severity: "major", disposition: null }]);
  const dest = f.anchor();
  const md = join(f.root, "summary.md");
  f.cli(["governance-check", "--anchor-dir", dest, "--summary-md", md]);
  const text = readFileSync(md, "utf8");
  assert.match(text, /review finding src\/a\\\|b\.js: :pipe \(major\): no settled outcome/);
});

// --- the merge gates ---------------------------------------------------------------------------------------------------

function localGateRepo(t, f) {
  const repo = mkdtempSync(join(tmpdir(), "faff-1500-gate-"));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const git = (...args) => spawnSync("git", ["-C", repo, ...args], { encoding: "utf8" });
  git("init", "-q", "-b", "main");
  git("config", "user.email", "t@t.t");
  git("config", "user.name", "t");
  writeFileSync(join(repo, "package.json"), JSON.stringify({ scripts: { test: "true" } }));
  git("add", "-A");
  git("commit", "-qm", "base");
  git("checkout", "-qb", "feature");
  writeFileSync(join(repo, "feature.txt"), "x");
  const anchorFile = join(repo, ".faff", "anchors", basename(f.runDir), ISSUE, "run-ledger.json");
  mkdirSync(join(anchorFile, ".."), { recursive: true });
  writeFileSync(anchorFile, JSON.stringify({ run_id: basename(f.runDir), level: "L3" }));
  git("add", "-A");
  git("commit", "-qm", "feature work and anchor");
  const mainSha = () => git("rev-parse", "main").stdout.trim();
  return { repo, mainSha, gate: () => runCli(["merge-gate", "--local", "--issue", ISSUE, "--run-dir", f.runDir, "--level", "L3", "--json", "--execute"], { cwd: repo }) };
}

test("merge-gate --local refuses a pass that does not stand and names each blocking finding, then merges once an acceptance covers it", (t) => {
  const f = fixture(t);
  f.pass([RISK]);
  const gate = localGateRepo(t, f);
  const before = gate.mainSha();
  const refused = gate.gate();
  assert.equal(refused.code, 1, refused.stderr);
  const out = JSON.parse(refused.stdout);
  assert.equal(out.verdict, "refuse");
  assert.ok(out.blockers.includes("review verdict is needs-human (need pass)"), JSON.stringify(out.blockers));
  assert.ok(out.blockers.includes("review finding src/a.js: :missing null check (major): accepted risk with no acceptance by someone other than the builder"), JSON.stringify(out.blockers));
  assert.equal(gate.mainSha(), before, "nothing merged");
  f.accept([RISK_ID]);
  const merged = gate.gate();
  assert.equal(merged.code, 0, merged.stderr + merged.stdout);
  assert.equal(JSON.parse(merged.stdout).verdict, "merge-ok");
  assert.notEqual(gate.mainSha(), before);
});

test("merge-gate --local names an unsettled finding in a hand-written pass", (t) => {
  const f = fixture(t);
  f.handWritten([{ finding_id: "src/a.js::missing null check", severity: "minor", disposition: "open" }]);
  const gate = localGateRepo(t, f);
  const r = gate.gate();
  assert.equal(r.code, 1);
  assert.ok(JSON.parse(r.stdout).blockers.includes("review finding src/a.js: :missing null check (minor): no settled outcome"));
});

// `faff merge-gate --pr` against the shared stub `gh`, with `--check-only` so nothing is merged.
function remoteGate(t, f) {
  const { repo } = localGateRepo(t, f);
  const head = spawnSync("git", ["-C", repo, "rev-parse", "feature"], { encoding: "utf8" }).stdout.trim();
  const gh = installStubGh({ prView: { headRefOid: head, headRefName: "feature", baseRefName: "main", state: "OPEN", url: "https://github.com/owner/repo/pull/1" } });
  t.after(gh.cleanup);
  const run = () => {
    const r = runCli(["merge-gate", "--pr", "1", "--issue", ISSUE, "--run-dir", f.runDir, "--level", "L3", "--json", "--check-only"], { cwd: repo, env: gh.env });
    return { code: r.code, out: JSON.parse(r.stdout), stderr: r.stderr };
  };
  return { gh, run };
}
const reviewBlockers = (out) => out.blockers.filter((b) => b.startsWith("review"));

test("merge-gate --pr refuses a pass that does not stand and names each blocking finding, then clears the review blockers once an acceptance covers it", (t) => {
  const f = fixture(t);
  f.pass([RISK]);
  const gate = remoteGate(t, f);
  const refused = gate.run();
  assert.equal(refused.code, 1, refused.stderr);
  assert.equal(refused.out.verdict, "refuse");
  assert.deepEqual(reviewBlockers(refused.out), [
    "review verdict is needs-human (need pass)",
    "review finding src/a.js: :missing null check (major): accepted risk with no acceptance by someone other than the builder",
  ]);
  f.accept([RISK_ID]);
  const accepted = gate.run();
  assert.equal(accepted.code, 0, accepted.stderr + JSON.stringify(accepted.out.blockers));
  assert.equal(accepted.out.verdict, "merge-ok");
  assert.deepEqual(reviewBlockers(accepted.out), []);
  assert.equal(gate.gh.merged(), false, "--check-only never runs gh pr merge");
});

test("merge-gate --pr names an unsettled finding in a hand-written pass", (t) => {
  const f = fixture(t);
  f.handWritten([{ finding_id: "src/a.js::missing null check", severity: "minor", disposition: "open" }]);
  const refused = remoteGate(t, f).run();
  assert.equal(refused.code, 1, refused.stderr);
  assert.equal(refused.out.verdict, "refuse");
  assert.deepEqual(reviewBlockers(refused.out), [
    "review verdict is needs-human (need pass)",
    "review finding src/a.js: :missing null check (minor): no settled outcome",
  ]);
});
