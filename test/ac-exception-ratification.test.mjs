// FAFF-1624: the reader of a person's ratification of an acceptance criterion exception, the accepting source built
// from it, the one floor rule (`readAcFloor`) that takes sources, and the pull request text that names the decisions.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCli } from "./helpers/run-cli.mjs";
import { AC1, AC2, AC3, ISSUE, checklist, checklistBytes, entryFor, exceptedRow, passedRow, ratificationBytes, sha256, stampLine } from "./helpers/ac-exception-fixtures.mjs";

const require = createRequire(import.meta.url);
const { readRatifications, exceptionState, personRatificationSource } = require("../plugin/skills/faff/bin/lib/ac-exception-ratification.js");
const { acceptingSourcesFor, readAcFloor, ratifiedField } = require("../plugin/skills/faff/bin/lib/merge-gate-floor.js");
const { renderAcChecklistDocument } = require("../plugin/skills/faff/bin/lib/evidence.js");
const { criterionTextSha256 } = require("../plugin/skills/faff/bin/lib/ac-exception.js");
const { correctiveIntegrityDirs } = require("../plugin/skills/faff/bin/lib/corrective-integrity.js");
const { reconstructProjection } = require("../plugin/skills/faff/bin/lib/bundle-recover.js");
const { appendEventRecord, emitGenesisRunStart } = require("../plugin/skills/faff/bin/lib/events.js");

const tmpDirs = [];
const mkTmp = () => { const d = mkdtempSync(join(tmpdir(), "faff-1624-reader-")); tmpDirs.push(d); return d; };
process.on("exit", () => { for (const d of tmpDirs) { try { rmSync(d, { recursive: true, force: true }); } catch { /* best effort */ } } });

const rows = () => [passedRow(AC1), exceptedRow(AC2)];
const bytes = () => checklistBytes(rows());
const entry = (over = {}, list = rows(), buf = bytes()) => entryFor(list[1], buf, over);
const stamped = (file, issue = ISSUE) => Buffer.from(stampLine(sha256(file), issue));

test("readRatifications: a well-formed file named by the latest stamp returns the latest entry per criterion", () => {
  const file = ratificationBytes([entry()]);
  const map = readRatifications(file, stamped(file), ISSUE);
  assert.equal(map.get(AC2).outcome, "ratified");
  assert.equal(map.get(AC2).decided_by, "Ada Lovelace <ada@example.com>");
  assert.equal(readRatifications(file, stamped(file), ISSUE.toLowerCase()).size, 1, "the issue is compared without case");
});

test("readRatifications returns null, and never throws, for each fault", () => {
  const good = ratificationBytes([entry()]);
  const events = stamped(good);
  const doc = (mutate) => { const d = JSON.parse(good.toString("utf8")); mutate(d); return Buffer.from(JSON.stringify(d, null, 2) + "\n"); };
  const entryOf = (d) => d.ratifications[0];
  const faults = {
    "not UTF-8": Buffer.from([0xff, 0xfe, 0x7b]),
    "not JSON": Buffer.from("nope"),
    "wrong schema_version": doc((d) => { d.schema_version = 2; }),
    "another issue": ratificationBytes([entry()], "FAFF-2"),
    "empty list": doc((d) => { d.ratifications = []; }),
    "list not an array": doc((d) => { d.ratifications = {}; }),
    "entry not an object": doc((d) => { d.ratifications = ["x"]; }),
    "missing field": doc((d) => { delete entryOf(d).reason; }),
    "missing ac_id": doc((d) => { delete entryOf(d).ac_id; }),
    "wrong role": doc((d) => { entryOf(d).role = "builder"; }),
    "wrong authentication": doc((d) => { entryOf(d).authentication = "signed"; }),
    "wrong subject kind": doc((d) => { entryOf(d).subject.kind = "review-verdict"; }),
    "decision_ref a number": doc((d) => { entryOf(d).decision_ref = 3; }),
    "decided_by without an email": doc((d) => { entryOf(d).decided_by = "Ada Lovelace"; }),
    "reason on two lines": doc((d) => { entryOf(d).reason = "one\ntwo"; }),
    "reason blank": doc((d) => { entryOf(d).reason = "   "; }),
    "recorded_at malformed": doc((d) => { entryOf(d).recorded_at = "yesterday"; }),
    "decided_by with a bidirectional override": doc((d) => { entryOf(d).decided_by = "Ada \u202e Lovelace <ada@example.com>"; }),
    "reason with a bidirectional override": doc((d) => { entryOf(d).reason = "fine \u202e"; }),
    "reason with a tab": doc((d) => { entryOf(d).reason = "a\tb"; }),
    "decided_by with a newline": doc((d) => { entryOf(d).decided_by = "Ada\nLovelace <ada@example.com>"; }),
  };
  for (const [label, file] of Object.entries(faults)) assert.equal(readRatifications(file, stamped(file), ISSUE), null, label);
  assert.equal(readRatifications(good, null, ISSUE), null, "no events");
  assert.equal(readRatifications(null, events, ISSUE), null, "no file");
  assert.equal(readRatifications(good, Buffer.from(""), ISSUE), null, "no stamp");
  assert.equal(readRatifications(good, stamped(good, "FAFF-2"), ISSUE), null, "stamp for another issue");
  assert.equal(readRatifications(good, Buffer.from(stampLine("0".repeat(64))), ISSUE), null, "digest mismatch");
  assert.equal(readRatifications(good, Buffer.from(`${stampLine(sha256(good))}{not json\n${stampLine(sha256(good))}`), ISSUE), null, "a corrupt middle line");
  assert.equal(readRatifications(good, Buffer.from(`${stampLine("0".repeat(64))}${stampLine(sha256(good))}`), ISSUE) instanceof Map, true, "the latest stamp counts");
  assert.equal(readRatifications(good, Buffer.from(`${stampLine(sha256(good))}${stampLine("0".repeat(64))}`), ISSUE), null, "an earlier stamp does not");
  assert.ok(readRatifications(good, Buffer.from(`${stampLine(sha256(good))}{"torn`), ISSUE) instanceof Map, "a torn final line is ignored");
  assert.equal(readRatifications(good, stamped(good, ISSUE), undefined), null, "no issue never throws");
});

test("for one criterion the last entry counts: ratified then rejected is rejected, and the reverse is ratified", () => {
  for (const [first, second] of [["ratified", "rejected"], ["rejected", "ratified"]]) {
    const file = ratificationBytes([entry({ outcome: first }), entry({ outcome: second, reason: "changed my mind" })]);
    const map = readRatifications(file, stamped(file), ISSUE);
    assert.equal(exceptionState(rows()[1], map.get(AC2), sha256(bytes())), second);
  }
});

test("exceptionState: stale when the checklist digest differs, the entry's text digest differs, or the row's text_sha256 differs from its text", () => {
  const row = rows()[1];
  const digest = sha256(bytes());
  assert.equal(exceptionState(row, undefined, digest), "unratified");
  assert.equal(exceptionState(row, entry(), digest), "ratified");
  assert.equal(exceptionState(row, entry({ outcome: "rejected" }), digest), "rejected");
  assert.equal(exceptionState(row, entry(), sha256("another checklist")), "stale");
  assert.equal(exceptionState(row, entry({ text_sha256: "0".repeat(64) }), digest), "stale");
  assert.equal(exceptionState({ ...row, text_sha256: "0".repeat(64) }, entry(), digest), "stale");
  assert.equal(exceptionState({ ...row, ac: "reworded" }, entry({ text_sha256: row.text_sha256 }), digest), "stale", "the row text no longer hashes to its digest");
  assert.equal(exceptionState(row, entry({ outcome: "waived" }), digest), "stale", "an unknown outcome is never accepted");
  assert.equal(exceptionState(row, entry({ subject: { kind: "review-verdict", sha256: digest } }), digest), "stale");
});

// --- the accepting source and the floor rule ---------------------------------------------------------------------------

function runDirWith(list, buf = checklistBytes(list)) {
  const runDir = mkTmp();
  mkdirSync(join(runDir, ISSUE), { recursive: true });
  writeFileSync(join(runDir, ISSUE, "ac-checklist.json"), buf);
  return runDir;
}

const sourceFor = ({ list = rows(), entries, level = "L2", checkChecklist = false, events, anchoredChecklist } = {}) => {
  const buf = checklistBytes(list);
  const file = entries === null ? null : ratificationBytes(entries ?? [entry({}, list, buf)]);
  return personRatificationSource({
    fileBytes: file, eventsBytes: events === undefined ? (file === null ? null : stamped(file)) : events, stampIssue: ISSUE, level,
    checkChecklist, anchoredChecklistBytes: anchoredChecklist === undefined ? buf : anchoredChecklist,
  });
};

test("readAcFloor: a checklist with a passed row and a ratified excepted row is complete on L1 and L2 and names the record; the row stays unmet", () => {
  for (const level of ["L1", "L2"]) {
    const runDir = runDirWith(rows());
    const floor = readAcFloor(runDir, ISSUE, null, undefined, undefined, [sourceFor({ level })]);
    assert.equal(floor.complete, true, level);
    assert.deepEqual(floor.called_out, []);
    assert.deepEqual(floor.ratified, [{ ac_id: AC2, text_sha256: criterionTextSha256(rows()[1].ac), decided_by: "Ada Lovelace <ada@example.com>", recorded_at: "2027-01-02T09:00:00.000Z" }]);
    assert.deepEqual(ratifiedField(floor), { ac_exceptions_ratified: [AC2] });
    assert.equal(floor.exception_lines, undefined);
  }
});

test("readAcFloor: every row excepted and ratified is complete at L2 with no row passed, and not complete at L4", () => {
  const list = [exceptedRow(AC2), exceptedRow(AC3)];
  const buf = checklistBytes(list);
  const entries = list.map((row) => entryFor(row, buf));
  const runDir = runDirWith(list, buf);
  const at = (level) => readAcFloor(runDir, ISSUE, null, undefined, undefined, [sourceFor({ list, entries, level })]);
  assert.equal(at("L2").complete, true);
  const l4 = at("L4");
  assert.equal(l4.complete, false);
  assert.deepEqual(l4.exception_lines, [AC2, AC3].map((id) => `${id}: a self-declared ratification counts only on an attended run (L1 or L2)`));
});

test("readAcFloor: the assess order holds: not ratified, rejected, stale, then the checklist check, then the attended-run line", () => {
  const list = [passedRow(AC1), exceptedRow(AC2), exceptedRow(AC3)];
  const buf = checklistBytes(list);
  const runDir = runDirWith(list, buf);
  const lines = (options) => readAcFloor(runDir, ISSUE, null, undefined, undefined, [sourceFor({ list, ...options })]).exception_lines;
  assert.deepEqual(lines({ entries: [entryFor(list[1], buf)], level: "L4" }), [
    `${AC2}: a self-declared ratification counts only on an attended run (L1 or L2)`, `${AC3}: unmet by exception, not ratified`,
  ], "at L4 an unratified row gives the not ratified line and a ratified one the attended-run line");
  assert.deepEqual(lines({ entries: [entryFor(list[1], buf, { outcome: "rejected" }), entryFor(list[2], buf, { text_sha256: "0".repeat(64) })] }), [
    `${AC2}: exception rejected`, `${AC3}: ratification no longer matches the checklist or the criterion text`,
  ]);
  assert.deepEqual(lines({ entries: list.slice(1).map((row) => entryFor(row, buf)), checkChecklist: true, anchoredChecklist: Buffer.from("{}") }), [
    `${AC2}: ratification no longer matches the checklist or the criterion text`, `${AC3}: ratification no longer matches the checklist or the criterion text`,
  ], "an anchored checklist that differs from the run directory's");
  assert.equal(lines({ entries: list.slice(1).map((row) => entryFor(row, buf)), checkChecklist: true, anchoredChecklist: null }).length, 2, "an anchor with no checklist accepts nothing");
  const file = ratificationBytes([entryFor(list[1], buf)]);
  assert.deepEqual(lines({ entries: [entryFor(list[1], buf)], events: Buffer.from(stampLine("0".repeat(64))) }).slice(0, 1), [
    `${AC2}: the ratification file is not trusted (malformed, or not the file its latest stamp hashes)`,
  ]);
  assert.ok(file.length > 0);
});

test("readAcFloor: an entry with outcome waived and a matching stamp is stale and accepts nothing", () => {
  const buf = bytes();
  const runDir = runDirWith(rows());
  const floor = readAcFloor(runDir, ISSUE, null, undefined, undefined, [sourceFor({ entries: [entryFor(rows()[1], buf, { outcome: "waived" })] })]);
  assert.equal(floor.complete, false);
  assert.deepEqual(floor.exception_lines, [`${AC2}: ratification no longer matches the checklist or the criterion text`]);
});

test("readAcFloor: two stub sources accept a row that only the second accepts; an empty list accepts nothing", () => {
  const runDir = runDirWith(rows());
  const refuses = (line) => ({ kind: "stub", assess: () => ({ accepted: false, line, record: null }) });
  const accepts = { kind: "stub", assess: (row) => ({ accepted: true, line: null, record: { ac_id: row.ac_id, text_sha256: row.text_sha256, decided_by: "Stub <s@example.com>", recorded_at: "2027-01-02T09:00:00.000Z" } }) };
  const floor = readAcFloor(runDir, ISSUE, null, undefined, undefined, [refuses("first refuses"), accepts]);
  assert.equal(floor.complete, true);
  assert.equal(floor.ratified[0].decided_by, "Stub <s@example.com>");
  const both = readAcFloor(runDir, ISSUE, null, undefined, undefined, [refuses("first refuses"), refuses("second refuses")]);
  assert.equal(both.complete, false);
  assert.deepEqual(both.exception_lines, ["first refuses", "second refuses"], "one line per source, in source order");
  for (const none of [undefined, []]) {
    const floorNone = readAcFloor(runDir, ISSUE, null, undefined, undefined, none);
    assert.equal(floorNone.complete, false);
    assert.deepEqual(floorNone.exception_lines, [`${AC2}: not ratified, no trusted anchored level`]);
  }
});

test("readAcFloor: a source never accepts a row without an exception, a passed row or a row without an ac_id", () => {
  const accepts = { kind: "stub", assess: () => ({ accepted: true, line: null, record: { ac_id: "x", text_sha256: "x", decided_by: "x", recorded_at: "x" } }) };
  const pending = { ...passedRow(AC2), passed: false, verified: "Unverified" };
  const noId = { ...exceptedRow(AC3), ac_id: undefined };
  for (const list of [[passedRow(AC1), pending], [passedRow(AC1), noId]]) {
    assert.equal(readAcFloor(runDirWith(list), ISSUE, null, undefined, undefined, [accepts]).complete, false);
  }
});

test("readAcFloor: an unattended human-only row is still skipped, and an excepted row beside it is refused with the attended-run line", () => {
  const human = { ac: "a human checks the report", verified: "Needs human verification: external fact", passed: false, ac_id: AC3, verifications: [{ kind: "human" }] };
  const list = [passedRow(AC1), exceptedRow(AC2), human];
  const buf = checklistBytes(list);
  const runDir = runDirWith(list, buf);
  const floor = readAcFloor(runDir, ISSUE, { unattended: true, ids: [AC3] }, undefined, undefined, [sourceFor({ list, level: "L4" })]);
  assert.equal(floor.complete, false);
  assert.deepEqual(floor.exception_lines, [`${AC2}: a self-declared ratification counts only on an attended run (L1 or L2)`]);
  const twoPending = readAcFloor(runDirWith([passedRow(AC1), human]), ISSUE, { unattended: true, ids: [AC3] });
  assert.deepEqual(twoPending, { complete: true, called_out: [AC3] }, "the human-only rule is unchanged");
});

test("acceptingSourcesFor: no sources without an anchored level, and the source reads the anchored file, events and checklist", () => {
  const buf = bytes();
  const file = ratificationBytes([entry()]);
  const anchored = { "ac-exception-ratification.json": file, "events.jsonl": stamped(file), "ac-checklist.json": buf };
  const reads = [];
  const readAnchored = (name) => { reads.push(name); return anchored[name] ?? null; };
  assert.deepEqual(acceptingSourcesFor({ readAnchored, issue: ISSUE, level: null, checkChecklist: true }), []);
  assert.deepEqual(reads, []);
  const [source] = acceptingSourcesFor({ readAnchored, issue: ISSUE, level: "L2", checkChecklist: true });
  assert.equal(source.kind, "person-ratification");
  assert.equal(source.assess(rows()[1], sha256(buf)).accepted, true);
  assert.deepEqual([...new Set(reads)].sort(), ["ac-checklist.json", "ac-exception-ratification.json", "events.jsonl"]);
  reads.length = 0;
  acceptingSourcesFor({ readAnchored, issue: ISSUE, level: "L2", checkChecklist: false });
  assert.ok(!reads.includes("ac-checklist.json"));
});

// --- the pull request text ---------------------------------------------------------------------------------------------

test("renderAcChecklistDocument: each excepted row shows its decision, and a checklist without exceptions is unchanged", () => {
  const list = [passedRow(AC1), exceptedRow(AC2), exceptedRow(AC3)];
  const doc = checklist(list);
  const buf = Buffer.from(JSON.stringify(doc, null, 2) + "\n");
  const file = ratificationBytes([entryFor(list[1], buf, { reason: "because ``` breaks fences" }), entryFor(list[2], buf, { outcome: "rejected", decided_by: "Tick`y <t@example.com>" })]);
  const out = renderAcChecklistDocument(doc, ISSUE, { checklistBytes: buf, fileBytes: file, eventsBytes: stamped(file) }).block;
  assert.match(out, /Ratified: by `Ada Lovelace` on 2027-01-02T09:00:00\.000Z/);
  assert.match(out, /Rejected: by ``Tick`y`` on 2027-01-02T09:00:00\.000Z/);
  assert.match(out, /````text\nbecause ``` breaks fences\n````/);
  assert.ok(!out.includes("ada@example.com"), "the name part only");
  assert.match(out, /2 acceptance criteria are unmet by exception\. Merging stays refused until a person ratifies each one\./);
  const none = renderAcChecklistDocument(doc, ISSUE, { checklistBytes: buf, fileBytes: null, eventsBytes: null }).block;
  assert.equal((none.match(/Ratification: none/g) ?? []).length, 2);
  const all = ratificationBytes(list.slice(1).map((row) => entryFor(row, buf)));
  const allOut = renderAcChecklistDocument(doc, ISSUE, { checklistBytes: buf, fileBytes: all, eventsBytes: stamped(all) }).block;
  assert.match(allOut, /2 acceptance criteria are unmet by exception\. A person ratified each one\./);
  const single = checklist([passedRow(AC1), exceptedRow(AC2)]);
  const singleBuf = Buffer.from(JSON.stringify(single, null, 2) + "\n");
  const oneFile = ratificationBytes([entryFor(single.criteria[1], singleBuf)]);
  assert.match(renderAcChecklistDocument(single, ISSUE, { checklistBytes: singleBuf, fileBytes: oneFile, eventsBytes: stamped(oneFile) }).block, /1 acceptance criterion is unmet by exception\. A person ratified it\./);
  const plain = checklist([passedRow(AC1)]);
  assert.equal(renderAcChecklistDocument(plain, ISSUE).block, renderAcChecklistDocument(plain, ISSUE, { checklistBytes: Buffer.from("{}"), fileBytes: file, eventsBytes: stamped(file) }).block);
  const stale = renderAcChecklistDocument(doc, ISSUE, { checklistBytes: Buffer.from("another checklist"), fileBytes: file, eventsBytes: stamped(file) }).block;
  assert.equal((stale.match(/Ratification: none/g) ?? []).length, 2, "a ratification for another checklist is not shown as a decision");
});

// --- the custody roster, recovery and the render command ---------------------------------------------------------------

test("the ratification file is on the custody roster and the recovery copy list, and recovery restores it byte for byte", () => {
  assert.ok(correctiveIntegrityDirs("/run", ISSUE).includes(join("/run", ISSUE, "ac-exception-ratification.json")));
  const root = mkTmp();
  const file = Buffer.from('{"schema_version":1}\n');
  const names = ["events.jsonl", "ac-checklist.json", "review-verdict.json", "ac-exception-ratification.json", "ac-tool-evidence.json"];
  const files = Object.fromEntries(names.map((name) => [name, (name === "ac-exception-ratification.json" ? file : Buffer.from(`preserved ${name}\n`)).toString("base64")]));
  const restored = reconstructProjection(root, { run_id: "run-ratification", boundary_kind: "issue-merge-floor", boundary_key: ISSUE }, { ledger_snapshot: Buffer.from('{"run_id":"run-ratification"}'), anchors: Buffer.from(JSON.stringify({ files })) });
  assert.deepEqual(readFileSync(join(restored.runDir, ISSUE, "ac-exception-ratification.json")), file);
});

test("faff evidence render ac-checklist prints the decisions from the run directory, and Ratification: none without a trusted file", () => {
  const root = mkTmp();
  const runName = "run-20991231-000000-graft-FAFF-1624";
  const runDir = join(root, ".faff", "runs", runName);
  mkdirSync(join(runDir, ISSUE), { recursive: true });
  emitGenesisRunStart(runDir);
  const list = [passedRow(AC1), exceptedRow(AC2), exceptedRow(AC3)];
  const buf = Buffer.from(JSON.stringify(checklist(list), null, 2) + "\n");
  writeFileSync(join(runDir, ISSUE, "ac-checklist.json"), buf);
  const render = () => runCli(["evidence", "render", "ac-checklist", "--run-dir", runDir, "--issue", ISSUE], { cwd: root });
  assert.equal((render().stdout.match(/Ratification: none/g) ?? []).length, 2);
  const file = ratificationBytes([entryFor(list[1], buf, { reason: "fine by me" }), entryFor(list[2], buf, { outcome: "rejected", reason: "not fine" })]);
  writeFileSync(join(runDir, ISSUE, "ac-exception-ratification.json"), file);
  appendEventRecord(runDir, runName, { phase: "build", type: "ac-exception-ratification-stamp", issue: ISSUE, data: { issue: ISSUE, sha256: sha256(file) } });
  const out = render();
  assert.equal(out.code, 0, out.stderr);
  assert.match(out.stdout, /Ratified: by `Ada Lovelace` on 2027-01-02T09:00:00\.000Z/);
  assert.match(out.stdout, /Rejected: by `Ada Lovelace` on 2027-01-02T09:00:00\.000Z/);
  assert.match(out.stdout, /```text\nfine by me\n```/);
  writeFileSync(join(runDir, ISSUE, "ac-exception-ratification.json"), Buffer.concat([file, Buffer.from(" ")]));
  assert.equal((render().stdout.match(/Ratification: none/g) ?? []).length, 2, "a file that is not the stamped one shows no decision");
});

test("readRatifications returns null for an entry whose ac_id fails the schema pattern", () => {
  const row = exceptedRow(AC2);
  const buf = Buffer.from(JSON.stringify(checklist([passedRow(AC1), row])));
  for (const bad of [`${AC2}\n::error title=x::spoofed`, "FAFF-1624#ac-2", `${AC2} `, "faff-1624#ac-0"]) {
    const file = ratificationBytes([entryFor({ ...row, ac_id: bad }, buf)]);
    assert.equal(readRatifications(file, Buffer.from(stampLine(sha256(file))), ISSUE), null, JSON.stringify(bad));
  }
});
