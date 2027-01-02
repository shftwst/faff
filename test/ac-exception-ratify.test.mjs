// FAFF-1624: `faff ac-exception ratify`, `reject` and `status`. `ratify` and `reject` need a terminal on standard
// input, so the cases that reach past that check run the real CLI under a pseudo-terminal (test/helpers/pty-run.mjs)
// and skip where Python's pty module is missing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { spawnSync } from "node:child_process";
import { faffBin, runCli } from "./helpers/run-cli.mjs";
import { ptyAvailable, runInTerminal } from "./helpers/pty-run.mjs";
import { AC1, AC2, AC3, AC4, ISSUE, STAMP_TYPE, checklist, entryFor, exceptedRow, passedRow, ratificationBytes, sha256 } from "./helpers/ac-exception-fixtures.mjs";

const require = createRequire(import.meta.url);
const { appendEventRecord, emitGenesisRunStart } = require("../plugin/skills/faff/bin/lib/events.js");
const { criterionTextSha256 } = require("../plugin/skills/faff/bin/lib/ac-exception.js");

const NEEDS_TERMINAL = { skip: ptyAvailable() ? false : "no pseudo-terminal: Python's pty module is not available" };
const SECRET = "supersecretvalue-0123456789";
const WORDING = "the SECRETWORDING of the criterion";
const FILE = "ac-exception-ratification.json";
const bare = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };

const tmpDirs = [];
process.on("exit", () => { for (const d of tmpDirs) { try { rmSync(d, { recursive: true, force: true }); } catch { /* best effort */ } } });

function fixture({ identity = true, list = [passedRow(AC1), exceptedRow(AC2, WORDING), exceptedRow(AC3), { ...passedRow(AC4), passed: false }] } = {}) {
  const root = mkdtempSync(join(tmpdir(), "faff-1624-ratify-"));
  tmpDirs.push(root);
  spawnSync("git", ["init", "-q", root]);
  if (identity) {
    spawnSync("git", ["-C", root, "config", "user.name", "Ada Lovelace"]);
    spawnSync("git", ["-C", root, "config", "user.email", "ada@example.com"]);
  }
  const runDir = join(root, ".faff", "runs", "run-20991231-000000-graft-FAFF-1624");
  mkdirSync(runDir, { recursive: true });
  emitGenesisRunStart(runDir);
  const issueDir = join(runDir, ISSUE);
  mkdirSync(issueDir, { recursive: true });
  const checklistPath = join(issueDir, "ac-checklist.json");
  writeFileSync(checklistPath, JSON.stringify(checklist(list), null, 2) + "\n");
  const filePath = join(issueDir, FILE);
  const eventsPath = join(runDir, "events.jsonl");
  const base = ["--run-dir", runDir, "--issue", ISSUE];
  const f = {
    root, runDir, issueDir, checklistPath, filePath, eventsPath, list,
    cli: (args, options = {}) => runCli(args, { cwd: root, ...options }),
    run: (verb, acId, extra = [], env = process.env) => runInTerminal([process.execPath, faffBin, "ac-exception", verb, ...base, "--ac-id", acId, ...extra], { cwd: root, env }),
    ratify: (acId, reason = "checked it", extra = []) => f.run("ratify", acId, ["--reason", reason, ...extra]),
    doc: () => JSON.parse(readFileSync(filePath, "utf8")),
    events: () => readFileSync(eventsPath, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)),
    stamps: () => f.events().filter((e) => e.type === STAMP_TYPE),
    status: (...extra) => f.cli(["ac-exception", "status", ...base, ...extra]),
    stampFor: (issue, file) => appendEventRecord(runDir, basename(runDir), { phase: "build", type: STAMP_TYPE, issue, data: { issue, sha256: sha256(file) } }),
    stamp: (file) => appendEventRecord(runDir, basename(runDir), { phase: "build", type: STAMP_TYPE, issue: ISSUE, data: { issue: ISSUE, sha256: sha256(file) } }),
    nothingWritten: () => !existsSync(filePath) && !existsSync(`${filePath}.tmp`) && f.stamps().length === 0,
  };
  return f;
}

test("ratify and reject without a terminal exit 2, name the remedy, hold no criterion text and write nothing", () => {
  const f = fixture();
  for (const verb of ["ratify", "reject"]) {
    const r = f.cli(["ac-exception", verb, "--run-dir", f.runDir, "--issue", ISSUE, "--ac-id", AC2, "--reason", "fine"]);
    assert.equal(r.code, 2, verb);
    assert.match(r.stderr, /standard input is not a terminal; run this command yourself in a real terminal/);
    assert.ok(!(r.stderr + r.stdout).includes(WORDING));
  }
  assert.ok(f.nothingWritten());
});

test("ratify under a terminal writes one entry with every field and a stamp for the file; reject writes outcome rejected", NEEDS_TERMINAL, () => {
  const f = fixture();
  const r = f.ratify(AC2, "checked it", ["--decision-ref", "https://example.com/decision/1"]);
  assert.equal(r.code, 0, r.output);
  assert.match(r.output, /faff-1624#ac-2 ratified by Ada Lovelace <ada@example\.com> \(self-declared, nothing verifies the name\)/);
  assert.match(r.output, /this counts only if the run's anchored level is L1 or L2/);
  const doc = f.doc();
  assert.equal(doc.schema_version, 1);
  assert.equal(doc.issue, ISSUE);
  assert.equal(doc.ratifications.length, 1);
  assert.deepEqual(Object.keys(doc.ratifications[0]).sort(), ["ac_id", "authentication", "decided_by", "decision_ref", "outcome", "reason", "recorded_at", "role", "subject", "text_sha256"]);
  assert.deepEqual({ ...doc.ratifications[0], recorded_at: "x" }, {
    ac_id: AC2, text_sha256: criterionTextSha256(WORDING), outcome: "ratified", subject: { kind: "ac-checklist", sha256: sha256(readFileSync(f.checklistPath)) },
    decided_by: "Ada Lovelace <ada@example.com>", role: "operator", authentication: "self-declared", reason: "checked it", decision_ref: "https://example.com/decision/1", recorded_at: "x",
  });
  assert.match(doc.ratifications[0].recorded_at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d+Z$/);
  const last = f.events().at(-1);
  assert.equal(last.type, STAMP_TYPE);
  assert.equal(last.issue, ISSUE);
  assert.equal(last.data.sha256, sha256(readFileSync(f.filePath)));
  assert.ok(!existsSync(`${f.filePath}.tmp`));
  assert.equal(f.cli(["evidence", "validate", f.issueDir]).code, 0, "the file passes the schema");

  const g = fixture();
  const rejected = g.run("reject", AC2, ["--reason", "not acceptable", "--json"]);
  assert.equal(rejected.code, 0, rejected.output);
  assert.equal(JSON.parse(rejected.output).outcome, "rejected");
  assert.equal(g.doc().ratifications[0].outcome, "rejected");
  assert.equal(g.doc().ratifications[0].decision_ref, null);
});

test("a second call for another row appends a second entry and the stamp hashes the two-entry file", NEEDS_TERMINAL, () => {
  const f = fixture();
  assert.equal(f.ratify(AC2).code, 0);
  const first = readFileSync(f.filePath);
  assert.equal(f.run("reject", AC3, ["--reason", "no"]).code, 0);
  const doc = f.doc();
  assert.deepEqual(doc.ratifications.map((e) => [e.ac_id, e.outcome]), [[AC2, "ratified"], [AC3, "rejected"]]);
  assert.equal(doc.ratifications[0].recorded_at, JSON.parse(first.toString("utf8")).ratifications[0].recorded_at, "the first entry is kept as written");
  assert.equal(f.stamps().length, 2);
  assert.equal(f.stamps().at(-1).data.sha256, sha256(readFileSync(f.filePath)));
});

test("with the issue lock held a second ratify waits, and after release both entries are in the file", NEEDS_TERMINAL, () => {
  const f = fixture();
  assert.equal(f.ratify(AC2).code, 0);
  const lock = join(f.runDir, `ac-exception-${ISSUE}.lock`);
  writeFileSync(lock, "held by the test");
  const command = `(sleep 0.6; rm -f '${lock}') & '${process.execPath}' '${faffBin}' ac-exception ratify --run-dir '${f.runDir}' --issue ${ISSUE} --ac-id ${AC3} --reason waited; code=$?; wait; exit $code`;
  const started = Date.now();
  const r = runInTerminal(["sh", "-c", command], { cwd: f.root });
  assert.equal(r.code, 0, r.output);
  assert.ok(Date.now() - started >= 500, "the call waited for the lock");
  assert.deepEqual(f.doc().ratifications.map((e) => e.ac_id), [AC2, AC3]);
});

test("a checklist that changes while the command waits for the lock is refused with exit 1", NEEDS_TERMINAL, () => {
  const f = fixture();
  const lock = join(f.runDir, `ac-exception-${ISSUE}.lock`);
  writeFileSync(lock, "held by the test");
  const command = `(sleep 0.5; printf ' ' >> '${f.checklistPath}'; rm -f '${lock}') & '${process.execPath}' '${faffBin}' ac-exception ratify --run-dir '${f.runDir}' --issue ${ISSUE} --ac-id ${AC2} --reason x; code=$?; wait; exit $code`;
  const r = runInTerminal(["sh", "-c", command], { cwd: f.root });
  assert.equal(r.code, 1, r.output);
  assert.match(r.output, /the checklist changed while recording; run the command again/);
  assert.ok(f.nothingWritten());
});

test("a failed stamp append exits 2, leaves the old file unchanged, and the next call completes the write", { skip: !ptyAvailable() ? "no pseudo-terminal: Python's pty module is not available" : process.getuid?.() === 0 ? "root ignores file modes" : false }, () => {
  const f = fixture();
  assert.equal(f.ratify(AC2).code, 0);
  const before = readFileSync(f.filePath);
  chmodSync(f.eventsPath, 0o444);
  const failed = f.ratify(AC3);
  chmodSync(f.eventsPath, 0o644);
  assert.equal(failed.code, 2, failed.output);
  assert.match(failed.output, /cannot append the ac-exception-ratification-stamp event; the decision does not count until it is stamped/);
  assert.deepEqual(readFileSync(f.filePath), before, "the old file is unchanged");
  assert.equal(f.stamps().length, 1);
  assert.equal(f.ratify(AC3).code, 0);
  assert.deepEqual(f.doc().ratifications.map((e) => e.ac_id), [AC2, AC3]);
  assert.equal(f.stamps().at(-1).data.sha256, sha256(readFileSync(f.filePath)));
});

test("a call interrupted after its stamp is completed by the next call, and with the .tmp gone the next call says one decision is missing", NEEDS_TERMINAL, () => {
  const f = fixture();
  assert.equal(f.ratify(AC2).code, 0);
  const one = f.doc();
  const entry = entryFor(f.list[2], Buffer.from(JSON.stringify(checklist(f.list), null, 2) + "\n"), { reason: "from the interrupted call" });
  const two = ratificationBytes([...one.ratifications, entry]);
  writeFileSync(`${f.filePath}.tmp`, two);
  f.stamp(two);
  const completed = f.run("reject", AC3, ["--reason", "after the interruption"]);
  assert.equal(completed.code, 0, completed.output);
  assert.match(completed.output, /did not finish placing the file; it is now in place/);
  assert.deepEqual(f.doc().ratifications.map((e) => e.reason), ["checked it", "from the interrupted call", "after the interruption"]);
  assert.ok(!existsSync(`${f.filePath}.tmp`));

  const g = fixture();
  assert.equal(g.ratify(AC2).code, 0);
  const lost = ratificationBytes([...g.doc().ratifications, entry]);
  g.stamp(lost);
  const missing = g.ratify(AC3, "next");
  assert.equal(missing.code, 0, missing.output);
  assert.match(missing.output, /one recorded decision is missing/);
  assert.deepEqual(g.doc().ratifications.map((e) => e.reason), ["checked it", "next"], "only the interrupted decision is lost");
  assert.equal(g.stamps().at(-1).data.sha256, sha256(readFileSync(g.filePath)));
});

test("another issue's stamp after an interrupted call does not stop the next call, and alone it gives no missing-decision note", NEEDS_TERMINAL, () => {
  const f = fixture();
  assert.equal(f.ratify(AC2).code, 0);
  const entry = entryFor(f.list[2], Buffer.from(JSON.stringify(checklist(f.list), null, 2) + "\n"), { reason: "from the interrupted call" });
  const two = ratificationBytes([...f.doc().ratifications, entry]);
  writeFileSync(`${f.filePath}.tmp`, two);
  f.stamp(two);
  f.stampFor("FAFF-9999", Buffer.from("another issue"));
  const completed = f.ratify(AC2, "after");
  assert.equal(completed.code, 0, completed.output);
  assert.match(completed.output, /did not finish placing the file; it is now in place/);
  assert.ok(!existsSync(`${f.filePath}.tmp`));

  const g = fixture();
  g.stampFor("FAFF-9999", Buffer.from("another issue"));
  const first = g.ratify(AC2);
  assert.equal(first.code, 0, first.output);
  assert.doesNotMatch(first.output, /recorded decision is missing/);
});

test("the command refuses and writes nothing for each problem with its input", NEEDS_TERMINAL, () => {
  const f = fixture();
  const refuse = (code, pattern, args, env) => {
    const r = f.run("ratify", args.acId ?? AC2, args.rest ?? ["--reason", "x"], env);
    assert.equal(r.code, code, `${pattern}: ${r.output}`);
    assert.match(r.output, pattern);
    assert.ok(!r.output.includes("SECRETWORDING"), "no refusal holds criterion text");
    assert.ok(f.nothingWritten(), String(pattern));
  };
  refuse(1, /a reason is required/, { rest: ["--reason", "   "] });
  refuse(1, /a reason is required/, { rest: ["--reason", ""] });
  refuse(1, /one line with no control character/, { rest: ["--reason", "one\ntwo"] });
  for (const bad of ["\u001b[31m", "\u202e", "\u2066", "tab\there"]) {
    refuse(1, /one line with no control character/, { rest: ["--reason", `a${bad}b`] });
    refuse(1, /one line with no control character/, { rest: ["--reason", "fine", "--decision-ref", `a${bad}b`] });
  }
  refuse(1, /criterion "faff-1624#ac-9" is not in the checklist/, { acId: "faff-1624#ac-9" });
  refuse(1, /criterion "faff-1624#ac-1" carries no exception/, { acId: AC1 });
  refuse(1, /criterion "faff-1624#ac-4" carries no exception/, { acId: AC4 });
  writeFileSync(f.checklistPath, JSON.stringify(checklist([passedRow(AC1), { ...exceptedRow(AC2, WORDING), text_sha256: "0".repeat(64) }]), null, 2));
  refuse(1, /ac-checklist\.json fails the checklist checks/, {});
  writeFileSync(f.checklistPath, JSON.stringify(checklist([passedRow(AC1), passedRow("faff-1624#ac-2"), passedRow("faff-1624#ac-2")])));
  refuse(1, /appears more than once|fails the checklist checks/, {});
  rmSync(f.checklistPath);
  refuse(1, /ac-checklist\.json is missing or unreadable/, {});
});

test("no git identity, a git name holding a newline or a bidirectional character, or a run directory without events.jsonl exits 2 and writes nothing", NEEDS_TERMINAL, () => {
  const bareFixture = fixture({ identity: false });
  const unset = bareFixture.run("ratify", AC2, ["--reason", "x"], bare);
  assert.equal(unset.code, 2, unset.output);
  assert.match(unset.output, /git user\.name and user\.email must both be set/);
  assert.ok(bareFixture.nothingWritten());
  for (const name of ["Ada\nLovelace", "Ada \u202e Lovelace"]) {
    const f = fixture();
    spawnSync("git", ["-C", f.root, "config", "user.name", name]);
    const r = f.ratify(AC2);
    assert.equal(r.code, 2, r.output);
    assert.match(r.output, /git user\.name and user\.email must both be set/);
    assert.ok(f.nothingWritten());
  }
  const g = fixture();
  const log = readFileSync(g.eventsPath);
  rmSync(g.eventsPath);
  const r = g.ratify(AC2);
  assert.equal(r.code, 2, r.output);
  assert.match(r.output, /has no events\.jsonl/);
  assert.ok(!existsSync(g.filePath) && !existsSync(`${g.filePath}.tmp`));
  assert.ok(log.length > 0);
});

test("a path outside .faff/runs or an invalid issue exits 2", NEEDS_TERMINAL, () => {
  const f = fixture();
  const outside = join(f.root, "elsewhere");
  mkdirSync(join(outside, ISSUE), { recursive: true });
  const outsideRun = runInTerminal([process.execPath, faffBin, "ac-exception", "ratify", "--run-dir", outside, "--issue", ISSUE, "--ac-id", AC2, "--reason", "x"], { cwd: f.root });
  assert.equal(outsideRun.code, 2);
  assert.match(outsideRun.output, /--run-dir is not inside \.faff\/runs\//);
  const badIssue = runInTerminal([process.execPath, faffBin, "ac-exception", "ratify", "--run-dir", f.runDir, "--issue", "../x", "--ac-id", AC2, "--reason", "x"], { cwd: f.root });
  assert.equal(badIssue.code, 2);
  assert.match(badIssue.output, /--issue is not a valid issue id/);
});

test("an existing file that does not match its latest stamp exits 2 and nothing is written", NEEDS_TERMINAL, () => {
  const f = fixture();
  assert.equal(f.ratify(AC2).code, 0);
  const stamped = readFileSync(f.filePath);
  writeFileSync(f.filePath, Buffer.concat([stamped, Buffer.from(" ")]));
  const r = f.ratify(AC3);
  assert.equal(r.code, 2, r.output);
  assert.match(r.output, /the ratification file does not match its latest stamp; nothing written/);
  assert.equal(f.stamps().length, 1);
  assert.deepEqual(readFileSync(f.filePath), Buffer.concat([stamped, Buffer.from(" ")]));
});

test("a known secret in the reason is stored as the redaction placeholder, and a URL decision reference loses its query string", NEEDS_TERMINAL, () => {
  const f = fixture();
  writeFileSync(join(f.root, ".faffrc.yaml"), `andon:\n  token: ${SECRET}\n`);
  const r = f.ratify(AC2, `accepted, see ${SECRET}`, ["--decision-ref", `https://example.com/d/1?token=abc#frag`]);
  assert.equal(r.code, 0, r.output);
  const text = readFileSync(f.filePath, "utf8");
  assert.ok(!text.includes(SECRET) && !r.output.includes(SECRET));
  assert.equal(f.doc().ratifications[0].reason, "accepted, see [REDACTED]");
  assert.equal(f.doc().ratifications[0].decision_ref, "https://example.com/d/1#frag");
  const g = fixture();
  writeFileSync(join(g.root, ".faffrc.yaml"), `andon:\n  token: ${SECRET}\n`);
  assert.equal(g.ratify(AC2, "x", ["--decision-ref", `ticket ${SECRET}`]).code, 0);
  assert.equal(g.doc().ratifications[0].decision_ref, "ticket [REDACTED]");
});

// --- status ------------------------------------------------------------------------------------------------------------

test("status --json reports unratified, ratified, rejected and stale in checklist order, with commands that parse back", () => {
  const list = [exceptedRow(AC1), exceptedRow(AC2), exceptedRow(AC3), exceptedRow(AC4, "it's a 'quoted' criterion")];
  const f = fixture({ list });
  const buf = readFileSync(f.checklistPath);
  const file = ratificationBytes([
    entryFor(list[1], buf), entryFor(list[2], buf, { outcome: "rejected" }), entryFor(list[3], Buffer.from("an earlier checklist")),
  ]);
  writeFileSync(f.filePath, file);
  f.stamp(file);
  const before = readFileSync(f.eventsPath);
  const r = f.status("--json");
  assert.equal(r.code, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.issue, ISSUE);
  assert.deepEqual(out.exceptions.map((e) => [e.ac_id, e.state]), [[AC1, "unratified"], [AC2, "ratified"], [AC3, "rejected"], [AC4, "stale"]]);
  assert.equal(out.exceptions[0].criterion, list[0].ac);
  assert.equal(out.exceptions[0].justification, "the source has no rows");
  assert.equal(out.exceptions[0].built_instead, "an empty report");
  assert.match(out.text, /status reads the run directory; the merge paths judge the anchor/);
  assert.deepEqual(readFileSync(f.eventsPath), before, "status writes nothing");
  for (const [verb, commands] of [["ratify", out.ratify_commands], ["reject", out.reject_commands]]) {
    assert.deepEqual(commands.map((c) => c.ac_id), [AC1, AC2, AC3, AC4]);
    for (const { ac_id: id, command } of commands) {
      assert.match(command, /^faff ac-exception (ratify|reject) /);
      assert.ok(command.endsWith(" --reason=''"));
      const parsed = spawnSync("sh", ["-c", `printf '%s\\n' ${command.replace(/^faff /, "")}`], { encoding: "utf8" }).stdout.split("\n").filter(Boolean);
      assert.deepEqual(parsed, ["ac-exception", verb, `--run-dir=${f.runDir}`, `--issue=${ISSUE}`, `--ac-id=${id}`, "--reason="]);
    }
  }
});

test("status with a file that does not match its latest stamp reports every row unratified and says so", () => {
  const list = [exceptedRow(AC2), exceptedRow(AC3)];
  const f = fixture({ list });
  const buf = readFileSync(f.checklistPath);
  const file = ratificationBytes([entryFor(list[0], buf)]);
  writeFileSync(f.filePath, Buffer.concat([file, Buffer.from(" ")]));
  f.stamp(file);
  const out = JSON.parse(f.status("--json").stdout);
  assert.deepEqual(out.exceptions.map((e) => e.state), ["unratified", "unratified"]);
  assert.match(out.text, /the ratification file does not match its latest stamp/);
  assert.match(f.status().stdout, /the ratification file does not match its latest stamp/);
});

test("status without exceptions says so, exits 2 for a missing checklist, and prints control characters inertly", () => {
  const f = fixture({ list: [passedRow(AC1)] });
  assert.match(f.status().stdout, /no criterion is unmet by exception/);
  assert.deepEqual(JSON.parse(f.status("--json").stdout).ratify_commands, []);
  const g = fixture({ list: [exceptedRow(AC2, "a criterion")] });
  const doc = JSON.parse(readFileSync(g.checklistPath, "utf8"));
  doc.criteria[0].exception.justification = "bad \u001b[31m:: ::error::x";
  writeFileSync(g.checklistPath, JSON.stringify(doc));
  const text = g.status().stdout;
  assert.ok(!text.includes("\u001b"));
  assert.ok(!text.includes("::error::"));
  rmSync(g.checklistPath);
  const missing = g.status();
  assert.equal(missing.code, 2);
  assert.match(missing.stderr, /ac-checklist\.json is missing or unreadable/);
});

test("a run directory whose path holds a control character gives a null command", () => {
  const list = [exceptedRow(AC2)];
  const f = fixture({ list });
  const odd = join(f.root, ".faff", "runs", "run-20991231-000001-graft-odd\nname");
  mkdirSync(join(odd, ISSUE), { recursive: true });
  writeFileSync(join(odd, ISSUE, "ac-checklist.json"), readFileSync(f.checklistPath));
  const r = f.cli(["ac-exception", "status", "--run-dir", odd, "--issue", ISSUE, "--json"]);
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout).ratify_commands, [{ ac_id: AC2, command: null }]);
});

test("ac-exception --help lists the three verbs, and an unknown verb exits 2", () => {
  const f = fixture();
  const help = f.cli(["ac-exception", "--help"]);
  assert.equal(help.code, 0);
  for (const verb of ["ratify", "reject", "status"]) assert.match(help.stdout, new RegExp(`faff ac-exception ${verb} `));
  assert.equal(f.cli(["ac-exception", "bogus"]).code, 2);
  assert.equal(f.cli(["ac-exception"]).code, 2);
});
