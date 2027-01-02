// FAFF-1570 and FAFF-1500 together: in publication mode a pass with no record of its rounds is refused as
// `unrecorded` before the standing rule is applied, and a recorded pass, judge-admitted or not, still has to stand.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCli } from "./helpers/run-cli.mjs";

const require = createRequire(import.meta.url);
const { emitGenesisRunStart } = require("../plugin/skills/faff/bin/lib/events.js");
const { readReviewState } = require("../plugin/skills/faff/bin/lib/merge-gate-floor.js");

const ISSUE = "ISSUE-1";
const PUBLICATION = { forPublication: true };
const finding = (title, location, extra = {}) => ({ title, location, action: "fix it", location_present: true, action_present: true, severity: "major", source: "standard", ...extra });

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "faff-1500-unrecorded-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const runDir = join(root, ".faff", "runs", "run-20991231-000000-graft-ISSUE-1");
  mkdirSync(runDir, { recursive: true });
  emitGenesisRunStart(runDir);
  const issueDir = join(runDir, ISSUE);
  const base = ["--run-dir", runDir, "--issue", ISSUE];
  const cli = (args, input) => runCli(args, { cwd: root, input: input === undefined ? undefined : JSON.stringify(input) });
  const verdictPath = join(issueDir, "review-verdict.json");
  const roundPath = join(issueDir, "review-rounds", "round-1.json");
  const edit = (file, change) => { const doc = JSON.parse(readFileSync(file, "utf8")); change(doc); writeFileSync(file, JSON.stringify(doc, null, 2) + "\n"); };
  return {
    issueDir, verdictPath,
    record: (block) => { const r = cli(["evidence", "record-review-round", ...base], block); assert.equal(r.code, 0, r.stderr); },
    write: (...flags) => { const w = cli(["evidence", "write", "review-verdict", ...flags, ...base]); assert.equal(w.code, 0, w.stderr); },
    state: (options) => readReviewState(runDir, ISSUE, options),
    // Reopens one finding in the stored round and verdict, as a writer older than the standing rule could have left it.
    reopen(title) {
      edit(roundPath, (round) => { round.findings.find((x) => x.title === title).disposition = "open"; });
      edit(verdictPath, (verdict) => {
        const stored = verdict.findings.find((x) => x.title === title);
        stored.disposition = "open";
        stored.occurrences[stored.occurrences.length - 1].disposition = "open";
      });
    },
  };
}

test("publication reports a hand-written pass with an open finding as unrecorded only, with no standing lines", (t) => {
  const f = fixture(t);
  mkdirSync(f.issueDir, { recursive: true });
  writeFileSync(f.verdictPath, JSON.stringify({ signal: "pass", findings: [finding("Leaks fd", "a.js:3", { disposition: "open" })] }));
  const published = f.state(PUBLICATION);
  assert.deepEqual([published.signal, published.standing, published.lines], ["unrecorded", null, []]);
  const landing = f.state();
  assert.equal(landing.signal, "needs-human", "the landing read applies the standing rule to the same file");
  assert.equal(landing.lines.length, 1);
});

test("publication refuses a recorded judge-admitted pass that still holds an open finding", (t) => {
  const f = fixture(t);
  f.record({ signal: "needs-human", findings: [finding("Leaks fd", "a.js:40", { severity: "critical", disposition: "open" }), finding("Unchecked index", "b.js:7", { disposition: "fixed" })] });
  const judge = join(f.issueDir, "build-review", "judge");
  mkdirSync(judge, { recursive: true });
  writeFileSync(join(judge, "ledger.json"), JSON.stringify({ order: ["f-01"], entries: { "f-01": { case_id: "f-01", finding_id: "a.js::leaks fd", resolution: "overturned", ruling: { finding_id: "a.js::leaks fd", outcome: "OVERTURN", rationale: "the fd is closed in finally", product_gap_citation: "" } } } }));
  writeFileSync(join(judge, "admit-result.json"), JSON.stringify({ admit: true, resolved: ["f-01"], unresolved: [] }));
  f.write("--judge-admitted");
  assert.equal(f.state(PUBLICATION).signal, "pass", "the admitted pass stands while every finding is settled");
  f.reopen("Unchecked index");
  const published = f.state(PUBLICATION);
  assert.equal(published.signal, "needs-human");
  assert.equal(published.lines.length, 1);
  assert.match(published.lines[0], /unchecked index \(major\): no settled outcome$/);
});

test("publication passes a recorded pass that stands", (t) => {
  const f = fixture(t);
  f.record({ signal: "pass", findings: [finding("Leaks fd", "a.js:3", { disposition: "fixed" })] });
  f.write();
  const published = f.state(PUBLICATION);
  assert.deepEqual([published.signal, published.standing.standing, published.lines], ["pass", true, []]);
});
