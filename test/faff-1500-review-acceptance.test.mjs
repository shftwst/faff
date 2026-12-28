// FAFF-1500: `faff review-acceptance record` and `status`: a person accepts a serious accepted risk of one
// exact review verdict, and the shared reader says whether the pass then stands. `record` needs a terminal on
// standard input, so the cases that reach past that check run the real CLI under a pseudo-terminal
// (test/helpers/pty-run.mjs) and skip where Python's pty module is missing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { faffBin, runCli } from "./helpers/run-cli.mjs";
import { ptyAvailable, runInTerminal } from "./helpers/pty-run.mjs";
import { floorAcChecklist } from "./helpers/evidence-anchor-fixtures.mjs";

const require = createRequire(import.meta.url);
const { emitGenesisRunStart } = require("../plugin/skills/faff/bin/lib/events.js");

const ISSUE = "ISSUE-1";
const SECRET = "supersecretvalue-0123456789";
const ACCEPTANCE = "review-acceptance.json";
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const finding = (title, location, extra = {}) => ({ title, location, action: "fix it", location_present: true, action_present: true, severity: "major", source: "adversarial", ...extra });
const RISK = finding("Missing null check", "src/a.js:3", { disposition: "accepted-risk", disposition_rationale: "the caller never passes null" });
const RISK_ID = "src/a.js::missing null check";
const RISK2 = finding("Unchecked length", "src/b.js:8", { disposition: "accepted-risk", disposition_rationale: "the input is capped upstream" });
const RISK2_ID = "src/b.js::unchecked length";
const NEEDS_TERMINAL = { skip: ptyAvailable() ? false : "no pseudo-terminal: Python's pty module is not available" };
const FIX_LINE = "A fix needs a new graft run: a recorded pass takes no further review round.";
const STANDS = (extra = {}) => ({ issue: ISSUE, signal: "pass", standing: true, blocking: [], record_command: null, text: `${ISSUE}: the review pass stands\n`, ...extra });
const shellQuote = (value) => `'${value.replaceAll("'", "'\\''")}'`;
// The command `status --json` gives ends in an empty --reason=''; the person writes the reason between those quotes.
const withReason = (command, reason) => {
  assert.ok(command.endsWith(" --reason=''"), command);
  return `${command.slice(0, -1)}${reason}'`;
};

function fixture(t, { identity = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), "faff-1500-acceptance-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  spawnSync("git", ["init", "-q", root]);
  if (identity) {
    spawnSync("git", ["-C", root, "config", "user.name", "Ada Lovelace"]);
    spawnSync("git", ["-C", root, "config", "user.email", "ada@example.com"]);
  }
  const runDir = join(root, ".faff", "runs", "run-20991231-000000-graft-ISSUE-1");
  mkdirSync(runDir, { recursive: true });
  emitGenesisRunStart(runDir);
  const issueDir = join(runDir, ISSUE);
  mkdirSync(issueDir, { recursive: true });
  writeFileSync(join(issueDir, "ac-checklist.json"), floorAcChecklist());
  const cli = (args, input, env) => runCli(args, { cwd: root, input, env });
  const verdictPath = join(issueDir, "review-verdict.json");
  const acceptancePath = join(issueDir, ACCEPTANCE);
  const round = (signal, findings) => {
    const r = cli(["evidence", "record-review-round", "--run-dir", runDir, "--issue", ISSUE], JSON.stringify({ signal, findings }));
    assert.equal(r.code, 0, r.stderr);
  };
  const collate = (...flags) => {
    const w = cli(["evidence", "write", "review-verdict", ...flags, "--run-dir", runDir, "--issue", ISSUE], "");
    assert.equal(w.code, 0, w.stderr);
  };
  const pass = (findings) => { round("pass", findings); collate(); };
  const status = (...extra) => cli(["review-acceptance", "status", "--run-dir", runDir, "--issue", ISSUE, ...extra]);
  const standing = () => JSON.parse(status("--json").stdout);
  const record = (args, env = process.env) => runInTerminal([process.execPath, faffBin, "review-acceptance", "record", "--run-dir", runDir, "--issue", ISSUE, ...args], { cwd: root, env });
  const events = () => readFileSync(join(runDir, "events.jsonl"), "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
  const stamps = () => events().filter((e) => e.type === "review-acceptance-stamp");
  const doc = () => JSON.parse(readFileSync(acceptancePath, "utf8"));
  // Runs a command line in a shell on a terminal, with `faff` on the path pointing at the CLI under test.
  const shell = (command) => {
    const bin = join(root, "bin");
    mkdirSync(bin, { recursive: true });
    const launcher = join(bin, "faff");
    writeFileSync(launcher, `#!/bin/sh\nexec ${shellQuote(process.execPath)} ${shellQuote(faffBin)} "$@"\n`);
    chmodSync(launcher, 0o755);
    return runInTerminal(["sh", "-c", command], { cwd: root, env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });
  };
  return { root, runDir, issueDir, cli, verdictPath, acceptancePath, round, collate, pass, status, standing, record, events, stamps, doc, shell };
}

test("record without a terminal exits 2, names the remedy and writes nothing", (t) => {
  const f = fixture(t);
  f.pass([RISK]);
  const r = f.cli(["review-acceptance", "record", "--run-dir", f.runDir, "--issue", ISSUE, "--finding", RISK_ID, "--reason", "fine"]);
  assert.equal(r.code, 2);
  assert.match(r.stderr, /standard input is not a terminal; run this command yourself in a real terminal/);
  assert.ok(!existsSync(f.acceptancePath));
  assert.equal(f.stamps().length, 0);
});

test("status reports a major accepted risk with no acceptance, with the exact finding id, the record command and the plain output in the JSON", (t) => {
  const f = fixture(t);
  f.pass([RISK]);
  const r = f.status("--json");
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), {
    issue: ISSUE, signal: "pass", standing: false,
    blocking: [{ finding_id: RISK_ID, severity: "major", title: "Missing null check", reason: "needs-acceptance" }],
    record_command: `faff review-acceptance record --run-dir='${f.runDir}' --issue='${ISSUE}' --finding='${RISK_ID}' --reason=''`,
    text: f.status().stdout,
  });
});

test("status without --json prints each blocking finding's id, severity, title and rationale, sanitised", (t) => {
  const f = fixture(t);
  f.pass([{ ...RISK, title: "Missing null check\u001b[31m in the parser", disposition_rationale: "ok\nsecond line" }]);
  const r = f.status();
  assert.equal(r.code, 0, r.stderr);
  assert.ok(!/[\u0000-\u0008\u000b-\u001f\u007f]/.test(r.stdout), "no control character reaches the terminal");
  assert.match(r.stdout, /review pass does not stand: 1 blocking finding\n/);
  assert.match(r.stdout, /review finding src\/a\.js: :missing null check [^(]*\(major\): accepted risk with no acceptance by someone other than the builder/);
  assert.match(r.stdout, /title: Missing null check .*\[31m in the parser/);
  assert.match(r.stdout, /rationale: ok second line/);
});

test("status shows a finding with no id and no severity the way the blocker lines do", (t) => {
  const f = fixture(t);
  mkdirSync(f.issueDir, { recursive: true });
  writeFileSync(f.verdictPath, JSON.stringify({ schema_version: 1, signal: "pass", rounds_total: 1, round_history: "terminal-only",
    findings: [{ title: "Legacy finding", disposition: "accepted-risk", location_present: true, action_present: true }] }));
  const text = f.status();
  assert.equal(text.code, 0, text.stderr);
  assert.match(text.stdout, /review finding \(no id\) Legacy finding \(no severity\): accepted risk with no acceptance/);
  const json = JSON.parse(f.status("--json").stdout);
  assert.deepEqual(json.blocking, [{ finding_id: null, severity: null, title: "Legacy finding", reason: "needs-acceptance" }]);
});

const NEEDS_ACCEPTANCE = "accepted risk with no acceptance by someone other than the builder";
const legacy = (title, extra = {}) => ({ title, severity: "major", disposition: "accepted-risk", location_present: true, action_present: true, ...extra });
const legacyVerdict = (findings) => JSON.stringify({ schema_version: 1, signal: "pass", rounds_total: 1, round_history: "terminal-only", findings });
const writeLegacyVerdict = (f, findings) => writeFileSync(f.verdictPath, legacyVerdict(findings));

test("status prints each blocking finding's own rationale: two with no id and one with an id, sanitised", (t) => {
  const f = fixture(t);
  writeLegacyVerdict(f, [
    legacy("Legacy risk", { disposition_rationale: "the operator agreed on the call" }),
    legacy("Kept risk", { finding_id: "src/a.js::kept risk", disposition_rationale: "known and logged" }),
    legacy("Second legacy risk", { severity: "critical", disposition_rationale: "agreed in review\u001b[31m with the lead" }),
  ]);
  const r = f.status();
  assert.equal(r.code, 0, r.stderr);
  assert.ok(!/[\u0000-\u0008\u000b-\u001f\u007f]/.test(r.stdout), "no control character reaches the terminal");
  assert.deepEqual(r.stdout.trimEnd().split("\n"), [
    `${ISSUE}: the review pass does not stand: 3 blocking findings`,
    `  review finding (no id) Legacy risk (major): ${NEEDS_ACCEPTANCE}`,
    "    title: Legacy risk",
    "    rationale: the operator agreed on the call",
    `  review finding src/a.js: :kept risk (major): ${NEEDS_ACCEPTANCE}`,
    "    title: Kept risk",
    "    rationale: known and logged",
    `  review finding (no id) Second legacy risk (critical): ${NEEDS_ACCEPTANCE}`,
    "    title: Second legacy risk",
    "    rationale: agreed in review [31m with the lead",
    FIX_LINE,
  ]);
  assert.deepEqual(JSON.parse(f.status("--json").stdout), {
    issue: ISSUE, signal: "pass", standing: false,
    blocking: [
      { finding_id: null, severity: "major", title: "Legacy risk", reason: "needs-acceptance" },
      { finding_id: "src/a.js::kept risk", severity: "major", title: "Kept risk", reason: "needs-acceptance" },
      { finding_id: null, severity: "critical", title: "Second legacy risk", reason: "needs-acceptance" },
    ],
    record_command: null,
    text: r.stdout,
  });
});

test("status shows (none recorded) for a blank or missing rationale and never borrows a settled finding's rationale", (t) => {
  const f = fixture(t);
  writeLegacyVerdict(f, [
    legacy("Legacy risk", { disposition: "fixed", disposition_rationale: "fixed in the same commit" }),
    legacy("Legacy risk", { disposition_rationale: "the operator agreed on the call" }),
    legacy("Blank rationale", { disposition_rationale: "   " }),
    legacy("No rationale"),
  ]);
  const r = f.status();
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(r.stdout.trimEnd().split("\n"), [
    `${ISSUE}: the review pass does not stand: 3 blocking findings`,
    `  review finding (no id) Legacy risk (major): ${NEEDS_ACCEPTANCE}`,
    "    title: Legacy risk",
    "    rationale: the operator agreed on the call",
    `  review finding (no id) Blank rationale (major): ${NEEDS_ACCEPTANCE}`,
    "    title: Blank rationale",
    "    rationale: (none recorded)",
    `  review finding (no id) No rationale (major): ${NEEDS_ACCEPTANCE}`,
    "    title: No rationale",
    "    rationale: (none recorded)",
    FIX_LINE,
  ]);
});

test("status exits 0 for a standing pass and for a verdict that is not a pass, and 2 when the verdict cannot be read", (t) => {
  const f = fixture(t);
  assert.equal(f.status("--json").code, 2, "no review-verdict.json");
  assert.match(f.status().stderr, /review-verdict\.json is missing, unreadable or fails the review contract/);
  f.pass([]);
  assert.deepEqual(f.standing(), STANDS());
  assert.match(f.status().stdout, /the review pass stands/);
  f.round("fail", [finding("Broken", "b.js:1")]);
  rmSync(f.verdictPath);
  f.collate("--park", "needs-human");
  assert.deepEqual(f.standing(), { issue: ISSUE, signal: "needs-human", standing: false, blocking: [], record_command: null, text: `${ISSUE}: the review verdict is needs-human; there is no pass to accept\n` });
  assert.match(f.status().stdout, /the review verdict is needs-human; there is no pass to accept/);
  writeFileSync(f.verdictPath, "not json");
  assert.equal(f.status("--json").code, 2);
});

test("record writes a self-declared acceptance bound to the verdict bytes and one stamp, and the pass then stands", NEEDS_TERMINAL, (t) => {
  const f = fixture(t);
  f.pass([RISK]);
  const r = f.record(["--finding", RISK_ID, "--reason", "Ada accepts it for this release", "--decision-ref", "https://tracker.example/issue/1?token=abc#comment-9"]);
  assert.equal(r.code, 0, r.output);
  const acceptance = f.doc();
  assert.deepEqual(Object.keys(acceptance).slice(0, 3), ["schema_version", "faff_version", "issue"]);
  assert.equal(acceptance.schema_version, 1);
  assert.equal(acceptance.issue, ISSUE);
  assert.equal(acceptance.decision, "accept-risk");
  assert.deepEqual(acceptance.subject, { kind: "review-verdict", sha256: sha256(readFileSync(f.verdictPath)) });
  assert.deepEqual(acceptance.accepted, [{ finding_id: RISK_ID, severity: "major", title: "Missing null check" }]);
  assert.deepEqual(acceptance.threshold, ["critical", "major"]);
  assert.equal(acceptance.decided_by, "Ada Lovelace <ada@example.com>");
  assert.equal(acceptance.role, "operator");
  assert.equal(acceptance.authentication, "self-declared");
  assert.equal(acceptance.reason, "Ada accepts it for this release");
  assert.equal(acceptance.decision_ref, "https://tracker.example/issue/1#comment-9", "the query string is dropped, the fragment kept");
  assert.ok(Number.isFinite(Date.parse(acceptance.recorded_at)));
  assert.equal(typeof acceptance.faff_version, "string");
  const [stamp, ...more] = f.stamps();
  assert.equal(more.length, 0);
  assert.deepEqual([stamp.issue, stamp.data], [ISSUE, { issue: ISSUE, sha256: sha256(readFileSync(f.acceptancePath)) }]);
  assert.match(r.output, /review acceptance recorded by Ada Lovelace <ada@example\.com> \(self-declared/);
  assert.deepEqual(f.standing(), STANDS());
});

test("record --json prints the record it wrote", NEEDS_TERMINAL, (t) => {
  const f = fixture(t);
  f.pass([RISK]);
  const r = f.record(["--finding", RISK_ID, "--reason", "fine", "--json"]);
  assert.equal(r.code, 0, r.output);
  assert.deepEqual(JSON.parse(r.output), f.doc());
});

test("record redacts a known secret from the reason and the decision reference", NEEDS_TERMINAL, (t) => {
  const f = fixture(t);
  writeFileSync(join(f.root, ".faffrc.yaml"), `andon:\n  token: ${SECRET}\n`);
  f.pass([RISK]);
  const r = f.record(["--finding", RISK_ID, "--reason", `accepted, see ${SECRET}`, "--decision-ref", `ticket ${SECRET}`]);
  assert.equal(r.code, 0, r.output);
  const text = readFileSync(f.acceptancePath, "utf8");
  assert.ok(!text.includes(SECRET) && !r.output.includes(SECRET));
  assert.equal(f.doc().reason, "accepted, see [REDACTED]");
  assert.equal(f.doc().decision_ref, "ticket [REDACTED]");
  assert.equal(f.standing().standing, true);
});

test("record refuses with exit 1 and writes nothing for each problem with its input", NEEDS_TERMINAL, (t) => {
  const f = fixture(t);
  f.pass([RISK, finding("Minor leak", "src/b.js:9", { severity: "minor", disposition: "accepted-risk" }), finding("Fixed bug", "src/c.js:2", { disposition: "fixed" })]);
  const refuse = (args, pattern) => {
    const r = f.record(args);
    assert.equal(r.code, 1, `${args.join(" ")}\n${r.output}`);
    assert.match(r.output, pattern);
    assert.ok(!existsSync(f.acceptancePath), "nothing written");
    assert.equal(f.stamps().length, 0, "no stamp");
  };
  refuse(["--finding", "src/zzz.js::nothing", "--reason", "x"], /is not in the review verdict/);
  refuse(["--finding", "src/c.js::fixed bug", "--reason", "x"], /settled as "fixed", not accepted-risk/);
  refuse(["--finding", "src/b.js::minor leak", "--reason", "x"], /rated "minor", below the threshold \(critical, major\)/);
  refuse(["--finding", RISK_ID, "--reason", "   "], /a reason is required/);
  refuse(["--finding", RISK_ID], /a reason is required/);
  refuse(["--reason", "x"], /name each finding to accept with --finding/);
  refuse(["--finding", RISK_ID, "--finding", "src/zzz.js::nothing", "--reason", "x"], /is not in the review verdict/);
});

test("record refuses a verdict that is missing or is not a pass", NEEDS_TERMINAL, (t) => {
  const f = fixture(t);
  const r = f.record(["--finding", RISK_ID, "--reason", "x"]);
  assert.equal(r.code, 1);
  assert.match(r.output, /review-verdict\.json is missing or unreadable/);
  f.round("fail", [RISK]);
  rmSync(f.verdictPath, { force: true });
  f.collate("--park", "needs-human");
  const parked = f.record(["--finding", RISK_ID, "--reason", "x"]);
  assert.equal(parked.code, 1);
  assert.match(parked.output, /the review verdict is "needs-human", not pass; there is nothing to accept/);
  assert.ok(!existsSync(f.acceptancePath));
});

test("record exits 2 when the path guard refuses, the issue id is invalid or the git identity is unset", NEEDS_TERMINAL, (t) => {
  const f = fixture(t);
  f.pass([RISK]);
  const outside = join(f.root, "elsewhere");
  mkdirSync(join(outside, ISSUE), { recursive: true });
  const run = (runDir, issue, env) => runInTerminal([process.execPath, faffBin, "review-acceptance", "record", "--run-dir", runDir, "--issue", issue, "--finding", RISK_ID, "--reason", "x"], { cwd: f.root, env });
  const outsideRun = run(outside, ISSUE, process.env);
  assert.equal(outsideRun.code, 2);
  assert.match(outsideRun.output, /--run-dir is not inside \.faff\/runs\//);
  const badIssue = run(f.runDir, "../x", process.env);
  assert.equal(badIssue.code, 2);
  assert.match(badIssue.output, /--issue is not a valid issue id/);
  const noIdentity = fixture(t, { identity: false });
  noIdentity.pass([RISK]);
  const bare = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
  const unset = runInTerminal([process.execPath, faffBin, "review-acceptance", "record", "--run-dir", noIdentity.runDir, "--issue", ISSUE, "--finding", RISK_ID, "--reason", "x"], { cwd: noIdentity.root, env: bare });
  assert.equal(unset.code, 2);
  assert.match(unset.output, /git user\.name and user\.email must both be set/);
  assert.ok(!existsSync(f.acceptancePath) && !existsSync(noIdentity.acceptancePath));
});

test("a second record replaces the first, and restoring the first file's bytes leaves the acceptance absent", NEEDS_TERMINAL, (t) => {
  const f = fixture(t);
  f.pass([RISK]);
  assert.equal(f.record(["--finding", RISK_ID, "--reason", "first"]).code, 0);
  const first = readFileSync(f.acceptancePath);
  assert.equal(f.record(["--finding", RISK_ID, "--reason", "second"]).code, 0);
  assert.equal(f.doc().reason, "second");
  assert.equal(f.stamps().length, 2);
  assert.equal(f.standing().standing, true);
  writeFileSync(f.acceptancePath, first);
  assert.deepEqual(f.standing().blocking.map((b) => b.reason), ["needs-acceptance"]);
});

test("a failed stamp append exits 2 and leaves the acceptance absent", NEEDS_TERMINAL, (t) => {
  const f = fixture(t);
  f.pass([RISK]);
  const eventsFile = join(f.runDir, "events.jsonl");
  const log = readFileSync(eventsFile);
  rmSync(eventsFile);
  mkdirSync(eventsFile);
  const r = f.record(["--finding", RISK_ID, "--reason", "x"]);
  assert.equal(r.code, 2, r.output);
  assert.match(r.output, /cannot append the review-acceptance-stamp event; the acceptance does not count until it is stamped/);
  rmSync(eventsFile, { recursive: true });
  writeFileSync(eventsFile, log);
  assert.equal(f.stamps().length, 0);
  assert.deepEqual(f.standing().blocking.map((b) => b.reason), ["needs-acceptance"], "the unstamped file reads as no acceptance");
});

test("record exits 2 and writes nothing when the run has no events.jsonl to stamp", NEEDS_TERMINAL, (t) => {
  const f = fixture(t);
  f.pass([RISK]);
  rmSync(join(f.runDir, "events.jsonl"));
  const r = f.record(["--finding", RISK_ID, "--reason", "x"]);
  assert.equal(r.code, 2, r.output);
  assert.match(r.output, /has no events\.jsonl/);
  assert.ok(!existsSync(f.acceptancePath));
});

test("an acceptance goes stale when a later round collates the verdict again", NEEDS_TERMINAL, (t) => {
  const f = fixture(t);
  const critical = { ...RISK, severity: "critical" };
  f.pass([critical]);
  assert.equal(f.record(["--finding", RISK_ID, "--reason", "accepted"]).code, 0);
  assert.equal(f.standing().standing, true);
  f.round("pass", [{ ...critical, carried_id: "P1" }]);
  f.collate();
  const after = f.standing();
  assert.equal(after.standing, false);
  assert.deepEqual(after.blocking, [{ finding_id: RISK_ID, severity: "critical", title: "Missing null check", reason: "stale-acceptance" }]);
  assert.match(f.status().stdout, /accepted risk whose acceptance was recorded for a different version of the verdict/);
  assert.equal(f.record(["--finding", RISK_ID, "--reason", "accepted again"]).code, 0, "recording again binds the new verdict");
  assert.equal(f.standing().standing, true);
});

// --- status --json: the record command and the plain output ----------------------------------------------------------

const recordCommandOf = (f) => f.standing().record_command;

test("record_command names every accepted risk at the threshold, in verdict order, and leaves out the ones below it", (t) => {
  const f = fixture(t);
  f.pass([RISK, finding("Minor leak", "src/c.js:9", { severity: "minor", disposition: "accepted-risk" }), RISK2, finding("Fixed bug", "src/d.js:2", { disposition: "fixed" })]);
  assert.equal(recordCommandOf(f), `faff review-acceptance record --run-dir='${f.runDir}' --issue='${ISSUE}' --finding='${RISK_ID}' --finding='${RISK2_ID}' --reason=''`);
});

test("record_command quotes an id holding an apostrophe as '\\'' and keeps an id holding :: exact, while the plain output shows the display form", (t) => {
  const f = fixture(t);
  f.pass([finding("Don't check null", "src/a.js:3", { disposition: "accepted-risk" }), RISK2]);
  const json = f.standing();
  assert.deepEqual(json.blocking.map((b) => b.finding_id), ["src/a.js::don't check null", RISK2_ID]);
  assert.equal(json.record_command, `faff review-acceptance record --run-dir='${f.runDir}' --issue='${ISSUE}' --finding='src/a.js::don'\\''t check null' --finding='${RISK2_ID}' --reason=''`);
  assert.ok(!json.record_command.includes(": :"), "not the display form");
  assert.match(json.text, /review finding src\/a\.js: :don't check null \(major\)/);
});

test("record_command quotes the run directory exactly as status was given it, apostrophe included", (t) => {
  const f = fixture(t);
  const odd = join(f.root, "it's here");
  mkdirSync(join(odd, ISSUE), { recursive: true });
  writeFileSync(join(odd, ISSUE, "review-verdict.json"), legacyVerdict([legacy("Kept risk", { finding_id: "src/a.js::kept risk" })]));
  const r = f.cli(["review-acceptance", "status", "--run-dir", odd, "--issue", ISSUE, "--json"]);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).record_command, `faff review-acceptance record --run-dir='${f.root}/it'\\''s here' --issue='${ISSUE}' --finding='src/a.js::kept risk' --reason=''`);
});

test("record_command is null for a standing pass and for a verdict that is not a pass", (t) => {
  const standing = fixture(t);
  standing.pass([]);
  assert.equal(recordCommandOf(standing), null);
  const parked = fixture(t);
  parked.round("fail", [RISK]);
  parked.collate("--park", "needs-human");
  assert.equal(recordCommandOf(parked), null);
});

test("record_command is null while any finding is unsettled, even when other accepted risks wait for a person", (t) => {
  const f = fixture(t);
  const risk = legacy("Kept risk", { finding_id: "src/a.js::kept risk" });
  writeLegacyVerdict(f, [legacy("Open defect", { disposition: "open", finding_id: "src/o.js::open defect" }), risk]);
  const blocked = f.standing();
  assert.deepEqual(blocked.blocking.map((b) => b.reason), ["unsettled", "needs-acceptance"]);
  assert.equal(blocked.record_command, null);
  writeLegacyVerdict(f, [risk]);
  assert.match(recordCommandOf(f), /^faff review-acceptance record /);
});

test("record_command is null when a finding it must name has no id", (t) => {
  const f = fixture(t);
  const withId = legacy("With id", { finding_id: "src/a.js::with id" });
  writeLegacyVerdict(f, [withId, legacy("Without id")]);
  assert.equal(recordCommandOf(f), null);
  writeLegacyVerdict(f, [withId]);
  assert.equal(recordCommandOf(f), `faff review-acceptance record --run-dir='${f.runDir}' --issue='${ISSUE}' --finding='src/a.js::with id' --reason=''`);
});

test("record_command is null when a value it would quote holds a control character, and the text stays sanitised", (t) => {
  const f = fixture(t);
  const risk = legacy("Kept risk", { finding_id: "src/a.js::kept risk" });
  writeLegacyVerdict(f, [legacy("Escaped id", { finding_id: "src/a.js::red\u001b[31m" })]);
  const escaped = f.standing();
  assert.equal(escaped.record_command, null);
  assert.ok(!/[\u0000-\u0008\u000b-\u001f\u007f]/.test(escaped.text), "no control character in the text");
  const statusIn = (dir) => {
    mkdirSync(join(dir, ISSUE), { recursive: true });
    writeFileSync(join(dir, ISSUE, "review-verdict.json"), legacyVerdict([risk]));
    const r = f.cli(["review-acceptance", "status", "--run-dir", dir, "--issue", ISSUE, "--json"]);
    assert.equal(r.code, 0, r.stderr);
    return JSON.parse(r.stdout).record_command;
  };
  assert.equal(statusIn(join(f.root, "runs\twith a tab")), null, "a tab in the run directory");
  assert.equal(statusIn(join(f.root, "runs-plain")), `faff review-acceptance record --run-dir='${f.root}/runs-plain' --issue='${ISSUE}' --finding='src/a.js::kept risk' --reason=''`, "the same verdict under a plain name");
});

test("text equals the plain output byte for byte for a standing pass, a blocked pass and a verdict that is not a pass", (t) => {
  const standing = fixture(t);
  standing.pass([]);
  const blocked = fixture(t);
  blocked.pass([RISK, RISK2]);
  const parked = fixture(t);
  parked.round("fail", [RISK]);
  parked.collate("--park", "needs-human");
  for (const f of [standing, blocked, parked]) {
    const plain = f.status();
    assert.equal(plain.code, 0, plain.stderr);
    assert.ok(plain.stdout.endsWith("\n"));
    assert.equal(JSON.parse(f.status("--json").stdout).text, plain.stdout);
  }
  assert.equal(standing.status().stdout, `${ISSUE}: the review pass stands\n`);
  assert.equal(parked.status().stdout, `${ISSUE}: the review verdict is needs-human; there is no pass to accept\n`);
  assert.equal(blocked.status().stdout.split("\n").length, 1 + 2 * 3 + 1 + 1, "a header, three lines per finding, the fix line and the final newline");
});

test("the plain output ends with the line saying a fix needs a new graft run when the pass does not stand, and has no such line otherwise", (t) => {
  const blocked = fixture(t);
  blocked.pass([RISK]);
  const lines = blocked.status().stdout.trimEnd().split("\n");
  assert.equal(lines.at(-1), FIX_LINE);
  assert.match(lines.at(-2), /^    rationale: /, "after the blocking findings");
  assert.equal(lines.filter((line) => line === FIX_LINE).length, 1);
  const unsettled = fixture(t);
  writeLegacyVerdict(unsettled, [legacy("Open defect", { disposition: "open", finding_id: "src/o.js::open defect" })]);
  assert.equal(unsettled.status().stdout.trimEnd().split("\n").at(-1), FIX_LINE, "a blocker nobody can accept gets the line too");
  const standing = fixture(t);
  standing.pass([]);
  const parked = fixture(t);
  parked.round("fail", [RISK]);
  parked.collate("--park", "needs-human");
  for (const f of [standing, parked]) assert.ok(!f.status().stdout.includes(FIX_LINE));
});

test("the record command, run through a shell with a reason written in, records an id holding an apostrophe, a double quote and a dollar sign, and the pass then stands", NEEDS_TERMINAL, (t) => {
  const f = fixture(t);
  f.pass([finding(`Don't trust "$HOME"; run`, "src/a.js:3", { disposition: "accepted-risk", disposition_rationale: "the caller never passes it" })]);
  const before = f.standing();
  const id = `src/a.js::don't trust "$home"; run`;
  assert.deepEqual(before.blocking.map((b) => b.finding_id), [id]);
  const unedited = f.shell(before.record_command);
  assert.equal(unedited.code, 1, unedited.output);
  assert.match(unedited.output, /a reason is required/);
  assert.equal(f.standing().standing, false, "the command as printed records nothing");
  const r = f.shell(withReason(before.record_command, "Ada accepts it"));
  assert.equal(r.code, 0, r.output);
  assert.deepEqual(f.doc().accepted.map((a) => a.finding_id), [id]);
  assert.equal(f.doc().reason, "Ada accepts it");
  assert.deepEqual(f.standing(), STANDS());
});

test("an id that starts with -- is given as --finding='...' so the parser does not read it as a flag, and the command run through a shell records it", NEEDS_TERMINAL, (t) => {
  const f = fixture(t);
  f.pass([finding("Weak check", "--odd/a.js:3", { disposition: "accepted-risk", disposition_rationale: "the caller never passes it" })]);
  const id = "--odd/a.js::weak check";
  const before = f.standing();
  assert.deepEqual(before.blocking.map((b) => b.finding_id), [id]);
  assert.equal(before.record_command, `faff review-acceptance record --run-dir='${f.runDir}' --issue='${ISSUE}' --finding='${id}' --reason=''`);
  const r = f.shell(withReason(before.record_command, "Ada accepts it"));
  assert.equal(r.code, 0, r.output);
  assert.deepEqual(f.doc().accepted.map((a) => a.finding_id), [id]);
  assert.deepEqual(f.standing(), STANDS());
});

test("with an earlier acceptance covering one of two serious findings, the record command names both, and running it covers both", NEEDS_TERMINAL, (t) => {
  const f = fixture(t);
  f.pass([RISK, RISK2]);
  assert.equal(f.record(["--finding", RISK_ID, "--reason", "first"]).code, 0);
  const after = f.standing();
  assert.deepEqual(after.blocking.map((b) => [b.finding_id, b.reason]), [[RISK2_ID, "needs-acceptance"]], "only the second is blocking");
  assert.equal(after.record_command, `faff review-acceptance record --run-dir='${f.runDir}' --issue='${ISSUE}' --finding='${RISK_ID}' --finding='${RISK2_ID}' --reason=''`);
  const r = f.shell(withReason(after.record_command, "both accepted"));
  assert.equal(r.code, 0, r.output);
  assert.deepEqual(f.doc().accepted.map((a) => a.finding_id), [RISK_ID, RISK2_ID]);
  assert.deepEqual(f.standing(), STANDS());
});

test("usage: an unknown subcommand, an unknown flag and a missing flag exit 2", (t) => {
  const f = fixture(t);
  assert.equal(f.cli(["review-acceptance"]).code, 2);
  assert.equal(f.cli(["review-acceptance", "accept"]).code, 2);
  assert.equal(f.cli(["review-acceptance", "status", "--run-dir", f.runDir]).code, 2);
  assert.equal(f.cli(["review-acceptance", "status", "--run-dir", f.runDir, "--issue", ISSUE, "--nope"]).code, 2);
  assert.equal(f.cli(["review-acceptance", "status", "--run-dir", f.runDir, "--issue", "../x"]).code, 2);
  const help = f.cli(["review-acceptance", "--help"]);
  assert.equal(help.code, 0);
  assert.match(help.stdout, /faff review-acceptance record/);
});
